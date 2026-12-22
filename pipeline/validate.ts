// Checks the built world. `node pipeline/validate.ts`
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ringArea2, TILES_X, TILES_Z, tileOrigin, toWorld, WORLD_BOUNDS } from '../src/contracts/coords.ts';
import { Surface, type Building, type TileData } from '../src/contracts/types.ts';
import { footprintCentre, loadRecords, TALL, type Record3D } from './buildings.ts';
import { inRing } from './lib/geo.ts';
import { PEACE_BRIDGE_ID } from './peace.ts';
import { checkRoadsAndPlaces } from './validate-world.ts';
import { WORLD_DIR } from './lib/paths.ts';
import { GRID_H, GRID_W, heightSampler } from './terrain.ts';

/** City heights from docs/plan.md, by struct_id. */
const KNOWN = [
  { name: 'Brookfield Place', id: 2300928, height: 243 },
  { name: 'The Bow', id: 1371763, height: 237 },
  { name: 'Calgary Tower', id: 1427271, height: 197 },
];
const MIN_PLACED = 0.97;
/** A point on 8 Avenue SW downtown, EPSG:3776. */
const DOWNTOWN = toWorld(-4800, 5656700, 0);

/** Grid points of one kind of surface connected (4 ways) to any of the starting points. */
const flood = (surface: Uint8Array, starts: number[]): Set<number> => {
  const seen = new Set(starts);
  const stack = [...starts];
  while (stack.length) {
    const k = stack.pop()!;
    const i = k % GRID_W;
    for (const n of [i > 0 ? k - 1 : -1, i < GRID_W - 1 ? k + 1 : -1, k - GRID_W, k + GRID_W]) {
      if (n >= 0 && n < surface.length && surface[n] === Surface.water && !seen.has(n)) { seen.add(n); stack.push(n); }
    }
  }
  return seen;
};

/** Area (m²) covered by any part, measured on a 1 m grid. */
const coveredArea = (b: Building): number => {
  const covered = new Set<string>();
  for (const { ring, holes } of b.parts) {
    const xs = ring.filter((_, i) => i % 2 === 0), zs = ring.filter((_, i) => i % 2 === 1);
    for (let x = Math.floor(Math.min(...xs) / 10) + 0.5; x * 10 < Math.max(...xs); x++) {
      for (let z = Math.floor(Math.min(...zs) / 10) + 0.5; z * 10 < Math.max(...zs); z++) {
        if (inRing(ring, x * 10, z * 10) && !holes?.some((h) => inRing(h, x * 10, z * 10))) covered.add(`${x},${z}`);
      }
    }
  }
  return covered.size;
};

