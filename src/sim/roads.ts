import type { RoadClass, RoadGraph, World } from '../contracts/index.ts';
import { bottomAt, createDeckFinder, createPrismFinder, overlap, topAt, type Prism } from './buildings.ts';
import { clamp, wrapAngle } from './math.ts';
import { ROAD } from './tuning.ts';

/** A line to move along. */
export interface Path {
  x: Float64Array;
  z: Float64Array;
  /** Bridge surface per point, or null where the path lies on the ground. */
  y: Float64Array | null;
  /** Metres from the start, per point. */
  at: Float64Array;
  length: number;
}
/** A place on a path. `ux,uz` is the unit direction; `deck` is −Infinity on the ground. */
export interface Spot { x: number; z: number; ux: number; uz: number; deck: number }

/** One lane in one direction, cut back from the junctions at both ends. */
export interface Lane {
  id: number;
  way: number;
  path: Path;
  /** m/s, allowing for bends. */
  limit: number;
  /** Metres along at which the middle of a car waits for the junction. */
  stop: number;
  /** Metres along at which a car has left the junction behind it. */
  clear: number;
}
/** A way from one lane to another through a junction. `junction` is a number shared by all turns that may be in each other's way. */
export interface Turn { from: number; lane: Lane; path: Path; limit: number; junction: number; angle: number; right: boolean }
/** Where something may appear: an edge and how far along it, 0…1. */
export interface RoadSpot { edge: number; share: number; x: number; z: number }

/** Roads run in two directions: way = 2 × edge, plus 1 for b → a. Lanes are way × 2 + 0 (right) or 1 (left). */
export interface Roads {
  lane(id: number): Lane;
  /** Where a car may go from the end of a lane. Never empty for an open lane. */
  turns(id: number): readonly Turn[];
  /**
   * False for lanes cars must not take: paths, against one-way streets, lanes with a building in the way,
   * and those that lead only to such lanes or to a dead end.
   */
  open(id: number): boolean;
  /** Lanes with something solid in the way; the rest of the closed ones lead nowhere. */
  blocked: ReadonlySet<number>;
  /** Left lanes closed because the street's other direction is mapped on top of them. */
  crowded: ReadonlySet<number>;
  /** The middle of a road in one direction, for cars that drive between the lanes. Its `limit` is for the bends only. Null where nothing fits through or no way leads on. */
  middle(way: number): Lane | null;
  /** Where such a car can go from the end of that road; the `lane.way` of each is the next road. */
  exits(way: number): readonly Turn[];
  lanes(way: number): number;
  classOf(way: number): RoadClass;
  /** Height of the ground or of the path's own bridge. */
  heightAt(p: Spot): number;
  /** How far another bridge surface covers the path here, where two roads join or overlap at almost the same height. */
  cover(path: Path, s: number): number;
  /** The road spots in the 100 m cell around a point. */
  spots(x: number, z: number): readonly RoadSpot[];
  /** Busy-weighted metres and plain street metres of road within r. */
  measure(x: number, z: number, r: number): { busy: number; street: number };
}

const CELL = 100;
const key = (i: number, j: number) => (j + 5000) * 10000 + i + 5000;

export const makePath = (points: readonly { x: number; z: number; y: number }[], raised: boolean): Path => {
  const n = points.length;
  const path: Path = { x: new Float64Array(n), z: new Float64Array(n), y: raised ? new Float64Array(n) : null, at: new Float64Array(n), length: 0 };
  points.forEach((p, i) => {
    path.x[i] = p.x;
    path.z[i] = p.z;
    if (path.y) path.y[i] = p.y;
    if (i) path.length += Math.hypot(p.x - path.x[i - 1]!, p.z - path.z[i - 1]!);
    path.at[i] = path.length;
  });
  return path;
};

