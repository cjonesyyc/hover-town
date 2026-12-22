import type { PlacedBuilding, Ring, World } from '../contracts/index.ts';

/** One building part in world metres. Solid from its top down to `bottom`, which is −Infinity unless it is raised. */
export interface Prism {
  /** Outline first, then holes: flat [x,z,…]. */
  rings: Float64Array[];
  top: number;
  bottom: number;
  minX: number; maxX: number; minZ: number; maxZ: number;
}
/** How a circle meets a prism. `x,z` is the unit direction that leads out of it, `depth` how far. */
export interface Overlap { x: number; z: number; depth: number }

const toPrisms = ({ b, ox, oz }: PlacedBuilding): Prism[] => b.parts.map(({ ring, holes = [], top, bottom }) => {
  const place = (r: Ring) => Float64Array.from(r, (v, i) => (i % 2 ? oz : ox) + v / 10);
  const rings = [place(ring), ...holes.map(place)];
  const p: Prism = { rings, top: top / 10, bottom: bottom === undefined ? -Infinity : bottom / 10, minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
  const outline = rings[0]!;
  for (let i = 0; i < outline.length; i += 2) {
    p.minX = Math.min(p.minX, outline[i]!); p.maxX = Math.max(p.maxX, outline[i]!);
    p.minZ = Math.min(p.minZ, outline[i + 1]!); p.maxZ = Math.max(p.maxZ, outline[i + 1]!);
  }
  return p;
});

/** Finds prisms near a point, converting each building only once. */
export const createPrismFinder = (world: World) => {
  const known = new WeakMap<PlacedBuilding['b'], Prism[]>();
  return (x: number, z: number, r: number): Prism[] => {
    const found: Prism[] = [];
    for (const placed of world.buildingsNear(x, z, r)) {
      let prisms = known.get(placed.b);
      if (!prisms) known.set(placed.b, prisms = toPrisms(placed));
      for (const p of prisms) {
        if (x >= p.minX - r && x <= p.maxX + r && z >= p.minZ - r && z <= p.maxZ + r) found.push(p);
      }
    }
    return found;
  };
};

/** True inside the outline and outside every hole. */
export const contains = (p: Prism, x: number, z: number): boolean => {
  if (x < p.minX || x > p.maxX || z < p.minZ || z > p.maxZ) return false;
  let inside = false;
  for (const ring of p.rings) {
    for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
      const az = ring[i + 1]!, bz = ring[j + 1]!;
      if ((az > z) !== (bz > z) && x < ring[i]! + ((z - az) / (bz - az)) * (ring[j]! - ring[i]!)) inside = !inside;
    }
  }
  return inside;
};

/** Overlap of a circle with a prism seen from above, or null. */
export const overlap = (p: Prism, x: number, z: number, r: number): Overlap | null => {
  if (x < p.minX - r || x > p.maxX + r || z < p.minZ - r || z > p.maxZ + r) return null;
  let best = Infinity, nx = 0, nz = 0, ex = 0, ez = 0;
  for (const ring of p.rings) {
    for (let i = 0; i < ring.length; i += 2) {
      const j = (i + 2) % ring.length;
      const ax = ring[i]!, az = ring[i + 1]!;
      const dx = ring[j]! - ax, dz = ring[j + 1]! - az;
      const length2 = dx * dx + dz * dz;
      if (length2 === 0) continue;
      const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / length2));
      const gx = x - (ax + dx * t), gz = z - (az + dz * t);
      const d2 = gx * gx + gz * gz;
      if (d2 < best) { best = d2; nx = gx; nz = gz; ex = dz / Math.sqrt(length2); ez = -dx / Math.sqrt(length2); }
    }
  }
  const inside = contains(p, x, z);
  if (!inside && best >= r * r) return null;
  const d = Math.sqrt(best);
  // Exactly on an edge the direction comes from the ring order: solid is always on its right-hand side.
  if (d < 1e-6) return { x: ex, z: ez, depth: r };
  const sign = inside ? -1 : 1;
  return { x: (sign * nx) / d, z: (sign * nz) / d, depth: inside ? r + d : r - d };
};
