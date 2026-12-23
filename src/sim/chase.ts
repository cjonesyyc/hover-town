import type { Chaser, Vec3, World } from '../contracts/index.ts';
import { createHeap } from './heap.ts';
import { clamp, wrapAngle } from './math.ts';
import { along, headingOf, type Lane, type Roads, type Spot, type Turn } from './roads.ts';
import { RUSH_STEP, type Obstacle } from './traffic.ts';
import { CHASE, DT } from './tuning.ts';

/** An ordinary car, as the others on the road see it. */
export interface CarSeen { readonly x: number; readonly y: number; readonly z: number; readonly heading: number; readonly v: number }
/** The traffic as drivers in a hurry see it: all cars, and where one of them will be in t seconds if nothing stops it. */
export interface Street { cars: readonly CarSeen[]; later(car: CarSeen, t: number): { x: number; z: number; heading: number } }
/** A driver in a hurry. Keeps to the middle of the road, between the lanes, and so passes the traffic on both sides. */
export interface Driver extends Pick<Chaser, 'id' | 'kind' | 'body' | 'color'>, Vec3 {
  heading: number;
  v: number;
  lane: Lane;
  /** Metres along the road; negative while still on the curve `via` that leads into it. */
  s: number;
  via: Turn | null;
  next: Turn | null;
  /** Metres to the right of the middle, to leave more room for a car on the other side. */
  lean: number;
  /** Metres it is raised onto a bridge that overlaps its road. */
  lift: number;
  /** Seconds it has stood still against its will, metres left to back up, and radians left of turning round on the spot. */
  still: number;
  back: number;
  /** Times it was stuck. */
  tries: number;
  spin: number;
}
/** How fast somebody wants to go. */
export interface Pace {
  /** Multiple of the speed limit, m/s at most, and multiple of what ordinary drivers dare in bends. */
  rush: number;
  top: number;
  corner: number;
}

/** Do two cars, given by their middles and headings, come closer than `room` metres to each other's sides? */
export const carsTouch = (ax: number, az: number, a: number, bx: number, bz: number, b: number, room = 0): boolean => {
  const dx = bx - ax, dz = bz - az;
  if (dx * dx + dz * dz > (CHASE.half * 2 + room + 1) ** 2) return false;
  const cos = Math.abs(Math.cos(a - b)), sin = Math.abs(Math.sin(a - b));
  for (const h of [a, b]) {
    const fx = Math.sin(h), fz = -Math.cos(h);
    if (Math.abs(dx * fx + dz * fz) > CHASE.half + CHASE.half * cos + CHASE.wide * sin + room) return false;
    if (Math.abs(dz * fx - dx * fz) > CHASE.wide + CHASE.wide * cos + CHASE.half * sin + room) return false;
  }
  return true;
};

