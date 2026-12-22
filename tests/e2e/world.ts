// A World built from the files in public/world/, for tests. Runs in Node and in the browser:
// the caller supplies the way to read a file. buildingsNear uses a 50 m grid.
import { tileOrigin } from '../../src/contracts/index.ts';
import type { Manifest, Place, PlacedBuilding, RoadGraph, SurfaceType, TileData, World } from '../../src/contracts/index.ts';

const COLS = 901, ROWS = 601, STEP = 10, CELL = 50;
/** height.bin is decimetres above 900 m; world y 0 is 1040 m. */
const heightOf = (v: number) => 900 + v / 10 - 1040;

export type Read = (name: string) => Promise<ArrayBuffer>;

export interface LoadedWorld extends World {
  manifest: Manifest;
  tileData: ReadonlyMap<string, TileData>;
  buildings: readonly PlacedBuilding[];
}

export const loadWorld = async (read: Read): Promise<LoadedWorld> => {
  const json = async <T>(name: string): Promise<T> => JSON.parse(new TextDecoder().decode(await read(name))) as T;
  const manifest = await json<Manifest>('manifest.json');
  const [heightBytes, surfaceBytes, graph, places, skyline, tiles] = await Promise.all([
    read('height.bin'), read('surface.bin'), json<RoadGraph>('graph.json'), json<Place[]>('places.json'),
    json<PlacedBuilding[]>('skyline.json'),
    Promise.all(manifest.tiles.map(({ ix, iz }) => json<TileData>(`tiles/${ix}_${iz}.json`))),
  ]);
  const heightView = new DataView(heightBytes);
  const heights = Float32Array.from({ length: COLS * ROWS }, (_, k) => heightOf(heightView.getUint16(k * 2, true)));
  const surface = new Uint8Array(surfaceBytes);
  const { minX, maxX, minZ, maxZ } = manifest.bounds;
  const clamp = (v: number, hi: number) => Math.min(hi, Math.max(0, v));

  const tileData = new Map(tiles.map((t) => [`${t.ix}_${t.iz}`, t]));
  const buildings: PlacedBuilding[] = tiles.flatMap((t) => t.buildings.map((b) => ({ b, ...tileOrigin(t.ix, t.iz) })));
  const cells = new Map<number, PlacedBuilding[]>();
  const column = (x: number) => Math.floor((x - minX) / CELL), row = (z: number) => Math.floor((z - minZ) / CELL);
  const key = (i: number, j: number) => (j + 100) * 10000 + i + 100;
  for (const placed of buildings) {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const { ring } of placed.b.parts) for (let i = 0; i < ring.length; i += 2) {
      const x = placed.ox + ring[i]! / 10, z = placed.oz + ring[i + 1]! / 10;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
    }
    for (let j = row(z0); j <= row(z1); j++) for (let i = column(x0); i <= column(x1); i++) {
      const list = cells.get(key(i, j));
      if (list) list.push(placed);
      else cells.set(key(i, j), [placed]);
    }
  }

  return {
    manifest, tileData, buildings, bounds: manifest.bounds, graph, places, skyline,
    tiles: manifest.tiles.map(({ ix, iz }) => ({ ix, iz })),
    loadTile: (ix, iz) => {
      const t = tileData.get(`${ix}_${iz}`);
      return t ? Promise.resolve(t) : Promise.reject(new Error(`No tile ${ix}_${iz}`));
    },
    heightAt: (x, z) => {
      const gx = clamp((x - minX) / STEP, (maxX - minX) / STEP), gz = clamp((z - minZ) / STEP, (maxZ - minZ) / STEP);
      const i = Math.min(COLS - 2, Math.floor(gx)), j = Math.min(ROWS - 2, Math.floor(gz));
      const u = gx - i, v = gz - j, at = j * COLS + i;
      return (heights[at]! * (1 - u) + heights[at + 1]! * u) * (1 - v) + (heights[at + COLS]! * (1 - u) + heights[at + COLS + 1]! * u) * v;
    },
    surfaceAt: (x, z) => {
      const i = Math.round(clamp((x - minX) / STEP, COLS - 1)), j = Math.round(clamp((z - minZ) / STEP, ROWS - 1));
      return surface[j * COLS + i] as SurfaceType;
    },
    buildingsNear: (x, z, r) => {
      const found = new Set<PlacedBuilding>();
      for (let j = row(z - r); j <= row(z + r); j++) for (let i = column(x - r); i <= column(x + r); i++) {
        for (const placed of cells.get(key(i, j)) ?? []) found.add(placed);
      }
      return [...found];
    },
  };
};

/** Reads from public/world/ on disk. Node only. */
export const loadWorldFromDisk = async (): Promise<LoadedWorld> => {
  const { readFile } = await import('node:fs/promises');
  const dir = new URL('../../public/world/', import.meta.url);
  return loadWorld(async (name) => {
    const b = await readFile(new URL(name, dir));
    return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
  });
};
