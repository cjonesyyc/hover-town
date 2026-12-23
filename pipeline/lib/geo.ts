// Plane geometry on flat rings [x,z,x,z…], not closed.
import { ringArea2 } from '../../src/contracts/coords.ts';
import type { Ring } from '../../src/contracts/types.ts';

export interface Polygon { outer: number[]; holes: number[][] }
export interface Box { minX: number; maxX: number; minZ: number; maxZ: number }

export const area = (ring: readonly number[]) => Math.abs(ringArea2(ring)) / 2;
export const polygonArea = ({ outer, holes }: Polygon) => holes.reduce((sum, h) => sum - area(h), area(outer));

export const boxOf = (ring: readonly number[]): Box => {
  const box = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (let i = 0; i < ring.length; i += 2) {
    box.minX = Math.min(box.minX, ring[i]!);
    box.maxX = Math.max(box.maxX, ring[i]!);
    box.minZ = Math.min(box.minZ, ring[i + 1]!);
    box.maxZ = Math.max(box.maxZ, ring[i + 1]!);
  }
  return box;
};

export const centroid = (ring: readonly number[]): [number, number] => {
  const x0 = ring[0]!;
  const z0 = ring[1]!;
  let twice = 0, cx = 0, cz = 0;
  for (let i = 0; i < ring.length; i += 2) {
    const j = (i + 2) % ring.length;
    const ax = ring[i]! - x0, az = ring[i + 1]! - z0, bx = ring[j]! - x0, bz = ring[j + 1]! - z0;
    const cross = ax * bz - bx * az;
    twice += cross;
    cx += (ax + bx) * cross;
    cz += (az + bz) * cross;
  }
  return twice === 0 ? [x0, z0] : [x0 + cx / (3 * twice), z0 + cz / (3 * twice)];
};

export const inRing = (ring: readonly number[], x: number, z: number): boolean => {
  let inside = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const az = ring[i + 1]!, bz = ring[j + 1]!;
    if (az > z !== bz > z && x < ((ring[j]! - ring[i]!) * (z - az)) / (bz - az) + ring[i]!) inside = !inside;
  }
  return inside;
};

export const inPolygon = (p: Polygon, x: number, z: number) =>
  inRing(p.outer, x, z) && !p.holes.some((h) => inRing(h, x, z));

const segmentDistance = (x: number, z: number, ax: number, az: number, bx: number, bz: number) => {
  const dx = bx - ax, dz = bz - az;
  const length2 = dx * dx + dz * dz;
  const t = length2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / length2));
  return Math.hypot(x - ax - t * dx, z - az - t * dz);
};

export const ringDistance = (ring: readonly number[], x: number, z: number): number => {
  let best = Infinity;
  for (let i = 0; i < ring.length; i += 2) {
    const j = (i + 2) % ring.length;
    best = Math.min(best, segmentDistance(x, z, ring[i]!, ring[i + 1]!, ring[j]!, ring[j + 1]!));
  }
  return best;
};

