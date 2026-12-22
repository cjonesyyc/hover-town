// Lakes and watercourses: which grid points are water, and the height of the water surface there.
import { ORIGIN, WORLD_BOUNDS } from '../src/contracts/coords.ts';
import { lonLatToWorld } from './lib/area.ts';
import { cachedPages } from './lib/download.ts';
import { boxOf, type Polygon } from './lib/geo.ts';
import { rasterize, SUB } from './lib/raster.ts';
import { GRID_H, GRID_W, type Dem } from './terrain.ts';

interface WaterRow {
  ':id': string;
  feature_type?: string;
  lake_name?: string;
  multipolygon: { coordinates: [number, number][][][] };
}
export interface WaterPolygon extends Polygon { name: string }

/**
 * The whole dataset is small, so it is fetched once and filtered here. The service's spatial filters
 * lose the rivers: `within_box` wants a shape wholly inside, and `intersects` skipped some Bow polygons.
 */
export const loadWater = async (): Promise<WaterPolygon[]> => {
  const rows = await cachedPages<WaterRow>(
    'water', '47bt-eefd', ':id,feature_type,lake_name,multipolygon', 'multipolygon is not null', ':id', 1000);
  const flat = (ring: [number, number][]) => ring.slice(0, -1).flatMap(([lon, lat]) => lonLatToWorld(lon, lat));
  const all = rows.flatMap((row) => row.multipolygon.coordinates.map(([outer, ...holes]) =>
    ({ name: row.lake_name ?? '', outer: flat(outer!), holes: holes.map(flat) })));
  const polygons = all.filter(({ outer }) => {
    const box = boxOf(outer);
    return box.maxX > WORLD_BOUNDS.minX - 300 && box.minX < WORLD_BOUNDS.maxX + 300
      && box.maxZ > WORLD_BOUNDS.minZ - 300 && box.minZ < WORLD_BOUNDS.maxZ + 300;
  });
  console.log(`water: ${rows.length} records read, ${all.length} polygons, ${polygons.length} near the map (rest outside)`);
  return polygons;
};

export interface WaterGrid {
  /** 1 where the grid point is water. */
  mask: Uint8Array;
  /** Elevation of the water surface (metres) where `mask` is set. */
  level: Float32Array;
}

/** Radius, in grid points, of the median that removes bridge and bank noise from the water surface. */
const SMOOTH = 4;

export const waterGrid = (polygons: readonly WaterPolygon[], dem: Dem): WaterGrid => {
  const inside = new Uint8Array(GRID_W * GRID_H);
  const sum = new Float64Array(GRID_W * GRID_H);
  const counted = new Uint8Array(GRID_W * GRID_H);
  rasterize(polygons, (k, x, z) => {
    inside[k]!++;
    const v = dem.at(x + ORIGIN.e, ORIGIN.n - z);
    if (!Number.isNaN(v)) { sum[k]! += v; counted[k]!++; }
  });
  const mask = Uint8Array.from(inside, (n, k) => (n * 2 >= SUB * SUB && counted[k]! > 0 ? 1 : 0));
  const level = new Float32Array(GRID_W * GRID_H);
  for (let j = 0; j < GRID_H; j++) {
    for (let i = 0; i < GRID_W; i++) {
      if (!mask[j * GRID_W + i]) continue;
      const near: number[] = [];
      for (let b = Math.max(0, j - SMOOTH); b <= Math.min(GRID_H - 1, j + SMOOTH); b++) {
        for (let a = Math.max(0, i - SMOOTH); a <= Math.min(GRID_W - 1, i + SMOOTH); a++) {
          const k = b * GRID_W + a;
          if (mask[k]) near.push(sum[k]! / counted[k]!);
        }
      }
      near.sort((x, y) => x - y);
      level[j * GRID_W + i] = near[near.length >> 1]!;
    }
  }
  return { mask, level };
};
