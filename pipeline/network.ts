// Turns street centrelines into a network of pieces between junctions, with points every few metres.
import { WORLD_BOUNDS } from '../src/contracts/coords.ts';
import type { RoadClass } from '../src/contracts/types.ts';
import { Grid } from './lib/spatial.ts';
import { toRing, type RoadRow } from './sources.ts';

export type Point = [number, number];
export interface Line { cls: RoadClass; oneWay: boolean; name: string; pts: Point[] }

const CLASSES: Record<string, RoadClass> = {
  'Skeletal Road': 'highway',
  'Arterial Street': 'major', 'Industrial Arterial': 'major', 'Urban Boulevard': 'major', Parkway: 'major',
  Collector: 'minor', 'Primary Collector': 'minor', 'Neighbourhood Boulevard': 'minor', 'Residential Street': 'minor',
  'Industrial Street': 'minor', 'Activity Center Street': 'minor', 'Access Route': 'minor',
  'Lanes (Alleys)': 'lane', PedestrianBridge: 'path',
};
export const WIDTH: Record<RoadClass, number> = { highway: 14, major: 12, minor: 9, lane: 5, path: 4 };
/** m/s */
export const SPEED: Record<RoadClass, number> = { highway: 22, major: 16, minor: 11, lane: 5, path: 2 };

/** Longest gap between points along a piece (metres). */
const SPACING = 8;
/** A loose end this close to another road joins it. */
const SNAP = 5;

export const lengthOf = (pts: readonly Point[]) =>
  pts.reduce((sum, p, i) => (i ? sum + Math.hypot(p[0] - pts[i - 1]![0], p[1] - pts[i - 1]![1]) : 0), 0);

/** Where a segment crosses the box, as parameters along it, or null if it misses. */
export const clipSegment = (a: Point, b: Point, box = WORLD_BOUNDS): [number, number] | null => {
  let t0 = 0, t1 = 1;
  const dx = b[0] - a[0], dz = b[1] - a[1];
  for (const [p, q] of [[-dx, a[0] - box.minX], [dx, box.maxX - a[0]], [-dz, a[1] - box.minZ], [dz, box.maxZ - a[1]]] as const) {
    if (p === 0) { if (q < 0) return null; continue; }
    const t = q / p;
    if (p < 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
  }
  return t0 < t1 ? [t0, t1] : null;
};

const between = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

export const readLines = (rows: readonly RoadRow[]) => {
  const lines: Line[] = [];
  const unknown: Record<string, number> = {};
  let outside = 0;
  for (const row of [...rows].sort((a, b) => (a[':id'] < b[':id'] ? -1 : 1))) {
    const cls = CLASSES[row.ctp_class ?? ''];
    if (!cls) { unknown[row.ctp_class ?? 'none'] = (unknown[row.ctp_class ?? 'none'] ?? 0) + 1; continue; }
    for (const part of row.line?.coordinates ?? []) {
      const flat = toRing(part);
      const pts = part.map((_, i): Point => [flat[i * 2]!, flat[i * 2 + 1]!]);
      const meta = { cls, oneWay: row.one_way === 'FT', name: row.full_name ?? '' };
      let run: Point[] = [];
      const flush = () => { if (run.length > 1) lines.push({ ...meta, pts: run }); run = []; };
      let touched = false;
      for (let i = 1; i < pts.length; i++) {
        const cut = clipSegment(pts[i - 1]!, pts[i]!);
        if (!cut) { flush(); continue; }
        touched = true;
        const from = between(pts[i - 1]!, pts[i]!, cut[0]), to = between(pts[i - 1]!, pts[i]!, cut[1]);
        if (cut[0] > 0) flush();
        if (!run.length) run.push(from);
        run.push(to);
        if (cut[1] < 1) flush();
      }
      flush();
      if (!touched) outside++;
    }
  }
  return { lines, unknown, outside };
};

export const keyOf = (p: Point) => `${Math.round(p[0] * 2)},${Math.round(p[1] * 2)}`;

/** Joins loose ends that stop just short of (or just past) another road. Changes the lines; returns how many. */
export const snapEnds = (lines: Line[]): number => {
  const uses = new Map<string, number>();
  for (const { pts } of lines) for (const p of pts) uses.set(keyOf(p), (uses.get(keyOf(p)) ?? 0) + 1);
  const grid = new Grid<number>(50);
  lines.forEach(({ pts }, i) => {
    for (let k = 1; k < pts.length; k++) {
      const a = pts[k - 1]!, b = pts[k]!;
      grid.add({ minX: Math.min(a[0], b[0]) - SNAP, maxX: Math.max(a[0], b[0]) + SNAP, minZ: Math.min(a[1], b[1]) - SNAP, maxZ: Math.max(a[1], b[1]) + SNAP }, i);
    }
  });
  let snapped = 0;
  lines.forEach((line, i) => {
    // Pedestrian bridges are not part of the driving network.
    if (line.cls === 'path') return;
    for (const end of [0, -1]) {
      const p = line.pts.at(end)!;
      if (uses.get(keyOf(p))! > 1) continue;
      let best: { j: number; k: number; at: Point; distance: number } | undefined;
      for (const j of grid.near({ minX: p[0], maxX: p[0], minZ: p[1], maxZ: p[1] })) {
        if (j === i || lines[j]!.cls === 'path') continue;
        const { pts } = lines[j]!;
        for (let k = 1; k < pts.length; k++) {
          const a = pts[k - 1]!, b = pts[k]!;
          const dx = b[0] - a[0], dz = b[1] - a[1];
          const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz || 1)));
          const at = between(a, b, t);
          const distance = Math.hypot(p[0] - at[0], p[1] - at[1]);
          if (distance < (best?.distance ?? SNAP)) best = { j, k, at, distance };
        }
      }
      if (!best) continue;
      const { pts } = lines[best.j]!;
      const near = [pts[best.k - 1]!, pts[best.k]!].find((v) => Math.hypot(v[0] - best.at[0], v[1] - best.at[1]) < 1);
      const target: Point = near ?? best.at;
      if (!near) { pts.splice(best.k, 0, target); uses.set(keyOf(target), (uses.get(keyOf(target)) ?? 0) + 1); }
      if (keyOf(p) !== keyOf(target)) {
        if (end === 0) line.pts.unshift([...target]);
        else line.pts.push([...target]);
      }
      uses.set(keyOf(target), uses.get(keyOf(target))! + 1);
      snapped++;
    }
  });
  return snapped;
};

