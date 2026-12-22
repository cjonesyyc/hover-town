// The manifest that names every other file.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { WORLD_BOUNDS } from '../src/contracts/coords.ts';
import type { Manifest, TileData } from '../src/contracts/types.ts';
import { writeAtomic } from './lib/download.ts';

export const ATTRIBUTION = 'Contains information licensed under the Open Government Licence – City of Calgary.';
export const WORLD_FILES = ['height.bin', 'surface.bin', 'graph.json', 'places.json'];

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
