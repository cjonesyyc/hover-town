/**
 * Builds a World from the files in public/world/. Runs in Node and in the browser:
 * the caller supplies the way to read a file.
 */
import { addPiers, deckSpans, ORIGIN, tileOrigin } from '../contracts/index.ts';
import type { DeckSpan, Manifest, Place, PlacedBuilding, RoadGraph, SurfaceType, TileData, World } from '../contracts/index.ts';

const COLS = 901, ROWS = 601, STEP = 10, CELL = 50;
/** height.bin counts decimetres above 900 m. */
const heightOf = (v: number) => 900 + v / 10 - ORIGIN.elevation;

/** `hash` changes whenever the file does, so it can be part of a cached address. */
export type Read = (name: string, hash?: string) => Promise<ArrayBuffer>;

/** Finds things by place through 50 m cells. */
const createIndex = <T>(minX: number, minZ: number) => {
  const cells = new Map<number, T[]>();
  const each = (x0: number, z0: number, x1: number, z1: number, visit: (key: number) => void) => {
    for (let j = Math.floor((z0 - minZ) / CELL); j <= Math.floor((z1 - minZ) / CELL); j++) {
      for (let i = Math.floor((x0 - minX) / CELL); i <= Math.floor((x1 - minX) / CELL); i++) visit((j + 1000) * 10000 + i + 1000);
    }
  };
  return {
    add: (item: T, x0: number, z0: number, x1: number, z1: number) => each(x0, z0, x1, z1, (key) => {
      const list = cells.get(key);
      if (list) list.push(item);
      else cells.set(key, [item]);
    }),
    near: (x: number, z: number, r: number): T[] => {
      const found = new Set<T>();
      each(x - r, z - r, x + r, z + r, (key) => { for (const item of cells.get(key) ?? []) found.add(item); });
      return [...found];
    },
  };
};

export interface LoadedWorld extends World {
  manifest: Manifest;
  tileData: ReadonlyMap<string, TileData>;
  buildings: readonly PlacedBuilding[];
}

export const loadWorld = async (read: Read): Promise<LoadedWorld> => {
  const json = async <T>(name: string, hash?: string): Promise<T> => JSON.parse(new TextDecoder().decode(await read(name, hash))) as T;
  const manifest = await json<Manifest>('manifest.json');
  const { files } = manifest;
  const [heightBytes, surfaceBytes, graph, places, skyline, tiles] = await Promise.all([
    read('height.bin', files['height.bin']), read('surface.bin', files['surface.bin']),
    json<RoadGraph>('graph.json', files['graph.json']), json<Place[]>('places.json', files['places.json']),
    json<PlacedBuilding[]>('skyline.json', files['skyline.json']),
    Promise.all(manifest.tiles.map(({ ix, iz, hash }) => json<TileData>(`tiles/${ix}_${iz}.json`, hash))),
  ]);
  const heightView = new DataView(heightBytes);
  const heights = Float32Array.from({ length: COLS * ROWS }, (_, k) => heightOf(heightView.getUint16(k * 2, true)));
  const surface = new Uint8Array(surfaceBytes);
  const { minX, maxX, minZ, maxZ } = manifest.bounds;
  const clamp = (v: number, hi: number) => Math.min(hi, Math.max(0, v));

  const tileData = new Map(tiles.map((t) => [`${t.ix}_${t.iz}`, t]));
  const heightAt = (x: number, z: number): number => {
    const gx = clamp((x - minX) / STEP, (maxX - minX) / STEP), gz = clamp((z - minZ) / STEP, (maxZ - minZ) / STEP);
    const i = Math.min(COLS - 2, Math.floor(gx)), j = Math.min(ROWS - 2, Math.floor(gz));
    const u = gx - i, v = gz - j, at = j * COLS + i;
    return (heights[at]! * (1 - u) + heights[at + 1]! * u) * (1 - v) + (heights[at + COLS]! * (1 - u) + heights[at + COLS + 1]! * u) * v;
  };
  addPiers(tiles, heightAt);
  const buildings: PlacedBuilding[] = tiles.flatMap((t) => t.buildings.map((b) => ({ b, ...tileOrigin(t.ix, t.iz) })));
  const byPlace = createIndex<PlacedBuilding>(minX, minZ);
  const piers: PlacedBuilding[] = tiles.flatMap((t) => t.piers!.map((b) => ({ b, ...tileOrigin(t.ix, t.iz) })));
  for (const placed of [...buildings, ...piers]) {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const { ring } of placed.b.parts) for (let i = 0; i < ring.length; i += 2) {
      const x = placed.ox + ring[i]! / 10, z = placed.oz + ring[i + 1]! / 10;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
    }
    byPlace.add(placed, x0, z0, x1, z1);
  }
  const decks = createIndex<DeckSpan>(minX, minZ);
  for (const span of tiles.flatMap(deckSpans)) {
    const { a, b, width } = span, r = width / 2;
    decks.add(span, Math.min(a.x, b.x) - r, Math.min(a.z, b.z) - r, Math.max(a.x, b.x) + r, Math.max(a.z, b.z) + r);
  }

  return {
    manifest, tileData, buildings, bounds: manifest.bounds, graph, places, skyline,
    tiles: manifest.tiles.map(({ ix, iz }) => ({ ix, iz })),
    loadTile: (ix, iz) => {
      const t = tileData.get(`${ix}_${iz}`);
      return t ? Promise.resolve(t) : Promise.reject(new Error(`No tile ${ix}_${iz}`));
    },
    heightAt,
    surfaceAt: (x, z) => {
      const i = Math.round(clamp((x - minX) / STEP, COLS - 1)), j = Math.round(clamp((z - minZ) / STEP, ROWS - 1));
      return surface[j * COLS + i] as SurfaceType;
    },
    buildingsNear: byPlace.near,
    decksNear: decks.near,
  };
};
