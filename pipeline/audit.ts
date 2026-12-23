// Numeric audit of roads and bridges, read back from the world files. Every count is a fault a pilot could see.
//   node pipeline/audit.ts [world dir] [--list kind]
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { TILES_X, TILES_Z, tileOrigin, WORLD_BOUNDS } from '../src/contracts/coords.ts';
import { DECK_THICKNESS, type RoadClass, type RoadGraph, type TileData } from '../src/contracts/types.ts';
import { polygonIndex } from './land.ts';
import { inPolygon, boxOf, type Polygon } from './lib/geo.ts';
import { WORLD_DIR } from './lib/paths.ts';
import { Grid } from './lib/spatial.ts';
import { heightSampler } from './terrain.ts';
import { loadWater } from './water.ts';

export interface Fault { x: number; z: number; text: string; size: number }
export type Audit = Record<string, Fault[]>;

interface Seg {
  line: number; cls: RoadClass; width: number; deck: boolean;
  ax: number; az: number; ah: number; bx: number; bz: number; bh: number;
}

export const KINDS: Record<string, string> = {
  step: 'road ends at one place that differ in height by more than 0.4 m',
  airEnd: 'deck that ends in the air (more than 0.6 m up with nothing to carry on to)',
  steep: 'deck steeper than 13%',
  kink: 'deck that changes slope by more than 7% at one point',
  sunk: 'deck below the ground',
  lowWater: 'deck less than 1.5 m above water',
  lowRoad: 'deck over a road with less than 3.5 m of air',
  overlap: 'side-by-side or overlapping roads at different heights (0.35 to 3.5 m)',
  double: 'the same road drawn twice',
  wet: 'road on the ground running through water',
  stub: 'dead-end road shorter than 25 m, off the map edge',
  gap: 'dead end within 8 m of another road at its level',
  spike: 'centreline that turns back more than 100 degrees at a point',
  zigzag: 'centreline that swings one way and back within 12 m',
  building: 'road centreline running through a building',
};

const near = (v: number) => Math.round(v * 4);

