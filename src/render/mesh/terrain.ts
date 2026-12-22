import { hash2, light } from '../look.ts';

/** Grid spacing of the world's height data, metres. */
export const CELL = 10;
export const CELLS = 50;
/** Grid points per side sent to the worker: the tile's 51 plus one beyond each edge, for smooth normals. */
export const GRID = CELLS + 3;

/** Height at tile-local metres, blended like World.heightAt. */
export const gridHeight = (grid: Float32Array, x: number, z: number): number => {
  const gx = Math.min(GRID - 1.001, Math.max(0, x / CELL + 1));
  const gz = Math.min(GRID - 1.001, Math.max(0, z / CELL + 1));
  const i = Math.floor(gx), j = Math.floor(gz);
  const u = gx - i, v = gz - j;
  const at = j * GRID + i;
  return (grid[at]! * (1 - u) + grid[at + 1]! * u) * (1 - v) + (grid[at + GRID]! * (1 - u) + grid[at + GRID + 1]! * u) * v;
};

export interface TerrainData {
  position: Float32Array<ArrayBuffer>;
  /** Baked sunlight, 128 = 1.0. */
  shade: Uint8Array<ArrayBuffer>;
  minY: number;
  maxY: number;
}
export const buildTerrain = (grid: Float32Array): TerrainData => {
  const side = CELLS + 1;
  const position = new Float32Array(side * side * 3);
  const shade = new Uint8Array(side * side);
  let minY = Infinity, maxY = -Infinity;
  for (let j = 0, n = 0; j < side; j++) for (let i = 0; i < side; i++, n++) {
    const at = (j + 1) * GRID + i + 1;
    const y = grid[at]!;
    position[n * 3] = i * CELL; position[n * 3 + 1] = y; position[n * 3 + 2] = j * CELL;
    minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    const nx = grid[at - 1]! - grid[at + 1]!, nz = grid[at - GRID]! - grid[at + GRID]!, ny = 2 * CELL;
    const l = Math.hypot(nx, ny, nz);
    shade[n] = Math.min(255, 128 * light(nx / l, ny / l, nz / l));
  }
  return { position, shade, minY, maxY };
};

/** The same for every tile, so it is made once on the main thread and copied. */
export const terrainIndex = (): Uint16Array<ArrayBuffer> => {
  const side = CELLS + 1;
  const index = new Uint16Array(CELLS * CELLS * 6);
  for (let j = 0, n = 0; j < CELLS; j++) for (let i = 0; i < CELLS; i++) {
    const a = j * side + i;
    for (const v of [a, a + side, a + 1, a + 1, a + side, a + side + 1]) index[n++] = v;
  }
  return index;
};

/** x, y, z in tile metres, then kind + size (0…0.99) per tree. */
export const buildTrees = (trees: readonly number[], grid: Float32Array): Float32Array<ArrayBuffer> => {
  const out = new Float32Array((trees.length / 2) * 4);
  for (let i = 0; i < trees.length / 2; i++) {
    const x = trees[i * 2]! / 10, z = trees[i * 2 + 1]! / 10;
    const pick = hash2(trees[i * 2]!, trees[i * 2 + 1]!);
    const kind = pick < 0.45 ? 0 : pick < 0.65 ? 1 : pick < 0.9 ? 2 : 3;
    out.set([x, gridHeight(grid, x, z) - 0.2, z, kind + 0.99 * hash2(trees[i * 2 + 1]!, i)], i * 4);
  }
  return out;
};
