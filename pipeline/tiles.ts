// The 216 tiles. Each step adds to them; they are written once, in a fixed order.
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { TILES_X, TILES_Z, TILE_SIZE, tileOrigin } from '../src/contracts/coords.ts';
import type { TileData } from '../src/contracts/types.ts';
import { writeAtomic } from './lib/download.ts';
import { boxOf, clipRing, simplify, toTileRing, type Polygon } from './lib/geo.ts';

export const createTiles = (): TileData[] => Array.from({ length: TILES_X * TILES_Z }, (_, k) =>
  ({ ix: k % TILES_X, iz: Math.floor(k / TILES_X), buildings: [], roads: [], areas: [], trees: [] }));

export const tileIndex = (ix: number, iz: number) => iz * TILES_X + ix;

/** Cuts polygons (world metres) at the tile borders and adds them as areas of one kind. */
export const addAreas = (tiles: TileData[], kind: TileData['areas'][number]['kind'], polygons: readonly Polygon[]) => {
  const bounded = polygons.map((p) => ({ p, box: boxOf(p.outer) }));
  for (const tile of tiles) {
    const { ox, oz } = tileOrigin(tile.ix, tile.iz);
    const box = { minX: ox, maxX: ox + TILE_SIZE, minZ: oz, maxZ: oz + TILE_SIZE };
    for (const { p, box: own } of bounded) {
      if (own.maxX <= box.minX || own.minX >= box.maxX || own.maxZ <= box.minZ || own.minZ >= box.maxZ) continue;
      const cut = (ring: number[], hole: boolean) => toTileRing(simplify(clipRing(ring, box), 1), ox, oz, hole);
      const ring = cut(p.outer, false);
      if (!ring) continue;
      const holes = p.holes.map((h) => cut(h, true)).filter((h) => h !== null);
      tile.areas.push(holes.length ? { kind, ring, holes } : { kind, ring });
    }
  }
};

export const writeTiles = async (dir: string, tiles: readonly TileData[]) => {
  const folder = join(dir, 'tiles');
  await rm(folder, { recursive: true, force: true });
  await mkdir(folder, { recursive: true });
  await Promise.all(tiles.map((tile) => {
    tile.buildings.sort((a, b) => a.id - b.id);
    return writeAtomic(join(folder, `${tile.ix}_${tile.iz}.json`), JSON.stringify(tile));
  }));
};
