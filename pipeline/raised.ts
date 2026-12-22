// Which building parts start above the ground: skywalks and the Calgary Tower pod.
import { area, boxOf, clipHalfPlane, inPolygon, insidePoints, orientedBox, type Polygon } from './lib/geo.ts';
import { Grid } from './lib/spatial.ts';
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

export interface Skywalk { name: string; polygon: Polygon; clearance: number; guessed: boolean }
export interface RaiseContext {
  skywalks: Grid<Skywalk>;
  /** Drivable road segments that lie on the ground. */
  roads: Grid<[Point, Point]>;
  /** Terrain elevation (m). */
  elevationAt(x: number, z: number): number;
}

export type How = 'wall base' | 'Plus 15 clearance' | 'guessed narrow span' | 'tower pod';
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
  for (const [a, b] of roads.near(boxOf(polygon.outer))) {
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

/** Cuts a part along a bridge's rectangle: what lies inside, and the rest as up to four pieces. */
export const splitByRectangle = (part: Part, bridge: Polygon): { inside: Part[]; outside: Part[] } => {
  const { cx, cz, ux, uz, halfLength, halfWidth } = orientedBox(bridge.outer);
  const along = cx * ux + cz * uz, across = -cx * uz + cz * ux;
  const planes: [number, number, number][] = [
    [ux, uz, along + halfLength], [-ux, -uz, -along + halfLength],
    [-uz, ux, across + halfWidth], [uz, -ux, -across + halfWidth],
  ];
  const clip = (p: Part, [nx, nz, limit]: [number, number, number], keep: boolean): Part | undefined => {
    const sign = keep ? 1 : -1;
    const cut = (ring: number[]) => clipHalfPlane(ring, nx * sign, nz * sign, limit * sign);
    const outer = cut(p.outer);
    if (outer.length < 6 || area(outer) < 1) return undefined;
    return { ...p, outer, holes: p.holes.map(cut).filter((h) => h.length >= 6 && area(h) >= 1) };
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

/** The City's walls run to the ground under the Calgary Tower's pod; its shaft is the slim roof inside it. */
export const raiseTowerPod = (parts: readonly Part[], ground: number) => {
  const shaft = parts.filter((p) => p.top - ground > 130 && p.top - ground < 150)
    .sort((a, b) => area(a.outer) - area(b.outer))[0];
  if (!shaft) throw new Error('Calgary Tower: no shaft roof between 130 and 150 m');
  const raised: Raised[] = [];
  const out = parts.map((p) => {
    if (p.top <= shaft.top + 1) return p;
    raised.push({ how: 'tower pod', gap: shaft.top - ground });
    return { ...p, bottom: shaft.top };
  });
  return { parts: out, raised };
};
