import { Surface, type World } from '../contracts/index.ts';
import { bottomAt, createDeckFinder, createPrismFinder, overlap, topAt } from './buildings.ts';
import { createHeap } from './heap.ts';
import { clamp } from './math.ts';
import { along, makePath, type Path, type Spot } from './roads.ts';
import { RIVER, SITE } from './tuning.ts';

/** A way down the river. */
export interface Drift {
  path: Path;
  /** Metres to either side of the path, at a distance along it, that something may stray and still have open water around it. */
  spare(s: number): number;
}
export interface River {
  /** Places in open water from which something can drift, flat [x,z,…]. */
  spots: Float64Array;
  /** Metres from a place to where the river leaves the map. */
  left(spot: number): number;
  /** The way the water takes from a place, for at most this many metres. Null when there is no safe one that long. */
  drift(spot: number, metres: number): Drift | null;
}

/** Finds the rivers: open water that leaves the map, and which way each part of it flows. */
const build = (world: World): River => {
  const { minX, maxX, minZ, maxZ } = world.bounds, step = RIVER.grid;
  const cols = Math.floor((maxX - minX) / step) + 1, rows = Math.floor((maxZ - minZ) / step) + 1;
  const findParts = createPrismFinder(world), findDecks = createDeckFinder(world);
  const xOf = (k: number) => minX + (k % cols) * step, zOf = (k: number) => minZ + Math.floor(k / cols) * step;

  // Rough distance to the bank, in two sweeps over the map.
  const bank = new Float32Array(cols * rows);
  for (let k = 0; k < bank.length; k++) bank[k] = world.surfaceAt(xOf(k), zOf(k)) === Surface.water ? 1e6 : 0;
  const nearer = (k: number, i: number, j: number, far: number) => { if (i >= 0 && i < cols && j >= 0 && j < rows) bank[k] = Math.min(bank[k]!, bank[j * cols + i]! + far); };
  for (const way of [1, -1]) for (let n = 0; n < bank.length; n++) {
    const k = way === 1 ? n : bank.length - 1 - n;
    if (!bank[k]) continue;
    const i = k % cols, j = Math.floor(k / cols);
    nearer(k, i - way, j, step);
    nearer(k, i, j - way, step);
    nearer(k, i - 1, j - way, step * Math.SQRT2);
    nearer(k, i + 1, j - way, step * Math.SQRT2);
  }

  /** Nothing solid within r metres, and room to pass under a bridge. */
  const free = (x: number, z: number, r: number): boolean => {
    const level = world.heightAt(x, z);
    return !findParts(x, z, r).some((p) => p.bottom < level + RIVER.headroom && overlap(p, x, z, r))
      && !findDecks(x, z, r).some((p) => topAt(p, x, z) > level && bottomAt(p, x, z) < level + RIVER.headroom && overlap(p, x, z, r));
  };
  const inside = (x: number, z: number) => x >= minX + SITE.edge && x <= maxX - SITE.edge && z >= minZ + SITE.edge && z <= maxZ - SITE.edge;
  const open: number[] = [];
  for (let k = 0; k < bank.length; k++) if (bank[k]! - step >= RIVER.room && inside(xOf(k), zOf(k)) && free(xOf(k), zOf(k), RIVER.solid)) open.push(k);
  const isOpen = new Set(open);
  const around = [-1, 1, -cols, cols, -cols - 1, -cols + 1, cols - 1, cols + 1];

  // Each body of water runs to its lowest place at the edge of the map. What does not reach the edge is a pond.
  const cost = new Map<number, number>(), left = new Map<number, number>(), next = new Map<number, number>(), seen = new Set<number>();
  for (const first of open) {
    if (seen.has(first)) continue;
    const body = [first];
    seen.add(first);
    for (let n = 0; n < body.length; n++) for (const d of around) if (isOpen.has(body[n]! + d) && !seen.has(body[n]! + d)) { seen.add(body[n]! + d); body.push(body[n]! + d); }
    const level = (k: number) => world.heightAt(xOf(k), zOf(k));
    const ends = body.filter((k) => !inside(xOf(k) - step, zOf(k)) || !inside(xOf(k) + step, zOf(k)) || !inside(xOf(k), zOf(k) - step) || !inside(xOf(k), zOf(k) + step));
    if (!ends.length) continue;
    const mouth = ends.reduce((a, b) => (level(b) < level(a) - 0.05 || (Math.abs(level(a) - level(b)) <= 0.05 && (xOf(b) > xOf(a) || (xOf(b) === xOf(a) && bank[b]! > bank[a]!))) ? b : a));
    // From there upstream, keeping to the middle.
    const heap = createHeap();
    heap.push(mouth, 0);
    cost.set(mouth, 0);
    left.set(mouth, 0);
    while (heap.size) {
      const { value: k, at } = heap.pop();
      if (at > cost.get(k)!) continue;
      for (const d of around) {
        const to = k + d;
        if (!isOpen.has(to)) continue;
        const far = Math.hypot(xOf(to) - xOf(k), zOf(to) - zOf(k));
        const price = at + far * (1 + RIVER.middle * clamp(1 - bank[to]! / RIVER.wide, 0, 1));
        if (price >= (cost.get(to) ?? Infinity)) continue;
        cost.set(to, price);
        left.set(to, left.get(k)! + far);
        next.set(to, k);
        heap.push(to, price);
      }
    }
  }

  // Around the tip of an island the shortest way to the mouth can first go up one channel. The raft would float uphill, so nobody starts there.
  const highest = new Map<number, number>();
  for (const k of [...cost.keys()].sort((a, b) => left.get(a)! - left.get(b)!)) {
    const to = next.get(k);
    highest.set(k, Math.max(world.heightAt(xOf(k), zOf(k)), to === undefined ? -Infinity : highest.get(to)!));
  }
  const nodes = open.filter((k) => cost.has(k) && highest.get(k)! <= world.heightAt(xOf(k), zOf(k)) + RIVER.uphill);
  /** Metres that something the size of a raft can move from here in any direction, up to `stray`; −1 when it does not even fit. Exact, where the grid only guesses. */
  const spareAt = (x: number, z: number): number => {
    if (!inside(x, z)) return -1;
    let spare: number = RIVER.stray;
    for (let r = 0; r <= RIVER.raft + spare; r += 1.5) for (let i = 0, n = Math.max(1, Math.ceil(r * 4)); i < n; i++) {
      const a = (i / n) * 2 * Math.PI;
      if (world.surfaceAt(x + Math.cos(a) * r, z + Math.sin(a) * r) !== Surface.water) spare = Math.min(spare, r - 1.5 - RIVER.raft);
    }
    while (spare >= 0 && !free(x, z, RIVER.berth + spare)) spare -= 1;
    return spare < 0 ? -1 : spare;
  };
  return {
    spots: Float64Array.from(nodes.flatMap((k) => [xOf(k), zOf(k)])),
    left: (spot) => left.get(nodes[spot]!)!,
    drift: (spot, metres) => {
      let points: { x: number; z: number; y: number }[] = [];
      let k: number | undefined = nodes[spot]!;
      // The grid makes the way longer than it is.
      const until = left.get(k)! - metres * 1.15 - step * 2;
      while (k !== undefined && left.get(k)! >= until) { points.push({ x: xOf(k), z: zOf(k), y: 0 }); k = next.get(k); }
      // Rounds off the corners of the grid.
      for (let round = 0; round < RIVER.smooth; round++) points = points.map((p, i) => {
        const a = points[i - 1], b = points[i + 1];
        return a && b ? { x: (a.x + p.x * 2 + b.x) / 4, z: (a.z + p.z * 2 + b.z) / 4, y: 0 } : p;
      });
      if (points.length < 2) return null;
      const path = makePath(points, false), spare: number[] = [];
      if (path.length < metres) return null;
      for (let s = 0; s <= path.length + RIVER.check; s += RIVER.check) {
        const p = along(path, s), room = spareAt(p.x, p.z);
        if (room < 0) return null;
        spare.push(room);
      }
      return { path, spare: (s) => { const i = clamp(s / RIVER.check, 0, spare.length - 1); return Math.max(0, Math.min(spare[Math.floor(i)]!, spare[Math.ceil(i)]!) - RIVER.check / 4); } };
    },
  };
};
/** Where the water goes from here, as a unit direction. */
export const flowAt = (d: Drift, s: number): Spot => {
  const a = along(d.path, Math.max(0, s - 6)), b = along(d.path, Math.min(d.path.length, s + 6)), l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
  return { ...along(d.path, s), ux: (b.x - a.x) / l, uz: (b.z - a.z) / l };
};

/** Shared by every sim on the same map, like the roads. */
const known = new WeakMap<object, River>();
export const riverOf = (world: World): River => {
  let river = known.get(world.graph);
  if (!river) known.set(world.graph, river = build(world));
  return river;
};
