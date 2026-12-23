import { createRng, type Vec3, type World } from '../contracts/index.ts';
import { carsTouch, type Street } from './chase.ts';
import { clamp, wrapAngle } from './math.ts';
import type { Jam } from './missions/call.ts';
import { along, headingOf, roadsOf, type Lane, type Path, type Spot, type Turn } from './roads.ts';
import { createSlots } from './slots.ts';
import { DT, JAM, MAGPIE, ROAD, TRAFFIC } from './tuning.ts';

/** Something cars stop for. `y` is its lowest point; `low` is how far above the road it still matters. */
export interface Obstacle extends Vec3 { r: number; low: number }
export const RUSH_STEP = 3;
/** Somebody in a hurry: where, how fast, and the points passed next, RUSH_STEP metres apart. Others wait at junctions until they are through. */
export interface Rusher { x: number; y: number; z: number; heading: number; v: number; way: readonly number[] }
/** Where the player is, how fast they fly, and whether they have just been moved: then nobody sees cars appear. */
export interface Viewer { pos: Vec3; vel: Vec3; jumped: boolean }

interface Car {
  slot: number;
  lane: Lane;
  /** Metres along the lane. Negative while still on the curve that leads into it. */
  s: number;
  v: number;
  /** Share of the speed limit this driver keeps. */
  keen: number;
  /** Where it is. It steers along its path like a real car, so it may be a little beside it. */
  x: number;
  y: number;
  z: number;
  heading: number;
  /** Metres it has pulled over to the kerb. */
  aside: number;
  /** Metres it is raised onto a bridge that overlaps its own road. */
  lift: number;
  /** The curve it came through, while s < 0. */
  via: Turn | null;
  next: Turn | null;
  /** The turn it has been let into, until the junction is clear behind it. */
  holding: Turn | null;
  /** Seconds it has waited for the junction ahead. */
  wait: number;
  sinceTry: number;
  /** Seconds it has stood still, and seconds left of squeezing past others after standing too long. */
  still: number;
  pushy: number;
  /** Seconds it has stood although it was let into the junction, however often it gave that up and was let in again. */
  denied: number;
  /** The nearest car across the way when it last looked. */
  crossing: { d: number; v: number };
  /** False when there is no space beyond the junction, so others need not let it go first. */
  room: boolean;
  /** The car that left the same lane before it. */
  prior: Car | null;
  gone: boolean;
  /** The jam whose knot it stands in, and the one it has been let out of. */
  stuck: Jam | null;
  freed: Jam | null;
}

const NOBODY: readonly Car[] = [];
const SPACE = TRAFFIC.length + TRAFFIC.gap;
/** Speed from which it can still slow down to `v` within d metres. */
const slowing = (v: number, d: number) => Math.sqrt(v * v + 2 * TRAFFIC.brake * Math.max(0, d));

/** Do two ways through a junction come too close to use at the same time? */
const cross = (p: Path, q: Path): boolean => {
  const near = TRAFFIC.crossing ** 2;
  for (let i = 0; i < p.x.length; i++) for (let j = 0; j < q.x.length; j++) {
    if ((p.x[i]! - q.x[j]!) ** 2 + (p.z[i]! - q.z[j]!) ** 2 < near) return true;
  }
  return false;
};

/** Lists by number, created when first needed. */
const lists = () => {
  const all = new Map<number, Car[]>();
  return {
    of: (id: number): readonly Car[] => all.get(id) ?? [],
    add: (id: number, car: Car, before = Infinity) => {
      const list = all.get(id);
      if (list) list.splice(before, 0, car);
      else all.set(id, [car]);
    },
    drop: (id: number, car: Car) => {
      const list = all.get(id);
      const i = list?.indexOf(car) ?? -1;
      if (i >= 0) list!.splice(i, 1);
    },
  };
};

