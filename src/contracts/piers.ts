import { tileOrigin } from './coords.ts';
import type { RoadLine, TileData } from './types.ts';

/** The deck slab's drawn thickness; piers end just inside it. */
const UNDER = 1;
/** Metres between piers, measured along the whole bridge. */
const EVERY = 28;
/** Lowest underside, in metres above the ground, that gets a pier. */
const LOWEST = 2.5;
/** Half the length of a pier along the road, and the share of the road's width it fills. */
const HALF_LONG = 0.7;
const WIDE = 0.7;
const CELL = 100;

interface Piece { road: RoadLine; ax: number; az: number; bx: number; bz: number; ah?: number; bh?: number }

const insideRing = (ring: readonly number[], x: number, z: number): boolean => {
  let hit = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const zi = ring[i + 1]!, zj = ring[j + 1]!;
    if (zi > z !== zj > z && x < ((ring[j]! - ring[i]!) * (z - zi)) / (zj - zi) + ring[i]!) hit = !hit;
  }
  return hit;
};

/**
 * Works out where bridge piers stand and stores them in each tile's `piers`, replacing any already there.
 * Piers keep off every road, lower bridge and railway beneath, whichever tile those are in.
 */
export const addPiers = (tiles: readonly TileData[], heightAt: (x: number, z: number) => number): void => {
  const cells = new Map<string, Piece[]>();
  for (const { ix, iz, roads } of tiles) {
    const { ox, oz } = tileOrigin(ix, iz);
    for (const road of roads) {
      if (road.cls === 'path') continue;
      const { pts, deck } = road, reach = road.width / 2 + 2;
      for (let i = 0; i + 3 < pts.length; i += 2) {
        const p: Piece = { road, ax: ox + pts[i]! / 10, az: oz + pts[i + 1]! / 10, bx: ox + pts[i + 2]! / 10, bz: oz + pts[i + 3]! / 10 };
        if (deck) { p.ah = deck[i / 2]! / 10; p.bh = deck[i / 2 + 1]! / 10; }
        for (let j = Math.floor((Math.min(p.az, p.bz) - reach) / CELL); j <= Math.floor((Math.max(p.az, p.bz) + reach) / CELL); j++) {
          for (let k = Math.floor((Math.min(p.ax, p.bx) - reach) / CELL); k <= Math.floor((Math.max(p.ax, p.bx) + reach) / CELL); k++) {
            const list = cells.get(`${k},${j}`);
            if (list) list.push(p);
            else cells.set(`${k},${j}`, [p]);
          }
        }
      }
    }
  }
  /** Does any other road pass here, more than 2 m below `top`? */
  const blocked = (self: RoadLine, x: number, z: number, top: number, ground: number) =>
    (cells.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`) ?? []).some(({ road, ax, az, bx, bz, ah, bh }) => {
      if (road === self) return false;
      const dx = bx - ax, dz = bz - az;
      const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
      if (Math.hypot(ax + dx * t - x, az + dz * t - z) > road.width / 2 + 1.5) return false;
      return (ah === undefined ? ground : ah + (bh! - ah) * t) < top - 2;
    });

  let id = 0;
  for (const tile of tiles) {
    const { ox, oz } = tileOrigin(tile.ix, tile.iz);
    const rails = tile.areas.filter((a) => a.kind === 'rail');
    tile.piers = [];
    for (const road of tile.roads) {
      const { deck, pts, width } = road;
      if (!deck || road.landmark) continue;
      const at = deck.map((d, i) => ({ x: ox + pts[i * 2]! / 10, y: d / 10, z: oz + pts[i * 2 + 1]! / 10 }));
      const along = [0];
      for (let i = 1; i < at.length; i++) along.push(along[i - 1]! + Math.hypot(at[i]!.x - at[i - 1]!.x, at[i]!.z - at[i - 1]!.z));
      const total = along.at(-1)!;
      const count = Math.round(total / EVERY);
      for (let n = 0; n < count; n++) for (const shift of [0, 4, -4, 8, -8]) {
        const where = ((n + 0.5) / count) * total + shift;
        if (where < 2 || where > total - 2) continue;
        let i = 0;
        while (i + 2 < at.length && where > along[i + 1]!) i++;
        const a = at[i]!, b = at[i + 1]!, l = along[i + 1]! - along[i]! || 1, t = (where - along[i]!) / l;
        const ux = (b.x - a.x) / l, uz = (b.z - a.z) / l;
        const x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t, top = a.y + (b.y - a.y) * t - UNDER, ground = heightAt(x, z);
        if (top - ground < LOWEST) break;
        const side = (width / 2) * WIDE;
        const spots = [-1, 0, 1].map((c) => [x - uz * side * c, z + ux * side * c] as const);
        if (spots.some(([sx, sz]) => blocked(road, sx, sz, top, ground) || rails.some((r) => insideRing(r.ring, (sx - ox) * 10, (sz - oz) * 10)))) continue;
        const corner = (s: number, c: number) => [x + ux * HALF_LONG * s - uz * side * c - ox, z + uz * HALF_LONG * s + ux * side * c - oz];
        const ring = [corner(1, -1), corner(1, 1), corner(-1, 1), corner(-1, -1)].flat().map((v) => Math.round(v * 10));
        const foot = Math.min(ground, ...spots.map(([sx, sz]) => heightAt(sx, sz))) - 1;
        tile.piers.push({ id: --id, kind: 'other', base: Math.floor(foot * 10), parts: [{ ring, top: Math.round(top * 10) }] });
        break;
      }
    }
  }
};
