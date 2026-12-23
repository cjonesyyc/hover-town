// The centreline data has no bridge flag and no heights, so both are derived here: where a road is over
// water or over another road, the City's bridge outlines, and the ground on either side.
import { WORLD_BOUNDS } from '../src/contracts/coords.ts';
import { inRing, orientedBox, ringDistance, type Polygon } from './lib/geo.ts';
import { Grid } from './lib/spatial.ts';
import { wktPolygons, type BridgeRow } from './sources.ts';
import { footbridges, type Footbridges } from './footbridges.ts';
import { keyOf, WIDTH, type Line, type Network, type Piece, type Point } from './network.ts';

/** Metres from a lower road or water to the deck above it. */
const OVER_ROAD = 6;
const OVER_WATER = 2.5;
/** The same for a road: its slab is 1 m thick and the helicopter needs 3.3 m to pass under. */
const FLY_UNDER = 4.6;
/** Steepest ramp added where the ground alone would leave too little room. */
const GRADE = 0.08;
const MAX_GRADE = 0.12;
/** How far a deck may follow ground that keeps rising away from a crossing (an abutment). */
const ABUTMENT = 60;

export type Why = 'City bridge outline' | 'PedestrianBridge class' | 'over water' | 'over a road';

export interface Terrain {
  heightAt(x: number, z: number): number;
  /** Water surface height if the point is in water. */
  water(x: number, z: number): number | undefined;
}

/** `carries` and `crosses` are road (or rail) names from the record's "carried/crossed" location. */
interface Bridge { ring: number[]; box: ReturnType<typeof orientedBox>; carries: string[]; crosses: string }

export const roadName = (text: string) => text.toUpperCase().replace(/\(.*?\)/g, '').replace(/[.]/g, '')
  .replace(/\bAVE\b/g, 'AV').replace(/\bCENTER\b/g, 'CENTRE').replace(/\b(NW|NE|SW|SE|EB|WB|NB|SB)\b/g, '').replace(/\s+/g, ' ').trim();

const RAIL = /^(CPR|CNR|LRT|SE BRT|NB LRT|SB LRT|\+15)/;

export const readBridges = (rows: readonly BridgeRow[]): Bridge[] => rows.flatMap((row) =>
  wktPolygons(row.multipolygon ?? '').map((p: Polygon) => {
    const [carried = '', crossed = ''] = (row.location ?? '').split('/');
    return { ring: p.outer, box: orientedBox(p.outer), carries: carried.split(' - ').map(roadName), crosses: roadName(crossed) };
  }));

/**
 * Interchanges where the City's records are not enough to tell the levels apart, set by hand. Roads that run
 * in the `along` direction within `radius` of the spot stay on the ground; whatever crosses them goes over.
 */
const ON_THE_GROUND: { x: number; z: number; radius: number; along: Point; why: string }[] = [
  { x: -3360, z: 160, radius: 95, along: [0.86, -0.5], why: 'Bow Trail under Crowchild: the City names bridges both ways '
    + 'here, so Bow Trail lanes and Crowchild lanes climbed on each other to one height. Crowchild and the ramp beside it go over' },
  { x: -3695, z: -553, radius: 40, along: [0.52, 0.85], why: 'Crowchild ramps under Memorial Dr westbound (bridge 382.113)' },
  { x: -2142, z: -92, radius: 30, along: [0, 1], why: '14 Street SW under 9 Avenue (bridge 382.103)' },
  { x: 3245, z: -472, radius: 55, along: [0.22, 0.98], why: 'Deerfoot Trail under Memorial Dr (bridge 382.132)' },
];

/** Road points held on the ground by ON_THE_GROUND. */
const heldDown = ({ x, z, pieces }: Network) => {
  const held = new Set<number>();
  for (const spot of ON_THE_GROUND) {
    const near = (i: number) => Math.hypot(x[i]! - spot.x, z[i]! - spot.z) < spot.radius;
    for (const { ids, cls } of pieces) {
      if (cls === 'path') continue;
      for (let k = 1; k < ids.length; k++) {
        const a = ids[k - 1]!, b = ids[k]!;
        const length = Math.hypot(x[b]! - x[a]!, z[b]! - z[a]!) || 1;
        if (near(a) && near(b) && Math.abs((x[b]! - x[a]!) * spot.along[0] + (z[b]! - z[a]!) * spot.along[1]) / length > 0.88) held.add(a).add(b);
      }
    }
  }
  return held;
};

/** Rail bridges and tunnels say nothing about which road is on top. */
const forRoads = (b: Bridge) => !b.carries.some((c) => RAIL.test(c) || /TUNNEL/.test(c)) && !/TUNNEL/.test(b.crosses);

const sameRoad = (name: string, other: string) => !!name && !!other && (name === other || name.startsWith(`${other} `));

/**
 * The centreline data puts a shared vertex where an overpass crosses a road. Where a City bridge says one
 * of the two roads is carried over the other, the carried road gets its own copy of the vertex.
 */