/** Cars around the player. They keep right, keep their distance and take turns at junctions. */
export const createTraffic = (world: World, seed: number) => {
  const roads = roadsOf(world);
  const rng = createRng(seed ^ 0x7ca55);
  const slots = createSlots(TRAFFIC.most);
  let cars: Car[] = [];
  /** Cars per lane, the foremost first, including those still on the curve into it. */
  const onLane = lists();
  /** Cars let into a junction, and cars waiting for it. */
  const inside = lists(), waiting = lists();
  /** The last car to leave each lane. */
  const leftLast = new Map<number, Car>();
  /** Cars by place, in squares as wide as a driver looks for others. */
  const grid = new Map<number, Car[]>();
  const cellOf = (x: number, z: number) => Math.floor(z / 40) * 10000 + Math.floor(x / 40);
  let wanted = 0, untilCount = 0, ticks = 0;
  let obstacles: readonly Obstacle[] = [];
  let rushers: readonly Rusher[] = [];
  /** Jams with the most cars they ever held and whether their cars have been put on the road. */
  let knots: { jam: Jam; most: number; filled: boolean }[] = [];

  const plan = (car: Car, avoidFull: boolean): Turn | null => {
    const turns = roads.turns(car.lane.id), two = roads.lanes(car.lane.way) === 2;
    const weights = turns.map((t) => {
      const turning = t.angle > 0.6;
      let weight = (0.1 + ROAD.busy[roads.classOf(t.lane.way)]) * (turning ? 0.5 : 1);
      const side = t.lane.id % 2;
      // From two lanes the left one turns left and the right one turns right; into two lanes likewise.
      if (two && turning && t.right === (car.lane.id % 2 === 1)) weight *= 0.05;
      if (roads.lanes(t.lane.way) === 2 && side !== (turning ? (t.right ? 0 : 1) : two ? car.lane.id % 2 : car.slot % 2)) weight *= 0.02;
      return avoidFull && !hasRoom(t.lane) ? weight * 0.01 : weight;
    });
    let pick = rng() * weights.reduce((sum, w) => sum + w, 0);
    return turns.find((_, i) => (pick -= weights[i]!) < 0) ?? turns.at(-1) ?? null;
  };

  /** Is there space to stand beyond the junction? */
  const hasRoom = (lane: Lane): boolean => {
    const list = onLane.of(lane.id), last = list.at(-1);
    return list.length * SPACE <= Math.max(0, lane.path.length - 1.8) && !(last && last.v < 1 && last.s < lane.clear + SPACE);
  };

  const stopWaiting = (car: Car) => { if (car.next) waiting.drop(car.next.junction, car); };
  const release = (car: Car) => {
    if (car.holding) inside.drop(car.holding.junction, car);
    car.holding = null;
  };
  /** Is somebody in a hurry about to cross this way? */
  const inARush = ({ path }: Turn): boolean => rushers.some(({ x, z, way }) => {
    if (Math.hypot(path.x[0]! - x, path.z[0]! - z) > 110) return false;
    for (let i = 0; i < way.length; i += 2) for (let j = 0; j < path.x.length; j += 2) if ((path.x[j]! - way[i]!) ** 2 + (path.z[j]! - way[i + 1]!) ** 2 < 12) return true;
    return false;
  });
  const mayEnter = (car: Car, turn: Turn): boolean => {
    car.room = hasRoom(turn.lane);
    if (!car.room || inARush(turn)) return false;
    for (const o of inside.of(turn.junction)) if (o !== car && o.holding!.from !== turn.from && cross(o.holding!.path, turn.path)) return false;
    for (const o of waiting.of(turn.junction)) {
      if (o.wait > TRAFFIC.patience && o.wait > car.wait && o.room && o.next && o.next.from !== turn.from && cross(o.next.path, turn.path)) return false;
    }
    return true;
  };

  const remove = (car: Car) => {
    stopWaiting(car);
    release(car);
    onLane.drop(car.lane.id, car);
    if (leftLast.get(car.via?.from ?? -1) === car) leftLast.delete(car.via!.from);
    slots.free(car.slot);
    car.gone = true;
  };

  /** Where the car will be in d metres, or null beyond the next lane. */
  const ahead = (car: Car, d: number): Spot | null => {
    const s = car.s + d, { path } = car.lane;
    if (s < 0) return along(car.via!.path, car.via!.path.length + s);
    if (s <= path.length) return along(path, s);
    if (!car.next) return null;
    const rest = s - path.length;
    if (rest <= car.next.path.length) return along(car.next.path, rest);
    const beyond = rest - car.next.path.length;
    return beyond <= car.next.lane.path.length ? along(car.next.lane.path, beyond) : null;
  };
  /** Metres to the first thing in the way, or Infinity. */
  const blockedIn = (car: Car): number => {
    let nearest = Infinity;
    for (const o of obstacles) {
      if (Math.hypot(o.x - car.x, o.z - car.z) > TRAFFIC.look + o.r) continue;
      for (let d = 0; d <= TRAFFIC.look && d < nearest; d += 2.5) {
        const p = ahead(car, d);
        if (!p) break;
        if (Math.hypot(o.x - p.x, o.z - p.z) > o.r) continue;
        const above = o.y - roads.heightAt(p);
        if (above > o.low || above < -2) continue;
        // Already beside it and leaving.
        if (d === 0 && (o.x - p.x) * p.ux + (o.z - p.z) * p.uz < 0) break;
        nearest = d;
      }
    }
    // Somebody in a hurry who comes across the way at about the same moment.
    for (const { x, y, z, heading, v, way } of rushers) {
      if (Math.hypot(x - car.x, z - car.z) > 90) continue;
      // One that is in the way right now. Out of a scrape it may drive, but not further in.
      const scraped = carsTouch(car.x, car.z, car.heading, x, z, heading, -0.1), far = Math.hypot(x - car.x, z - car.z);
      if (Math.abs(y - car.y) < 2.5) for (let d = 1; d <= 26 && d < nearest; d += 1) {
        const p = ahead(car, d);
        if (!p || (scraped && Math.hypot(x - p.x, z - p.z) > far)) break;
        if (carsTouch(p.x, p.z, headingOf(p.ux, p.uz), x, z, heading, -0.1)) { nearest = Math.max(0, d - 1) + TRAFFIC.length / 2 + 1; break; }
      }
      for (let d = 0; d <= 24 && d < nearest; d += 2) {
        const p = ahead(car, d);
        if (!p) break;
        for (let i = 2; i < way.length; i += 2) {
          const dx = way[i]! - p.x, dz = way[i + 1]! - p.z;
          if (dx * dx + dz * dz > 6 || Math.abs(d / Math.max(car.v, 3) - (i / 2) * RUSH_STEP / Math.max(v, 3)) > 1) continue;
          if (Math.abs((way[i]! - way[i - 2]!) * p.uz - (way[i + 1]! - way[i - 1]!) * p.ux) < RUSH_STEP * 0.5) continue;
          nearest = Math.max(d, TRAFFIC.length / 2 + 1.1);
          break;
        }
      }
    }
    return nearest;
  };

  /** Metres to the first car standing or driving across the way that is not on the same lane, or Infinity. */
  const crossedIn = (car: Car, stuckOnly = false): { d: number; v: number } => {
    const reach = Math.min(30, (car.v * car.v) / (2 * TRAFFIC.brake) + 7);
    const fx = Math.sin(car.heading), fz = -Math.cos(car.heading);
    let nearest = Infinity, v = 0;
    const others: Car[] = [];
    const k = cellOf(car.x, car.z), far = (reach + TRAFFIC.length) ** 2;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) for (const o of grid.get(k + j * 10000 + i) ?? NOBODY) {
      if (o === car || (stuckOnly && !o.stuck) || o.lane === car.lane) continue;
      const dx = o.x - car.x, dz = o.z - car.z;
      if (dx * dx + dz * dz < far && dx * fx + dz * fz > -TRAFFIC.length && Math.abs(o.y - car.y) <= 2.5) others.push(o);
    }
    if (!others.length) return { d: nearest, v };
    for (let d = 2; d <= reach && nearest === Infinity; d += 1.5) {
      const p = ahead(car, d);
      if (!p) break;
      for (const o of others) {
        if (!touches(p.x, p.z, o) || (d < 4 && touches(car.x, car.z, o) && !inFront(car, o))) continue;
        // When each drives towards the way of the other, the one with the lower number goes first.
        if (o.v > 1 && car.slot < o.slot && inFront(o, car) && inTheWayOf(o, car)) continue;
        nearest = d;
        v = Math.max(0, o.v * Math.cos(o.heading - headingOf(p.ux, p.uz)));
        break;
      }
    }
    return { d: nearest, v };
  };
  /** Is this point within the sides of a car, with room for another car's own half? */
  const touches = (x: number, z: number, o: Car): boolean => {
    const dx = x - o.x, dz = z - o.z, fx = Math.sin(o.heading), fz = -Math.cos(o.heading);
    const forward = dx * fx + dz * fz, side = dz * fx - dx * fz;
    return Math.abs(side) < TRAFFIC.width && Math.abs(forward) < TRAFFIC.length / 2 + 0.6;
  };
  const inFront = (car: Car, o: Car) => (o.x - car.x) * Math.sin(car.heading) - (o.z - car.z) * Math.cos(car.heading) > 0;
  const inTheWayOf = (car: Car, o: Car): boolean => {
    for (let d = 2; d <= 9; d += 1.5) { const p = ahead(car, d); if (p && touches(p.x, p.z, o)) return true; }
    return false;
  };

  /** Speed that keeps the distance to a car `d` metres ahead, middle to middle. */
  const behind = (other: Car, d: number) => {
    const free = d - SPACE;
    return Math.max(0, Math.min(slowing(other.v, free), other.v + (free - 0.8 * other.v) / 1.5));
  };

  const drive = (car: Car) => {
    const { lane } = car, list = onLane.of(lane.id), length = lane.path.length;
    const toEnd = length - car.s;
    let speed = (car.s < 0 ? Math.min(car.via!.limit, lane.limit) : lane.limit) * car.keen;
    const place = list.indexOf(car), leader = place > 0 ? list[place - 1]! : null;
    if (leader) speed = Math.min(speed, behind(leader, leader.s - car.s));
    // Cars from the same lane that turn off elsewhere still have their tail in the way.
    const mates = (other: Car | null | undefined, from: number, mine: number) => {
      if (!other || other.gone || other === car || other.s >= 0 || other.via?.from !== from) return;
      const theirs = other.via.path.length + other.s;
      if (theirs < 9 && theirs > mine) speed = Math.min(speed, behind(other, theirs - mine));
    };
    if (car.s < 0) mates(car.prior, car.via!.from, car.via!.path.length + car.s);
    else if (!leader) mates(leftLast.get(lane.id), lane.id, -toEnd);

    const blocked = blockedIn(car);
    if (blocked < Infinity) speed = Math.min(speed, slowing(0, blocked - TRAFFIC.length / 2 - 1) * (blocked > TRAFFIC.length / 2 + 1 ? 1 : 0));

    car.pushy = Math.max(car.still, car.denied) > TRAFFIC.pushAfter ? 4 : car.pushy - DT;
    // Not even then through cars that are stuck in a jam: they wait until it clears.
    if (car.pushy <= 0 || knots.length) {
      const other = car.crossing;
      if (ticks % TRAFFIC.glance === car.slot % TRAFFIC.glance) { const seen = crossedIn(car, car.pushy > 0); other.d = seen.d; other.v = seen.v; }
      if (other.d < Infinity) {
        const free = other.d - TRAFFIC.length / 2 - 1;
        speed = Math.min(speed, free > 0 ? slowing(other.v, free) : other.v * 0.8);
      }
    }

    if (car.s >= lane.clear && car.holding && car.holding !== car.next) release(car);
    const toStop = lane.stop - car.s;
    const { next } = car;
    if (next) {
      // Do not keep others waiting for a turn that cannot be driven now.
      if (car.holding === next && car.still > 2) release(car);
      const close = toStop < (car.v * car.v) / (2 * TRAFFIC.brake) + 12;
      if (car.holding === null && close && car.s >= lane.clear && (!leader || leader.holding === leader.next)
        && blocked > toEnd + next.path.length + SPACE && mayEnter(car, next)) {
        stopWaiting(car);
        car.holding = next;
        car.wait = car.sinceTry = car.still = 0;
        inside.add(next.junction, car);
      }
      if (car.holding === next) {
        speed = Math.min(speed, slowing(next.limit * car.keen, toEnd));
        const last = onLane.of(next.lane.id).at(-1);
        if (last && last !== car) speed = Math.min(speed, behind(last, toEnd + next.path.length + last.s));
      }
    }
    if (!next || car.holding !== next) {
      speed = Math.min(speed, toStop > 0 ? slowing(0, toStop) : 0);
      if (next && !leader && toStop < 1) {
        if (car.wait === 0) waiting.add(next.junction, car);
        car.wait += DT;
        car.sinceTry += DT;
        if (car.sinceTry > TRAFFIC.reroute) {
          stopWaiting(car);
          car.next = plan(car, true);
          car.sinceTry = 0;
          if (car.next) waiting.add(car.next.junction, car);
        }
      }
    }

    if (car.stuck) speed = 0;
    car.v = Math.max(0, car.v + clamp(speed - car.v, -TRAFFIC.brakeHard * DT, TRAFFIC.accel * DT));
    car.still = car.v < 0.1 ? car.still + DT : 0;
    car.denied = car.v > 0.5 || car.stuck ? 0 : car.v < 0.1 && next && car.holding === next ? car.denied + DT : car.denied;
    const moved = car.v * DT;
    car.crossing.d -= moved;
    const near = moved > 0 ? rushers.filter((r) => Math.abs(r.x - car.x) < 8 && Math.abs(r.z - car.z) < 8 && Math.abs(r.y - car.y) < 2.5) : [];
    const { x, z, heading, s, y, lift } = car;
    steer(car, moved);
    // Whatever else goes wrong, never into or further into somebody in a hurry.
    if (near.some((r) => carsTouch(car.x, car.z, car.heading, r.x, r.z, r.heading)
      && (!carsTouch(x, z, heading, r.x, r.z, r.heading) || Math.hypot(r.x - car.x, r.z - car.z) < Math.hypot(r.x - x, r.z - z)))) Object.assign(car, { x, z, heading, s, y, lift, v: 0 });
    if (car.s >= length) {
      if (next && car.holding === next) {
        onLane.drop(lane.id, car);
        const before = leftLast.get(lane.id);
        car.prior = before && !before.gone ? before : null;
        if (car.prior) car.prior.prior = null;
        leftLast.set(lane.id, car);
        car.s += -length - next.path.length;
        car.lane = next.lane;
        car.via = next;
        onLane.add(car.lane.id, car);
        car.next = plan(car, false);
      } else {
        car.s = length;
        car.v = 0;
      }
    }
  };

  /** Moves the way the nose points and turns the nose towards the path a little ahead, so it never slides or reverses. */
  const steer = (car: Car, moved: number) => {
    if (moved > 0) {
      const aim = ahead(car, TRAFFIC.aim + car.v * TRAFFIC.aimTime) ?? ahead(car, car.lane.path.length - car.s)!;
      // Over to the kerb for somebody in a hurry.
      const aside = car.s > 0 && rushers.some((r) => Math.hypot(r.x - car.x, r.z - car.z) < TRAFFIC.asideNear) ? TRAFFIC.aside : 0;
      car.aside += clamp(aside - car.aside, -0.15 * moved, 0.15 * moved);
      const dx = aim.x - aim.uz * car.aside - car.x, dz = aim.z + aim.ux * car.aside - car.z, far = Math.hypot(dx, dz);
      const off = Math.atan2(Math.sin(headingOf(dx, dz) - car.heading), Math.cos(headingOf(dx, dz) - car.heading));
      const bend = Math.abs(off) > Math.PI / 2 ? Math.sign(off) * Infinity : (2 * Math.sin(off)) / Math.max(far, 1);
      car.heading = wrapAngle(car.heading + clamp(bend, -1 / TRAFFIC.circle, 1 / TRAFFIC.circle) * moved);
      car.x += Math.sin(car.heading) * moved;
      car.z -= Math.cos(car.heading) * moved;
      // The distance along the path follows the car, slower on the outside of a bend and faster on the inside.
      const p = ahead(car, moved)!;
      const lag = (car.x - p.x) * p.ux + (car.z - p.z) * p.uz;
      car.s += moved + clamp(lag, -0.6 * moved, 0.6 * moved);
    }
    const path = car.s < 0 ? car.via!.path : car.lane.path, s = car.s < 0 ? path.length + car.s : car.s;
    const cover = Math.max(roads.cover(path, s - 2), roads.cover(path, s), roads.cover(path, s + 2), roads.cover(path, s + 4));
    car.lift += clamp(cover - car.lift, -TRAFFIC.climb * moved, TRAFFIC.climb * moved);
    car.y = Math.max(world.heightAt(car.x, car.z), along(path, s).deck) + car.lift;
  };

  /** Puts a car on a lane if there is space, both for it and in the snapshot. */
  const place = (lane: Lane, s: number, keen: number, v: number): Car | null => {
    const at = along(lane.path, s), list = onLane.of(lane.id);
    if (cars.some((o) => !o.gone && Math.hypot(o.x - at.x, o.z - at.z) < SPACE) || rushers.some((o) => Math.hypot(o.x - at.x, o.z - at.z) < SPACE * 2)) return null;
    const slot = slots.take(at.x, at.z);
    if (slot < 0) return null;
    const car: Car = {
      slot, lane, s, v, keen, x: at.x, y: 0, z: at.z,
      heading: headingOf(at.ux, at.uz), aside: 0, lift: roads.cover(lane.path, s), pushy: 0, crossing: { d: Infinity, v: 0 },
      via: null, next: null, holding: null, wait: 0, sinceTry: 0, still: 0, denied: 0, room: true, prior: null, gone: false, stuck: null, freed: null,
    };
    car.y = roads.heightAt(at) + car.lift;
    car.next = plan(car, false);
    const before = list.findIndex((o) => o.s < s);
    onLane.add(lane.id, car, before < 0 ? Infinity : before);
    cars.push(car);
    return car;
  };

  /** Fills the lanes at a jam with standing cars, while it is still far enough away for nobody to see them appear. */
  const queueUp = (jam: Jam, { pos, jumped }: Viewer) => {
    const seen = (x: number, z: number) => !jumped && Math.hypot(x - pos.x, z - pos.z) < TRAFFIC.appearNear;
    const ids = new Set(roads.spots(jam.x, jam.z).filter((p) => Math.hypot(p.x - jam.x, p.z - jam.z) < jam.r).flatMap((p) => [0, 1, 2, 3].map((l) => p.edge * 4 + l)));
    for (const id of ids) {
      if (!roads.open(id)) continue;
      const lane = roads.lane(id);
      let s = 0, nearest = Infinity;
      for (let d = 0; d <= lane.path.length; d += 2) {
        const p = along(lane.path, d), away = Math.hypot(p.x - jam.x, p.z - jam.z);
        if (away < nearest) { nearest = away; s = d; }
      }
      if (nearest > jam.r) continue;
      s = Math.min(s + SPACE / 2, lane.stop);
      for (let k = 0; k < JAM.queue && s > lane.clear; k++, s -= SPACE + rng() * 2) {
        const p = along(lane.path, s);
        if (seen(p.x, p.z)) continue;
        // On a full map the furthest cars make room.
        if (cars.length >= TRAFFIC.most) {
          const spare = cars.reduce((a, b) => (Math.hypot(a.x - pos.x, a.z - pos.z) >= Math.hypot(b.x - pos.x, b.z - pos.z) ? a : b));
          if (seen(spare.x, spare.z) || spare.stuck) return;
          remove(spare);
          cars = cars.filter((c) => c !== spare);
        }
        place(lane, s, TRAFFIC.slowest + rng() * (TRAFFIC.fastest - TRAFFIC.slowest), 0);
      }
    }
  };

  /** Drivers who reach the knot of a jam give up; as its hold weakens the foremost drive on. */
  const holdUp = (jams: readonly Jam[], viewer: Viewer) => {
    knots = knots.filter(({ jam }) => jams.includes(jam));
    for (const jam of jams) if (!knots.some((k) => k.jam === jam)) knots.push({ jam, most: 0, filled: false });
    for (const car of cars) if (car.stuck && !jams.includes(car.stuck)) { car.stuck = null; car.still = 0; }
    for (const knot of knots) {
      const { jam } = knot, away = Math.hypot(jam.x - viewer.pos.x, jam.z - viewer.pos.z);
      if (away > TRAFFIC.vanish) knot.filled = false;
      else if (!knot.filled && (viewer.jumped || away < TRAFFIC.appearFar)) { knot.filled = true; queueUp(jam, viewer); }
      const held: Car[] = [];
      for (const car of cars) {
        if (!car.stuck && car.freed !== jam && Math.hypot(car.x - jam.x, car.z - jam.z) < jam.r && Math.abs(car.y - jam.y) < 4) car.stuck = jam;
        if (car.stuck === jam) held.push(car);
      }
      if (jam.hold >= 1) { knot.most = held.length; continue; }
      knot.most = Math.max(knot.most, held.length);
      while (held.length > Math.ceil(knot.most * jam.hold)) {
        // One with nobody stuck in front of it on its lane.
        const i = Math.max(0, held.findIndex((c) => { const list = onLane.of(c.lane.id); return !list.slice(0, list.indexOf(c)).some((o) => o.stuck); }));
        const [car] = held.splice(i, 1);
        car!.stuck = null;
        car!.freed = jam;
        car!.still = 0;
      }
    }
  };

  const spawn = ({ pos, vel }: Viewer, near: number) => {
    const speed = Math.hypot(vel.x, vel.z);
    const angle = rng() < (TRAFFIC.ahead * speed) / MAGPIE.topSpeed
      ? Math.atan2(vel.z, vel.x) + (rng() + rng() - 1) * 1.4 : rng() * 2 * Math.PI;
    const r = Math.sqrt(near ** 2 + rng() * (TRAFFIC.appearFar ** 2 - near ** 2));
    const spots = roads.spots(pos.x + Math.cos(angle) * r, pos.z + Math.sin(angle) * r);
    const spot = spots[Math.floor(rng() * spots.length)];
    if (!spot) return;
    const way = spot.edge * 2 + (rng() < 0.5 ? 1 : 0);
    // Cells with few roads get fewer cars, and quiet roads fewer than busy ones.
    if (rng() > (ROAD.busy[roads.classOf(way)] * spots.length) / 20) return;
    const id = way * 2 + Math.floor(rng() * roads.lanes(way));
    if (!roads.open(id)) return;
    const lane = roads.lane(id);
    const s = clamp((way % 2 ? 1 - spot.share : spot.share) * lane.path.length, lane.clear, lane.stop);
    if (onLane.of(lane.id).some((o) => Math.abs(o.s - s) < SPACE * 1.5)) return;
    const at = along(lane.path, s);
    const away = Math.hypot(at.x - pos.x, at.z - pos.z);
    if (away < near || away > TRAFFIC.vanish - 10) return;
    const keen = TRAFFIC.slowest + rng() * (TRAFFIC.fastest - TRAFFIC.slowest);
    place(lane, s, keen, Math.min(lane.limit * keen, slowing(0, lane.stop - s)));
  };

  const step = (viewer: Viewer, blocks: readonly Obstacle[], jams: readonly Jam[] = [], rush: readonly Rusher[] = []): Float32Array => {
    obstacles = blocks;
    rushers = rush;
    const { pos, jumped } = viewer;
    ticks++;
    grid.clear();
    for (const car of cars) {
      const k = cellOf(car.x, car.z), cell = grid.get(k);
      if (cell) cell.push(car);
      else grid.set(k, [car]);
    }
    if (jams.length || knots.length) holdUp(jams, viewer);
    for (const car of cars) drive(car);
    for (const car of cars) {
      const away = Math.hypot(car.x - pos.x, car.z - pos.z);
      if (away > TRAFFIC.vanish || (away > TRAFFIC.appearNear && !car.stuck && car.still > TRAFFIC.giveUp)) remove(car);
    }
    cars = cars.filter((c) => !c.gone);
    untilCount -= DT;
    if (jumped || untilCount <= 0) {
      untilCount = 1;
      wanted = Math.min(TRAFFIC.most, Math.floor(roads.measure(pos.x, pos.z, TRAFFIC.appearFar).busy * TRAFFIC.density));
    }
    const tries = jumped ? wanted * 40 : TRAFFIC.tries;
    for (let i = 0; i < tries && cars.length < wanted; i++) spawn(viewer, jumped ? 0 : TRAFFIC.appearNear);
    for (const { slot, x, y, z, heading } of cars) slots.put(slot, x, y, z, heading);
    return slots.flush();
  };
  /** Cars that have stood for a few seconds near a point. */
  const waitingNear = (x: number, z: number, r: number) => cars.reduce((n, c) => (c.still > 3 && Math.hypot(c.x - x, c.z - z) < r ? n + 1 : n), 0);
  /** For drivers in a hurry, who have to foresee what the others do. */
  const street: Street = {
    get cars() { return cars; },
    later: (seen, t) => { const car = seen as Car, p = car.v > 0.1 ? ahead(car, car.v * t) : null; return p ? { x: p.x - p.uz * car.aside, z: p.z + p.ux * car.aside, heading: headingOf(p.ux, p.uz) } : car; },
  };
  return { step, waitingNear, street };
};
