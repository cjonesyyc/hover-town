import { Surface, type World } from '../contracts/index.ts';

const CELL = 20;
/** Metres a new place must save before the advice changes, so that it does not hop about. */
const WORTH = 60;
/** Finds open water on the way to a fire. The list is made once; asking takes a fraction of a millisecond. */
export const createRiver = (world: World) => {
  const { minX, maxX, minZ, maxZ } = world.bounds;
  const wet = (x: number, z: number) => world.surfaceAt(x, z) === Surface.water;
  const underBridge = (x: number, z: number) => world.decksNear(x, z, 9).some(({ a, b, width }) => {
    const dx = b.x - a.x, dz = b.z - a.z, t = Math.min(1, Math.max(0, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)));
    return Math.hypot(a.x + dx * t - x, a.z + dz * t - z) < width / 2 + 9;
  });
  const spots: number[] = [];
  for (let z = minZ + CELL; z < maxZ - CELL; z += CELL) for (let x = minX + CELL; x < maxX - CELL; x += CELL) {
    // Not a puddle, nor right at the bank, nor beside a bridge.
    if (wet(x, z) && wet(x - 9, z) && wet(x + 9, z) && wet(x, z - 9) && wet(x, z + 9) && !underBridge(x, z)) spots.push(x, z);
  }
  const found = { x: NaN, z: NaN };
  /** Shortest way from the first point over water to the second. The same object every time, or null when there is no water at all. */
  return (x: number, z: number, toX: number, toZ: number): { x: number; z: number } | null => {
    const way = (px: number, pz: number) => Math.hypot(px - x, pz - z) + Math.hypot(px - toX, pz - toZ);
    let best = Infinity, at = -1;
    for (let i = 0; i < spots.length; i += 2) { const d = way(spots[i]!, spots[i + 1]!); if (d < best) { best = d; at = i; } }
    if (at < 0) return null;
    // `!(…)` also covers the first time.
    if (!(way(found.x, found.z) < best + WORTH)) { found.x = spots[at]!; found.z = spots[at + 1]!; }
    return found;
  };
};
/** Shows how much a number has just changed, for a few seconds. */
export const createChange = (ticks: number) => {
  let was = NaN, sum = 0, until = -Infinity;
  return (value: number, tick: number): number => {
    if (tick > until) sum = 0;
    if (value !== was) {
      if (was === was) { sum += value - was; until = tick + ticks; }
      was = value;
    }
    return sum;
  };
};