export const separateGrades = (lines: readonly Line[], bridges: readonly Bridge[]) => {
  const uses = new Map<string, { line: Line; index: number }[]>();
  for (const line of lines) {
    line.pts.forEach((p, index) => {
      const list = uses.get(keyOf(p));
      if (list) list.push({ line, index });
      else uses.set(keyOf(p), [{ line, index }]);
    });
  }
  const separated = new Map<Line, Set<number>>();
  let nodes = 0;
  /** Both must run on through the point; a road that only ends here is a real junction. */
  const through = (side: { line: Line; index: number }[]) =>
    side.reduce((n, { line, index }) => n + (index > 0 && index < line.pts.length - 1 ? 2 : 1), 0) >= 2;
  const lift = (side: { line: Line; index: number }[]) => {
    for (const { line, index } of side) separated.set(line, (separated.get(line) ?? new Set()).add(index));
    nodes++;
  };
  for (const [, list] of uses) {
    const [x, z] = list[0]!.line.pts[list[0]!.index]!;
    // A pedestrian bridge never meets the road it passes over.
    const paths = list.filter(({ line }) => line.cls === 'path');
    if (through(paths) && through(list.filter(({ line }) => line.cls !== 'path'))) {
      lift(paths);
      continue;
    }
    // Where levels are set by hand, a road that runs through above never meets the one held on the ground.
    const spot = ON_THE_GROUND.find((o) => Math.hypot(x - o.x, z - o.z) < o.radius);
    if (spot) {
      const along = ({ line, index }: { line: Line; index: number }) => {
        const p = line.pts[Math.max(0, index - 1)]!, q = line.pts[Math.min(line.pts.length - 1, index + 1)]!;
        return Math.abs((q[0] - p[0]) * spot.along[0] + (q[1] - p[1]) * spot.along[1]) / (Math.hypot(q[0] - p[0], q[1] - p[1]) || 1) > 0.88;
      };
      const roads = list.filter(({ line }) => line.cls !== 'path');
      const over = roads.filter((u) => !along(u));
      if (through(over) && through(roads.filter(along))) {
        lift(over);
        continue;
      }
    }
    for (const bridge of bridges.filter(forRoads)) {
      if (!(inRing(bridge.ring, x, z) || ringDistance(bridge.ring, x, z) < 3)) continue;
      const on = (names: string[]) => list.filter(({ line }) => names.some((n) => sameRoad(roadName(line.name), n)));
      const upper = on(bridge.carries), lower = on([bridge.crosses]).filter((u) => !upper.includes(u));
      // With no crossed road named, any other road crossing well inside the structure is underneath it.
      const { cx, cz, ux, uz, halfLength } = bridge.box;
      const inner = Math.abs((x - cx) * ux + (z - cz) * uz) < halfLength - 15;
      const other = inner ? list.filter((u) => !upper.includes(u) && u.line.name && u.line.cls !== 'path') : [];
      if (!through(upper) || !(through(lower) || through(other))) continue;
      lift(upper);
      break;
    }
  }
  return { separated, nodes };
};

export interface DeckResult {
  /** Height per network point (world y). */
  h: Float64Array;
  /** Points that are on a deck. */
  deck: Uint8Array;
  why: Map<number, Why>;
  /** Pieces to leave out: branches that reach nothing. */
  hanging: Set<Piece>;
  /** Footbridges over roads, rebuilt; the pieces they replace are in `hanging`. */
  feet: Footbridges;
  stats: { crossings: number; atGrade: number; byPolygon: number; byClass: number; byName: number; byApproach: number };
}

/** Decks closer in height than this are one surface; farther apart, one passes under the other (m). */
const SAME_LEVEL = 3.5;
/** A path this much higher or lower than a road beside it is still that road's sidewalk (m). */
const SIDEWALK = 7.5;
/** How far past a bridge its sidewalk still keeps to the road (m). */
const SIDEWALK_END = 60;

interface Spot { i: number; piece: number; ux: number; uz: number; width: number; path: boolean }

/** Every road point with its direction, in a grid. */
const spotsOf = ({ x, z, pieces }: Network) => {
  const spots: Spot[] = [];
  const grid = new Grid<{ a: Spot; b: Spot }>(30);
  pieces.forEach(({ ids, cls }, piece) => {
    const own = ids.map((i, at): Spot => {
      const a = ids[Math.max(0, at - 1)]!, b = ids[Math.min(ids.length - 1, at + 1)]!;
      const length = Math.hypot(x[b]! - x[a]!, z[b]! - z[a]!) || 1;
      return { i, piece, ux: (x[b]! - x[a]!) / length, uz: (z[b]! - z[a]!) / length, width: WIDTH[cls], path: cls === 'path' };
    });
    spots.push(...own);
    for (let k = 1; k < own.length; k++) {
      const a = own[k - 1]!, b = own[k]!;
      grid.add({ minX: Math.min(x[a.i]!, x[b.i]!), maxX: Math.max(x[a.i]!, x[b.i]!), minZ: Math.min(z[a.i]!, z[b.i]!), maxZ: Math.max(z[a.i]!, z[b.i]!) }, { a, b });
    }
  });
  return { spots, grid };
};

/** For each point of `spots`, the roads running beside it: their height there, and how far to the side. */
const alongsideOf = ({ x, z }: Network, h: Float64Array, grid: Grid<{ a: Spot; b: Spot }>, s: Spot, reach: number) => {
  const found: { height: number; aside: number; o: Spot }[] = [];
  for (const { a, b } of grid.near({ minX: x[s.i]! - reach, maxX: x[s.i]! + reach, minZ: z[s.i]! - reach, maxZ: z[s.i]! + reach })) {
    if (a.piece === s.piece || a.i === s.i || b.i === s.i) continue;
    const dx = x[b.i]! - x[a.i]!, dz = z[b.i]! - z[a.i]!;
    const length = Math.hypot(dx, dz) || 1;
    if (Math.abs(s.ux * dx + s.uz * dz) / length < 0.9) continue;
    const t = ((x[s.i]! - x[a.i]!) * dx + (z[s.i]! - z[a.i]!) * dz) / (length * length);
    if (t < 0 || t > 1) continue;
    const aside = Math.hypot(x[a.i]! + dx * t - x[s.i]!, z[a.i]! + dz * t - z[s.i]!);
    found.push({ height: h[a.i]! + (h[b.i]! - h[a.i]!) * t, aside, o: a });
  }
  return found;
};

