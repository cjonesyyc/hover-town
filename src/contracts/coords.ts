import type { Bounds, DeckSpan, TileData, Vec3 } from './types.ts';

export const ORIGIN = { e: -4500, n: 5656500, elevation: 1040 } as const;
export const TILE_SIZE = 500;
export const TILES_X = 18;
export const TILES_Z = 12;
export const WORLD_BOUNDS: Bounds = { minX: -5500, maxX: 3500, minZ: -3000, maxZ: 3000 };

/** EPSG:3776 metres to world metres. */
export const toWorld = (e: number, n: number, elevation: number): Vec3 =>
  ({ x: e - ORIGIN.e, y: elevation - ORIGIN.elevation, z: ORIGIN.n - n });

export const tileAt = (x: number, z: number): { ix: number; iz: number } => ({
  ix: Math.floor((x - WORLD_BOUNDS.minX) / TILE_SIZE),
  iz: Math.floor((z - WORLD_BOUNDS.minZ) / TILE_SIZE),
});

/** NW corner of a tile in world metres. */
export const tileOrigin = (ix: number, iz: number): { ox: number; oz: number } => ({
  ox: WORLD_BOUNDS.minX + ix * TILE_SIZE,
  oz: WORLD_BOUNDS.minZ + iz * TILE_SIZE,
});

/** Blends two headings along the shortest arc. */
export const mixHeading = (a: number, b: number, t: number): number => {
  const turn = 2 * Math.PI;
  const diff = ((((b - a) % turn) + turn * 1.5) % turn) - Math.PI;
  return a + diff * t;
};

/** Twice the signed area of a flat ring. Positive = clockwise seen from above. */
export const ringArea2 = (ring: readonly number[]): number => {
  let sum = 0;
  for (let i = 0; i < ring.length; i += 2) {
    const j = (i + 2) % ring.length;
    sum += ring[i]! * ring[j + 1]! - ring[j]! * ring[i + 1]!;
  }
  return sum;
};

/** The solid bridge pieces of one tile, in world metres. */
export const deckSpans = (tile: Pick<TileData, 'ix' | 'iz' | 'roads'>): DeckSpan[] => {
  const { ox, oz } = tileOrigin(tile.ix, tile.iz);
  return tile.roads.flatMap(({ pts, deck, width }) => {
    const at = (i: number): Vec3 => ({ x: ox + pts[i * 2]! / 10, y: deck![i]! / 10, z: oz + pts[i * 2 + 1]! / 10 });
    return deck ? deck.slice(1).map((_, i) => ({ a: at(i), b: at(i + 1), width })) : [];
  });
};
