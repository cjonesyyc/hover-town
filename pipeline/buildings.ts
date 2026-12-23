// Buildings by the four-step method in docs/data-sources.md.
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ORIGIN, TILES_X, TILES_Z, tileAt, tileOrigin } from '../src/contracts/coords.ts';
import type { Building, BuildingKind } from '../src/contracts/types.ts';
import { AREA, lonLatBox, lonLatToWorld } from './lib/area.ts';
import { cached, cachedPages, soqlUrl } from './lib/download.ts';
import { mergeFaces, parseFaces, type Face, type Loop } from './lib/faces.ts';
import { area, boxOf, centroid, inPolygon, inRing, insidePoints, polygonArea, ringDistance, simplify, toTileRing, type Box, type Polygon } from './lib/geo.ts';
import type { Grid } from './lib/spatial.ts';
import { clearStreets, laneOverlap, OVERHANG, raiseSkywalks, raiseTowerPod, type Corridor, type Part, type RaiseContext, type Raised } from './raised.ts';
import { RAW_DIR } from './lib/paths.ts';

const DATA_3D = 'cchr-krqg';
const DATA_2D = 'uc4c-6kbd';
/** Step 3: a rooftop point this close to an outline still belongs to it (metres). */
const NEAR = 1.5;
/** Step 4: buildings taller than this always use their 3D roof parts (metres). */
export const TALL = 30;
/** Step 4: allowed difference between the 3D and 2D footprint areas. */
const AREA_TOLERANCE = 0.25;
const BATCH = 200;

export interface Record3D {
  struct_id: string;
  grd_elev_min_z: string;
  grd_elev_max_z?: string;
  rooftop_elev_x: string;
  rooftop_elev_y: string;
  rooftop_elev_z: string;
  height_max: string;
  footprint_area?: string;
  lu_code?: string;
  place_name?: string;
}
interface Record2D { ':id': string; bldg_code?: string; multipolygon?: { coordinates: [number, number][][][] } }
export interface Outline extends Polygon { code: number; area: number; box: Box }

export const loadRecords = () => cachedPages<Record3D>(
  'buildings-3d', DATA_3D,
  'struct_id,grd_elev_min_z,grd_elev_max_z,rooftop_elev_x,rooftop_elev_y,rooftop_elev_z,height_max,footprint_area,lu_code,place_name',
  `rooftop_elev_x between ${AREA.minE} and ${AREA.maxE} and rooftop_elev_y between ${AREA.minN} and ${AREA.maxN}`,
  'struct_id',
);

export const loadOutlines = async (): Promise<Outline[]> => {
  const rows = await cachedPages<Record2D>(
    'buildings-2d', DATA_2D, ':id,bldg_code,multipolygon', `within_box(multipolygon, ${lonLatBox(100)})`, ':id');
  const flat = (ring: [number, number][]) => ring.slice(0, -1).flatMap(([lon, lat]) => lonLatToWorld(lon, lat));
  let empty = 0;
  const outlines = rows.flatMap((row) => {
    if (!row.multipolygon) empty++;
    return (row.multipolygon?.coordinates ?? []).map(([outer, ...holes]) => {
      const polygon = { outer: flat(outer!), holes: holes.map(flat) };
      return { ...polygon, code: Number(row.bldg_code ?? 14), area: polygonArea(polygon), box: boxOf(polygon.outer) };
    });
  });
  console.log(`buildings: ${rows.length} 2D records read, ${outlines.length} outlines, ${empty} without geometry`);
  return outlines;
};

