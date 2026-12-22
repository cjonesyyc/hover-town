// The Peace Bridge is missing from the centreline data; its outline is in the City's Bridges dataset.
import { tileAt, tileOrigin } from '../src/contracts/coords.ts';
import type { Building } from '../src/contracts/types.ts';
import { orientedBox, toTileRing } from './lib/geo.ts';
import type { Point } from './network.ts';
import type { Run } from './roads.ts';
import { wktPolygons, type BridgeRow } from './sources.ts';

/** The City's bridge number for it ("7 Street NW / Bow River"). */
const NUMBER = '381.626';
/** Gentle arch above a straight line between the banks, and the least room over the water (m). */
const CAMBER = 1;
const OVER_WATER = 2;

export const peaceBridge = (
  rows: readonly BridgeRow[], heightAt: (x: number, z: number) => number, water: (x: number, z: number) => boolean,
): Run => {
  const wkt = rows.find((r) => r.bridge_no === NUMBER)?.multipolygon;
  if (!wkt) throw new Error('The Peace Bridge is missing from the bridge data');
  const { cx, cz, ux, uz, halfLength, halfWidth } = orientedBox(wktPolygons(wkt)[0]!.outer);
  // North end first. Each end moves outwards until it stands on dry ground.
  const north = uz > 0 ? -1 : 1;
  const end = (side: 1 | -1): Point => {
    for (let reach = halfLength; ; reach += 2) {
      const p: Point = [cx + ux * reach * side, cz + uz * reach * side];
      if (!water(...p)) return p;
      if (reach > halfLength + 30) throw new Error('The Peace Bridge does not reach a bank');
    }
  };
  const a = end(north), b = end(north === 1 ? -1 : 1);
  const steps = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 8);
  const pts = Array.from({ length: steps + 1 }, (_, i): Point => [a[0] + ((b[0] - a[0]) * i) / steps, a[1] + ((b[1] - a[1]) * i) / steps]);
  const h = pts.map((p, i) => {
    const t = i / steps;
    const line = heightAt(...a) * (1 - t) + heightAt(...b) * t + CAMBER * 4 * t * (1 - t);
    return i === 0 || i === steps ? heightAt(...p) : Math.max(line, water(...p) ? heightAt(...p) + OVER_WATER : heightAt(...p));
  });
  return { cls: 'path', name: 'Peace Bridge', pts, h, width: Math.round(halfWidth * 20) / 10, landmark: 'peace-bridge' };
};

/** Not a City record: far above any `struct_id`. */
export const PEACE_BRIDGE_ID = 900_000_001;
/** The top of the tube above the deck surface, as the renderer draws it (m). */
export const TUBE_HEIGHT = 4.9;
/** Longest piece of the tube (m). */
const PIECE = 4;

/**
 * The tube round the deck, made solid: short prisms from the deck surface to the roof, edge to edge. The
 * renderer draws the bridge from its road line and skips this building.
 */
export const peaceTube = ({ pts, h, width }: Run) => {
  const [a, b] = [pts[0]!, pts.at(-1)!];
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const nx = (-(b[1] - a[1]) / length) * (width! / 2), nz = ((b[0] - a[0]) / length) * (width! / 2);
  const pieces = pts.slice(1).flatMap((q, i) => {
    const p = pts[i]!;
    const count = Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / PIECE);
    const at = (k: number) => ({
      x: p[0] + ((q[0] - p[0]) * k) / count, z: p[1] + ((q[1] - p[1]) * k) / count, y: h![i]! + ((h![i + 1]! - h![i]!) * k) / count,
    });
    return Array.from({ length: count }, (_, k) => [at(k), at(k + 1)] as const);
  });
  const { ix, iz } = tileAt((a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
  const { ox, oz } = tileOrigin(ix, iz);
  const building: Building = {
    id: PEACE_BRIDGE_ID,
    kind: 'other',
    base: Math.floor((Math.min(...h!) - 1) * 10),
    parts: pieces.map(([p, q]) => {
      const ring = toTileRing([p.x + nx, p.z + nz, q.x + nx, q.z + nz, q.x - nx, q.z - nz, p.x - nx, p.z - nz], ox, oz)!;
      return { ring, bottom: Math.floor(Math.min(p.y, q.y) * 10), top: Math.round((Math.max(p.y, q.y) + TUBE_HEIGHT) * 10) };
    }),
    landmark: 'peace-bridge',
  };
  return { building, ix, iz };
};
