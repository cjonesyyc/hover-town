import type { Ring } from '../../contracts/index.ts';

/** Is the point inside the ring? Same units for both. */
export const inside = (ring: readonly number[], x: number, z: number): boolean => {
  let hit = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const zi = ring[i + 1]!, zj = ring[j + 1]!;
    if (zi > z !== zj > z && x < ((ring[j]! - ring[i]!) * (z - zi)) / (zj - zi) + ring[i]!) hit = !hit;
  }
  return hit;
};

/** Moves every edge outwards by d (outlines clockwise, holes counter-clockwise, so holes shrink). Sharp corners are capped. */
export const offsetRing = (ring: readonly number[], d: number): number[] => {
  const n = ring.length;
  const out = new Array<number>(n);
  for (let i = 0; i < n; i += 2) {
    const p = (i + n - 2) % n, q = (i + 2) % n;
    const ax = ring[i]! - ring[p]!, az = ring[i + 1]! - ring[p + 1]!, bx = ring[q]! - ring[i]!, bz = ring[q + 1]! - ring[i + 1]!;
    const la = Math.hypot(ax, az) || 1, lb = Math.hypot(bx, bz) || 1;
    const nx = az / la + bz / lb, nz = -ax / la - bx / lb;
    const k = (2 * d) / Math.max(0.5, nx * nx + nz * nz);
    out[i] = ring[i]! + nx * k;
    out[i + 1] = ring[i + 1]! + nz * k;
  }
  return out;
};

export interface OrientedBox {
  /** Centre, long half-axis direction, half length along it, half width across it. */
  cx: number; cz: number; ux: number; uz: number; long: number; short: number;
}
/** Smallest rectangle around the ring that lines up with one of its edges. */
export const orientedBox = (ring: Ring | readonly number[]): OrientedBox => {
  let best = Infinity;
  const box: OrientedBox = { cx: 0, cz: 0, ux: 1, uz: 0, long: 0, short: 0 };
  for (let i = 0; i < ring.length; i += 2) {
    const j = (i + 2) % ring.length;
    let ux = ring[j]! - ring[i]!, uz = ring[j + 1]! - ring[i + 1]!;
    const l = Math.hypot(ux, uz);
    if (l < 1e-6) continue;
    ux /= l; uz /= l;
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (let k = 0; k < ring.length; k += 2) {
      const a = ring[k]! * ux + ring[k + 1]! * uz, b = ring[k + 1]! * ux - ring[k]! * uz;
      a0 = Math.min(a0, a); a1 = Math.max(a1, a); b0 = Math.min(b0, b); b1 = Math.max(b1, b);
    }
    if ((a1 - a0) * (b1 - b0) >= best) continue;
    best = (a1 - a0) * (b1 - b0);
    const a = (a0 + a1) / 2, b = (b0 + b1) / 2;
    const swap = b1 - b0 > a1 - a0;
    box.cx = a * ux - b * uz; box.cz = a * uz + b * ux;
    box.ux = swap ? -uz : ux; box.uz = swap ? ux : uz;
    box.long = Math.max(a1 - a0, b1 - b0) / 2; box.short = Math.min(a1 - a0, b1 - b0) / 2;
  }
  return box;
};
