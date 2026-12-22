import { ringArea2, TILE_SIZE } from '../../contracts/index.ts';
import type { TileData } from '../../contracts/index.ts';

/** Metres per cell of the built-up map, and cells per side sent for one tile: its own four plus one beyond each edge. */
export const URBAN_CELL = 125;
const PER_TILE = TILE_SIZE / URBAN_CELL;
export const URBAN_SIDE = PER_TILE + 2;
const REACH = 2;

/**
 * How built-up each part of the city is, from the floor area of buildings other than houses, blurred over a few blocks.
 * The data leaves many downtown lots without a land use; this decides whether they look like prairie or pavement.
 */
export const createUrbanMap = (tiles: readonly TileData[]): ((ix: number, iz: number) => Uint8Array) => {
  const cells = new Map<number, number>();
  const key = (i: number, j: number) => (j + 100) * 10000 + i + 100;
  for (const { ix, iz, buildings } of tiles) for (const { kind, parts } of buildings) {
    if (kind === 'house' || kind === 'garage' || !parts[0]) continue;
    const { ring } = parts[0];
    const area = Math.min(4000, parts.reduce((a, p) => Math.max(a, Math.abs(ringArea2(p.ring)) / 200), 0));
    const k = key(ix * PER_TILE + Math.floor(ring[0]! / 10 / URBAN_CELL), iz * PER_TILE + Math.floor(ring[1]! / 10 / URBAN_CELL));
    cells.set(k, (cells.get(k) ?? 0) + area / URBAN_CELL ** 2);
  }
  const at = (i: number, j: number): number => {
    let sum = 0;
    for (let v = -REACH; v <= REACH; v++) for (let u = -REACH; u <= REACH; u++) sum += cells.get(key(i + u, j + v)) ?? 0;
    const t = Math.min(1, Math.max(0, (sum / (2 * REACH + 1) ** 2 - 0.01) / 0.06));
    return t * t * (3 - 2 * t);
  };
  return (ix, iz) => Uint8Array.from({ length: URBAN_SIDE * URBAN_SIDE }, (_, n) =>
    255 * at(ix * PER_TILE + (n % URBAN_SIDE) - 1, iz * PER_TILE + Math.floor(n / URBAN_SIDE) - 1));
};
