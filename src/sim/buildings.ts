import { DECK_THICKNESS, type DeckSpan, type PlacedBuilding, type Ring, type World } from '../contracts/index.ts';

/** One building part or bridge piece in world metres. Solid from its top down to `bottom`, which is −Infinity unless it is raised. */
export interface Prism {
  /** Outline first, then holes: flat [x,z,…]. */
  rings: Float64Array[];
  top: number;
  bottom: number;
  minX: number; maxX: number; minZ: number; maxZ: number;
  /** Bridge pieces only: `top` and `bottom` are at `x,z` and change by `rise` per metre along the unit direction `ux,uz`. */
  deck?: { x: number; z: number; ux: number; uz: number; length: number; rise: number };
}
/** How a circle meets a prism. `x,z` is the unit direction that leads out of it, `depth` how far. */
export interface Overlap { x: number; z: number; depth: number }

export const prismsOf = ({ b, ox, oz }: PlacedBuilding): Prism[] => b.parts.map(({ ring, holes = [], top, bottom }) => {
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

const toDeck = ({ a, b, width }: DeckSpan): Prism[] => {
  const length = Math.hypot(b.x - a.x, b.z - a.z);
  if (length === 0) return [];
  const ux = (b.x - a.x) / length, uz = (b.z - a.z) / length;
  const sx = (-uz * width) / 2, sz = (ux * width) / 2;
  const ring = Float64Array.of(a.x - sx, a.z - sz, b.x - sx, b.z - sz, b.x + sx, b.z + sz, a.x + sx, a.z + sz);
  return [{
    rings: [ring], top: a.y, bottom: a.y - DECK_THICKNESS,
    minX: Math.min(a.x, b.x) - Math.abs(sx), maxX: Math.max(a.x, b.x) + Math.abs(sx),
    minZ: Math.min(a.z, b.z) - Math.abs(sz), maxZ: Math.max(a.z, b.z) + Math.abs(sz),
    deck: { x: a.x, z: a.z, ux, uz, length, rise: (b.y - a.y) / length },
  }];
};

/** How much higher a sloping deck is here than at its start. Beyond its ends it stays level, so pieces meet without a step. */
const riseAt = ({ deck }: Prism, x: number, z: number): number =>
  deck ? deck.rise * Math.min(deck.length, Math.max(0, (x - deck.x) * deck.ux + (z - deck.z) * deck.uz)) : 0;
export const topAt = (p: Prism, x: number, z: number): number => p.top + riseAt(p, x, z);
export const bottomAt = (p: Prism, x: number, z: number): number => p.bottom + riseAt(p, x, z);

/** Finds bridge pieces near a point, converting each only once. */
export const createDeckFinder = (world: World) => {
  const known = new WeakMap<DeckSpan, Prism[]>();
  return (x: number, z: number, r: number): Prism[] => {
    const found: Prism[] = [];
    for (const span of world.decksNear(x, z, r)) {
      let decks = known.get(span);
      if (!decks) known.set(span, decks = toDeck(span));
      for (const p of decks) if (x >= p.minX - r && x <= p.maxX + r && z >= p.minZ - r && z <= p.maxZ + r) found.push(p);
    }
    return found;
  };
};

/** Bridge piers come with the buildings and have negative IDs. */
export const isPier = ({ b }: PlacedBuilding) => b.id < 0;

/**
 * On bends and slopes a pier can stick out a little beside its deck or into the slab. Tucks it fully underneath,
 * so its top is never a ledge.
 */
const tuckUnder = (pier: Prism, decks: readonly Prism[]): Prism => {
  const ring = pier.rings[0]!, n = ring.length / 2;
  const mid = [0, 1].map((k) => ring.reduce((sum, v, i) => (i % 2 === k ? sum + v / n : sum), 0));
  for (let size = 1; size > 0.05; size -= 0.1) {
    const small = ring.map((v, i) => mid[i % 2]! + (v - mid[i % 2]!) * size);
    let top = pier.top, covered = true;
    for (let i = 0; i < small.length && covered; i += 2) {
      const x = small[i]!, z = small[i + 1]!;
      const over = decks.filter((d) => Math.abs(bottomAt(d, x, z) - pier.top) < DECK_THICKNESS && contains(d, x, z));
      covered = over.length > 0;
      for (const d of over) top = Math.min(top, bottomAt(d, x, z));
    }
    if (covered) return { ...pier, rings: [small], top };
  }
  return pier;
};

/** Finds building parts near a point, converting each building only once. */
export const createPrismFinder = (world: World, wanted: (b: PlacedBuilding) => boolean = () => true) => {
  const findDecks = createDeckFinder(world);
  const known = new WeakMap<PlacedBuilding['b'], Prism[]>();
  return (x: number, z: number, r: number): Prism[] => {
    const found: Prism[] = [];
    for (const placed of world.buildingsNear(x, z, r)) {
      if (!wanted(placed)) continue;
      let prisms = known.get(placed.b);
      if (!prisms) {
        prisms = prismsOf(placed);
        if (isPier(placed)) prisms = prisms.map((p) => tuckUnder(p, findDecks((p.minX + p.maxX) / 2, (p.minZ + p.maxZ) / 2, p.maxX - p.minX + p.maxZ - p.minZ)));
        known.set(placed.b, prisms);
      }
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