/**
 * A footbridge that ends in mid-air is worse than none: the City maps many short pieces of stair and ramp
 * that reach nothing. Such a set of paths lies on the ground instead, unless it crosses water or is a
 * sidewalk of a road bridge.
 */
const grounded = (
  { pieces }: Network, links: Links, h: Float64Array, ground: Float64Array,
  waterLevel: ReadonlyMap<number, number>, beside: ReadonlyMap<number, number>,
) => {
  const road = new Set(pieces.filter((p) => p.cls !== 'path').flatMap((p) => p.ids));
  const seen = new Set<number>();
  let laid = 0;
  for (const start of pieces.filter((p) => p.cls === 'path').flatMap((p) => p.ids)) {
    if (seen.has(start) || road.has(start)) continue;
    const group = [start];
    seen.add(start);
    for (let at = 0; at < group.length; at++) {
      for (const { to } of links[group[at]!]!) if (!seen.has(to) && !road.has(to)) { seen.add(to); group.push(to); }
    }
    const hanging = group.some((i) => links[i]!.length === 1 && h[i]! > ground[i]! + 1 && !beside.has(i));
    if (!hanging || group.some((i) => waterLevel.has(i) || beside.has(i))) continue;
    for (const i of group) h[i] = ground[i]!;
    laid++;
  }
  return laid;
};

/** Road points to lift to a deck that overlaps them, and by how much. */
const sideBySide = (net: Network, h: Float64Array, ground: Float64Array, why: ReadonlyMap<number, Why>) => {
  const { spots, grid } = spotsOf(net);
  const raise = new Map<number, number>();
  for (const s of spots) {
    if (s.path) continue;
    for (const { height, aside, o } of alongsideOf(net, h, grid, s, 16)) {
      const rise = height - h[s.i]!;
      // Only beside a structure: two carriageways cut into a hillside may well differ.
      const air = h[o.i]! - ground[o.i]!;
      if (o.path || rise <= 0.12 || rise > SAME_LEVEL || air <= 0.3 || !(air > 2 || why.has(s.i) || why.has(o.i))) continue;
      if (aside < (s.width + o.width) / 2 - 0.5) raise.set(s.i, Math.max(height, raise.get(s.i) ?? -Infinity));
    }
  }
  return raise;
};

/** The road deck under a path point that is within a step of it. */
const onTopOf = ({ x, z }: Network, h: Float64Array, ground: Float64Array, grid: Grid<{ a: Spot; b: Spot }>, s: Spot) => {
  let best: { height: number; aside: number } | undefined;
  for (const { a, b } of grid.near({ minX: x[s.i]! - 10, maxX: x[s.i]! + 10, minZ: z[s.i]! - 10, maxZ: z[s.i]! + 10 })) {
    if (a.path || h[a.i]! <= ground[a.i]! + 0.3) continue;
    const dx = x[b.i]! - x[a.i]!, dz = z[b.i]! - z[a.i]!;
    const t = Math.max(0, Math.min(1, ((x[s.i]! - x[a.i]!) * dx + (z[s.i]! - z[a.i]!) * dz) / (dx * dx + dz * dz || 1)));
    const aside = Math.hypot(x[a.i]! + dx * t - x[s.i]!, z[a.i]! + dz * t - z[s.i]!);
    const height = h[a.i]! + (h[b.i]! - h[a.i]!) * t;
    if (aside <= a.width / 2 + 1 && Math.abs(height - h[s.i]!) < 1.5 && (!best || aside < best.aside)) best = { height, aside };
  }
  return best;
};

/** Path points that run beside a road, with the height of that road. */
const sidewalks = (net: Network, links: Links, h: Float64Array, ground: Float64Array) => {
  const { spots, grid } = spotsOf(net);
  const set = new Map<number, number>();
  /** Points beside a road that is on the ground: followed only where they carry on from a bridge's sidewalk. */
  const low = new Map<number, number>();
  const roads = new Set(spots.filter((s) => !s.path).map((s) => s.i));
  for (const s of spots) {
    if (!s.path || roads.has(s.i)) continue;
    let best: { height: number; aside: number; o?: Spot } | undefined;
    for (const near of alongsideOf(net, h, grid, s, 16)) {
      if (near.o.path || near.aside > (s.width + near.o.width) / 2 + 3 || Math.abs(near.height - h[s.i]!) > SIDEWALK) continue;
      if (!best || near.aside < best.aside) best = near;
    }
    // A path running across or along the top of a road deck lies on it, whatever its direction.
    if (!best) best = onTopOf(net, h, ground, grid, s);
    if (!best) continue;
    const onGround = best.o && h[best.o.i]! <= ground[best.o.i]! + 0.3;
    (onGround ? low : set).set(s.i, Math.max(ground[s.i]!, best.height));
  }
  const reached = new Map([...set.keys()].map((i) => [i, 0]));
  const spread = [...set.keys()];
  while (spread.length) {
    const i = spread.pop()!;
    for (const { to, length } of links[i]!) {
      const d = reached.get(i)! + length;
      if (d < SIDEWALK_END && d < (reached.get(to) ?? Infinity)) { reached.set(to, d); spread.push(to); }
    }
  }
  for (const [i, value] of low) if (reached.has(i)) set.set(i, value);
  return set;
};