export const along = (p: Path, s: number): Spot => {
  let i = 1;
  while (i < p.at.length - 1 && p.at[i]! < s) i++;
  const x0 = p.x[i - 1]!, z0 = p.z[i - 1]!, dx = p.x[i]! - x0, dz = p.z[i]! - z0;
  const l = p.at[i]! - p.at[i - 1]!;
  const t = l > 0 ? clamp((s - p.at[i - 1]!) / l, 0, 1) : 0;
  return {
    x: x0 + dx * t, z: z0 + dz * t, ux: l > 0 ? dx / l : 0, uz: l > 0 ? dz / l : -1,
    deck: p.y ? p.y[i - 1]! + (p.y[i]! - p.y[i - 1]!) * t : -Infinity,
  };
};
export const headingOf = (ux: number, uz: number) => wrapAngle(Math.atan2(ux, -uz));
/** Radians between two directions, 0…π. */
export const angleBetween = (a: { ux: number; uz: number }, b: { ux: number; uz: number }) =>
  Math.abs(Math.atan2(a.ux * b.uz - a.uz * b.ux, a.ux * b.ux + a.uz * b.uz));
export const cornerSpeed = (angle: number, length: number) => Math.max(ROAD.crawl, Math.sqrt((ROAD.cornering * length) / Math.max(angle, 1e-3)));

/** The line `offset` metres to the right of an edge, driven in one direction, without its first and last metres. */
export const besideRoad = (edge: RoadGraph['edges'][number], back: boolean, offset: number, cutStart: number, cutEnd: number): Path => {
  const raw: { x: number; z: number; y: number }[] = [];
  for (let i = 0; i < edge.pts.length; i += 2) {
    const p = { x: edge.pts[i]!, z: edge.pts[i + 1]!, y: edge.deck ? edge.deck[i / 2]! : 0 };
    const q = raw.at(-1);
    if (!q || Math.hypot(p.x - q.x, p.z - q.z) > 0.05) raw.push(p);
  }
  if (raw.length < 2) raw.push({ ...raw[0]!, x: raw[0]!.x + 0.1 });
  if (back) raw.reverse();
  const middle = makePath(raw, !!edge.deck);
  const total = middle.length;
  const from = Math.min(cutStart, total * 0.35), to = total - Math.min(cutEnd, total * 0.35);
  const cut = [along(middle, from), ...raw.map((p, i) => ({ ...p, deck: p.y, at: middle.at[i]! })).filter((p) => p.at > from + 0.05 && p.at < to - 0.05), along(middle, to)];
  const out: { x: number; z: number; y: number }[] = [];
  for (let i = 0; i < cut.length; i++) {
    const p = cut[i]!, a = cut[Math.max(0, i - 1)]!, b = cut[Math.min(cut.length - 1, i + 1)]!;
    const la = Math.hypot(p.x - a.x, p.z - a.z) || 1, lb = Math.hypot(b.x - p.x, b.z - p.z) || 1;
    let ax = (p.x - a.x) / la, az = (p.z - a.z) / la, bx = (b.x - p.x) / lb, bz = (b.z - p.z) / lb;
    if (i === 0) { ax = bx; az = bz; }
    if (i === cut.length - 1) { bx = ax; bz = az; }
    // Bends are mitred, up to a point.
    const mx = ax + bx, mz = az + bz, m = Math.hypot(mx, mz) || 1;
    const stretch = Math.min(1.5, 1 / Math.max(0.1, (mx * ax + mz * az) / m));
    const q = { x: p.x - (mz / m) * offset * stretch, z: p.z + (mx / m) * offset * stretch, y: p.deck };
    // On the inside of a tight bend the offset line would fold back on itself.
    const last = out.at(-1);
    if (last && i < cut.length - 1 && (q.x - last.x) * ax + (q.z - last.z) * az <= 0.05) continue;
    out.push(q);
  }
  return makePath(out, !!edge.deck);
};

/** A smooth curve from the end of one path to the start of another. */
export const curve = (a: Spot, b: Spot, ya: number, yb: number, raised: boolean): Path => {
  const d = Math.hypot(b.x - a.x, b.z - a.z);
  const turn = angleBetween(a, b);
  const k = Math.max(d * 0.38, turn > 2.5 ? 4 : 0);
  const steps = turn < 0.05 ? 3 : 10;
  return makePath(Array.from({ length: steps + 1 }, (_, i) => {
    const t = i / steps, u = 1 - t;
    const c0 = u * u * u, c1 = 3 * u * u * t, c2 = 3 * u * t * t, c3 = t * t * t;
    return {
      x: c0 * a.x + c1 * (a.x + a.ux * k) + c2 * (b.x - b.ux * k) + c3 * b.x,
      z: c0 * a.z + c1 * (a.z + a.uz * k) + c2 * (b.z - b.uz * k) + c3 * b.z,
      y: ya + (yb - ya) * t,
    };
  }), raised);
};

