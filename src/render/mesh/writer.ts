import type { Rgb } from '../look.ts';

export interface MeshData {
  /** Metres from the tile's NW corner; y is world height. */
  position: Float32Array<ArrayBuffer>;
  uv: Float32Array<ArrayBuffer>;
  /** rgb = lit tint, a = texture layer (plus TALL_FLAG). */
  tint: Uint8Array<ArrayBuffer>;
  index: Uint32Array<ArrayBuffer>;
  /** minX, minY, minZ, maxX, maxY, maxZ */
  box: number[];
}

/** Shaded sides lean towards the blue of the sky. */
const COOL = 0.16;

/** Collects triangles into growing buffers. */
export class MeshWriter {
  private position = new Float32Array(3 * 4096);
  private uv = new Float32Array(2 * 4096);
  private tint = new Uint8Array(4 * 4096);
  private index = new Uint32Array(3 * 4096);
  private vertices = 0;
  private indices = 0;
  private readonly box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];

  vert(x: number, y: number, z: number, u: number, v: number, [r, g, b]: Rgb, light: number, layer: number): number {
    const i = this.vertices++;
    if (i * 3 + 3 > this.position.length) {
      this.position = grown(this.position, Float32Array);
      this.uv = grown(this.uv, Float32Array);
      this.tint = grown(this.tint, Uint8Array);
    }
    this.position[i * 3] = x; this.position[i * 3 + 1] = y; this.position[i * 3 + 2] = z;
    this.uv[i * 2] = u; this.uv[i * 2 + 1] = v;
    this.tint[i * 4] = Math.min(255, r * light); this.tint[i * 4 + 1] = Math.min(255, g * light); this.tint[i * 4 + 2] = Math.min(255, b * (light + Math.max(0, 1 - light) * COOL));
    this.tint[i * 4 + 3] = layer;
    const m = this.box;
    if (x < m[0]!) m[0] = x; if (y < m[1]!) m[1] = y; if (z < m[2]!) m[2] = z;
    if (x > m[3]!) m[3] = x; if (y > m[4]!) m[4] = y; if (z > m[5]!) m[5] = z;
    return i;
  }
  /** Counter-clockwise seen from the front. */
  tri(a: number, b: number, c: number): void {
    if (this.indices + 3 > this.index.length) this.index = grown(this.index, Uint32Array);
    this.index[this.indices++] = a; this.index[this.indices++] = b; this.index[this.indices++] = c;
  }
  /** Bottom left, bottom right, top right, top left, seen from the front. */
  quad(a: number, b: number, c: number, d: number): void { this.tri(a, b, c); this.tri(a, c, d); }
  finish(): MeshData | null {
    if (this.indices === 0) return null;
    return {
      position: this.position.slice(0, this.vertices * 3), uv: this.uv.slice(0, this.vertices * 2),
      tint: this.tint.slice(0, this.vertices * 4), index: this.index.slice(0, this.indices), box: this.box,
    };
  }
}
const grown = <T extends Float32Array | Uint8Array | Uint32Array>(old: T, Type: new (n: number) => T): T => {
  const next = new Type(old.length * 2);
  next.set(old);
  return next;
};