/** Decks shorter than this in all, and less than this high, are not worth a bridge (m). */
const SCRAP_LENGTH = 12;
const SCRAP_HEIGHT = 1.5;
const flattenScraps = ({ x, pieces }: Network, links: Links, h: Float64Array, ground: Float64Array, deck: Uint8Array) => {
  const paths = new Uint8Array(x.length).fill(1);
  for (const p of pieces) if (p.cls !== 'path') for (const i of p.ids) paths[i] = 0;
  const seen = new Set<number>();
  for (let start = 0; start < x.length; start++) {
    if (!deck[start] || seen.has(start)) continue;
    const group = [start];
    seen.add(start);
    let length = 0, high = 0;
    for (let at = 0; at < group.length; at++) {
      const i = group[at]!;
      high = Math.max(high, h[i]! - ground[i]!);
      for (const { to, length: l } of links[i]!) {
        if (deck[to] && !seen.has(to)) { seen.add(to); group.push(to); length += l; }
      }
    }
    // A road is only flattened where it is low as well: over a creek it needs its few metres of deck.
    if (length >= SCRAP_LENGTH || (high >= SCRAP_HEIGHT && !group.every((i) => paths[i]))) continue;
    for (const i of group) { deck[i] = 0; h[i] = ground[i]!; }
  }
};

/** Longest branches left out when they end in mid-air (m): footpaths, and roads without a name. */
const HANGING_PATH = 60;
const HANGING_ROAD = 100;
const hangingBranches = (
  { x, z, pieces }: Network, links: Links, h: Float64Array, ground: Float64Array, waterLevel: ReadonlyMap<number, number>,
  beside: ReadonlyMap<number, number>,
) => {
  const out = new Set<Piece>();
  const at = new Map<number, Piece[]>();
  for (const piece of pieces) {
    for (const i of [piece.ids[0]!, piece.ids.at(-1)!]) (at.get(i) ?? at.set(i, []).get(i)!).push(piece);
  }
  const inside = (i: number) => x[i]! > WORLD_BOUNDS.minX + 3 && x[i]! < WORLD_BOUNDS.maxX - 3
    && z[i]! > WORLD_BOUNDS.minZ + 3 && z[i]! < WORLD_BOUNDS.maxZ - 3;
  for (const start of [...at.keys()].sort((a, b) => a - b)) {
    if (links[start]!.length !== 1 || !inside(start) || waterLevel.has(start) || h[start]! <= ground[start]! + 1) continue;
    let end = start, length = 0;
    let piece = at.get(start)![0]!;
    const branch: Piece[] = [];
    for (;;) {
      branch.push(piece);
      length += piece.ids.reduce((sum, i, k) => (k ? sum + Math.hypot(x[i]! - x[piece.ids[k - 1]!]!, z[i]! - z[piece.ids[k - 1]!]!) : 0), 0);
      end = piece.ids[0] === end ? piece.ids.at(-1)! : piece.ids[0]!;
      const onward = at.get(end)!.filter((p) => p !== piece);
      if (onward.length !== 1 || branch.includes(onward[0]!)) break;
      piece = onward[0]!;
    }
    const limit = branch.every((p) => p.cls === 'path') ? HANGING_PATH : branch.every((p) => !p.name) ? HANGING_ROAD : 0;
    // A bridge's own sidewalk stays, however it ends.
    if (length <= limit && !beside.has(start)) for (const p of branch) out.add(p);
  }
  return out;
};

type Links = { to: number; length: number; piece: number }[][];
interface Sub { piece: number; at: number; a: number; b: number }
interface Crossing { upper: Sub; lower: Sub; px: number; pz: number }
interface HeightInput {
  net: Network; links: Links; ground: Float64Array; why: ReadonlyMap<number, Why>;
  waterLevel: ReadonlyMap<number, number>; crossings: readonly Crossing[]; terrain: Terrain;
}

const roughHeights = (
  net: Network, links: Links, ground: Float64Array, why: ReadonlyMap<number, Why>,
  waterLevel: ReadonlyMap<number, number>, crossings: readonly Crossing[], terrain: Terrain,
) => {
  const count = net.x.length;
  const h = Float64Array.from(ground);
  const marked = [...why.keys()].sort((a, b) => a - b);
  for (let round = 0; round < 2000; round++) {
    let change = 0;
    for (const i of marked) {
      let sum = 0, weight = 0;
      for (const { to, length } of links[i]!) { sum += h[to]! / length; weight += 1 / length; }
      if (!weight) continue;
      const next = h[i]! + 1.8 * (sum / weight - h[i]!);
      change = Math.max(change, Math.abs(next - h[i]!));
      h[i] = next;
    }
    if (change < 0.01) break;
  }
  const need = new Float64Array(count).fill(-Infinity);
  const want: number[] = [];
  const require = (i: number, value: number) => { if (value > need[i]!) { need[i] = value; want.push(i); } };
  for (const [i, level] of waterLevel) require(i, level + OVER_WATER);
  for (let round = 0; round < 2; round++) {
    for (const { upper, lower, px, pz } of crossings) {
      const under = Math.max(terrain.heightAt(px, pz), (h[lower.a]! + h[lower.b]!) / 2);
      for (const i of [upper.a, upper.b]) require(i, under + OVER_ROAD);
    }
    while (want.length) {
      const i = want.pop()!;
      for (const { to, length, piece } of links[i]!) {
        const value = need[i]! - GRADE * length;
        if (value > ground[to]! + 0.3 && value > need[to]! && (why.has(to) || net.pieces[piece]!.cls !== 'lane')) require(to, value);
      }
    }
    for (let i = 0; i < count; i++) h[i] = Math.max(h[i]!, need[i]!);
  }
  return h;
};

