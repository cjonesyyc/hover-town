import type { PlacedBuilding, TileData } from '../../contracts/index.ts';
import { addBuilding, addBuildings } from './buildings.ts';
import { addDeck } from './decks.ts';
import { buildTerrain, buildTrees, type TerrainData } from './terrain.ts';
import { MeshWriter, type MeshData } from './writer.ts';

export interface TileMesh { terrain: TerrainData; solid: MeshData | null; trees: Float32Array<ArrayBuffer> }

/** All geometry of one tile. `grid` is described in terrain.ts. */
export const buildTile = (tile: TileData, grid: Float32Array): TileMesh => {
  const out = new MeshWriter();
  addBuildings(out, tile, grid);
  for (const road of tile.roads) if (road.deck) addDeck(out, road, grid);
  return { terrain: buildTerrain(grid), solid: out.finish(), trees: buildTrees(tile.trees, grid) };
};

/** Every tall building in one mesh, in world metres. */
export const buildSkyline = (skyline: readonly PlacedBuilding[]): MeshData | null => {
  const out = new MeshWriter();
  for (const { b, ox, oz } of skyline) addBuilding(out, b, ox, oz, undefined);
  return out.finish();
};
