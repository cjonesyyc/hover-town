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
/** Bridges side by side, at most this far apart in height and across, have their piers in one row. */
const LEVEL = 1.5;
const BESIDE = 12;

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

  /** Piers placed so far, by cell. */
  const rows = new Map<string, { x: number; z: number; top: number; ux: number; uz: number; reach: number }[]>();
  /** How far along this deck, from here, the pier row of a bridge beside it stands; null without one. */
  const row = (x: number, z: number, top: number, ux: number, uz: number, side: number): number | null => {
    let best: number | null = null;
    for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) for (const p of rows.get(`${Math.floor(x / CELL) + k},${Math.floor(z / CELL) + j}`) ?? []) {
      const dx = p.x - x, dz = p.z - z, on = dx * ux + dz * uz;
      if (Math.abs(p.top - top) > LEVEL || Math.abs(p.ux * ux + p.uz * uz) < 0.94 || Math.abs(on) > EVERY / 2) continue;
      const across = Math.abs(dz * ux - dx * uz);
      if (across < 0.5 || across > side + p.reach + BESIDE) continue;
      if (best === null || Math.abs(on) < Math.abs(best)) best = on;
    }
    return best;
  };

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
      const stood: number[] = [];
      for (let n = 0; n < count; n++) for (const shift of [0, 0, 4, -4, 8, -8].map((v, k) => (k ? v : null))) {
        let where = ((n + 0.5) / count) * total + (shift ?? 0);
        if (shift === null) {
          let i = 0;
          while (i + 2 < at.length && where > along[i + 1]!) i++;
          const a = at[i]!, b = at[i + 1]!, l = along[i + 1]! - along[i]! || 1, t = (where - along[i]!) / l;
          const beside = row(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t, a.y + (b.y - a.y) * t - UNDER, (b.x - a.x) / l, (b.z - a.z) / l, (width / 2) * WIDE);
          if (beside === null) continue;
          where += beside;
          // Two of its own places may be nearest to the same row.
          if (stood.some((s) => Math.abs(s - where) < 1)) break;
        }
        if (where < 2 || where > total - 2) continue;
        if (stood.some((s) => Math.abs(s - where) < EVERY / 3)) continue;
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
        stood.push(where);
        const key = `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`, placed = { x, z, top, ux, uz, reach: side };
        const list = rows.get(key);
        if (list) list.push(placed);
        else rows.set(key, [placed]);
        break;
      }
    }
  }
};
