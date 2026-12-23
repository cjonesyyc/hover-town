// Which building parts start above the ground: skywalks and the Calgary Tower pod.
import { area, boxOf, clipHalfPlane, inPolygon, insidePoints, orientedBox, polygonArea, type Polygon } from './lib/geo.ts';
import { Grid } from './lib/spatial.ts';
import type { RoadClass } from '../src/contracts/types.ts';
import type { Point } from './network.ts';

/** A prism in world x/z. Heights are elevations in metres. */
export interface Part extends Polygon {
  top: number;
  bottom?: number;
}

/** The helicopter needs 3.3 m to pass under, so guessed skywalks start at least this far above the ground (m). */
export const GUESSED_CLEARANCE = 4.5;
export const HELICOPTER_GAP = 3.3;
/** Guessed rule: a part this narrow (mean width, m) with its roof this high above the road can be a skywalk. */
const NARROW = 7;
/** Walls that stop higher than this (m) need another sign of open air: a street below, or a Plus 15 record. */
const HIGH_BASE = 8;
const LOW: [number, number] = [6, 20];

export interface Street { a: Point; b: Point; width: number }
/** Pieces smaller than this are nothing (m²). */
const SLIVER = 0.05;
/** Walls this close beside a street's edge, or this far beyond a span along it, are cut back too (m). */
const BESIDE = 0.5;
const BEYOND = 3;

export interface Skywalk { name: string; polygon: Polygon; clearance: number; guessed: boolean }
export interface RaiseContext {
  skywalks: Grid<Skywalk>;
  /** Drivable road segments that lie on the ground. */
  roads: Grid<Street>;
  /** Terrain elevation (m). */
  elevationAt(x: number, z: number): number;
}

export type How = 'wall base' | 'Plus 15 clearance' | 'street under a span' | 'guessed narrow span' | 'tower pod';
export interface Raised { how: How; gap: number }

/** The highest ground under a part: what a helicopter passing below has to clear. */
export const groundUnder = ({ outer }: Polygon, elevationAt: RaiseContext['elevationAt']) => {
  let high = -Infinity;
  for (let i = 0; i < outer.length; i += 2) {
    const j = (i + 2) % outer.length;
    const steps = Math.ceil(Math.hypot(outer[j]! - outer[i]!, outer[j + 1]! - outer[i + 1]!) / 3) || 1;
    for (let s = 0; s < steps; s++) {
      high = Math.max(high, elevationAt(outer[i]! + ((outer[j]! - outer[i]!) * s) / steps, outer[i + 1]! + ((outer[j + 1]! - outer[i + 1]!) * s) / steps));
    }
  }
  return high;
};

/** Metres of road centreline inside the polygon (to about a metre). */
export const roadInside = (polygon: Polygon, roads: RaiseContext['roads']): number => {
  let inside = 0;
  for (const { a, b } of roads.near(boxOf(polygon.outer))) {
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const steps = Math.max(1, Math.ceil(length));
    for (let s = 0; s < steps; s++) {
      const t = (s + 0.5) / steps;
      if (inPolygon(polygon, a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)) inside += length / steps;
    }
  }
  return inside;
};

const perimeter = (ring: readonly number[]) => ring.reduce((sum, _, i) => {
  if (i % 2) return sum;
  const j = (i + 2) % ring.length;
  return sum + Math.hypot(ring[j]! - ring[i]!, ring[j + 1]! - ring[i + 1]!);
}, 0);

/** The rectangle of street that must be open under one span: centre, direction, half sizes. */
export interface Corridor { cx: number; cz: number; ux: number; uz: number; halfLength: number; halfWidth: number; clearance: number }

export const corridorRing = ({ cx, cz, ux, uz, halfLength: l, halfWidth: w }: Corridor) => [
  cx - ux * l + uz * w, cz - uz * l - ux * w, cx + ux * l + uz * w, cz + uz * l - ux * w,
  cx + ux * l - uz * w, cz + uz * l + ux * w, cx - ux * l - uz * w, cz - uz * l + ux * w,
];

/** Where each drivable street runs under each Plus 15 span. */
export const corridorsOf = (skywalks: readonly Skywalk[], roads: Grid<Street>): Corridor[] => skywalks.flatMap((walk) =>
  roads.near(boxOf(walk.polygon.outer)).flatMap(({ a, b, width }) => {
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    let from = Infinity, to = -Infinity;
    for (let d = 0; d <= length; d += 0.25) {
      if (inPolygon(walk.polygon, a[0] + ((b[0] - a[0]) * d) / length, a[1] + ((b[1] - a[1]) * d) / length)) {
        from = Math.min(from, d);
        to = Math.max(to, d);
      }
    }
    if (!(to >= from)) return [];
    const ux = (b[0] - a[0]) / length, uz = (b[1] - a[1]) / length;
    const middle = (from + to) / 2;
    return [{
      cx: a[0] + ux * middle, cz: a[1] + uz * middle, ux, uz,
      halfLength: (to - from) / 2 + BEYOND, halfWidth: width / 2 + BESIDE, clearance: walk.clearance,
    }];
  }));

