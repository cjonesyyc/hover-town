import type { Building } from '../../contracts/index.ts';
import { light, type Rgb } from '../look.ts';
import type { MeshWriter } from './writer.ts';

export type P = readonly [number, number, number];

/** One flat face, corners counter-clockwise from the front. */
export const face = (out: MeshWriter, tint: Rgb, layer: number, pts: readonly P[], both = false): void => {
  const [a, b, c] = pts as [P, P, P];
  const nx = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]);
  const ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
  const nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const l = Math.hypot(nx, ny, nz) || 1;
  for (const s of both ? [1, -1] : [1]) {
    const ids = pts.map(([x, y, z]) => out.vert(x, y, z, (x + z) / 12, y / 12, tint, light((s * nx) / l, (s * ny) / l, (s * nz) / l), layer));
    for (let i = 1; i + 1 < ids.length; i++) s > 0 ? out.tri(ids[0]!, ids[i]!, ids[i + 1]!) : out.tri(ids[0]!, ids[i + 1]!, ids[i]!);
  }
};
/** Band of a round tower between two heights. */
export const drum = (out: MeshWriter, cx: number, cz: number, y0: number, r0: number, y1: number, r1: number, sides: number, tint: Rgb, layer: number): void => {
  const at = (k: number, y: number, r: number): P => [cx + Math.cos((k / sides) * 2 * Math.PI) * r, y, cz + Math.sin((k / sides) * 2 * Math.PI) * r];
  for (let k = 0; k < sides; k++) {
    const pts = [at(k + 1, y0, r0), at(k, y0, r0), at(k, y1, r1), at(k + 1, y1, r1)];
    face(out, tint, layer, r0 < 0.01 ? pts.slice(1) : r1 < 0.01 ? pts.slice(0, 3) : pts);
  }
};
export const cut = (b: Building, keep: (p: Building['parts'][number]) => boolean): Building => ({ ...b, parts: b.parts.filter(keep) });
/** The same, turned so that it faces roughly along `ahead`, whichever way round its corners are given. */
export const faceTo = (out: MeshWriter, tint: Rgb, layer: number, pts: readonly P[], ahead: P): void => {
  const [a, b, c] = pts as [P, P, P];
  const n = [
    (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]),
    (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]),
    (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]),
  ] as const;
  face(out, tint, layer, n[0] * ahead[0] + n[1] * ahead[1] + n[2] * ahead[2] < 0 ? [...pts].reverse() : pts);
};
