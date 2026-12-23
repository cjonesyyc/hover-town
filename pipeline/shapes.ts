// Sloped roofs and spires that one level top per roof face gets badly wrong, for a short list of buildings.
// A flat solid stands as high as the face's highest point, far above its low edge, so what is drawn there
// cannot be what is hit. Each entry adds parts, so only buildings worth the file size and triangles are listed.
import { lonLatToWorld } from './lib/area.ts';
import { parseFaces } from './lib/faces.ts';
import { area, centroid, convexHull, inRing, ringDistance, simplify, splitByLine } from './lib/geo.ts';
import type { Part } from './raised.ts';

/** A strip of a sloped roof rises at most this far (m). */
export const RISE = 2;
/** A sloped face is cut when it is at least this big seen from above (m²), rises this far (m) ... */
const BIG = 200;
const STEEP = 4;
/** ... and starts this high above the floor of the model (m), so only the tower crowns are touched. */
const HIGH = 100;
/** A spire is built from this many blocks, each smaller than the one below. */
const BLOCKS = 4;
/** Pieces smaller than this are corners cut off by a strip line (m²). */
const CRUMB = 0.5;

export const SHAPED: Readonly<Record<string, { name: string; shape: 'strips' | 'spire'; reason: string }>> = {
  1557082: { name: 'Suncor Energy Centre', shape: 'strips', reason: 'two towers, each under large sloped roofs' },
  2482127: { name: 'Eighth Avenue Place', shape: 'strips', reason: 'two towers with sloped tops' },
  1375573: { name: 'Old City Hall', shape: 'spire', reason: 'a flat block the width of the clock tower stood in for its pointed spire' },
};

type Point = [number, number, number];
/** The outer loop of each face as world x, z and elevation. */
const worldFaces = (text: string) => parseFaces(text).flatMap(({ loops }) => {
  const rings = loops.map((loop) => loop.map(([lon, lat, z]): Point => [...lonLatToWorld(lon, lat), z]));
  const flat = (ring: Point[]) => ring.flatMap(([x, z]) => [x, z]);
  const points = rings.sort((a, b) => area(flat(b)) - area(flat(a)))[0];
  return points ? [{ points, ring: flat(points), size: area(flat(points)) }] : [];
});
const heightsOf = (points: readonly Point[]) => points.map((p) => p[2]);

/** The least-squares plane through the points, as its height at x, z and its slope. */
const fitPlane = (points: readonly Point[]) => {
  const mean = (k: 0 | 1 | 2) => points.reduce((sum, p) => sum + p[k], 0) / points.length;
  const mx = mean(0), mz = mean(1), my = mean(2);
  let xx = 0, xz = 0, zz = 0, xy = 0, zy = 0;
  for (const [x, z, y] of points) {
    const dx = x - mx, dz = z - mz;
    xx += dx * dx; xz += dx * dz; zz += dz * dz; xy += dx * (y - my); zy += dz * (y - my);
  }
  const d = xx * zz - xz * xz;
  const gx = (xy * zz - zy * xz) / d, gz = (zy * xx - xy * xz) / d;
  const at = (x: number, z: number) => my + gx * (x - mx) + gz * (z - mz);
  return { gx, gz, at, worst: Math.max(...points.map(([x, z, y]) => Math.abs(at(x, z) - y))) };
};

const same = (part: Part, ring: readonly number[]) => {
  const [ax, az] = centroid(part.outer), [bx, bz] = centroid(ring);
  return Math.hypot(ax - bx, az - bz) < 0.05 && Math.abs(area(part.outer) - area(ring)) < 0.5;
};