/** Half the width cars need: the middle of their lane (src/sim tuning) and a metre more. */
const LANES: Partial<Record<RoadClass, number>> = { highway: 4.5, major: 4.3, minor: 3.3 };
/** A building over less of the lanes than this is left alone (m²). */
export const OVERHANG = 3;
const PIECE = 12;

/**
 * The lanes of every named street on the ground, in short lengths. Where a footprint covers them the City's
 * outline is the roof of something that reaches out over the street, not a wall standing in it.
 */
export const laneCorridors = (streets: readonly { cls: RoadClass; name: string; pts: Point[]; h?: unknown }[]): Corridor[] =>
  streets.flatMap(({ cls, name, pts, h }) => {
    const halfWidth = LANES[cls];
    if (h || !name || !halfWidth) return [];
    return pts.slice(1).flatMap((b, i) => {
      const a = pts[i]!;
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (!length) return [];
      const ux = (b[0] - a[0]) / length, uz = (b[1] - a[1]) / length;
      const count = Math.ceil(length / PIECE);
      return Array.from({ length: count }, (_, k): Corridor => {
        const middle = ((k + 0.5) * length) / count;
        return { cx: a[0] + ux * middle, cz: a[1] + uz * middle, ux, uz, halfLength: length / count / 2 + 0.5, halfWidth, clearance: GUESSED_CLEARANCE };
      });
    });
  });

/** How much of these parts, on the ground, stands on the corridors (m²). */
export const laneOverlap = (parts: readonly Part[], corridors: Grid<Corridor>) => corridors.near(boxOf(parts.flatMap((p) => p.outer)))
  .reduce((total, corridor) => total + parts.filter((p) => p.bottom === undefined)
    .reduce((sum, p) => sum + splitPart(p, corridor).inside.reduce((n, q) => n + polygonArea(q), 0), 0), 0);

/**
 * Cuts a part by a rectangle: the piece inside, and up to four outside. The sides are cut first, so no
 * outside piece can end up with an edge lying across the street.
 */
export const splitPart = (part: Part, { cx, cz, ux, uz, halfLength, halfWidth }: Omit<Corridor, 'clearance'>): { inside: Part[]; outside: Part[] } => {
  const along = cx * ux + cz * uz, across = -cx * uz + cz * ux;
  const planes: [number, number, number][] = [
    [-uz, ux, across + halfWidth], [uz, -ux, -across + halfWidth],
    [ux, uz, along + halfLength], [-ux, -uz, -along + halfLength],
  ];
  const clip = (p: Part, [nx, nz, limit]: [number, number, number], keep: boolean): Part | undefined => {
    const sign = keep ? 1 : -1;
    const cut = (ring: number[]) => clipHalfPlane(ring, nx * sign, nz * sign, limit * sign);
    const outer = cut(p.outer);
    if (outer.length < 6 || area(outer) < SLIVER) return undefined;
    return { ...p, outer, holes: p.holes.map(cut).filter((h) => h.length >= 6 && area(h) >= SLIVER) };
  };
  const outside: Part[] = [];
  let rest: Part | undefined = part;
  for (const plane of planes) {
    if (!rest) break;
    const off = clip(rest, plane, false);
    if (off) outside.push(off);
    rest = clip(rest, plane, true);
  }
  return { inside: rest ? [rest] : [], outside };
};

/** Opens the streets under Plus 15 spans, cutting footprints where it has to. */
export const clearStreets = (parts: readonly Part[], corridors: Grid<Corridor>, elevationAt: RaiseContext['elevationAt']) => {
  let out = [...parts];
  const raised: Raised[] = [];
  let removed = 0;
  if (!out.length) return { parts: out, raised, removed };
  for (const corridor of corridors.near(boxOf(out.flatMap((p) => p.outer)))) {
    const ground = groundUnder({ outer: corridorRing(corridor), holes: [] }, elevationAt);
    const needed = ground + Math.min(GUESSED_CLEARANCE, corridor.clearance);
    out = out.flatMap((part) => {
      if (part.bottom !== undefined && part.bottom >= needed) return [part];
      const { inside, outside } = splitPart(part, corridor);
      const overlap = inside.reduce((sum, p) => sum + polygonArea(p), 0);
      if (overlap < SLIVER) return [part];
      const bottom = ground + corridor.clearance;
      const lifted = inside.filter((p) => p.top >= bottom + 0.5).map((p) => ({ ...p, bottom }));
      removed += inside.length - lifted.length;
      for (const p of lifted) raised.push({ how: 'street under a span', gap: bottom - groundUnder(p, elevationAt) });
      return [...outside, ...lifted];
    });
  }
  return { parts: out, raised, removed };
};