/** Step 3: for each record, the index of the outline holding (or within 1.5 m of) its rooftop point. */
export const joinOutlines = (records: readonly Record3D[], outlines: readonly Outline[]): (number | undefined)[] => {
  const CELL = 50;
  const cells = new Map<string, number[]>();
  outlines.forEach(({ box }, index) => {
    for (let a = Math.floor((box.minX - NEAR) / CELL); a <= Math.floor((box.maxX + NEAR) / CELL); a++) {
      for (let b = Math.floor((box.minZ - NEAR) / CELL); b <= Math.floor((box.maxZ + NEAR) / CELL); b++) {
        const key = `${a},${b}`;
        const list = cells.get(key);
        if (list) list.push(index);
        else cells.set(key, [index]);
      }
    }
  });
  return records.map((r) => {
    const x = Number(r.rooftop_elev_x) - ORIGIN.e, z = ORIGIN.n - Number(r.rooftop_elev_y);
    const near = cells.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`) ?? [];
    let best: number | undefined;
    for (const i of near) {
      if (inPolygon(outlines[i]!, x, z) && (best === undefined || outlines[i]!.area < outlines[best]!.area)) best = i;
    }
    if (best !== undefined) return best;
    let distance = NEAR;
    for (const i of near) {
      const d = ringDistance(outlines[i]!.outer, x, z);
      if (d <= distance) { best = i; distance = d; }
    }
    return best;
  });
};

export type Reason = 'tall' | 'no outline' | 'area differs' | 'shared outline' | 'over a street';

/** Step 4: which records need their 3D `polygon`, and why. */
export const needPolygon = (
  records: readonly Record3D[], outlines: readonly Outline[], joined: readonly (number | undefined)[],
  overStreet: (outline: Outline) => boolean = () => false,
): Map<string, Reason> => {
  const claims = new Map<number, number>();
  for (const i of joined) if (i !== undefined) claims.set(i, (claims.get(i) ?? 0) + 1);
  const need = new Map<string, Reason>();
  records.forEach((r, n) => {
    const i = joined[n];
    const size = Number(r.footprint_area ?? 0);
    if (Number(r.height_max) > TALL) need.set(r.struct_id, 'tall');
    else if (i === undefined) need.set(r.struct_id, 'no outline');
    else if (!(Math.abs(size / outlines[i]!.area - 1) <= AREA_TOLERANCE)) need.set(r.struct_id, 'area differs');
    // Two records on one outline would otherwise be drawn twice on top of each other.
    else if (claims.get(i)! > 1) need.set(r.struct_id, 'shared outline');
    // Only the 3D walls can show that a skywalk has air under it.
    else if (/PLUS 15/.test(r.place_name ?? '') || overStreet(outlines[i]!)) need.set(r.struct_id, 'over a street');
  });
  return need;
};

type PolygonRow = { struct_id: string; polygon?: string };

/** The `polygon` text for each ID. Batches are cached, and earlier batches are reused whatever they held. */
export const loadPolygons = async (ids: readonly string[]): Promise<{ polygons: Map<string, string>; bytes: number }> => {
  const dir = join(RAW_DIR, 'polygons');
  const found = new Map<string, string>();
  const take = (rows: PolygonRow[]) => rows.forEach((r) => found.set(r.struct_id, r.polygon ?? ''));
  const files = await readdir(dir).catch(() => [] as string[]);
  for (const file of files.filter((f) => f.endsWith('.json')).sort()) {
    take(JSON.parse(await readFile(join(dir, file), 'utf8')) as PolygonRow[]);
  }
  const missing = ids.filter((id) => !found.has(id)).sort((a, b) => Number(a) - Number(b));
  const batches = Array.from({ length: Math.ceil(missing.length / BATCH) }, (_, i) => missing.slice(i * BATCH, (i + 1) * BATCH));
  await Promise.all(batches.map(async (batch) => {
    const name = createHash('sha1').update(batch.join()).digest('hex').slice(0, 16);
    const query = `select struct_id,polygon where struct_id in (${batch.join()}) limit ${BATCH}`;
    const body = await cached(`polygons/${name}.json`, soqlUrl(DATA_3D, query));
    take(JSON.parse(body.toString('utf8')) as PolygonRow[]);
  }));
  const polygons = new Map(ids.flatMap((id) => (found.has(id) ? [[id, found.get(id)!] as const] : [])));
  const bytes = [...polygons.values()].reduce((sum, p) => sum + p.length, 0);
  return { polygons, bytes };
};

/** A face no more than this far from level (m). */
const LEVEL = 0.1;

/**
 * Faces that are the underside of something raised, not a roof: level, with another face above, no face
 * below, and no wall going down from any corner.
 */
const undersides = (faces: readonly Face[]) => {
  const flat = faces.map((face) => {
    const zs = face.loops.flat().map((p) => p[2]);
    const [outer = [], ...holes] = face.loops.map((loop) => loop.flatMap(([lon, lat]) => lonLatToWorld(lon, lat)))
      .sort((a, b) => area(b) - area(a));
    const polygon = { outer, holes };
    return { face, polygon, low: Math.min(...zs), high: Math.max(...zs), size: outer.length ? area(outer) : 0 };
  });
  const key = (p: [number, number, number]) => `${p[0]} ${p[1]} ${p[2]}`;
  /** For each corner, the lowest point of any wall that uses it. */
  const wallLow = new Map<string, number>();
  for (const { face, low, size } of flat) {
    if (size > 0.05) continue;
    for (const loop of face.loops) {
      for (const p of loop) wallLow.set(key(p), Math.min(wallLow.get(key(p)) ?? Infinity, low));
    }
  }
  const found: { face: Face; polygon: Polygon; z: number }[] = [];
  for (const { face, polygon, low, high, size } of flat) {
    if (size <= 0.05 || high - low > LEVEL) continue;
    const wallBelow = face.loops.some((loop) => loop.some((p) => (wallLow.get(key(p)) ?? Infinity) < low - 0.5));
    if (wallBelow) continue;
    // Under something over most of its own area, so a terrace beside a tower does not count.
    const samples = insidePoints(polygon, 9);
    const covered = samples.filter(([x, z]) => flat.some((o) => o.size > 0.05 && o.low > high + 1 && inPolygon(o.polygon, x, z)));
    if (covered.length < 0.8 * samples.length) continue;
    // A face lower down under it (a ground floor, or a roof) means the model has a building there, not air.
    const filled = samples.filter(([x, z]) => flat.some((o) => o.size > 0.05 && o.high < low - 0.5 && o.high - o.low <= LEVEL && inPolygon(o.polygon, x, z)));
    if (filled.length <= 0.2 * samples.length) found.push({ face, polygon, z: high });
  }
  return found;
};

/** Faces smaller than this (m²) are pieces of a curved or sloped roof and are merged with neighbours. */
const SMALL_FACE = 30;
/** Merged pieces stay within one band of this height (metres), so domes and slopes keep their shape. */
const BAND = 4;

const sizeOf = (loop: Loop) => area(loop.flatMap(([lon, lat]) => lonLatToWorld(lon, lat)));

/** Convex hull of [x, z] points, at least 3 m across, for a mast or spire. */
const hull = (points: [number, number][]): number[] => {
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
  const ring = [...half(sorted), ...half([...sorted].reverse())].flat();
  if (ring.length >= 6 && area(ring) >= 9) return ring;
  const { minX, maxX, minZ, maxZ } = boxOf(points.flat());
  const x = (minX + maxX) / 2, z = (minZ + maxZ) / 2, r = 1.5;
  return [x - r, z - r, x + r, z - r, x + r, z + r, x - r, z + r];
};

/** Roof faces: every point above the floor, and wide enough seen from above not to be a wall. */
export const roofParts = (text: string, ground = -Infinity): { parts: Part[]; open: number; thin: number; mast: boolean } => {
  const all = parseFaces(text);
  let floor = Infinity, peak = -Infinity;
  for (const face of all) {
    for (const loop of face.loops) for (const p of loop) { floor = Math.min(floor, p[2]); peak = Math.max(peak, p[2]); }
  }
  const raised = (loop: Loop) => loop.every((p) => p[2] > floor + 0.5);
  let open = 0, thin = 0;
  for (const face of all) open += face.open;
  const floors = undersides(all);
  const isFloor = new Set(floors.map((f) => f.face));
  const faces = mergeFaces(all.filter((f) => !isFloor.has(f)), (face) => {
    const [loop] = face.loops;
    if (face.loops.length !== 1 || !loop || !raised(loop)) return undefined;
    const size = sizeOf(loop);
    // Walls have no area seen from above and must not join roofs together.
    if (size <= 0.05) return undefined;
    const zs = loop.map((p) => p[2]);
    const top = Math.max(...zs);
    // Level pieces at one height are one roof, whatever their size. (Negative keys keep them apart from bands.)
    if (top - Math.min(...zs) < 0.1) return -Math.round(top * 5);
    return size < SMALL_FACE ? Math.floor(top / BAND) : undefined;
  });
  const parts: Part[] = [];
  for (const face of faces) {
    const rings = face.loops
      .filter(raised)
      .map((loop) => {
        const ring = loop.flatMap(([lon, lat]) => lonLatToWorld(lon, lat));
        return { ring, size: area(ring), top: Math.max(...loop.map((p) => p[2])) };
      })
      .sort((a, b) => b.size - a.size);
    const own: Part[] = [];
    for (const { ring, size, top } of rings) {
      let length = 0;
      for (let i = 0; i < ring.length; i += 2) {
        const j = (i + 2) % ring.length;
        length += Math.hypot(ring[j]! - ring[i]!, ring[j + 1]! - ring[i + 1]!);
      }
      // Mean width under 0.3 m: a wall seen edge-on, or a sliver.
      if (size < 1 || (2 * size) / length < 0.3) { if (size > 0.05) thin++; continue; }
      // A loop inside a bigger loop of the same face is a hole in it.
      const around = own.find((p) => inRing(p.outer, ...centroid(ring)) && inRing(p.outer, ring[0]!, ring[1]!));
      if (around && !around.holes.some((h) => inRing(h, ...centroid(ring)))) around.holes.push(ring);
      else own.push({ outer: ring, holes: [], top });
    }
    parts.push(...own);
  }
  // A part with undersides beneath nearly all of it starts there, if that is well above the ground.
  const raisedFloors = floors.filter((f) => f.z > ground + 2.5);
  if (raisedFloors.length) {
    for (const part of parts) {
      const samples = insidePoints(part);
      const under = samples.map(([x, z]) =>
        Math.max(-Infinity, ...raisedFloors.filter((f) => f.z < part.top - 0.5 && inPolygon(f.polygon, x, z)).map((f) => f.z)));
      const covered = under.filter((z) => z > -Infinity).sort((a, b) => a - b);
      if (covered.length >= 0.9 * samples.length) part.bottom = covered[covered.length >> 1]!;
    }
  }
  // Masts and spires are drawn as upright fins with no roof. Stand a prism where they are.
  const covered = parts.reduce((top, p) => Math.max(top, p.top), -Infinity);
  const mast = parts.length > 0 && peak - covered > 1.5;
  if (mast) {
    const high = all.flatMap((face) => face.loops.flat()).filter((p) => p[2] > covered + 0.5);
    parts.push({ outer: hull(high.map(([lon, lat]) => lonLatToWorld(lon, lat))), holes: [], top: peak });
  }
  return { parts, open, thin, mast };
};

const INDUSTRIAL = /^I-/;
const COMMERCIAL = /^(C-|CC-|CR20|MU-)/;

export const kindOf = (code: number | undefined, landUse: string, height: number, size: number): BuildingKind => {
  if (code === 5 || code === 9) return 'garage';
  if (code === 10 || code === 11 || code === 13) return 'institution';
  if (code === 1 || code === 7 || code === 8) return 'other';
  if (height > 45) return 'tower';
  if (code === 12) return 'retail';
  if (INDUSTRIAL.test(landUse)) return 'industrial';
  if (/^S-(CI|CS|CRI|UN)/.test(landUse)) return 'institution';
  if (height > 18) return 'office';
  if (code === 2) return 'retail';
  if (code === 6) return 'house';
  if (/^(R-|H-GO|M-)/.test(landUse)) return size < 45 && height < 5 ? 'garage' : 'house';
  if (COMMERCIAL.test(landUse)) return 'retail';
  return 'other';
};

/** Buildings drawn by hand (R5), found by the City's old `place_name`. */
const LANDMARKS: [key: string, name: RegExp, minHeight: number][] = [
  ['calgary-tower', /HUSKY TOWER/, 150],
  ['the-bow', /THE BOW - NORTH TOWER/, 150],
  ['saddledome', /SADDLEDOME/, 10],
  ['bankers-hall', /^BANKERS HALL/, 150],
  ['telus-sky', /^TELUS SKY/, 150],
];

/** The area-weighted centre of a building's parts, which decides its tile. */
export const footprintCentre = (rings: readonly (readonly number[])[]): [number, number] => {
  let total = 0, x = 0, z = 0;
  for (const ring of rings) {
    const size = area(ring);
    const [cx, cz] = centroid(ring);
    total += size;
    x += cx * size;
    z += cz * size;
  }
  return total ? [x / total, z / total] : centroid(rings[0]!);
};

export interface Built { building: Building; ix: number; iz: number; record: Record3D }
export type Outcome =
  | { id: string; dropped: string }
  | { id: string; built: Built; source: 'outline' | 'roof parts' | 'outline fallback' };

export interface AssembleInput {
  raise: RaiseContext;
  corridors: Grid<Corridor>;
  lanes: Grid<Corridor>;
  records: readonly Record3D[];
  outlines: readonly Outline[];
  joined: readonly (number | undefined)[];
  need: ReadonlyMap<string, Reason>;
  polygons: ReadonlyMap<string, string>;
  heightAt: (x: number, z: number) => number;
}

export const assemble = ({ records, outlines, joined, need, polygons, heightAt, raise, corridors, lanes }: AssembleInput) => {
  const lifted: (Raised & { id: string })[] = [];
  let unsure = 0, high = 0, cut = 0, trimmed = 0;
  const overhung = new Set<Outcome["id"]>();
  const repairs = { openChains: 0, thinFaces: 0, partsTooLow: 0, baseLowered: 0, noRoofFace: 0, mastsAdded: 0 };
  const outcomes = records.map((record, n): Outcome => {
    const id = record.struct_id;
    const outline = joined[n] === undefined ? undefined : outlines[joined[n]!];
    const fromOutline = (): Part[] => (outline ? [{ ...outline, top: Number(record.rooftop_elev_z) }] : []);
    let parts: Part[];
    let source: 'outline' | 'roof parts' | 'outline fallback' = 'outline';
    if (need.has(id)) {
      const roof = roofParts(polygons.get(id) ?? '', Number(record.grd_elev_min_z));
      repairs.openChains += roof.open;
      repairs.thinFaces += roof.thin;
      if (roof.mast) repairs.mastsAdded++;
      parts = roof.parts;
      source = 'roof parts';
      if (!parts.length) {
        repairs.noRoofFace++;
        parts = fromOutline();
        source = 'outline fallback';
      }
    } else parts = fromOutline();
    if (!parts.length) return { id, dropped: 'no roof face and no outline' };

    // The base is the City's lowest ground, or lower where the terrain drawn under it dips (3 m at most).
    const ground = Number(record.grd_elev_min_z);
    let low = ground;
    for (const { outer } of parts) {
      for (let i = 0; i < outer.length; i += 2) low = Math.min(low, heightAt(outer[i]!, outer[i + 1]!) + ORIGIN.elevation);
    }
    const base = Math.max(low, ground - 3);
    if (base < ground - 0.5) repairs.baseLowered++;
    const tall = parts.filter((p) => p.top - ground >= 1.5);
    repairs.partsTooLow += parts.length - tall.length;
    if (!tall.length) return { id, dropped: 'less than 1.5 m above ground' };

    const landmark = LANDMARKS.find(([, name, min]) => Number(record.height_max) >= min && name.test(record.place_name ?? ''))?.[0];
    let shaped: Part[];
    if (landmark === 'calgary-tower') {
      const pod = raiseTowerPod(tall, ground);
      shaped = pod.parts;
      lifted.push(...pod.raised.map((r) => ({ ...r, id })));
    } else {
      const walks = raiseSkywalks(tall, base, raise, /PLUS 15/.test(record.place_name ?? ''));
      high += walks.high;
      shaped = walks.parts;
      unsure += walks.unsure;
      lifted.push(...walks.raised.map((r) => ({ ...r, id })));
      const open = clearStreets(shaped, corridors, raise.elevationAt);
      shaped = open.parts;
      cut += open.removed;
      lifted.push(...open.raised.map((r) => ({ ...r, id })));
      // Landmarks are drawn by hand and left as they are.
      if (!landmark && shaped.length && laneOverlap(shaped, lanes) >= OVERHANG) {
        const clear = clearStreets(shaped, lanes, raise.elevationAt);
        shaped = clear.parts;
        trimmed += clear.removed;
        overhung.add(id);
        lifted.push(...clear.raised.map((r) => ({ ...r, id })));
      }
    }
    if (!shaped.length) return { id, dropped: 'entirely below the clearance of a street under a Plus 15 span' };

    const [cx, cz] = footprintCentre(shaped.map((p) => p.outer));
    const { ix, iz } = tileAt(cx, cz);
    if (ix < 0 || iz < 0 || ix >= TILES_X || iz >= TILES_Z) return { id, dropped: 'centroid outside the map' };
    const { ox, oz } = tileOrigin(ix, iz);
    const built: Building['parts'] = [];
    for (const part of shaped) {
      const ring = toTileRing(simplify(part.outer, 0.3), ox, oz);
      if (!ring) continue;
      const holes = part.holes.map((h) => toTileRing(simplify(h, 0.3), ox, oz, true)).filter((h) => h !== null);
      const top = Math.round((part.top - ORIGIN.elevation) * 10);
      // Rounded up, so clearances are never shaved.
      const bottom = part.bottom === undefined ? undefined : Math.ceil((part.bottom - ORIGIN.elevation) * 10 - 1e-6);
      built.push({
        ring, ...(holes.length ? { holes } : {}), top,
        ...(bottom !== undefined && bottom > Math.round((base - ORIGIN.elevation) * 10) && bottom < top ? { bottom } : {}),
      });
    }
    if (!built.length) return { id, dropped: 'footprint smaller than the 0.1 m grid' };
    built.sort((a, b) => a.top - b.top || a.ring[0]! - b.ring[0]! || a.ring[1]! - b.ring[1]!);

    const height = Number(record.height_max);
    const building: Building = {
      id: Number(id),
      kind: kindOf(outline?.code, record.lu_code ?? '', height, Number(record.footprint_area ?? 0)),
      base: Math.round((base - ORIGIN.elevation) * 10),
      parts: built,
      ...(landmark ? { landmark } : {}),
    };
    return { id, built: { building, ix, iz, record }, source };
  });
  return { outcomes, repairs, lifted, unsure, high, cut, overhung, trimmed };
};