/** Length over which the top of a climb is rounded off (m). */
const CREST = 30;
/** Gaps between two decks of one road shorter than this are bridged too (m). */
const GAP_FILL = 60;
const PATH_GRADE = 0.15;

const profile = ({ net, links, ground, why, waterLevel, crossings, terrain, rough, held }: HeightInput & { rough: Float64Array; held: ReadonlySet<number> }) => {
  const { x, z, pieces } = net;
  const count = x.length;
  const cosAt = (a: number, b: number, c: number) => {
    const ux = x[b]! - x[a]!, uz = z[b]! - z[a]!, vx = x[c]! - x[b]!, vz = z[c]! - z[b]!;
    return (ux * vx + uz * vz) / (Math.hypot(ux, uz) * Math.hypot(vx, vz) || 1);
  };

  // Each point is stretched between the two neighbours that carry the road through it; side roads at a
  // junction follow the through road and do not pull it down.
  const through = links.map((list, i) => {
    if (list.length <= 2) return list;
    let best = list, score = -Infinity;
    for (let p = 0; p < list.length; p++) {
      for (let q = p + 1; q < list.length; q++) {
        const a = list[p]!, b = list[q]!;
        const straight = cosAt(a.to, i, b.to);
        if (straight < 0.7) continue;
        const value = straight * 20 + WIDTH[pieces[a.piece]!.cls] + WIDTH[pieces[b.piece]!.cls];
        if (value > score) { score = value; best = [a, b]; }
      }
    }
    return best;
  });
  const atEdge = (i: number) => x[i]! < WORLD_BOUNDS.minX + 3 || x[i]! > WORLD_BOUNDS.maxX - 3
    || z[i]! < WORLD_BOUNDS.minZ + 3 || z[i]! > WORLD_BOUNDS.maxZ - 3;

  // Free points: decks, and short gaps between two decks of one road.
  const free = new Uint8Array(count);
  for (const i of why.keys()) free[i] = 1;
  const under = new Set(crossings.flatMap((c) => [c.lower.a, c.lower.b]));
  const fill: number[] = [];
  for (const start of [...why.keys()].sort((a, b) => a - b)) {
    for (const first of links[start]!) {
      let previous = start, next = first.to, length = first.length;
      const run: number[] = [];
      while (!free[next] && !under.has(next) && length < GAP_FILL) {
        run.push(next);
        const onward = links[next]!.filter((l) => cosAt(previous, next, l.to) > 0.9)
          .sort((p, q) => cosAt(previous, next, q.to) - cosAt(previous, next, p.to))[0];
        if (!onward) break;
        previous = next;
        next = onward.to;
        length += onward.length;
      }
      if (run.length && why.has(next) && length < GAP_FILL) fill.push(...run);
    }
  }
  for (const i of fill) free[i] = 1;

  // A ramp leaving a road held on the ground starts from the ground: nothing carried over from another
  // requirement may stand higher than that ramp could reach, or it would end in a wall.
  const ceiling = new Float64Array(count).fill(Infinity);
  const climbing = [...held];
  for (const i of held) ceiling[i] = ground[i]!;
  while (climbing.length) {
    const i = climbing.pop()!;
    for (const { to, length } of links[i]!) {
      const value = ceiling[i]! - ground[i]! + ground[to]! + GRADE * length;
      if (value < ceiling[to]! && value - ground[to]! < 12) { ceiling[to] = value; climbing.push(to); }
    }
  }
  /** Heights that must be reached: a rounded crest at the requirement, then a steady ramp down from it. */
  const lower = Float64Array.from(ground);
  const drop = (d: number) => (d < CREST ? (GRADE * d * d) / (2 * CREST) : GRADE * (d - CREST / 2));
  const require = (sources: ReadonlyMap<number, number>) => {
    const queue: { i: number; top: number; d: number }[] = [];
    const push = (i: number, top: number, d: number) => {
      const value = d ? Math.min(top - drop(d), ceiling[i]!) : top;
      if (value <= lower[i]! + 0.005 || held.has(i)) return;
      lower[i] = value;
      queue.push({ i, top, d });
    };
    for (const [i, value] of sources) push(i, value, 0);
    for (let at = 0; at < queue.length; at++) {
      const { i, top, d } = queue[at]!;
      for (const { to, length, piece } of links[i]!) {
        if (top - drop(d + length) > ground[to]! + 0.3 && (why.has(to) || pieces[piece]!.cls !== 'lane')) push(to, top, d + length);
      }
    }
  };

  const h = Float64Array.from(rough, (v, i) => Math.max(ground[i]!, free[i] ? v : ground[i]!));
  const fixed = new Uint8Array(count);
  for (const i of held) { fixed[i] = 1; h[i] = ground[i]!; }
  const solve = () => {
    const active: number[] = [];
    for (let i = 0; i < count; i++) {
      if (fixed[i]) continue;
      if (free[i] || lower[i]! > ground[i]! + 0.3) active.push(i);
      else h[i] = Math.max(ground[i]!, lower[i]!);
    }
    for (let round = 0; round < 6000; round++) {
      let change = 0;
      for (const i of active) {
        const list = through[i]!;
        let sum = 0, weight = 0;
        // A dead end comes down to the ground, unless it runs off the map.
        if (list.length > 1 || atEdge(i)) for (const { to, length } of list) { sum += h[to]! / length; weight += 1 / length; }
        const next = weight ? Math.max(lower[i]!, h[i]! + 1.6 * (sum / weight - h[i]!)) : lower[i]!;
        change = Math.max(change, Math.abs(next - h[i]!));
        h[i] = next;
      }
      if (change < 0.004) break;
    }
  };

  // Over water: never less air than the rough pass gave, and under a road bridge room for the helicopter.
  const carries = new Set(pieces.filter((p) => p.cls !== 'path').flatMap((p) => p.ids));
  require(new Map([...waterLevel].map(([i, level]) => [i, Math.max(rough[i]!, level + (carries.has(i) ? FLY_UNDER : OVER_WATER))])));
  solve();
  const over = () => {
    const sources = new Map<number, number>();
    for (const { upper, lower: low, px, pz } of crossings) {
      const beneath = Math.max(terrain.heightAt(px, pz), (h[low.a]! + h[low.b]!) / 2);
      for (const i of [upper.a, upper.b]) sources.set(i, Math.max(beneath + OVER_ROAD, sources.get(i) ?? -Infinity));
    }
    require(sources);
    solve();
  };
  over();
  over();

  // Nothing falls away from a raised road faster than a steep ramp, including the roads that leave it.
  const steepest = () => {
    const slope = [...h.keys()].filter((i) => h[i]! > ground[i]! + 0.3);
    const sources = new Map<number, number>();
    while (slope.length) {
      const i = slope.pop()!;
      for (const { to, length } of links[i]!) {
        const value = Math.min((sources.get(i) ?? h[i]!) - MAX_GRADE * length, ceiling[to]!);
        if (!held.has(to) && value > Math.max(h[to]!, lower[to]!, sources.get(to) ?? -Infinity) + 0.3) { sources.set(to, value); slope.push(to); }
      }
    }
    for (const [i, value] of sources) lower[i] = Math.max(lower[i]!, value);
    solve();
  };
  steepest();

  // Carriageways side by side come to one level (the lower is brought up).
  for (let round = 0; round < 8; round++) {
    const raise = sideBySide(net, h, ground, why);
    // A road that passes under another stays where it is.
    for (const i of under) raise.delete(i);
    for (const i of held) raise.delete(i);
    if (!raise.size) break;
    require(raise);
    solve();
    steepest();
  }

  // A sidewalk beside a road takes the road's height; the rest of the path is stretched between those.
  const beside = sidewalks(net, links, h, ground);
  for (const [i, value] of beside) { h[i] = value; fixed[i] = 1; }
  const paths = new Set(pieces.filter((p) => p.cls === 'path').flatMap((p) => p.ids));
  for (const p of pieces) if (p.cls !== 'path') for (const i of p.ids) paths.delete(i);
  for (let i = 0; i < count; i++) fixed[i] = !paths.has(i) || beside.has(i) || held.has(i) ? 1 : 0;
  solve();
  // No path steeper than stairs: the higher end of a step comes down.
  const steps = [...paths].sort((a, b) => a - b);
  while (steps.length) {
    const i = steps.pop()!;
    for (const { to, length } of links[i]!) {
      const limit = h[i]! + PATH_GRADE * length;
      if (paths.has(to) && h[to]! > Math.max(limit, ground[to]!) + 0.01) { h[to] = Math.max(limit, ground[to]!); steps.push(to); }
    }
  }
  grounded(net, links, h, ground, waterLevel, beside);
  // A crossing drawn over a bridge's own road lies on it, not in a hump above.
  const { grid } = spotsOf(net);
  for (const i of [...paths].sort((a, b) => a - b)) {
    const top = onTopOf(net, h, ground, grid, { i, piece: -1, ux: 0, uz: 0, width: WIDTH.path, path: true });
    if (top) h[i] = Math.max(ground[i]!, top.height);
  }
  return { h, beside };
};

