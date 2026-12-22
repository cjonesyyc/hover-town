import type { Building, RoadLine } from '../../contracts/index.ts';
import { light, type Rgb } from '../look.ts';
import { layerIndex } from './layers.ts';
import { gridHeight } from './terrain.ts';
import type { MeshWriter } from './writer.ts';

const WHITE: Rgb = [255, 255, 255];
const CONCRETE: Rgb = [236, 230, 216];
/** Lifts the surface clear of the painted ground where the deck meets the bank. */
const LIFT = 0.12;
const THICK = 1.1;
const RAIL = 1;

/** Does `test` hold for the height of any other road within `margin` metres of this spot? */
const meets = (roads: readonly RoadLine[], self: RoadLine, x: number, z: number, margin: number, ground: number, test: (height: number, road: RoadLine) => boolean): boolean => {
  const px = x * 10, pz = z * 10;
  for (const road of roads) {
    if (road === self) continue;
    const reach = road.width * 5 + margin * 10;
    for (let i = 0; i + 3 < road.pts.length; i += 2) {
      const ax = road.pts[i]!, az = road.pts[i + 1]!, dx = road.pts[i + 2]! - ax, dz = road.pts[i + 3]! - az;
      if (px < Math.min(ax, ax + dx) - reach || px > Math.max(ax, ax + dx) + reach || pz < Math.min(az, az + dz) - reach || pz > Math.max(az, az + dz) + reach) continue;
      const t = Math.min(1, Math.max(0, ((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz || 1)));
      if (Math.hypot(ax + dx * t - px, az + dz * t - pz) > reach) continue;
      if (test(road.deck ? (road.deck[i / 2]! + (road.deck[i / 2 + 1]! - road.deck[i / 2]!) * t) / 10 : ground, road)) return true;
    }
  }
  return false;
};
/** Bridge: road surface, solid sides with a low parapet and an underside. `others` are roads that may join it. */
export const addDeck = (out: MeshWriter, road: RoadLine, grid: Float32Array, others: readonly RoadLine[] = []): void => {
  const { deck, pts } = road;
  if (!deck || deck.length < 2) return;
  const n = deck.length;
  const half = road.width / 2;
  // Left and right edge points with mitred corners, then distance along the road.
  const px: number[] = [], pz: number[] = [], nx: number[] = [], nz: number[] = [], along: number[] = [0];
  for (let i = 0; i < n; i++) { px.push(pts[i * 2]! / 10); pz.push(pts[i * 2 + 1]! / 10); }
  for (let i = 0; i < n; i++) {
    let sx = 0, sz = 0;
    for (const j of [i - 1, i]) {
      if (j < 0 || j + 1 >= n) continue;
      const ex = px[j + 1]! - px[j]!, ez = pz[j + 1]! - pz[j]!;
      const l = Math.hypot(ex, ez) || 1;
      sx += -ez / l; sz += ex / l;
    }
    const inner = i > 0 && i + 1 < n;
    const k = inner ? 2 / Math.max(0.7, sx * sx + sz * sz) : 1;
    nx.push(sx * k); nz.push(sz * k);
    if (i > 0) along.push(along[i - 1]! + Math.hypot(px[i]! - px[i - 1]!, pz[i]! - pz[i - 1]!));
  }
  const y = deck.map((d) => d / 10 + LIFT);
  /** Edge or middle of the deck part-way (t) between points i and i + 1. */
  const spot = (i: number, t: number, side: number) => {
    const mix = (v: readonly number[]) => v[i]! + (v[i + 1]! - v[i]!) * t;
    return { x: mix(px) + mix(nx) * half * side, y: mix(y), z: mix(pz) + mix(nz) * half * side, along: mix(along) };
  };
  const strip = (i: number, aSide: number, aDrop: number, bSide: number, bDrop: number, tint: Rgb, layer: number, lit: number, road = false, from = 0, to = 1) => {
    // Faces the viewer who sees side a on the left when looking along the road.
    const point = (t: number, side: number, drop: number, u: number) => {
      const p = spot(i, t, side);
      return out.vert(p.x, p.y + drop, p.z, u, p.along / (road ? 12 : 8), tint, lit, layer);
    };
    out.quad(point(from, aSide, aDrop, 0), point(from, bSide, bDrop, 1), point(to, bSide, bDrop, 1), point(to, aSide, aDrop, 0));
  };
  const { asphalt, plain } = layerIndex;
  for (let i = 0; i + 1 < n; i++) {
    const l = along[i + 1]! - along[i]!;
    if (l < 0.01) continue;
    const rx = -(pz[i + 1]! - pz[i]!) / l, rz = (px[i + 1]! - px[i]!) / l;
    strip(i, -1, 0, 1, 0, WHITE, asphalt, light(0, 1, 0), true);
    strip(i, 1, -THICK, -1, -THICK, CONCRETE, plain, 0.4);
    for (const side of [1, -1]) {
      const outer = light(rx * side, 0, rz * side), inward = light(-rx * side, 0, -rz * side);
      // No parapet where another road joins at the same height.
      const steps = Math.max(1, Math.ceil(l / 2));
      const joined = (k: number) => {
        const p = spot(i, (k + 0.5) / steps, side);
        return meets(others, road, p.x, p.z, -0.4, gridHeight(grid, p.x, p.z), (h) => Math.abs(h - p.y) < 0.9);
      };
      for (let k = 0; k < steps;) {
        const open = joined(k);
        let end = k + 1;
        while (end < steps && joined(end) === open) end++;
        const from = k / steps, to = end / steps, low = -THICK, high = open ? 0 : RAIL;
        side > 0 ? strip(i, 1, high, 1, low, CONCRETE, plain, outer, false, from, to) : strip(i, -1, low, -1, high, CONCRETE, plain, outer, false, from, to);
        if (!open) side > 0 ? strip(i, 1, 0, 1, high, CONCRETE, plain, inward, false, from, to) : strip(i, -1, high, -1, 0, CONCRETE, plain, inward, false, from, to);
        k = end;
      }
    }
  }
};

/** The upright sides of bridge piers; their tops are inside the deck. */
export const addPiersMesh = (out: MeshWriter, piers: readonly Building[]): void => {
  for (const { base, parts } of piers) for (const { ring, top } of parts) for (let i = 0; i < ring.length; i += 2) {
    const j = (i + 2) % ring.length;
    const ax = ring[i]! / 10, az = ring[i + 1]! / 10, bx = ring[j]! / 10, bz = ring[j + 1]! / 10;
    const w = Math.hypot(bx - ax, bz - az), low = base / 10, high = top / 10;
    const lit = light((bz - az) / w, 0, (ax - bx) / w);
    const v = (x: number, y: number, z: number, u: number, shade: number) => out.vert(x, y, z, u, y / 8, CONCRETE, lit * shade, layerIndex.plain);
    out.quad(v(bx, low, bz, 0, 0.7), v(ax, low, az, w / 8, 0.7), v(ax, high, az, w / 8, 0.85), v(bx, high, bz, 0, 0.85));
  }
};
