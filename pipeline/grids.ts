// height.bin and surface.bin.
import { Surface, type SurfaceType } from '../src/contracts/types.ts';
import type { Polygon } from './lib/geo.ts';
import { rasterize, SUB } from './lib/raster.ts';
import { GRID_H, GRID_W } from './terrain.ts';
import type { WaterGrid } from './water.ts';

/** Metres. height.bin stores decimetres above this. */
const HEIGHT_DATUM = 900;

/** Ground height, replaced by the water surface where there is water. */
export const heightGrid = (ground: Float32Array, water: WaterGrid): Uint16Array => {
  const out = new Uint16Array(GRID_W * GRID_H);
  for (let k = 0; k < out.length; k++) {
    const elevation = water.mask[k] ? water.level[k]! : ground[k]!;
    const value = Math.round((elevation - HEIGHT_DATUM) * 10);
    if (!(value > 0 && value <= 0xffff)) throw new Error(`Elevation ${elevation} m at grid point ${k} is out of range`);
    out[k] = value;
  }
  return out;
};

/** `share` is how much of the 10 m square round a point the layer must cover to claim it. */
export interface Layer { surface: SurfaceType; polygons: readonly Polygon[]; share: number }

/**
 * Ground cover, later layers winning. Water goes on last, so under a bridge the answer is water.
 */
export const surfaceGrid = (water: WaterGrid, layers: readonly Layer[]): Uint8Array => {
  const out = new Uint8Array(GRID_W * GRID_H).fill(Surface.ground);
  for (const { surface, polygons, share } of layers) {
    const covered = new Uint8Array(GRID_W * GRID_H);
    rasterize(polygons, (k) => covered[k]!++);
    for (let k = 0; k < out.length; k++) if (covered[k]! >= share * SUB * SUB) out[k] = surface;
  }
  for (let k = 0; k < out.length; k++) if (water.mask[k]) out[k] = Surface.water;
  return out;
};

export const toLittleEndian = (values: Uint16Array): Buffer => {
  const out = Buffer.alloc(values.length * 2);
  values.forEach((v, i) => out.writeUInt16LE(v, i * 2));
  return out;
};
