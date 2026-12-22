// skyline.json, and the manifest that names every other file.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tileOrigin, WORLD_BOUNDS } from '../src/contracts/coords.ts';
import type { Manifest, PlacedBuilding, TileData } from '../src/contracts/types.ts';
import { TALL } from './buildings.ts';
import { writeAtomic } from './lib/download.ts';

export const ATTRIBUTION = 'Contains information licensed under the Open Government Licence – City of Calgary.';
export const WORLD_FILES = ['height.bin', 'surface.bin', 'graph.json', 'skyline.json', 'places.json'];

export const skylineOf = (tiles: readonly TileData[]): PlacedBuilding[] => tiles.flatMap((t) => t.buildings
  .filter((b) => b.parts.some((p) => p.top - b.base > TALL * 10))
  .map((b) => ({ b, ...tileOrigin(t.ix, t.iz) })))
  .sort((p, q) => p.b.id - q.b.id);

export const hashOf = async (path: string) => createHash('sha256').update(await readFile(path)).digest('hex').slice(0, 16);

export const writeManifest = async (dir: string, tiles: readonly TileData[], sources: Record<string, string>) => {
  const manifest: Manifest = {
    version: 1,
    bounds: WORLD_BOUNDS,
    tiles: await Promise.all(tiles.map(async ({ ix, iz }) => ({ ix, iz, hash: await hashOf(join(dir, 'tiles', `${ix}_${iz}.json`)) }))),
    files: Object.fromEntries(await Promise.all(WORLD_FILES.map(async (f) => [f, await hashOf(join(dir, f))] as const))),
    attribution: ATTRIBUTION,
    sources,
  };
  await writeAtomic(join(dir, 'manifest.json'), JSON.stringify(manifest));
};
