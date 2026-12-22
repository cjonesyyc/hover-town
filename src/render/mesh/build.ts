import { tileOrigin } from '../../contracts/index.ts';
import type { RoadLine, TileData } from '../../contracts/index.ts';
import { addDeck, addPiersMesh } from './decks.ts';
import { addPeaceBridge, placeBuilding } from './landmarks.ts';
import { inside } from './rings.ts';
import { buildTerrain, buildTrees, type TerrainData } from './terrain.ts';
import { MeshWriter, type MeshData } from './writer.ts';

export interface TileMesh { terrain: TerrainData; solid: MeshData | null; trees: Float32Array<ArrayBuffer> }

/** All geometry of one tile. `grid` is described in terrain.ts; `nearby` are neighbours' roads that reach over the border. */
export const buildTile = (tile: TileData, grid: Float32Array, nearby: readonly RoadLine[] = []): TileMesh => {
  const out = new MeshWriter();
  const { ox, oz } = tileOrigin(tile.ix, tile.iz);
  const land = tile.areas.filter((a) => a.kind === 'commercial' || a.kind === 'industrial' || a.kind === 'residential');
  for (const b of tile.buildings) {
    const ring = b.parts[0]?.ring;
    if (!ring) continue;
    const zone = b.kind === 'other' ? land.find((a) => inside(a.ring, ring[0]!, ring[1]!))?.kind : undefined;
    placeBuilding(out, b, ox, oz, 0, 0, zone, grid);
  }
  addPiersMesh(out, tile.piers ?? []);
  const others = [...tile.roads, ...nearby];
  for (const road of tile.roads) {
    if (!road.deck) continue;
    if (road.landmark === 'peace-bridge') addPeaceBridge(out, road, ox, oz);
    else addDeck(out, road, grid, others);
  }
  return { terrain: buildTerrain(grid), solid: out.finish(), trees: buildTrees(tile.trees, grid) };
};