/** Cuts a part along a bridge's rectangle: what lies inside, and the rest. */
export const splitByRectangle = (part: Part, bridge: Polygon) => splitPart(part, orientedBox(bridge.outer));

/** Applies the Plus 15 clearances, then the guessed rule. Parts already raised by their wall bases are kept. */
export const raiseSkywalks = (parts: readonly Part[], ground: number, context: RaiseContext, isSkywalk = false) => {
  const { skywalks, roads, elevationAt } = context;
  const raised: Raised[] = [];
  let unsure = 0, high = 0;
  const lift = (part: Part, bottom: number, how: How): Part => {
    raised.push({ how, gap: bottom - groundUnder(part, elevationAt) });
    return { ...part, bottom };
  };

  // Upper storeys are often a record of their own, standing on another record's roof: their walls stop high
  // up with nothing under them in this record. Those stay solid.
  let out: Part[] = parts.map((part) => {
    if (part.bottom === undefined) return part;
    if (isSkywalk || part.bottom - groundUnder(part, elevationAt) <= HIGH_BASE || roadInside(part, roads) >= 2) {
      return lift(part, part.bottom, 'wall base');
    }
    high++;
    return { ...part, bottom: undefined };
  });
  for (const walk of skywalks.near(boxOf(parts.flatMap((p) => p.outer)))) {
    const bridge = insidePoints(walk.polygon);
    out = out.flatMap((part) => {
      if (part.bottom !== undefined) return [part];
      const samples = insidePoints(part);
      const within = samples.filter(([x, z]) => inPolygon(walk.polygon, x, z)).length / samples.length;
      const covers = bridge.filter(([x, z]) => inPolygon(part, x, z)).length / bridge.length;
      if (within < 0.8 && covers < 0.5) return [part];
      // A guessed clearance is measured from the highest ground under the piece itself, too.
      const bottom = Math.max(groundUnder(walk.polygon, elevationAt), walk.guessed ? groundUnder(part, elevationAt) : -Infinity) + walk.clearance;
      // Too low to have a skywalk's worth of building above the clearance: leave it solid.
      if (part.top < bottom + 1) return [part];
      if (within >= 0.8) return [lift(part, bottom, 'Plus 15 clearance')];
      // The skywalk is one roof with a building: cut it out, but only where it is over a road.
      if (roadInside(walk.polygon, roads) < 2) return [part];
      const { inside, outside } = splitByRectangle(part, walk.polygon);
      return [...outside, ...inside.map((p) => lift(p, bottom, 'Plus 15 clearance'))];
    });
  }

  out = out.map((part) => {
    if (part.bottom !== undefined || roadInside(part, roads) < 2) return part;
    const under = groundUnder(part, elevationAt);
    const height = part.top - under;
    const width = (2 * area(part.outer)) / perimeter(part.outer);
    if (width < NARROW && height >= LOW[0] && height <= LOW[1]) return lift(part, under + GUESSED_CLEARANCE, 'guessed narrow span');
    unsure++;
    return part;
  });
  // The ground floor of a raised part must still be above the building's base.
  return { parts: out.map((p) => (p.bottom !== undefined && p.bottom <= ground ? { ...p, bottom: undefined } : p)), raised, unsure, high };
};

/** The pod's flare starts this far below the top of the shaft, as the renderer draws it (m). */
const FLARE = 2.5;
/** Widest the Calgary Tower's shaft is (m). */
const SHAFT_WIDTH = 14;

const widthOf = (ring: readonly number[]) => {
  const { minX, maxX, minZ, maxZ } = boxOf(ring);
  return Math.max(maxX - minX, maxZ - minZ);
};

/**
 * The City's walls run to the ground under the Calgary Tower's pod. Its shaft is the slim roof inside it:
 * only that and the podium reach the ground.
 */
export const raiseTowerPod = (parts: readonly Part[], ground: number) => {
  const shaft = parts.filter((p) => p.top - ground > 130 && p.top - ground < 150 && widthOf(p.outer) < SHAFT_WIDTH)
    .sort((a, b) => widthOf(b.outer) - widthOf(a.outer))[0];
  if (!shaft) throw new Error('Calgary Tower: no shaft roof between 130 and 150 m');
  // The flare under the pod: wider than the shaft, ending a little above it.
  const wide = parts.filter((p) => p.top > shaft.top + 1 && widthOf(p.outer) > SHAFT_WIDTH);
  const neck = Math.min(...wide.map((p) => p.top));
  const raised: Raised[] = [];
  const out = parts.map((p) => {
    // Anything no higher than the shaft, or slim and ending under the pod, is inside the shaft.
    if (p.top <= shaft.top + 0.1 || (p.top < neck && widthOf(p.outer) <= SHAFT_WIDTH)) return p;
    const bottom = p.top <= neck + 0.1 ? shaft.top - FLARE : neck;
    raised.push({ how: 'tower pod', gap: bottom - ground });
    return { ...p, bottom };
  });
  return { parts: out, raised };
};