export const deriveDecks = (net: Network, bridges: readonly Bridge[], terrain: Terrain): DeckResult => {
  const { x, z, pieces } = net;
  const count = x.length;
  const ground = Float64Array.from({ length: count }, (_, i) => terrain.heightAt(x[i]!, z[i]!));
  const links: Links = Array.from({ length: count }, () => []);
  const subs = new Grid<Sub>(40);
  pieces.forEach(({ ids }, piece) => {
    for (let at = 1; at < ids.length; at++) {
      const a = ids[at - 1]!, b = ids[at]!;
      const length = Math.max(0.1, Math.hypot(x[b]! - x[a]!, z[b]! - z[a]!));
      links[a]!.push({ to: b, length, piece });
      links[b]!.push({ to: a, length, piece });
      subs.add({ minX: Math.min(x[a]!, x[b]!), maxX: Math.max(x[a]!, x[b]!), minZ: Math.min(z[a]!, z[b]!), maxZ: Math.max(z[a]!, z[b]!) }, { piece, at, a, b });
    }
  });

  const bridgeGrid = new Grid<Bridge>(100);
  for (const bridge of bridges.filter(forRoads)) {
    const { cx, cz, halfLength } = bridge.box;
    bridgeGrid.add({ minX: cx - halfLength, maxX: cx + halfLength, minZ: cz - halfLength, maxZ: cz + halfLength }, bridge);
  }
  const bridgesAt = (px: number, pz: number) =>
    bridgeGrid.near({ minX: px, maxX: px, minZ: pz, maxZ: pz }).filter((b) => inRing(b.ring, px, pz));
  /** Whether a road segment runs along a bridge outline rather than across it. */
  const alongside = (a: number, b: number, { box }: Bridge) => {
    const length = Math.hypot(x[b]! - x[a]!, z[b]! - z[a]!) || 1;
    const along = Math.abs((x[b]! - x[a]!) * box.ux + (z[b]! - z[a]!) * box.uz) / length;
    return along > 0.9 && box.halfLength > 1.3 * box.halfWidth;
  };
  const named = (piece: Piece, bridge: Bridge) => {
    const name = roadName(piece.name);
    return bridge.carries.some((c) => sameRoad(name, c));
  };

  const stats = { crossings: 0, atGrade: 0, byPolygon: 0, byClass: 0, byName: 0, byApproach: 0 };
  const why = new Map<number, Why>();
  const mark = (i: number, reason: Why) => { if (!why.has(i)) why.set(i, reason); };

  // Over water.
  const waterLevel = new Map<number, number>();
  for (let i = 0; i < count; i++) {
    const level = terrain.water(x[i]!, z[i]!);
    if (level !== undefined) { waterLevel.set(i, level); mark(i, 'over water'); }
    // A narrow creek can fall between two points.
    for (const { to } of links[i]!) {
      const middle = terrain.water((x[i]! + x[to]!) / 2, (z[i]! + z[to]!) / 2);
      if (middle !== undefined) { waterLevel.set(i, Math.max(middle, waterLevel.get(i) ?? -Infinity)); mark(i, 'over water'); }
    }
  }

  // Crossings that share no vertex: one road is above the other.
  /** Mean ground 30 to 60 m along the road either side of a point. */
  const approach = ({ ids }: Piece, at: number) => {
    const sample = (step: 1 | -1) => {
      let travelled = 0, sum = 0, n = 0;
      let previous = step === 1 ? ids[at - 1]! : ids[at]!;
      let index = step === 1 ? at : at - 1;
      let piece = ids;
      while (travelled < 60) {
        if (index < 0 || index >= piece.length) {
          // Carry on into whichever road continues straightest.
          const end = previous, back = piece[step === 1 ? piece.length - 2 : 1]!;
          const next = links[end]!.filter((l) => l.to !== back)
            .sort((p, q) => straight(back, end, q.to) - straight(back, end, p.to))[0];
          if (!next || straight(back, end, next.to) < 0.7) break;
          piece = pieces[next.piece]!.ids;
          const start = piece.indexOf(end);
          step = (piece[start + 1] === next.to ? 1 : -1) as 1 | -1;
          index = start + step;
          continue;
        }
        const point = piece[index]!;
        travelled += Math.hypot(x[point]! - x[previous]!, z[point]! - z[previous]!);
        if (travelled >= 30) { sum += ground[point]!; n++; }
        previous = point;
        index += step;
      }
      return n ? sum / n : ground[previous]!;
    };
    return (sample(1) + sample(-1)) / 2;
  };
  const straight = (a: number, b: number, c: number) => {
    const ux = x[b]! - x[a]!, uz = z[b]! - z[a]!, vx = x[c]! - x[b]!, vz = z[c]! - z[b]!;
    return (ux * vx + uz * vz) / (Math.hypot(ux, uz) * Math.hypot(vx, vz) || 1);
  };

  const crossings: Crossing[] = [];
  const held = heldDown(net);
  const seen: Point[] = [];
  pieces.forEach(({ ids }, piece) => {
    for (let at = 1; at < ids.length; at++) {
      const a = ids[at - 1]!, b = ids[at]!;
      const box = { minX: Math.min(x[a]!, x[b]!), maxX: Math.max(x[a]!, x[b]!), minZ: Math.min(z[a]!, z[b]!), maxZ: Math.max(z[a]!, z[b]!) };
      for (const other of subs.near(box)) {
        const { a: c, b: d } = other;
        if (other.piece <= piece || c === a || c === b || d === a || d === b) continue;
        const rx = x[b]! - x[a]!, rz = z[b]! - z[a]!, sx = x[d]! - x[c]!, sz = z[d]! - z[c]!;
        const cross = rx * sz - rz * sx;
        if (!cross) continue;
        const t = ((x[c]! - x[a]!) * sz - (z[c]! - z[a]!) * sx) / cross;
        const u = ((x[c]! - x[a]!) * rz - (z[c]! - z[a]!) * rx) / cross;
        if (t < 0 || t > 1 || u < 0 || u > 1) continue;
        const px = x[a]! + rx * t, pz = z[a]! + rz * t;
        if (seen.some((p) => Math.abs(p[0] - px) < 1 && Math.abs(p[1] - pz) < 1)) continue;
        seen.push([px, pz]);
        const one: Sub = { piece, at, a, b }, two = other;
        const first = pieces[piece]!, second = pieces[two.piece]!;
        // Two paths that cross simply meet.
        if (first.cls === 'path' && second.cls === 'path') continue;
        let upper: Sub | undefined;
        let how: keyof typeof stats = 'byClass';
        const low = (s: Sub) => held.has(s.a) && held.has(s.b);
        const minor = (p: Piece) => p.cls === 'lane' || (p.cls !== 'path' && (links[p.ids[0]!]!.length === 1 || links[p.ids.at(-1)!]!.length === 1));
        if ((first.cls === 'path') !== (second.cls === 'path')) upper = first.cls === 'path' ? one : two;
        if (!upper && low(one) !== low(two)) { upper = low(one) ? two : one; how = 'byName'; }
        if (!upper) {
          // The same reach as `separateGrades`, so a vertex split there is decided the same way here.
          const here = bridgeGrid.near({ minX: px - 3, maxX: px + 3, minZ: pz - 3, maxZ: pz + 3 })
            .filter((br) => inRing(br.ring, px, pz) || ringDistance(br.ring, px, pz) < 3);
          const fits = (s: Sub) => here.some((br) => alongside(s.a, s.b, br));
          const carried = (s: Sub) => here.some((br) => named(pieces[s.piece]!, br));
          if (carried(one) !== carried(two)) { upper = carried(one) ? one : two; how = 'byName'; }
          else if (fits(one) !== fits(two)) { upper = fits(one) ? one : two; how = 'byPolygon'; }
          // An alley or a dead end is not what gets a bridge.
          else if (minor(first) !== minor(second)) { upper = minor(first) ? two : one; how = 'byClass'; }
        }
        if (!upper) {
          const difference = approach(first, at) - approach(second, two.at);
          if (Math.abs(difference) >= 1) { upper = difference > 0 ? one : two; how = 'byApproach'; }
        }
        stats.crossings++;
        if (!upper) { stats.atGrade++; continue; }
        stats[how]++;
        crossings.push({ upper, lower: upper === one ? two : one, px, pz });
      }
    }
  });

  for (const { upper, lower, px, pz } of crossings) {
    const reach = WIDTH[pieces[lower.piece]!.cls] / 2 + 4;
    const reason: Why = pieces[upper.piece]!.cls === 'path' ? 'PedestrianBridge class' : 'over a road';
    // Everything along the upper road within reach of the crossing is deck.
    const stack = [upper.a, upper.b];
    const visited = new Set(stack);
    while (stack.length) {
      const i = stack.pop()!;
      if (Math.hypot(x[i]! - px, z[i]! - pz) > reach) continue;
      mark(i, reason);
      for (const l of links[i]!) {
        if (l.piece === upper.piece && !visited.has(l.to)) { visited.add(l.to); stack.push(l.to); }
      }
    }
  }

  // The City's bridge outlines give the full length of a deck, and name some that cross only rail or land.
  pieces.forEach((piece) => {
    const { ids } = piece;
    for (let at = 1; at < ids.length; at++) {
      const a = ids[at - 1]!, b = ids[at]!;
      for (const bridge of bridgesAt((x[a]! + x[b]!) / 2, (z[a]! + z[b]!) / 2)) {
        if (!alongside(a, b, bridge)) continue;
        if (!(named(piece, bridge) || why.has(a) || why.has(b) || piece.cls === 'path')) continue;
        for (const i of [a, b]) why.set(i, 'City bridge outline');
      }
    }
  });
  // Spread along each outline from points already confirmed, so a deck covers the whole structure.
  const queue = [...why.keys()];
  while (queue.length) {
    const i = queue.pop()!;
    for (const { to } of links[i]!) {
      if (why.has(to)) continue;
      if (bridgesAt(x[to]!, z[to]!).some((br) => inRing(br.ring, x[i]!, z[i]!) && alongside(i, to, br))) {
        why.set(to, 'City bridge outline');
        queue.push(to);
      }
    }
  }
  // Follow abutments: bare-earth LiDAR drops to the lower level under a bridge, so step out to the top.
  for (const start of [...why.keys()]) {
    for (const first of links[start]!) {
      if (why.has(first.to)) continue;
      let previous = start, next = first.to, travelled = first.length;
      const run: number[] = [];
      while (travelled <= ABUTMENT && ground[next]! > ground[previous]! + 0.25) {
        run.push(next);
        const onward = links[next]!.filter((l) => l.to !== previous);
        if (onward.length !== 1) break;
        previous = next;
        next = onward[0]!.to;
        travelled += onward[0]!.length;
      }
      for (const i of run) why.set(i, why.get(start)!);
    }
  }

  // Heights. First a rough pass (straight from bank to bank, lifted where something beneath needs room),
  // kept only for how much air it leaves over water. Then the real profile: stretched tight over every
  // requirement, so a bridge is one straight or gently crowned line rather than a row of humps and dips.
  const rough = roughHeights(net, links, ground, why, waterLevel, crossings, terrain);
  const { h, beside } = profile({ net, links, ground, why, waterLevel, crossings, terrain, rough, held });

  const deck = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    h[i] = Math.max(h[i]!, ground[i]!);
    // A deck lying on the ground is just road, and would be a solid slab for no reason.
    if (waterLevel.has(i) || h[i]! > ground[i]! + 0.3) deck[i] = 1;
    if (deck[i] && !why.has(i)) why.set(i, 'over a road');
  }
  // A short deck with nothing to carry it, lying about on its own, is a drawing fault: it lies on the ground.
  flattenScraps(net, links, h, ground, deck);
  const feet = footbridges(net, h, ground, waterLevel, beside);
  const hanging = new Set([...hangingBranches(net, links, h, ground, waterLevel, beside)].filter((p) => !feet.hidden.has(p)));
  return { h, deck, why, stats, hanging, feet };
};
