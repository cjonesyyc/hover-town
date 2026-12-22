// Scanline coverage of polygons on the 10 m world grid, using 5 × 5 samples (2 m) round each grid point.
import { WORLD_BOUNDS } from '../../src/contracts/coords.ts';
import { GRID_H, GRID_W, STEP } from '../terrain.ts';
import type { Polygon } from './geo.ts';

export const SUB = 5;

/**
 * Calls `visit` once for every 2 m sample inside any of the polygons (world metres).
 * `k` is the grid point the sample belongs to.
 */
export const rasterize = (polygons: readonly Polygon[], visit: (k: number, x: number, z: number) => void) => {
  const spacing = STEP / SUB;
  const columns = GRID_W * SUB, rows = GRID_H * SUB;
  const x0 = WORLD_BOUNDS.minX - STEP / 2 + spacing / 2;
  const z0 = WORLD_BOUNDS.minZ - STEP / 2 + spacing / 2;
  const seen = new Uint8Array(columns * rows);
  for (const { outer, holes } of polygons) {
    const crossings = new Map<number, number[]>();
    for (const ring of [outer, ...holes]) {
      for (let i = 0; i < ring.length; i += 2) {
        const j = (i + 2) % ring.length;
        const ax = ring[i]!, az = ring[i + 1]!, bx = ring[j]!, bz = ring[j + 1]!;
        if (az === bz) continue;
        const first = Math.max(0, Math.ceil((Math.min(az, bz) - z0) / spacing));
        const last = Math.min(rows - 1, Math.ceil((Math.max(az, bz) - z0) / spacing) - 1);
        for (let row = first; row <= last; row++) {
          let list = crossings.get(row);
          if (!list) crossings.set(row, (list = []));
          list.push(ax + ((bx - ax) * (z0 + row * spacing - az)) / (bz - az));
        }
      }
    }
    crossings.forEach((xs, row) => {
      xs.sort((a, b) => a - b);
      for (let n = 0; n + 1 < xs.length; n += 2) {
        const first = Math.max(0, Math.ceil((xs[n]! - x0) / spacing));
        const last = Math.min(columns - 1, Math.ceil((xs[n + 1]! - x0) / spacing) - 1);
        for (let c = first; c <= last; c++) {
          if (seen[row * columns + c]) continue;
          seen[row * columns + c] = 1;
          visit(Math.floor(row / SUB) * GRID_W + Math.floor(c / SUB), x0 + c * spacing, z0 + row * spacing);
        }
      }
    });
  }
};