/** Cuts each big sloped face into strips across the slope, each as high as the face is at the strip's upper edge. */
const strips = (text: string, parts: readonly Part[]) => {
  let out = [...parts];
  const notes: string[] = [];
  let crumbs = 0;
  const faces = worldFaces(text);
  const floor = Math.min(...faces.flatMap((f) => heightsOf(f.points)));
  for (const { points, ring, size } of faces) {
    const zs = heightsOf(points), foot = Math.min(...zs);
    if (size < BIG || foot - floor < HIGH || Math.max(...zs) - foot < STEEP) continue;
    const part = out.find((p) => p.top - foot >= STEEP && same(p, ring));
    if (!part) continue;
    const plane = fitPlane(points);
    if (plane.worst > 0.5) throw new Error(`shapes: a face of ${Math.round(size)} m² is ${plane.worst.toFixed(1)} m off a plane`);
    const heights = points.map(([x, z]) => plane.at(x, z));
    const least = Math.min(...heights), count = Math.ceil((part.top - least) / RISE), step = (part.top - least) / count;
    const outline = simplify(part.outer, 0.3);
    const cuts = Array.from({ length: count }, (_, k): Part[] => {
      const low = least + k * step, high = low + step;
      // height <= high, then height >= low.
      const base = plane.at(0, 0);
      const under = k === count - 1 ? [outline] : splitByLine(outline, plane.gx, plane.gz, high - base);
      const pieces = k === 0 ? under : under.flatMap((r) => splitByLine(r, -plane.gx, -plane.gz, base - low));
      const kept = pieces.filter((r) => area(r) >= CRUMB);
      crumbs += pieces.length - kept.length;
      return kept.map((outer) => ({ ...part, outer, holes: [], top: high }));
    }).flat();
    out = out.flatMap((p) => (p === part ? cuts : [p]));
    notes.push(`${Math.round(size)} m² rising ${(part.top - least).toFixed(1)} m into ${cuts.length}`);
  }
  if (!notes.length) throw new Error('shapes: no sloped face found to cut');
  return { parts: out, note: `${notes.length} sloped faces cut into strips (${notes.join(', ')}); ${crumbs} corners under ${CRUMB} m² left off` };
};

/** Replaces the flat tops over a pointed spire with blocks that shrink towards its point. */
const spire = (text: string, parts: readonly Part[]) => {
  const faces = worldFaces(text);
  const peak = Math.max(...faces.flatMap((f) => heightsOf(f.points)));
  const sides = faces.filter((f) => f.size > 1 && Math.max(...heightsOf(f.points)) > peak - 1.5);
  const points = sides.flatMap((f) => f.points);
  const low = Math.min(...heightsOf(points));
  const foot = simplify(convexHull(points.map(([x, z]) => [x, z])), 0.3);
  const tips = points.filter((p) => p[2] > peak - 1.5);
  const tip = [0, 1].map((k) => tips.reduce((sum, p) => sum + p[k]!, 0) / tips.length);
  const over = (ring: readonly number[]) => ring.every((x, i) => i % 2 === 1 || inRing(foot, x, ring[i + 1]!) || ringDistance(foot, x, ring[i + 1]!) < 0.5);
  const rest = parts.filter((p) => !(p.top > low + 1 && over(p.outer)));
  if (!sides.length || rest.length === parts.length) throw new Error('shapes: no spire found');
  const step = (peak - low) / BLOCKS;
  const blocks = Array.from({ length: BLOCKS }, (_, k): Part => ({
    outer: foot.map((v, i) => tip[i % 2]! + (v - tip[i % 2]!) * (1 - k / BLOCKS)), holes: [], top: low + (k + 1) * step,
  }));
  return { parts: [...rest, ...blocks], note: `spire of ${(peak - low).toFixed(1)} m from its ${sides.length} side faces: ${parts.length - rest.length} flat tops replaced by ${BLOCKS} blocks` };
};

export const reshape = (id: string, text: string, parts: readonly Part[]): { parts: Part[]; report: string[] } => {
  const entry = SHAPED[id];
  if (!entry) return { parts: [...parts], report: [] };
  const done = (entry.shape === 'strips' ? strips : spire)(text, parts);
  return { parts: done.parts, report: [`shapes: ${id} ${entry.name}, ${entry.reason}: ${done.note}; ${parts.length} parts became ${done.parts.length}`] };
};
