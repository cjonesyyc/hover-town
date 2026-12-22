import type { RoadLine } from '../../contracts/index.ts';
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
const PIER_EVERY = 28;

/** Bridge: road surface, solid sides with a low parapet, underside and piers. */
export const addDeck = (out: MeshWriter, road: RoadLine, grid: Float32Array): void => {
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
  const strip = (i: number, aSide: number, aDrop: number, bSide: number, bDrop: number, tint: Rgb, layer: number, lit: number, road = false) => {
    // Faces the viewer who sees side a on the left when looking along the road.
    const point = (j: number, side: number, drop: number, u: number) =>
      out.vert(px[j]! + nx[j]! * half * side, y[j]! + drop, pz[j]! + nz[j]! * half * side, u, along[j]! / (road ? 12 : 8), tint, lit, layer);
    out.quad(point(i, aSide, aDrop, 0), point(i, bSide, bDrop, 1), point(i + 1, bSide, bDrop, 1), point(i + 1, aSide, aDrop, 0));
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
      const [low, high] = [-THICK, RAIL];
      side > 0 ? strip(i, 1, high, 1, low, CONCRETE, plain, outer) : strip(i, -1, low, -1, high, CONCRETE, plain, outer);
      side > 0 ? strip(i, 1, 0, 1, high, CONCRETE, plain, inward) : strip(i, -1, high, -1, 0, CONCRETE, plain, inward);
    }
    const dx = (px[i + 1]! - px[i]!) / l, dz = (pz[i + 1]! - pz[i]!) / l;
    const piers = Math.floor(l / PIER_EVERY);
    for (let p = 1; p <= piers; p++) {
      const t = p / (piers + 1);
      const x = px[i]! + (px[i + 1]! - px[i]!) * t, z = pz[i]! + (pz[i + 1]! - pz[i]!) * t;
      const top = y[i]! + (y[i + 1]! - y[i]!) * t - THICK;
      const ground = gridHeight(grid, x, z) - 1;
      if (top - ground < 2) continue;
      const a = 0.9, b = half * 0.7;
      const corner = (s: number, c: number) => [x + dx * a * s + rx * b * c, z + dz * a * s + rz * b * c] as const;
      const ring = [corner(1, -1), corner(1, 1), corner(-1, 1), corner(-1, -1)];
      ring.forEach(([ax, az], k) => {
        const [bx, bz] = ring[(k + 1) % 4]!;
        const w = Math.hypot(bx - ax, bz - az);
        const lit = light((bz - az) / w, 0, (ax - bx) / w);
        const v = (px2: number, py: number, pz2: number, u: number, shade: number) => out.vert(px2, py, pz2, u, py / 8, CONCRETE, lit * shade, plain);
        out.quad(v(bx, ground, bz, 0, 0.7), v(ax, ground, az, w / 8, 0.7), v(ax, top, az, w / 8, 0.85), v(bx, top, bz, 0, 0.85));
      });
    }
  }
};