export interface Piece {
  cls: RoadClass;
  oneWay: boolean;
  name: string;
  /** Point indexes from one junction to the next. */
  ids: number[];
  /** Which of those points came from the data (the rest only fill long gaps). */
  original: boolean[];
}
export interface Network { x: number[]; z: number[]; pieces: Piece[] }

/** Splits lines where they share a vertex, and adds points so none are more than 8 m apart. */
export const buildNetwork = (lines: readonly Line[], separated: ReadonlyMap<Line, ReadonlySet<number>> = new Map()): Network => {
  // Vertices that count as one are put in exactly one place, so copies of them still coincide.
  const places = new Map<string, Point>();
  for (const { pts } of lines) {
    pts.forEach((p, i) => {
      const first = places.get(keyOf(p));
      if (first) pts[i] = first;
      else places.set(keyOf(p), p);
    });
  }
  const uses = new Map<string, number>();
  // A road carried over another has its own copy of the vertex they share.
  const keyAt = (line: Line, i: number) => keyOf(line.pts[i]!) + (separated.get(line)?.has(i) ? '^' : '');
  for (const line of lines) {
    line.pts.forEach((_, i) => uses.set(keyAt(line, i), (uses.get(keyAt(line, i)) ?? 0) + (i === 0 || i === line.pts.length - 1 ? 2 : 1)));
  }
  const net: Network = { x: [], z: [], pieces: [] };
  const junctions = new Map<string, number>();
  const add = (p: Point) => { net.x.push(p[0]); net.z.push(p[1]); return net.x.length - 1; };
  const junction = (p: Point, key: string) => {
    let id = junctions.get(key);
    if (id === undefined) junctions.set(key, (id = add(p)));
    return id;
  };
  for (const line of lines) {
    const { cls, oneWay, name, pts } = line;
    let ids = [junction(pts[0]!, keyAt(line, 0))];
    let original = [true];
    let last = pts[0]!;
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i]!;
      const end = uses.get(keyAt(line, i))! > 1;
      if (keyOf(p) === keyOf(last) && !end) continue;
      const steps = Math.ceil(Math.hypot(p[0] - last[0], p[1] - last[1]) / SPACING);
      for (let s = 1; s < steps; s++) { ids.push(add(between(last, p, s / steps))); original.push(false); }
      const id = end ? junction(p, keyAt(line, i)) : add(p);
      if (id !== ids.at(-1)) { ids.push(id); original.push(true); }
      last = p;
      if (end) {
        if (ids.length > 1) net.pieces.push({ cls, oneWay, name, ids, original });
        ids = [id];
        original = [true];
      }
    }
  }
  return net;
};