export const audit = async (dir: string): Promise<Audit> => {
  const read = async (name: string) => JSON.parse(await readFile(join(dir, name), 'utf8')) as unknown;
  const bin = await readFile(join(dir, 'height.bin'));
  const heightAt = heightSampler(new Uint16Array(bin.buffer, bin.byteOffset, bin.byteLength / 2));
  const tiles: TileData[] = [];
  for (let iz = 0; iz < TILES_Z; iz++) {
    for (let ix = 0; ix < TILES_X; ix++) tiles.push(await read(`tiles/${ix}_${iz}.json`) as TileData);
  }
  const graph = await read('graph.json') as RoadGraph;
  const water = polygonIndex(await loadWater());
  const faults: Audit = Object.fromEntries(Object.keys(KINDS).map((k) => [k, [] as Fault[]]));
  const seen = new Set<string>();
  const add = (kind: string, x: number, z: number, size: number, text: string) => {
    // One fault of a kind per 12 m square, the worst.
    const key = `${kind} ${Math.round(x / 12)},${Math.round(z / 12)}`;
    const list = faults[kind]!;
    if (seen.has(key)) {
      const at = list.findIndex((f) => Math.round(f.x / 12) === Math.round(x / 12) && Math.round(f.z / 12) === Math.round(z / 12));
      if (at >= 0 && list[at]!.size < size) list[at] = { x, z, size, text };
      return;
    }
    seen.add(key);
    list.push({ x, z, size, text });
  };
  const edge = (x: number, z: number) => x < WORLD_BOUNDS.minX + 3 || x > WORLD_BOUNDS.maxX - 3
    || z < WORLD_BOUNDS.minZ + 3 || z > WORLD_BOUNDS.maxZ - 3;

  // Road lines in world metres, joined again where a tile border cut them.
  interface Line { cls: RoadClass; width: number; deck: boolean; landmark?: string; p: [number, number, number][] }
  const lines: Line[] = [];
  for (const tile of tiles) {
    const { ox, oz } = tileOrigin(tile.ix, tile.iz);
    for (const { pts, deck, cls, width, landmark } of tile.roads) {
      const p = Array.from({ length: pts.length / 2 }, (_, i): [number, number, number] => {
        const x = ox + pts[i * 2]! / 10, z = oz + pts[i * 2 + 1]! / 10;
        return [x, z, deck ? deck[i]! / 10 : heightAt(x, z)];
      });
      lines.push({ cls, width, deck: !!deck, p, ...(landmark ? { landmark } : {}) });
    }
  }
  const onBorder = ([x, z]: [number, number, number]) =>
    Math.abs((x - WORLD_BOUNDS.minX) / 500 - Math.round((x - WORLD_BOUNDS.minX) / 500)) < 0.0005
    || Math.abs((z - WORLD_BOUNDS.minZ) / 500 - Math.round((z - WORLD_BOUNDS.minZ) / 500)) < 0.0005;
  const ends = new Map<string, { line: number; at: number }[]>();
  const vertices = new Map<string, number>();
  const key = (x: number, z: number) => `${near(x)},${near(z)}`;
  lines.forEach(({ p }, line) => {
    p.forEach(([x, z]) => vertices.set(key(x, z), (vertices.get(key(x, z)) ?? 0) + 1));
    for (const at of [0, p.length - 1]) {
      const k = key(p[at]![0], p[at]![1]);
      (ends.get(k) ?? ends.set(k, []).get(k)!).push({ line, at });
    }
  });

  const segs: Seg[] = [];
  const grid = new Grid<Seg>(40);
  lines.forEach(({ cls, width, deck, p }, line) => {
    for (let i = 1; i < p.length; i++) {
      const [ax, az, ah] = p[i - 1]!, [bx, bz, bh] = p[i]!;
      const seg = { line, cls, width, deck, ax, az, ah, bx, bz, bh };
      segs.push(seg);
      grid.add({ minX: Math.min(ax, bx), maxX: Math.max(ax, bx), minZ: Math.min(az, bz), maxZ: Math.max(az, bz) }, seg);
    }
  });
  const around = (x: number, z: number, r: number) => grid.near({ minX: x - r, maxX: x + r, minZ: z - r, maxZ: z + r });
  const project = (s: Seg, x: number, z: number) => {
    const dx = s.bx - s.ax, dz = s.bz - s.az;
    const t = Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / (dx * dx + dz * dz || 1)));
    return { t, d: Math.hypot(s.ax + dx * t - x, s.az + dz * t - z), h: s.ah + (s.bh - s.ah) * t };
  };

  // Joins, ends, slopes and shapes, from the graph (where a road carried over another has its own node).
  const nodes = new Map<number, { h: number; dx: number; dz: number; deck: boolean; cls: RoadClass }[]>();
  for (const { a, b, pts, deck, cls } of graph.edges) {
    const n = pts.length / 2;
    for (const [node, i, j] of [[a, 0, 1], [b, n - 1, n - 2]] as const) {
      const h = deck ? deck[i]! : heightAt(pts[i * 2]!, pts[i * 2 + 1]!);
      const dx = pts[j * 2]! - pts[i * 2]!, dz = pts[j * 2 + 1]! - pts[i * 2 + 1]!;
      (nodes.get(node) ?? nodes.set(node, []).get(node)!).push({ h, dx, dz, deck: !!deck, cls });
    }
  }
  for (const [node, list] of nodes) {
    const x = graph.nodes[node * 2]!, z = graph.nodes[node * 2 + 1]!;
    const heights = list.map((e) => e.h);
    const step = Math.max(...heights) - Math.min(...heights);
    if (step > 0.4) add('step', x, z, step, `graph node ${step.toFixed(1)} m`);
  }
  // Line ends in the tiles: what carries on from each.
  lines.forEach(({ cls, p, deck, landmark }, line) => {
    if (landmark) return;
    for (const at of [0, p.length - 1]) {
      const [x, z, h] = p[at]!;
      if (edge(x, z) || onBorder(p[at]!)) continue;
      const others = (ends.get(key(x, z)) ?? []).filter((e) => e.line !== line);
      // A line may also end part way along another.
      const touching = others.length > 0 || (vertices.get(key(x, z)) ?? 0) > 1;
      // Also carried on by a road it ends on top of (a copy of the deck that was not drawn twice).
      if (touching || around(x, z, 4).some((s) => { if (s.line === line) return false; const q = project(s, x, z); return q.d < 1.6 && Math.abs(q.h - h) < 0.35; })) continue;
      const height = h - heightAt(x, z);
      // A sidewalk that stops beside its road, at the road's height, is carried by it.
      const carried = cls === 'path' && around(x, z, 14).some((s) => {
        const q = project(s, x, z);
        return s.cls !== 'path' && s.deck && q.d < s.width / 2 + 5 && Math.abs(q.h - h) < 0.8;
      });
      // A footbridge may stop with a plain end beyond the road it crosses.
      const spans = cls === 'path' && p.some(([px, pz, ph], i) => i > 0 && around((px + p[i - 1]![0]) / 2, (pz + p[i - 1]![1]) / 2, 8).some((s) => {
        const q = project(s, (px + p[i - 1]![0]) / 2, (pz + p[i - 1]![1]) / 2);
        return s.cls !== 'path' && q.d < s.width / 2 && (ph + p[i - 1]![2]) / 2 - q.h > 4;
      }));
      if (deck && height > 0.6 && !carried && !spans) add('airEnd', x, z, height, `deck end ${height.toFixed(1)} m up (${cls})`);
      if (cls === 'path') continue;
      let length = 0;
      for (let i = 1; i < p.length; i++) length += Math.hypot(p[i]![0] - p[i - 1]![0], p[i]![1] - p[i - 1]![1]);
      if (length < 25 && !(ends.get(key(...(p[at ? 0 : p.length - 1]!.slice(0, 2) as [number, number]))) ?? []).some((e) => e.line === line && lines[line]!.cls === 'path')) {
        const otherEnd = p[at ? 0 : p.length - 1]!;
        if ((vertices.get(key(otherEnd[0], otherEnd[1])) ?? 0) > 1) add('stub', x, z, 25 - length, `${length.toFixed(0)} m ${cls} stub`);
      }
      for (const s of around(x, z, 10)) {
        if (s.line === line || s.cls === 'path') continue;
        const q = project(s, x, z);
        if (q.d > 0.3 && q.d < 8 && Math.abs(q.h - h) < 1.5) add('gap', x, z, 8 - q.d, `${cls} ends ${q.d.toFixed(1)} m from a ${s.cls}`);
      }
    }
  });

  for (const { cls, p, deck, landmark } of lines) {
    if (landmark) continue;
    const length = (i: number) => Math.hypot(p[i]![0] - p[i - 1]![0], p[i]![1] - p[i - 1]![1]);
    for (let i = 1; i < p.length; i++) {
      const [x, z, h] = p[i]!;
      const l = length(i);
      if (deck && l > 1.5) {
        const slope = (h - p[i - 1]![2]) / l;
        if (Math.abs(slope) > 0.13) add('steep', x, z, Math.abs(slope), `${(100 * slope).toFixed(0)}% over ${l.toFixed(0)} m (${cls})`);
        if (i + 1 < p.length && length(i + 1) > 1.5) {
          const change = (p[i + 1]![2] - h) / length(i + 1) - slope;
          if (Math.abs(change) > 0.07) add('kink', x, z, Math.abs(change), `slope changes ${(100 * change).toFixed(0)}% (${cls})`);
        }
      }
    }
    if (cls === 'path' || cls === 'lane') continue;
    for (let i = 1; i + 1 < p.length; i++) {
      const turn = (j: number) => {
        const ux = p[j]![0] - p[j - 1]![0], uz = p[j]![1] - p[j - 1]![1], vx = p[j + 1]![0] - p[j]![0], vz = p[j + 1]![1] - p[j]![1];
        return Math.atan2(ux * vz - uz * vx, ux * vx + uz * vz) * 180 / Math.PI;
      };
      const t = turn(i);
      if (length(i) < 0.5 || length(i + 1) < 0.5) continue;
      if (Math.abs(t) > 100) add('spike', p[i]![0], p[i]![1], Math.abs(t), `${t.toFixed(0)} degrees (${cls})`);
      else if (i + 2 < p.length && length(i + 1) < 12 && length(i + 2) > 0.5) {
        const next = turn(i + 1);
        if (Math.abs(t) > 25 && Math.abs(next) > 25 && t * next < 0) add('zigzag', p[i]![0], p[i]![1], Math.min(Math.abs(t), Math.abs(next)), `${t.toFixed(0)} then ${next.toFixed(0)} degrees over ${length(i + 1).toFixed(0)} m (${cls})`);
      }
    }
  }

  // Samples along every segment: the ground, water, what lies beneath and what lies beside.
  for (const s of segs) {
    const length = Math.hypot(s.bx - s.ax, s.bz - s.az);
    if (!length) continue;
    const ux = (s.bx - s.ax) / length, uz = (s.bz - s.az) / length;
    for (let d = Math.min(1, length / 2); d < length; d += 3) {
      const t = d / length;
      const x = s.ax + (s.bx - s.ax) * t, z = s.az + (s.bz - s.az) * t, h = s.ah + (s.bh - s.ah) * t;
      if (edge(x, z)) continue;
      const ground = heightAt(x, z), wet = !!water(x, z);
      if (s.deck) {
        if (h < ground - 0.3 && !wet) add('sunk', x, z, ground - h, `${(ground - h).toFixed(1)} m under the ground (${s.cls})`);
        if (wet && h < ground + 1.5) add('lowWater', x, z, 1.5 - (h - ground), `${(h - ground).toFixed(1)} m over water (${s.cls})`);
      } else if (wet && s.cls !== 'path' && s.cls !== 'lane') add('wet', x, z, 1, `${s.cls} in water`);
      for (const o of around(x, z, 16)) {
        if (o.line === s.line) continue;
        const q = project(o, x, z);
        const ol = Math.hypot(o.bx - o.ax, o.bz - o.az) || 1;
        const cos = Math.abs(ux * (o.bx - o.ax) + uz * (o.bz - o.az)) / ol;
        const reach = (s.width + o.width) / 2;
        const interior = q.t > 0.02 && q.t < 0.98;
        // A path on the ground under the edge of a bridge is where it should be.
        if ((s.cls === 'path' && !s.deck) || (o.cls === 'path' && !o.deck)) continue;
        if (s.cls !== 'path' && o.cls !== 'path' && !interior) continue;
        const rise = h - q.h;
        if (cos > 0.93 && q.d < reach - 0.5 && (s.deck || o.deck)) {
          if (Math.abs(rise) > 0.35 && Math.abs(rise) < 3.5) add('overlap', x, z, Math.abs(rise), `${s.cls}${s.deck ? ' deck' : ''} beside ${o.cls}${o.deck ? ' deck' : ''}, ${q.d.toFixed(1)} m apart, ${Math.abs(rise).toFixed(1)} m ${rise > 0 ? 'higher' : 'lower'}`);
          if (q.d < 1.5 && Math.abs(rise) < 0.35 && s.line < o.line && interior && s.cls !== 'path' && o.cls !== 'path') add('double', x, z, 1.5 - q.d, `${s.cls} and ${o.cls} on one line`);
        }
        if (s.deck && cos < 0.7 && q.d < 2 && interior && s.cls !== 'path' && o.cls !== 'path' && rise > 0.5 && rise - DECK_THICKNESS < 3.5) {
          add('lowRoad', x, z, 4.5 - rise, `${(rise - DECK_THICKNESS).toFixed(1)} m of air over a ${o.cls} (${s.cls} above)`);
        }
      }
    }
  }

  // Buildings the centreline runs into.
  const solid = new Grid<{ polygon: Polygon; bottom: number; top: number; id: number }>(50);
  for (const tile of tiles) {
    const { ox, oz } = tileOrigin(tile.ix, tile.iz);
    const place = (r: number[]) => r.map((v, i) => v / 10 + (i % 2 ? oz : ox));
    for (const b of tile.buildings) {
      if (b.landmark === 'peace-bridge') continue;
      for (const part of b.parts) {
        const polygon = { outer: place(part.ring), holes: (part.holes ?? []).map(place) };
        solid.add(boxOf(polygon.outer), { polygon, bottom: part.bottom === undefined ? -Infinity : part.bottom / 10, top: part.top / 10, id: b.id });
      }
    }
  }
  const inside = new Map<number, { x: number; z: number; metres: number }>();
  for (const s of segs) {
    if (s.cls === 'path') continue;
    const length = Math.hypot(s.bx - s.ax, s.bz - s.az);
    for (let d = 0.25; d < length; d += 0.5) {
      const t = d / length, x = s.ax + (s.bx - s.ax) * t, z = s.az + (s.bz - s.az) * t, h = s.ah + (s.bh - s.ah) * t;
      for (const b of solid.near({ minX: x, maxX: x, minZ: z, maxZ: z })) {
        if (b.bottom - h < 3.3 && b.top - h > 0.5 && inPolygon(b.polygon, x, z)) {
          const e = inside.get(b.id) ?? { x, z, metres: 0 };
          e.metres += 0.5;
          inside.set(b.id, e);
          break;
        }
      }
    }
  }
  for (const [id, e] of inside) faults['building']!.push({ x: e.x, z: e.z, size: e.metres, text: `building ${id}, ${Math.round(e.metres)} m` });
  for (const list of Object.values(faults)) list.sort((a, b) => b.size - a.size || a.x - b.x || a.z - b.z);
  return faults;
};

export const printAudit = (faults: Audit, show = 0, kinds: readonly string[] = Object.keys(KINDS)) => {
  for (const kind of kinds) {
    const list = faults[kind]!;
    const metres = kind === 'building' ? `, ${Math.round(list.reduce((n, f) => n + f.size, 0))} m` : '';
    console.log(`audit: ${String(list.length).padStart(5)} ${kind.padEnd(9)} ${KINDS[kind]}${metres}`);
    for (const f of list.slice(0, show)) console.log(`         ${f.x.toFixed(0)},${f.z.toFixed(0)}  ${f.text}`);
  }
};

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const at = args.indexOf('--list');
  const kind = at >= 0 ? args.splice(at, 2)[1]! : undefined;
  const faults = await audit(args[0] ? resolve(args[0]) : WORLD_DIR);
  if (kind) printAudit(faults, 400, [kind]);
  else printAudit(faults, 6);
}