export const createChase = (world: World, roads: Roads) => {
  const { edges } = world.graph;
  /** Where it will be in d metres, or null beyond the next road. */
  const ahead = (c: Driver, d: number): Spot | null => {
    const s = c.s + d, { path } = c.lane;
    if (s < 0) return c.via ? along(c.via.path, Math.max(0, c.via.path.length + s)) : along(path, 0);
    if (s <= path.length) return along(path, s);
    if (!c.next) return null;
    const rest = s - path.length, beyond = rest - c.next.path.length;
    if (beyond <= 0) return along(c.next.path, rest);
    return beyond <= c.next.lane.path.length ? along(c.next.lane.path, beyond) : null;
  };
  const settle = (c: Driver) => {
    const p = ahead(c, 0)!, front = ahead(c, CHASE.axle) ?? p, back = ahead(c, -CHASE.axle)!;
    c.x = p.x - p.uz * c.lean;
    c.z = p.z + p.ux * c.lean;
    const dx = front.x - back.x, dz = front.z - back.z;
    if (c.spin <= 0) c.heading = Math.hypot(dx, dz) > 0.2 ? headingOf(dx, dz) : headingOf(p.ux, p.uz);
    c.y = Math.max(world.heightAt(c.x, c.z), p.deck) + c.lift;
  };
  const create = (look: Pick<Chaser, 'id' | 'kind' | 'body' | 'color'>, lane: Lane, s: number, v: number): Driver => {
    const c: Driver = { ...look, x: 0, y: 0, z: 0, heading: 0, v, lane, s, via: null, next: null, lean: 0, lift: roads.cover(lane.path, s), still: 0, back: 0, tries: 0, spin: 0 };
    settle(c);
    return c;
  };

  /** Metres of paint it is ready to lose: none, until nothing else has helped. */
  const give = (c: Driver) => (c.tries > CHASE.stubborn ? CHASE.scrape : 0);
  /** Metres to the first thing in the way and its speed along the road. */
  const gap = (c: Driver, near: readonly { car: CarSeen; later(t: number): { x: number; z: number; heading: number } }[], blocks: readonly Obstacle[]): { d: number; v: number } => {
    const reach = (c.v * c.v) / (2 * CHASE.brake) + 8;
    for (let d = 1.5; d <= reach; d += 1.5) {
      const p = ahead(c, d);
      if (!p) break;
      const x = p.x - p.uz * c.lean, z = p.z + p.ux * c.lean, y = Math.max(world.heightAt(x, z), p.deck), h = headingOf(p.ux, p.uz);
      const t = Math.min(CHASE.foresee, d / Math.max(c.v, 6));
      for (const { car: o, later } of near) {
        if (Math.abs(o.y - y) > 2.5) continue;
        const then = later(t);
        if (carsTouch(x, z, h, then.x, then.z, then.heading, 0.05 - give(c)) || (d < 9 && carsTouch(x, z, h, o.x, o.z, o.heading, 0.05 - give(c)))) return { d, v: Math.max(0, o.v * Math.cos(o.heading - h)) };
      }
      for (const o of blocks) if (Math.hypot(o.x - x, o.z - z) < o.r + 1.5 && o.y - y < o.low && o.y - y > -2) return { d, v: 0 };
    }
    return { d: Infinity, v: 0 };
  };

  /** One step of driving. `choose` picks the way on whenever a new road begins. */
  const drive = (c: Driver, pace: Pace, choose: (exits: readonly Turn[]) => Turn | null, street: Street, others: readonly Driver[], blocks: readonly Obstacle[]): void => {
    c.next ??= choose(roads.exits(c.lane.way));
    const near: CarSeen[] = [], seen: { car: CarSeen; later(t: number): { x: number; z: number; heading: number } }[] = [];
    const close = (o: CarSeen) => Math.abs(o.x - c.x) < 60 && Math.abs(o.z - c.z) < 60;
    for (const o of street.cars) if (close(o)) { near.push(o); seen.push({ car: o, later: (t) => street.later(o, t) }); }
    for (const o of others) if (o !== c && close(o)) { near.push(o); seen.push({ car: o, later: (t) => { const p = ahead(o, o.v * t); return p ? { x: p.x, z: p.z, heading: headingOf(p.ux, p.uz) } : o; } }); }

    if (c.spin > 0) {
      // A turn on the spot, with the handbrake.
      const turn = Math.min(c.spin, CHASE.spin * DT);
      c.v = 0;
      c.spin -= turn;
      c.heading = wrapAngle(c.heading + turn);
      if (c.spin <= 0) {
        const back = roads.middle(c.lane.way ^ 1)!;
        Object.assign(c, { s: clamp(back.path.length - c.s, 0, back.path.length), lane: back, via: null, next: null, lean: -c.lean, still: 0 });
      }
      return;
    }

    const bump = (at: { x: number; z: number; heading: number }) => near.some((o) => Math.abs(o.y - c.y) < 2.5 && carsTouch(at.x, at.z, at.heading, o.x, o.z, o.heading, -give(c)));
    /** Into another car, or further into one it touches already. */
    const worse = (from: { x: number; z: number; heading: number }) => near.some((o) => Math.abs(o.y - c.y) < 2.5 && carsTouch(c.x, c.z, c.heading, o.x, o.z, o.heading, -give(c))
      && (!carsTouch(from.x, from.z, from.heading, o.x, o.z, o.heading, -give(c)) || Math.hypot(o.x - c.x, o.z - c.z) < Math.hypot(o.x - from.x, o.z - from.z)));
    const canTurn = () => c.s > 1 && roads.middle(c.lane.way ^ 1) !== null && !near.some((o) => Math.hypot(o.x - c.x, o.z - c.z) < 5.6);
    if (c.back > 0) {
      // Out of the way of whoever it stands in front of.
      const { s, lane, via, next } = c, step = Math.min(c.back, CHASE.reverse * DT), was = { x: c.x, z: c.z, heading: c.heading }, from = via && s < 0 ? roads.middle(via.from >> 1) : null;
      c.s -= step;
      c.v = 0;
      c.back -= step;
      // Back into the road it came from.
      if (via && from && c.s < -via.path.length) Object.assign(c, { s: c.s + via.path.length + from.path.length, lane: from, next: via, via: null });
      const end = c.s >= 0 && c.s < 1;
      settle(c);
      if (end || worse(was)) { Object.assign(c, { s, lane, via, next, back: 0 }); settle(c); }
      // Not the same way again when that did not work.
      if (c.back <= 0 && c.tries > 1 && c.s >= 0 && c.next) {
        const { way } = c.next.lane, rest = roads.exits(c.lane.way).filter((t) => t.lane.way !== way);
        if (rest.length) c.next = choose(rest);
        else if (canTurn()) c.spin = Math.PI;
      }
      return;
    }

    const length = c.lane.path.length, toEnd = length - c.s, limit = edges[c.lane.way >> 1]!.speed;
    let speed = Math.min(pace.top, Math.max(limit, CHASE.least) * pace.rush, c.lane.limit * pace.corner);
    const slowTo = (v: number, d: number) => { speed = Math.min(speed, Math.sqrt(v * v + 2 * CHASE.ease * Math.max(0, d))); };
    if (c.s < 0) speed = Math.min(speed, c.via!.limit * pace.corner);
    if (c.next) { slowTo(c.next.limit * pace.corner, toEnd); slowTo(c.next.lane.limit * pace.corner, toEnd + c.next.path.length); } else slowTo(0, toEnd - 2);
    const { d, v } = gap(c, seen, blocks);
    // Whoever has to wait for a junction does so in front of it, not with the nose in everybody's way.
    if (d < Infinity && d > toEnd + 1 && toEnd > CHASE.gap && c.s >= 0 && v < 2) slowTo(0, toEnd - CHASE.mouth);
    if (d < Infinity) speed = Math.min(speed, d > CHASE.gap ? Math.sqrt(v * v + 2 * CHASE.brake * 0.8 * (d - CHASE.gap)) : Math.min(v * 0.8, d * 0.5));
    let waiting = speed < 0.3 && (pace.top > 0 || bump(c));
    c.v = Math.max(0, c.v + clamp(speed - c.v, -CHASE.brake * DT, CHASE.accel * DT));

    // A little to the side that is free.
    let left = false, right = false;
    const fx = Math.sin(c.heading), fz = -Math.cos(c.heading);
    for (const o of near) {
      const f = (o.x - c.x) * fx + (o.z - c.z) * fz, r = (o.z - c.z) * fx - (o.x - c.x) * fz;
      if (f > -5 && f < 26 && Math.abs(r) < 4.5) { if (r > 0) right = true; else left = true; }
    }
    const beyond = edges[c.lane.way >> 1]!.oneWay ? roads.open(c.lane.way * 2 + 1) : roads.open((c.lane.way ^ 1) * 2);
    // Stuck: squeeze past, away from whatever is closest in front.
    const tight = c.still > 0.3 ? near.filter((o) => (o.x - c.x) * fx + (o.z - c.z) * fz > 0 && Math.hypot(o.x - c.x, o.z - c.z) < 9).sort((a, b) => Math.hypot(a.x - c.x, a.z - c.z) - Math.hypot(b.x - c.x, b.z - c.z))[0] : undefined;
    const want = tight ? ((tight.z - c.z) * fx - (tight.x - c.x) * fz > 0 ? -CHASE.squeeze : CHASE.squeeze) : c.s > 3 && toEnd > 14 && left !== right && beyond ? (right ? -CHASE.lean : CHASE.lean) : 0;
    const lean = c.lean, s = c.s, before = { x: c.x, z: c.z, heading: c.heading };
    const slide = tight ? CHASE.slide * DT : c.v * DT * 0.12;
    c.lean += clamp(want - c.lean, -slide, slide);
    c.s = Math.min(c.s + c.v * DT, c.next ? Infinity : length);
    if (c.s >= length && c.next) {
      c.s -= length + c.next.path.length;
      c.via = c.next;
      c.lane = c.next.lane;
      c.next = choose(roads.exits(c.lane.way));
      settle(c);
    } else {
      settle(c);
      // Whatever else goes wrong, never into another car.
      if ((c.v > 0 || tight) && worse(before)) { c.s = s; c.lean = lean; c.v = 0; waiting = true; settle(c); }
    }
    const path = c.s < 0 ? c.via!.path : c.lane.path, on = c.s < 0 ? path.length + c.s : c.s;
    const cover = Math.max(roads.cover(path, on - 2), roads.cover(path, on), roads.cover(path, on + 2), roads.cover(path, on + 4));
    c.lift += clamp(cover - c.lift, -0.25 * c.v * DT, 0.25 * c.v * DT);

    c.still = waiting && c.v < 0.3 ? c.still + DT : 0;
    if (c.v > 9) c.tries = 0;
    if (c.still < CHASE.patience) return;
    // Something will not move: back up a little, and if that was no help turn round, or at least go another way.
    c.still = 0;
    if (++c.tries % 3) c.back = c.s < 0 ? c.via!.path.length + c.s + CHASE.backUp : CHASE.backUp;
    else if (canTurn()) c.spin = Math.PI;
    else c.next = choose(roads.exits(c.lane.way));
  };

  /** The first turn of the quickest way from the end of one road to another. Null when it is too far or already there. */
  const routeTo = (from: Lane, to: Lane): Turn | null => {
    const heap = createHeap(), cost = new Map<number, number>(), first = new Map<number, Turn>();
    const reach = (turn: Turn, at: number, by: Turn) => {
      const { way, path } = turn.lane, price = at + turn.path.length + path.length * (way === (to.way ^ 1) ? 6 : 1);
      if (price >= (cost.get(way) ?? Infinity)) return;
      cost.set(way, price);
      first.set(way, by);
      heap.push(way, price);
    };
    for (const t of roads.exits(from.way)) reach(t, 0, t);
    for (let n = 0; heap.size && n < CHASE.search; n++) {
      const { value: way, at } = heap.pop();
      if (at > cost.get(way)!) continue;
      if (way === to.way) return first.get(way)!;
      for (const t of roads.exits(way)) reach(t, at, first.get(way)!);
    }
    return null;
  };
  /** Points it will pass in the next seconds, RUSH_STEP metres apart, flat [x,z,…], so that others can wait for it. One who stands keeps nobody waiting, or both would wait for ever. */
  const wayOf = (c: Driver): number[] => {
    if (c.v < 0.5) return [];
    const points: number[] = [];
    for (let d = 0; d <= Math.max(12, c.v * CHASE.warn); d += RUSH_STEP) { const p = ahead(c, d); if (!p) break; points.push(p.x, p.z); }
    return points;
  };
  return { create, drive, routeTo, wayOf };
};
export type Chase = ReturnType<typeof createChase>;