/** Speed at which the tightest bend of a path is still comfortable. Averaged over a few metres, as map data is jagged. */
const bendLimit = (p: Path): number => {
  let limit = Infinity;
  for (let i = 1; i < p.at.length - 1; i++) {
    const before = along(p, p.at[i]! - 8), after = along(p, p.at[i]! + 8);
    limit = Math.min(limit, cornerSpeed(angleBetween(before, after), 16));
  }
  return limit;
};

const build = (world: World): Roads => {
  const { edges, nodes } = world.graph;
  /** Buildings close to a road. Only these are worth converting. */
  const close = new Set<object>();
  const findParts = createPrismFinder(world, ({ b }) => close.has(b)), findDecks = createDeckFinder(world);
  const count = nodes.length / 2;
  const lengths = edges.map(({ pts }) => {
    let l = 0;
    for (let i = 2; i < pts.length; i += 2) l += Math.hypot(pts[i]! - pts[i - 2]!, pts[i + 1]! - pts[i - 1]!);
    return l;
  });
  const edgeOf = (way: number) => edges[way >> 1]!;
  const start = (way: number) => (way % 2 ? edgeOf(way).b : edgeOf(way).a);
  const end = (way: number) => start(way ^ 1);
  const tiny = (way: number) => lengths[way >> 1]! < ROAD.tiny;
  const laneCount = (way: number) => (edgeOf(way).oneWay && edgeOf(way).cls !== 'lane' ? 2 : 1);

  // Nodes: the roads leaving them, and which nodes tiny pieces join into one junction.
  const leaving: number[][] = Array.from({ length: count }, () => []);
  const touching: number[][] = Array.from({ length: count }, () => []);
  const widest = new Float64Array(count);
  const junctionOf = Int32Array.from({ length: count }, (_, n) => n);
  const root = (n: number): number => { while (junctionOf[n] !== n) n = junctionOf[n]!; return n; };
  edges.forEach((e, i) => {
    if (e.cls === 'path') return;
    for (const n of [e.a, e.b]) widest[n] = Math.max(widest[n]!, ROAD.width[e.cls]);
    touching[e.a]!.push(i * 2);
    touching[e.b]!.push(i * 2 + 1);
    leaving[e.a]!.push(i * 2);
    if (!e.oneWay) leaving[e.b]!.push(i * 2 + 1);
    if (tiny(i * 2)) junctionOf[root(e.a)] = root(e.b);
  });

  /** Direction of a way a few metres after its start; the first metres of a map line are often crooked. */
  const setOff = (way: number) => {
    const { pts } = edgeOf(way), n = pts.length / 2, reach = Math.min(8, lengths[way >> 1]!);
    const at = (i: number) => (way % 2 ? n - 1 - i : i) * 2;
    const x0 = pts[at(0)]!, z0 = pts[at(0) + 1]!;
    let i = 1, x = x0, z = z0;
    for (; i < n; i++) { x = pts[at(i)]!; z = pts[at(i) + 1]!; if (Math.hypot(x - x0, z - z0) >= reach) break; }
    const l = Math.hypot(x - x0, z - z0) || 1;
    return { ux: (x - x0) / l, uz: (z - z0) / l };
  };
  const setback = new Float64Array(count);
  for (let n = 0; n < count; n++) {
    const t = touching[n]!;
    if (t.length > 2) { setback[n] = widest[n]! / 2 + ROAD.setback; continue; }
    setback[n] = ROAD.setbackPlain;
    if (t.length < 2) continue;
    // Where a road bends, the curve needs room on the inside lane.
    const bend = Math.PI - angleBetween(setOff(t[0]!), setOff(t[1]!));
    const inside = Math.max(ROAD.laneOffset[edgeOf(t[0]!).cls], ROAD.laneOffset[edgeOf(t[1]!).cls]);
    setback[n] = clamp((inside + ROAD.tightest) * Math.tan(Math.min(bend, 2.4) / 2), ROAD.setbackPlain, 10);
  }

  // Lanes, built when first needed. One that would scrape a wall is squeezed towards the middle of its street if that helps.
  const known = new Map<number, Lane>();
  const squeezed = new Map<number, number>();
  const makeLane = (id: number, squeeze: number): Lane => {
    const way = id >> 1, e = edgeOf(way), side = ROAD.laneOffset[e.cls] * squeeze;
    const offset = e.oneWay ? (laneCount(way) === 1 ? 0 : id % 2 ? -side : side) : side;
    const path = besideRoad(e, way % 2 === 1, offset, setback[start(way)]!, setback[end(way)]!);
    // The front bumper stops at the end of the lane.
    const stop = Math.max(path.length - 2.3, path.length / 2);
    return { id, way, path, limit: Math.min(e.speed, bendLimit(path)), stop, clear: Math.min(2.5, stop * 0.8) };
  };
  const laneOf = (id: number): Lane => {
    let lane = known.get(id);
    if (!lane) known.set(id, lane = makeLane(id, squeezed.get(id) ?? 1));
    return lane;
  };

  const heightAt = (p: Spot) => Math.max(world.heightAt(p.x, p.z), p.deck);
  /** Is there a wall, a pier or the side of a bridge where a car would be? Skywalks and bridges overhead are not. */
  const hits = (path: Path, solid: readonly Prism[]): boolean => {
    for (let s = 0; ; s = Math.min(path.length, s + 1.5)) {
      const p = along(path, s), y = heightAt(p);
      for (const b of solid) {
        const top = topAt(b, p.x, p.z), low = bottomAt(b, p.x, p.z);
        if (low < y + ROAD.headroom && top > y + (b.deck ? ROAD.cover : ROAD.kerb) && overlap(b, p.x, p.z, ROAD.bodyHalf)) return true;
      }
      if (s >= path.length) return false;
    }
  };

  /** Solid things whose box comes near these points: first by building, which is quick, and only then exactly. */
  const boxes = new Map<object, readonly [number, number, number, number]>();
  const solidNear = (pts: readonly number[], room: number): Prism[] => {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = 0; i < pts.length; i += 2) { x0 = Math.min(x0, pts[i]!); x1 = Math.max(x1, pts[i]!); z0 = Math.min(z0, pts[i + 1]!); z1 = Math.max(z1, pts[i + 1]!); }
    const x = (x0 + x1) / 2, z = (z0 + z1) / 2, r = Math.max(x1 - x0, z1 - z0) / 2 + room;
    const near = (a: number, b: number, c: number, d: number) => {
      if (pts.length === 2) return pts[0]! > a - room && pts[0]! < b + room && pts[1]! > c - room && pts[1]! < d + room;
      for (let i = 2; i < pts.length; i += 2) {
        if (Math.max(pts[i - 2]!, pts[i]!) > a - room && Math.min(pts[i - 2]!, pts[i]!) < b + room
          && Math.max(pts[i - 1]!, pts[i + 1]!) > c - room && Math.min(pts[i - 1]!, pts[i + 1]!) < d + room) return true;
      }
      return false;
    };
    let any = false;
    for (const placed of world.buildingsNear(x, z, r)) {
      let box = boxes.get(placed.b);
      if (!box) {
        let a = Infinity, b = -Infinity, c = Infinity, d = -Infinity;
        for (const { ring } of placed.b.parts) for (let i = 0; i < ring.length; i += 2) { a = Math.min(a, ring[i]!); b = Math.max(b, ring[i]!); c = Math.min(c, ring[i + 1]!); d = Math.max(d, ring[i + 1]!); }
        boxes.set(placed.b, box = [placed.ox + a / 10, placed.ox + b / 10, placed.oz + c / 10, placed.oz + d / 10]);
      }
      if (near(...box)) { any = true; close.add(placed.b); }
    }
    return [...(any ? findParts(x, z, r) : []), ...findDecks(x, z, r)].filter((p) => near(p.minX, p.maxX, p.minZ, p.maxZ));
  };

  const shut = new Uint8Array(edges.length * 4).fill(1);
  /** What stands close to each road, if anything. */
  const beside = new Map<number, Prism[]>();
  const blocked = new Set<number>(), crowded = new Set<number>();
  edges.forEach((e, i) => {
    if (e.cls === 'path' || tiny(i * 2)) return;
    const solid = solidNear(e.pts, ROAD.laneOffset[e.cls] + 1);
    if (solid.length) beside.set(i, solid);
    for (const way of e.oneWay ? [i * 2] : [i * 2, i * 2 + 1]) for (let l = 0; l < laneCount(way); l++) {
      const id = way * 2 + l;
      shut[id] = 0;
      if (!solid.length || !hits(laneOf(id).path, solid)) continue;
      const squeeze = ROAD.squeeze.find((q) => ROAD.laneOffset[e.cls] * q >= 1 && !hits(makeLane(id, q).path, solid));
      if (squeeze === undefined) { shut[id] = 1; blocked.add(id); }
      else { squeezed.set(id, squeeze); known.set(id, makeLane(id, squeeze)); }
    }
  });

  // Where the two directions of a street are mapped close together, their left lanes would drive into each other.
  const points = new Map<number, { id: number; x: number; z: number; ux: number; uz: number }[]>();
  const square = (x: number, z: number) => key(Math.floor(x / 5), Math.floor(z / 5));
  const oneWays = edges.flatMap((e, i) => (e.oneWay && laneCount(i * 2) === 2 && !tiny(i * 2) ? [i * 4, i * 4 + 1] : [])).filter((id) => !shut[id]);
  for (const id of oneWays) {
    const { path } = laneOf(id);
    for (let s = 2; s < path.length; s += 4) {
      const p = along(path, s), k = square(p.x, p.z), list = points.get(k), point = { id, x: p.x, z: p.z, ux: p.ux, uz: p.uz };
      if (list) list.push(point);
      else points.set(k, [point]);
    }
  }
  const oncoming = (id: number): boolean => {
    const { path } = laneOf(id);
    for (let s = 2; s < path.length; s += 4) {
      const p = along(path, s);
      for (let j = -5; j <= 5; j += 5) for (let i = -5; i <= 5; i += 5) for (const o of points.get(square(p.x + i, p.z + j)) ?? []) {
        const side = (o.x - p.x) * -p.uz + (o.z - p.z) * p.ux, ahead = (o.x - p.x) * p.ux + (o.z - p.z) * p.uz;
        if (!shut[o.id] && o.ux * p.ux + o.uz * p.uz < -0.7 && Math.abs(side) < ROAD.meeting && Math.abs(ahead) < 3) return true;
      }
    }
    return false;
  };
  for (const id of oneWays) if (id % 2 && !shut[id - 1] && oncoming(id)) { shut[id] = 1; crowded.add(id); }

  /** The ways on from a node, passing over tiny pieces. */
  const onwards = (way: number): number[] => {
    const found: number[] = [], seen = new Set<number>(), from = setOff(way ^ 1);
    const visit = (n: number, depth: number) => {
      if (seen.has(n)) return;
      seen.add(n);
      for (const next of leaving[n]!) {
        if (next === (way ^ 1)) continue;
        if (tiny(next)) { if (depth < 4) visit(end(next), depth + 1); continue; }
        // Nobody turns right back.
        const to = setOff(next);
        if (Math.PI - angleBetween(from, to) < ROAD.sharpest && !found.includes(next)) found.push(next);
      }
    };
    visit(end(way), 0);
    return found;
  };
  const turnCache = new Map<number, Turn>();
  const turnOf = (from: number, to: number): Turn => {
    const key = from * edges.length * 4 + to;
    let turn = turnCache.get(key);
    if (!turn) turnCache.set(key, turn = bend(laneOf(from), laneOf(to)));
    return turn;
  };
  const bend = ({ id: from, path: a }: Lane, lane: Lane): Turn => {
    const here = along(a, a.length), there = along(lane.path, 0);
    const path = curve(here, there, heightAt(here), heightAt(there), a.y !== null || lane.path.y !== null);
    const angle = angleBetween(here, there);
    return {
      from, lane, path, angle, right: here.ux * there.uz - here.uz * there.ux > 0,
      limit: cornerSpeed(angle, path.length), junction: root(end(from >> 1)),
    };
  };
  // The ways from lane to lane, without those that cut through a corner of a building.
  const next: number[][] = [];
  const cornered = new Map<number, Prism[]>();
  for (let way = 0; way < edges.length * 2; way++) {
    const mine = [0, 1].map((l) => way * 2 + l).filter((id) => !shut[id]);
    if (!mine.length) continue;
    const n = end(way), ways = onwards(way);
    let solid = cornered.get(n);
    if (!solid) cornered.set(n, solid = solidNear([nodes[n * 2]!, nodes[n * 2 + 1]!], ROAD.corner));
    for (const id of mine) next[id] = ways.flatMap((w) => [w * 2, w * 2 + 1]).filter((to) => !shut[to] && !(solid.length && hits(turnOf(id, to).path, solid)));
  }
  // A lane that leads nowhere would trap cars, and so would one leading only to it.
  for (let changed = true; changed;) {
    changed = false;
    for (let id = shut.length - 1; id >= 0; id--) if (!shut[id] && next[id]!.every((to) => shut[to])) { shut[id] = 1; changed = true; }
  }

  // The same for cars that keep to the middle: worked out when first asked, and for the whole map at once.
  let middles: { lanes: (Lane | null)[]; exits: Turn[][] } | null = null;
  const inMiddle = () => {
    if (middles) return middles;
    const lanes = Array.from({ length: edges.length * 2 }, (_, way): Lane | null => {
      const e = edgeOf(way);
      if (e.cls === 'path' || e.cls === 'lane' || tiny(way) || (e.oneWay && way % 2) || shut[way * 2]) return null;
      const path = besideRoad(e, way % 2 === 1, 0, setback[start(way)]!, setback[end(way)]!), solid = beside.get(way >> 1);
      if (solid && hits(path, solid)) return null;
      return { id: way * 2, way, path, limit: bendLimit(path), stop: path.length, clear: 0 };
    });
    const exits = lanes.map((lane, way) => (!lane ? [] : onwards(way).flatMap((to) => {
      if (!lanes[to]) return [];
      const turn = bend(lane, lanes[to]), n = end(way);
      let solid = cornered.get(n);
      if (!solid) cornered.set(n, solid = solidNear([nodes[n * 2]!, nodes[n * 2 + 1]!], ROAD.corner));
      return solid.length && hits(turn.path, solid) ? [] : [turn];
    })));
    for (let changed = true; changed;) {
      changed = false;
      lanes.forEach((lane, way) => { if (lane && exits[way]!.every((t) => !lanes[t.lane.way])) { lanes[way] = null; changed = true; } });
    }
    return middles = { lanes, exits: exits.map((list, way) => (lanes[way] ? list.filter((t) => lanes[t.lane.way]) : [])) };
  };

  const cells = new Map<number, { spots: RoadSpot[]; busy: number; street: number }>();
  edges.forEach((e, edge) => {
    if (e.cls === 'path' || lengths[edge]! < ROAD.tiny) return;
    const n = Math.max(1, Math.round(lengths[edge]! / ROAD.spotEvery));
    const points = [];
    for (let i = 0; i < e.pts.length; i += 2) points.push({ x: e.pts[i]!, z: e.pts[i + 1]!, y: 0 });
    const path = makePath(points, false);
    for (let i = 0; i < n; i++) {
      const share = (i + 0.5) / n;
      const { x, z } = along(path, share * lengths[edge]!);
      const k = key(Math.floor(x / CELL), Math.floor(z / CELL));
      let cell = cells.get(k);
      if (!cell) cells.set(k, cell = { spots: [], busy: 0, street: 0 });
      cell.spots.push({ edge, share, x, z });
      cell.busy += (lengths[edge]! / n) * ROAD.busy[e.cls];
      if (e.cls === 'major' || e.cls === 'minor') cell.street += lengths[edge]! / n;
    }
  });

  /** Moves the waiting place back until a car there is out of the way of everybody else at the junction. */
  const arriving = new Map<number, number[]>();
  next.forEach((_, id) => {
    const j = root(end(id >> 1)), list = arriving.get(j);
    if (list) list.push(id);
    else arriving.set(j, [id]);
  });
  const kept = new Set<Lane>();
  /** Done before a lane is handed out, so that what a sim sees never depends on what was asked before. */
  const keepBack = (lane: Lane) => {
    if (kept.has(lane)) return;
    kept.add(lane);
    const others = arriving.get(root(end(lane.way)))!.filter((id) => id !== lane.id && !shut[id])
      .flatMap((id) => next[id]!.filter((to) => !shut[to]).map((to) => turnOf(id, to)));
    // Their curves, and the first metres of the lanes these lead into.
    const busy = others.flatMap(({ path, lane: to }) => [...Array.from(path.x, (x, i) => ({ x, z: path.z[i]! })), ...[2, 4, 6, 8].filter((s) => s < to.path.length).map((s) => along(to.path, s))]);
    for (let stop = lane.stop; stop > Math.max(3, lane.stop - ROAD.furthestBack); stop -= 1) {
      const free = [-2, 0, 2].every((d) => {
        const { x, z } = along(lane.path, stop + d);
        return busy.every((p) => Math.hypot(p.x - x, p.z - z) > ROAD.waiting);
      });
      if (free) { lane.stop = stop; lane.clear = Math.min(2.5, stop * 0.8); return; }
    }
  };

  const covers = new WeakMap<Path, Float32Array>();
  const turns: Turn[][] = [];
  return {
    lane: (id) => { const lane = laneOf(id); keepBack(lane); return lane; },
    blocked, crowded, heightAt,
    turns: (id) => {
      let list = turns[id];
      if (!list) {
        turns[id] = list = (next[id] ?? []).filter((to) => !shut[to]).map((to) => turnOf(id, to));
        for (const t of list) keepBack(t.lane);
      }
      return list;
    },
    open: (id) => !shut[id],
    middle: (way) => inMiddle().lanes[way]!,
    exits: (way) => inMiddle().exits[way]!,
    lanes: laneCount,
    classOf: (way) => edgeOf(way).cls,
    cover: (path, s) => {
      let cover = covers.get(path);
      if (!cover) {
        cover = Float32Array.from({ length: Math.ceil(path.length) + 1 }, (_, i) => {
          const p = along(path, i), y = heightAt(p);
          let top = y;
          for (const d of findDecks(p.x, p.z, 1)) {
            const at = topAt(d, p.x, p.z);
            if (at > top && at <= y + ROAD.cover && overlap(d, p.x, p.z, ROAD.bodyHalf)) top = at;
          }
          return top - y;
        });
        covers.set(path, cover);
      }
      return cover[clamp(Math.round(s), 0, cover.length - 1)]!;
    },
    spots: (x, z) => cells.get(key(Math.floor(x / CELL), Math.floor(z / CELL)))?.spots ?? [],
    measure: (x, z, r) => {
      let busy = 0, street = 0;
      for (let j = Math.floor((z - r) / CELL); j <= Math.floor((z + r) / CELL); j++) {
        for (let i = Math.floor((x - r) / CELL); i <= Math.floor((x + r) / CELL); i++) {
          if (Math.hypot((i + 0.5) * CELL - x, (j + 0.5) * CELL - z) > r) continue;
          const c = cells.get(key(i, j));
          if (c) { busy += c.busy; street += c.street; }
        }
      }
      return { busy, street };
    },
  };
};

/** Indexing a big map takes a moment, so every sim on the same map shares it. Nothing in it changes during play. */
const indexed = new WeakMap<RoadGraph, Roads>();
export const roadsOf = (world: World): Roads => {
  let roads = indexed.get(world.graph);
  if (!roads) indexed.set(world.graph, roads = build(world));
  return roads;
};