/** Douglas–Peucker on a closed ring; also drops repeated points. */
export const simplify = (ring: readonly number[], tolerance: number): number[] => {
  const pts: [number, number][] = [];
  for (let i = 0; i < ring.length; i += 2) {
    const last = pts.at(-1);
    if (!last || Math.hypot(ring[i]! - last[0], ring[i + 1]! - last[1]) > 1e-6) pts.push([ring[i]!, ring[i + 1]!]);
  }
  if (pts.length > 1 && Math.hypot(pts[0]![0] - pts.at(-1)![0], pts[0]![1] - pts.at(-1)![1]) <= 1e-6) pts.pop();
  if (pts.length <= 3) return pts.flat();
  // Split the loop at the point farthest from the first, then thin each half.
  let far = 0;
  pts.forEach((p, i) => {
    if (Math.hypot(p[0] - pts[0]![0], p[1] - pts[0]![1]) > Math.hypot(pts[far]![0] - pts[0]![0], pts[far]![1] - pts[0]![1])) far = i;
  });
  const closed = [...pts, pts[0]!];
  const keep = new Set([0, far, closed.length - 1]);
  const stack: [number, number][] = [[0, far], [far, closed.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let worst = -1, distance = tolerance;
    for (let i = a + 1; i < b; i++) {
      const d = segmentDistance(closed[i]![0], closed[i]![1], closed[a]![0], closed[a]![1], closed[b]![0], closed[b]![1]);
      if (d > distance) { worst = i; distance = d; }
    }
    if (worst >= 0) { keep.add(worst); stack.push([a, worst], [worst, b]); }
  }
  return closed.slice(0, -1).filter((_, i) => keep.has(i)).flat();
};

/**
 * A ring in world metres to a contract ring: integer decimetres from the tile corner,
 * clockwise seen from above (or counter-clockwise for holes). Null if nothing is left.
 */
export const toTileRing = (ring: readonly number[], ox: number, oz: number, hole = false): Ring | null => {
  const out: number[] = [];
  for (let i = 0; i < ring.length; i += 2) {
    const x = Math.round((ring[i]! - ox) * 10) || 0;
    const z = Math.round((ring[i + 1]! - oz) * 10) || 0;
    if (out.length && out.at(-2) === x && out.at(-1) === z) continue;
    out.push(x, z);
  }
  if (out.length > 2 && out[0] === out.at(-2) && out[1] === out.at(-1)) out.length -= 2;
  if (out.length < 6 || ringArea2(out) === 0) return null;
  if (ringArea2(out) > 0 === hole) {
    const reversed: number[] = [];
    for (let i = out.length - 2; i >= 0; i -= 2) reversed.push(out[i]!, out[i + 1]!);
    return reversed;
  }
  return out;
};

/** Sutherland–Hodgman against an axis-aligned box. */
export const clipRing = (ring: readonly number[], box: Box): number[] => {
  let pts = ring.slice();
  const edges: [axis: 0 | 1, limit: number, sign: 1 | -1][] = [
    [0, box.minX, 1], [0, box.maxX, -1], [1, box.minZ, 1], [1, box.maxZ, -1],
  ];
  for (const [axis, limit, sign] of edges) {
    const next: number[] = [];
    for (let i = 0; i < pts.length; i += 2) {
      const j = (i + 2) % pts.length;
      const a = [pts[i]!, pts[i + 1]!] as const;
      const b = [pts[j]!, pts[j + 1]!] as const;
      const aIn = (a[axis] - limit) * sign >= 0;
      const bIn = (b[axis] - limit) * sign >= 0;
      if (aIn) next.push(...a);
      if (aIn !== bIn) {
        const t = (limit - a[axis]) / (b[axis] - a[axis]);
        next.push(axis === 0 ? limit : a[0] + (b[0] - a[0]) * t, axis === 1 ? limit : a[1] + (b[1] - a[1]) * t);
      }
    }
    pts = next;
    if (!pts.length) break;
  }
  return pts;
};

/** The smallest rectangle round a ring: unit long axis, half length and half width, centre. */
export const orientedBox = (ring: readonly number[]) => {
  let best = { area: Infinity, ux: 1, uz: 0, halfLength: 0, halfWidth: 0, cx: 0, cz: 0 };
  for (let i = 0; i < ring.length; i += 2) {
    const j = (i + 2) % ring.length;
    const length = Math.hypot(ring[j]! - ring[i]!, ring[j + 1]! - ring[i + 1]!);
    if (length < 0.5) continue;
    const ux = (ring[j]! - ring[i]!) / length, uz = (ring[j + 1]! - ring[i + 1]!) / length;
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (let k = 0; k < ring.length; k += 2) {
      const a = ring[k]! * ux + ring[k + 1]! * uz, b = -ring[k]! * uz + ring[k + 1]! * ux;
      a0 = Math.min(a0, a); a1 = Math.max(a1, a); b0 = Math.min(b0, b); b1 = Math.max(b1, b);
    }
    const size = (a1 - a0) * (b1 - b0);
    if (size >= best.area) continue;
    const a = (a0 + a1) / 2, b = (b0 + b1) / 2;
    const long = a1 - a0 >= b1 - b0;
    best = {
      area: size, cx: a * ux - b * uz, cz: a * uz + b * ux,
      ux: long ? ux : -uz, uz: long ? uz : ux,
      halfLength: Math.max(a1 - a0, b1 - b0) / 2, halfWidth: Math.min(a1 - a0, b1 - b0) / 2,
    };
  }
  return best;
};

/** Keeps the side of a line where `nx * x + nz * z <= limit` (Sutherland–Hodgman). */
export const clipHalfPlane = (ring: readonly number[], nx: number, nz: number, limit: number): number[] => {
  const out: number[] = [];
  for (let i = 0; i < ring.length; i += 2) {
    const j = (i + 2) % ring.length;
    const a = nx * ring[i]! + nz * ring[i + 1]! - limit, b = nx * ring[j]! + nz * ring[j + 1]! - limit;
    if (a <= 0) out.push(ring[i]!, ring[i + 1]!);
    if (a <= 0 !== b <= 0) {
      const t = a / (a - b);
      out.push(ring[i]! + (ring[j]! - ring[i]!) * t, ring[i + 1]! + (ring[j + 1]! - ring[i + 1]!) * t);
    }
  }
  return out;
};

/** Points of a regular grid that fall inside the polygon, about `count` of them (at least one). */
export const insidePoints = (p: Polygon, count = 40): [number, number][] => {
  const box = boxOf(p.outer);
  let step = Math.max(0.2, Math.sqrt(area(p.outer) / count));
  for (let tries = 0; tries < 4; tries++, step /= 2) {
    const out: [number, number][] = [];
    for (let x = box.minX + step / 2; x < box.maxX; x += step) {
      for (let z = box.minZ + step / 2; z < box.maxZ; z += step) if (inPolygon(p, x, z)) out.push([x, z]);
    }
    if (out.length) return out;
  }
  return [centroid(p.outer)];
};

/**
 * The parts of a simple ring where `nx * x + nz * z <= limit`, each a simple ring of its own. Unlike
 * `clipHalfPlane` it never joins two pieces of a U shape along the cut.
 */
export const splitByLine = (ring: readonly number[], nx: number, nz: number, limit: number): number[][] => {
  const points = Array.from({ length: ring.length / 2 }, (_, i): [number, number] => [ring[2 * i]!, ring[2 * i + 1]!]);
  const side = points.map(([x, z]) => nx * x + nz * z - limit);
  const first = side.findIndex((d) => d > 0);
  if (first < 0) return [ring.slice()];
  // Walking from a point outside, each run of points inside starts and ends on the line.
  const runs: [number, number][][] = [];
  for (let k = 0; k < points.length; k++) {
    const i = (first + k) % points.length, j = (i + 1) % points.length;
    const a = side[i]!, b = side[j]!;
    if (a <= 0) runs.at(-1)!.push(points[i]!);
    if (a <= 0 !== b <= 0) {
      const t = a / (a - b);
      const cross: [number, number] = [points[i]![0] + (points[j]![0] - points[i]![0]) * t, points[i]![1] + (points[j]![1] - points[i]![1]) * t];
      if (a > 0) runs.push([cross]);
      else runs.at(-1)!.push(cross);
    }
  }
  // In order along the line, the inside of the ring lies between the 1st and 2nd crossing, the 3rd and 4th, and so on.
  const along = ([x, z]: [number, number]) => x * nz - z * nx;
  const ends = runs.flatMap((run, r) => [{ r, start: true, at: along(run[0]!) }, { r, start: false, at: along(run.at(-1)!) }])
    .sort((a, b) => a.at - b.at || a.r - b.r);
  /** The run that follows each run round its piece: the one starting across the line from where it ends. */
  const next = new Map<number, number>();
  for (let i = 0; i + 1 < ends.length; i += 2) {
    const [p, q] = [ends[i]!, ends[i + 1]!];
    if (p.start === q.start) throw new Error('splitByLine: the ring crosses itself');
    next.set(p.start ? q.r : p.r, p.start ? p.r : q.r);
  }
  const done = new Set<number>(), pieces: number[][] = [];
  runs.forEach((_, start) => {
    const piece: number[] = [];
    for (let r = start; !done.has(r); r = next.get(r)!) {
      done.add(r);
      piece.push(...runs[r]!.flat());
    }
    if (piece.length >= 6) pieces.push(piece);
  });
  return pieces;
};

/** Convex hull of [x, z] points, as a ring. */
export const convexHull = (points: readonly [number, number][]): number[] => {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list: [number, number][]) => {
    const out: [number, number][] = [];
    for (const p of list) {
      while (out.length > 1) {
        const [a, b] = [out.at(-2)!, out.at(-1)!];
        if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0) break;
        out.pop();
      }
      out.push(p);
    }
    return out.slice(0, -1);
  };
  return [...half(sorted), ...half([...sorted].reverse())].flat();
};
