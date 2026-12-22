import * as THREE from 'three';
import type { Rgb } from './look.ts';

export type Point = readonly [number, number, number];

/** Flat-shaded coloured triangles. */
export class Shape {
  private readonly position: number[] = [];
  private readonly color: number[] = [];
  /** Corners counter-clockwise seen from outside. */
  face(tint: Rgb, ...p: Point[]): this {
    for (let i = 1; i + 1 < p.length; i++) for (const v of [p[0]!, p[i]!, p[i + 1]!]) {
      this.position.push(...v);
      this.color.push(tint[0] / 255, tint[1] / 255, tint[2] / 255);
    }
    return this;
  }
  /** Centre and size; `lean` shifts the top along z. */
  box(x: number, y: number, z: number, w: number, h: number, d: number, tint: Rgb, lean = 0): this {
    const at = (a: number, b: number, c: number): Point => [x + (a * w) / 2, y + (b * h) / 2, z + (c * d) / 2 + (b > 0 ? lean : 0)];
    return this
      .face(tint, at(-1, 1, 1), at(1, 1, 1), at(1, 1, -1), at(-1, 1, -1)).face(tint, at(-1, -1, -1), at(1, -1, -1), at(1, -1, 1), at(-1, -1, 1))
      .face(tint, at(-1, -1, 1), at(1, -1, 1), at(1, 1, 1), at(-1, 1, 1)).face(tint, at(1, -1, -1), at(-1, -1, -1), at(-1, 1, -1), at(1, 1, -1))
      .face(tint, at(1, -1, 1), at(1, -1, -1), at(1, 1, -1), at(1, 1, 1)).face(tint, at(-1, -1, -1), at(-1, -1, 1), at(-1, 1, 1), at(-1, 1, -1));
  }
  /** Skin over oval sections from front to back: z, half width, bottom, top. */
  loft(sections: readonly (readonly [number, number, number, number])[], sides: number, paint: (section: number, side: number) => Rgb): this {
    // Slightly boxy oval.
    const round = (v: number) => Math.sign(v) * Math.abs(v) ** 0.8;
    const point = (s: number, k: number): Point => {
      const [z, half, bottom, top] = sections[s]!;
      const a = ((k + 0.5) / sides) * 2 * Math.PI;
      return [round(Math.sin(a)) * half, (top + bottom) / 2 + (round(Math.cos(a)) * (top - bottom)) / 2, z];
    };
    for (let s = 0; s + 1 < sections.length; s++) for (let k = 0; k < sides; k++) {
      this.face(paint(s, k), point(s, k), point(s + 1, k), point(s + 1, k + 1), point(s, k + 1));
    }
    // Points run clockwise seen from behind, so counter-clockwise seen from the front.
    const end = (s: number) => Array.from({ length: sides }, (_, k) => point(s, k));
    this.face(paint(0, 0), ...end(0));
    this.face(paint(sections.length - 2, 0), ...end(sections.length - 1).reverse());
    return this;
  }
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.position, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.color, 3));
    g.computeVertexNormals();
    return g;
  }
}