export const validate = async (dir: string): Promise<boolean> => {
  let ok = true;
  const check = (passed: boolean, text: string) => {
    ok &&= passed;
    console.log(`${passed ? 'PASS' : 'FAIL'}  ${text}`);
  };

  // Terrain and water.
  const heightFile = await readFile(join(dir, 'height.bin'));
  const surface = new Uint8Array(await readFile(join(dir, 'surface.bin')));
  check(heightFile.length === GRID_W * GRID_H * 2 && surface.length === GRID_W * GRID_H,
    `height.bin and surface.bin cover ${GRID_W} × ${GRID_H} points`);
  const heights = Uint16Array.from({ length: GRID_W * GRID_H }, (_, k) => heightFile.readUInt16LE(k * 2));
  let low = Infinity, high = -Infinity, steepest = 0;
  for (let k = 0; k < heights.length; k++) {
    low = Math.min(low, heights[k]!);
    high = Math.max(high, heights[k]!);
    if (k % GRID_W) steepest = Math.max(steepest, Math.abs(heights[k]! - heights[k - 1]!));
    if (k >= GRID_W) steepest = Math.max(steepest, Math.abs(heights[k]! - heights[k - GRID_W]!));
  }
  check(low / 10 + 900 > 1000 && high / 10 + 900 < 1200,
    `no gaps; elevation ${(low / 10 + 900).toFixed(1)} to ${(high / 10 + 900).toFixed(1)} m, steepest 10 m step ${(steepest / 10).toFixed(1)} m`);
  const downtown = heightSampler(heights)(DOWNTOWN.x, DOWNTOWN.z) + 1040;
  check(downtown >= 1043 && downtown <= 1052, `downtown ground is ${downtown.toFixed(1)} m`);

  const column = (i: number) => Array.from({ length: GRID_H }, (_, j) => j * GRID_W + i).filter((k) => surface[k] === Surface.water);
  const bow = flood(surface, column(0).filter((k) => heights[k]! < 1600));
  check(column(GRID_W - 1).some((k) => bow.has(k)), `the Bow is unbroken from the west edge to the east edge (${bow.size} connected water points)`);
  const southEdge = Array.from({ length: GRID_W }, (_, i) => (GRID_H - 1) * GRID_W + i).filter((k) => surface[k] === Surface.water);
  check(southEdge.some((k) => bow.has(k)), 'the Elbow is unbroken from the south edge to the Bow');

  // Tiles and buildings.
  const names = (await readdir(join(dir, 'tiles'))).filter((n) => n.endsWith('.json')).sort();
  check(names.length === TILES_X * TILES_Z, `${names.length} tile files`);
  const placed = new Map<number, { b: Building; ox: number; oz: number }>();
  const bad = { rings: 0, direction: 0, heights: 0, bottoms: 0, duplicates: 0, wrongTile: 0, order: 0 };
  let parts = 0, points = 0, bytes = 0;
  const tiles: TileData[] = [];
  for (const name of names) {
    const text = await readFile(join(dir, 'tiles', name), 'utf8');
    bytes += text.length;
    const tile = JSON.parse(text) as TileData;
    tiles.push(tile);
    const { ox, oz } = tileOrigin(tile.ix, tile.iz);
    let last = 0;
    for (const area_ of tile.areas) {
      if ([area_.ring, ...(area_.holes ?? [])].some((r) => r.some((v) => v < 0 || v > 5000))) bad.rings++;
    }
    for (const b of tile.buildings) {
      if (placed.has(b.id)) bad.duplicates++;
      if (b.id <= last) bad.order++;
      last = b.id;
      placed.set(b.id, { b, ox, oz });
      for (const { ring, holes = [], top, bottom } of b.parts) {
        parts++;
        // Swapped or buried bottoms would trap the helicopter.
        if (bottom !== undefined && !(Number.isInteger(bottom) && bottom > b.base && bottom < top)) bad.bottoms++;
        for (const r of [ring, ...holes]) {
          points += r.length / 2;
          if (r.length < 6 || r.length % 2 || !r.every(Number.isInteger)) bad.rings++;
        }
        if (ringArea2(ring) <= 0 || holes.some((h) => ringArea2(h) >= 0)) bad.direction++;
        if (top <= b.base) bad.heights++;
      }
      const [cx, cz] = footprintCentre(b.parts.map((p) => p.ring));
      if (cx < -5 || cx > 5005 || cz < -5 || cz > 5005) bad.wrongTile++;
    }
  }
  check(Object.values(bad).every((n) => n === 0),
    `rings, directions, heights, IDs and tile ownership (${Object.entries(bad).map(([k, v]) => `${k} ${v}`).join(', ')})`);
  console.log(`      ${placed.size} buildings (one of them the hand-made Peace Bridge), ${parts} parts, ${points} outline points, ${(bytes / 1e6).toFixed(1)} MB of tiles uncompressed`);

  await checkRoadsAndPlaces(dir, tiles, heights, surface, check);

  const records = await loadRecords();
  const known = new Set(records.map((r) => Number(r.struct_id)));
  const extra = [...placed.keys()].filter((id) => !known.has(id));
  check(extra.length === 1 && extra[0] === PEACE_BRIDGE_ID, `every building is a City record except the Peace Bridge (${extra.length} extra)`);
  const share = records.filter((r) => placed.has(Number(r.struct_id))).length / records.length;
  check(share >= MIN_PLACED, `${(100 * share).toFixed(2)}% of ${records.length} 3D records placed (need ${100 * MIN_PLACED}%)`);

  const heightOf = (b: Building) => (Math.max(...b.parts.map((p) => p.top)) - b.base) / 10;
  for (const { name, id, height } of KNOWN) {
    const found = placed.get(id);
    const got = found ? heightOf(found.b) : NaN;
    check(Math.abs(got - height) <= 2, `${name}: ${got.toFixed(1)} m, City data ${height} m`);
  }

  // Every building over 30 m, one by one, against the City's height and footprint area.
  const tall = records.filter((r: Record3D) => Number(r.height_max) > TALL);
  const off: string[] = [];
  const ratios: number[] = [];
  for (const r of tall) {
    const found = placed.get(Number(r.struct_id));
    if (!found) { off.push(`${r.struct_id} ${r.place_name ?? ''}: missing`); continue; }
    const height = heightOf(found.b);
    const ratio = coveredArea(found.b) / Number(r.footprint_area);
    ratios.push(ratio);
    const city = Number(r.height_max);
    if (Math.abs(height - city) > 2 || Math.abs(ratio - 1) > 0.15) {
      off.push(`${r.struct_id} ${r.place_name ?? ''}: height ${height.toFixed(1)} / ${city.toFixed(1)} m, area ratio ${ratio.toFixed(2)}`);
    }
  }
  ratios.sort((a, b) => a - b);
  const at = (q: number) => ratios[Math.min(ratios.length - 1, Math.floor(q * ratios.length))]!.toFixed(2);
  check(off.length <= 0.05 * tall.length,
    `${tall.length - off.length} of ${tall.length} buildings over ${TALL} m are within 2 m and 15% area; area ratio 1st/50th/99th ${at(0.01)}/${at(0.5)}/${at(0.99)}`);
  for (const line of off) console.log(`      ${line}`);
  console.log(`      bounds x ${WORLD_BOUNDS.minX}…${WORLD_BOUNDS.maxX}, z ${WORLD_BOUNDS.minZ}…${WORLD_BOUNDS.maxZ}`);
  return ok;
};

if (process.argv[1] === import.meta.filename) process.exitCode = (await validate(WORLD_DIR)) ? 0 : 1;
