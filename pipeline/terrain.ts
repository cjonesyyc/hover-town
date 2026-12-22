// The 2 m LiDAR ground model, fetched section by section, and the 10 m world height grid.
import { WORLD_BOUNDS, ORIGIN } from '../src/contracts/coords.ts';
import { AREA } from './lib/area.ts';
import { BASE_URL, cached } from './lib/download.ts';
import { readDirectory, readEntry } from './lib/zip.ts';

const URL_DEM = `${BASE_URL}/api/views/eink-tu9p/files/6eacea69-c7bf-487e-8c2d-f16768ffcda4?download=true`;
const DEM_SIZE = 1593508367;
const TAIL = 1048576;

/** Township 24 range 1 covers most of the map; its west edge falls just short, so range 2's east column too. */
const SECTIONS = [
  ...Array.from({ length: 36 }, (_, i) => ({ section: i + 1, range: 1 })),
  ...[1, 12, 13, 24, 25, 36].map((section) => ({ section, range: 2 })),
];

export const GRID_W = 901;
export const GRID_H = 601;
export const STEP = 10;

export interface DemTile { cols: number; rows: number; e0: number; n0: number; cell: number; data: Float32Array }
export interface Dem {
  tiles: DemTile[];
  /** Elevation of the 2 m cell holding the point, or NaN. */
  at(e: number, n: number): number;
}

const parseAsc = (text: Buffer): DemTile => {
  const source = text.toString('latin1');
  const header: Record<string, number> = {};
  let at = 0;
  for (;;) {
    const end = source.indexOf('\n', at);
    const [key, value] = source.slice(at, end).trim().split(/\s+/) as [string, string];
    if (!/^[a-z_]+$/i.test(key)) break;
    header[key.toLowerCase()] = Number(value);
    at = end + 1;
  }
  const { ncols: cols = 0, nrows: rows = 0, xllcorner: e0 = 0, yllcorner: n0 = 0, cellsize: cell = 0 } = header;
  const nodata = header.nodata_value ?? -9999;
  const data = new Float32Array(cols * rows);
  let count = 0;
  for (const token of source.slice(at).split(/\s+/)) {
    if (!token) continue;
    const v = Number(token);
    data[count++] = v === nodata ? NaN : v;
  }
  if (count !== cols * rows || !cell) throw new Error(`Bad ASC grid: ${count} values for ${cols}×${rows}`);
  return { cols, rows, e0, n0, cell, data };
};

export const loadDem = async (): Promise<Dem> => {
  const tail = await cached('dem/zip-tail.bin', URL_DEM, `${DEM_SIZE - TAIL}-${DEM_SIZE - 1}`);
  const entries = readDirectory(tail, DEM_SIZE);
  const tiles = await Promise.all(SECTIONS.map(async ({ section, range }) => {
    const id = `S${String(section).padStart(2, '0')}24${String(range).padStart(2, '0')}5`;
    const entry = entries.find((e) => e.name.endsWith(`_${id}.asc`));
    if (!entry) throw new Error(`The DEM zip has no section ${id}`);
    return parseAsc(await readEntry(URL_DEM, entry, `dem/${id}.zipentry`));
  }));
  const used = tiles.filter((t) =>
    t.e0 < AREA.maxE + 50 && t.e0 + t.cols * t.cell > AREA.minE - 50 && t.n0 < AREA.maxN + 50 && t.n0 + t.rows * t.cell > AREA.minN - 50);
  console.log(`terrain: ${tiles.length} DEM sections read, ${used.length} overlap the map`);
  return {
    tiles: used,
    at: (e, n) => {
      for (const t of used) {
        const col = Math.floor((e - t.e0) / t.cell);
        const row = t.rows - 1 - Math.floor((n - t.n0) / t.cell);
        if (col < 0 || row < 0 || col >= t.cols || row >= t.rows) continue;
        const v = t.data[row * t.cols + col]!;
        if (!Number.isNaN(v)) return v;
      }
      return NaN;
    },
  };
};

export const gridEN = (i: number, j: number): [number, number] =>
  [ORIGIN.e + WORLD_BOUNDS.minX + i * STEP, ORIGIN.n - (WORLD_BOUNDS.minZ + j * STEP)];

/** Ground elevation (metres) at every grid point: the mean of the 2 m cells in the 10 m square round it. */
export const groundGrid = (dem: Dem): Float32Array => {
  const grid = new Float32Array(GRID_W * GRID_H);
  for (let j = 0; j < GRID_H; j++) {
    for (let i = 0; i < GRID_W; i++) {
      const [e, n] = gridEN(i, j);
      let sum = 0, count = 0;
      for (let dn = -4; dn <= 4; dn += 2) {
        for (let de = -4; de <= 4; de += 2) {
          const v = dem.at(e + de, n + dn);
          if (!Number.isNaN(v)) { sum += v; count++; }
        }
      }
      grid[j * GRID_W + i] = count ? sum / count : NaN;
    }
  }
  return grid;
};

/** Fills points without data from their neighbours, ring by ring. Returns how many there were. */
export const fillGaps = (grid: Float32Array): number => {
  let missing = [...grid.keys()].filter((k) => Number.isNaN(grid[k]!));
  const total = missing.length;
  if (total === grid.length) throw new Error('No elevation data at all');
  while (missing.length) {
    const filled: [number, number][] = [];
    for (const k of missing) {
      const i = k % GRID_W, j = (k - i) / GRID_W;
      const near = [[i - 1, j], [i + 1, j], [i, j - 1], [i, j + 1]]
        .filter(([a, b]) => a! >= 0 && b! >= 0 && a! < GRID_W && b! < GRID_H)
        .map(([a, b]) => grid[b! * GRID_W + a!]!)
        .filter((v) => !Number.isNaN(v));
      if (near.length) filled.push([k, near.reduce((s, v) => s + v, 0) / near.length]);
    }
    for (const [k, v] of filled) grid[k] = v;
    missing = missing.filter((k) => Number.isNaN(grid[k]!));
  }
  return total;
};

/** Bilinear height in world coordinates (metres), matching World.heightAt. */
export const heightSampler = (decimetres: Uint16Array) => (x: number, z: number): number => {
  const fx = Math.max(0, Math.min(GRID_W - 1, (x - WORLD_BOUNDS.minX) / STEP));
  const fz = Math.max(0, Math.min(GRID_H - 1, (z - WORLD_BOUNDS.minZ) / STEP));
  const i = Math.min(GRID_W - 2, Math.floor(fx)), j = Math.min(GRID_H - 2, Math.floor(fz));
  const u = fx - i, v = fz - j;
  const h = (a: number, b: number) => decimetres[b * GRID_W + a]!;
  const top = h(i, j) * (1 - u) + h(i + 1, j) * u;
  const bottom = h(i, j + 1) * (1 - u) + h(i + 1, j + 1) * u;
  return (top * (1 - v) + bottom * v) / 10 + 900 - ORIGIN.elevation;
};
