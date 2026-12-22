// The centreline data has no bridge flag and no heights, so both are derived here: where a road is over
// water or over another road, the City's bridge outlines, and the ground on either side.
import { inRing, orientedBox, ringDistance, type Polygon } from './lib/geo.ts';
import { Grid } from './lib/spatial.ts';
import { wktPolygons, type BridgeRow } from './sources.ts';
import { keyOf, WIDTH, type Line, type Network, type Piece, type Point } from './network.ts';

/** Metres from a lower road or water to the deck above it. */
const OVER_ROAD = 6;
const OVER_WATER = 2.5;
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
  stats: { crossings: number; atGrade: number; byPolygon: number; byClass: number; byName: number; byApproach: number };
}

/** Decks closer in height than this are one surface; farther apart, one passes under the other (m). */
const SAME_LEVEL = 3.5;

/**
 * Carriageways and sidewalks side by side are solved one by one, which leaves them a step or two apart
 * although they overlap. The lower one is brought up to the higher.
 */
const levelSideBySide = ({ x, z, pieces }: Network, h: Float64Array, ground: Float64Array) => {
  interface Spot { i: number; piece: number; ux: number; uz: number; width: number }
  const spots: Spot[] = [];
  const grid = new Grid<Spot>(30);
  pieces.forEach(({ ids, cls }, piece) => ids.forEach((i, at) => {
    if (h[i]! <= ground[i]! + 0.3) return;
    const a = ids[Math.max(0, at - 1)]!, b = ids[Math.min(ids.length - 1, at + 1)]!;
    const length = Math.hypot(x[b]! - x[a]!, z[b]! - z[a]!) || 1;
    const spot = { i, piece, ux: (x[b]! - x[a]!) / length, uz: (z[b]! - z[a]!) / length, width: WIDTH[cls] };
    spots.push(spot);
    grid.add({ minX: x[i]!, maxX: x[i]!, minZ: z[i]!, maxZ: z[i]! }, spot);
  }));
  for (let round = 0; round < 3; round++) {
    for (const s of spots) {
      for (const o of grid.near({ minX: x[s.i]! - 14, maxX: x[s.i]! + 14, minZ: z[s.i]! - 14, maxZ: z[s.i]! + 14 })) {
        const rise = h[o.i]! - h[s.i]!;
        if (o.piece === s.piece || rise <= 0.2 || rise > SAME_LEVEL || Math.abs(s.ux * o.ux + s.uz * o.uz) < 0.9) continue;
        const dx = x[o.i]! - x[s.i]!, dz = z[o.i]! - z[s.i]!;
        // Beside, not ahead: across the road they overlap, along it they are level with each other.
        if (Math.abs(dx * s.ux + dz * s.uz) < 5 && Math.abs(dz * s.ux - dx * s.uz) < (s.width + o.width) / 2) h[s.i] = h[o.i]!;
      }
    }
  }
};

export const deriveDecks = (net: Network, bridges: readonly Bridge[], terrain: Terrain): DeckResult => {
  const { x, z, pieces } = net;
  const count = x.length;
  const ground = Float64Array.from({ length: count }, (_, i) => terrain.heightAt(x[i]!, z[i]!));
  const links: { to: number; length: number; piece: number }[][] = Array.from({ length: count }, () => []);
  interface Sub { piece: number; at: number; a: number; b: number }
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

  interface Crossing { upper: Sub; lower: Sub; px: number; pz: number }
  const crossings: Crossing[] = [];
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
        let upper: Sub | undefined;
        let how: keyof typeof stats = 'byClass';
        if ((first.cls === 'path') !== (second.cls === 'path')) upper = first.cls === 'path' ? one : two;
        if (!upper) {
          // The same reach as `separateGrades`, so a vertex split there is decided the same way here.
          const here = bridgeGrid.near({ minX: px - 3, maxX: px + 3, minZ: pz - 3, maxZ: pz + 3 })
            .filter((br) => inRing(br.ring, px, pz) || ringDistance(br.ring, px, pz) < 3);
          const fits = (s: Sub) => here.some((br) => alongside(s.a, s.b, br));
          const carried = (s: Sub) => here.some((br) => named(pieces[s.piece]!, br));
          if (carried(one) !== carried(two)) { upper = carried(one) ? one : two; how = 'byName'; }
          else if (fits(one) !== fits(two)) { upper = fits(one) ? one : two; how = 'byPolygon'; }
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

  // Heights: straight from bank to bank, then lifted where something underneath needs more room.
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
      const la = lower.a, lb = lower.b;
      const under = Math.max(terrain.heightAt(px, pz), (h[la]! + h[lb]!) / 2);
      for (const i of [upper.a, upper.b]) require(i, under + OVER_ROAD);
    }
    while (want.length) {
      const i = want.pop()!;
      for (const { to, length, piece } of links[i]!) {
        const value = need[i]! - GRADE * length;
        // Ramps run along the deck road itself, and stop where the ground is high enough.
        if (value > ground[to]! + 0.3 && value > need[to]! && (why.has(to) || pieces[piece]!.cls !== 'lane')) require(to, value);
      }
    }
    for (let i = 0; i < count; i++) h[i] = Math.max(h[i]!, need[i]!);
  }

  // A road cannot drop into a cutting and climb out again (bare-earth LiDAR shows what is under a bridge),
  // and every road meeting a raised junction has to climb to it: nothing falls away faster than a steep ramp.
  const smooth = () => {
    const slope = [...h.keys()].filter((i) => h[i]! > ground[i]! + 0.3);
    while (slope.length) {
      const i = slope.pop()!;
      for (const { to, length } of links[i]!) {
        const value = h[i]! - MAX_GRADE * length;
        if (value > h[to]! + 0.3) { h[to] = value; slope.push(to); }
      }
    }
  };
  smooth();
  levelSideBySide(net, h, ground);
  smooth();

  const deck = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    h[i] = Math.max(h[i]!, ground[i]!);
    // A deck lying on the ground is just road, and would be a solid slab for no reason.
    if (waterLevel.has(i) || h[i]! > ground[i]! + 0.3) deck[i] = 1;
    if (deck[i] && !why.has(i)) why.set(i, 'over a road');
  }
  return { h, deck, why, stats };
};
