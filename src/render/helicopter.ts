import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Rgb } from './look.ts';
import { blobMaterial, discMaterial, horizonMaterial, propMaterial } from './materials.ts';

/** Metres from the helicopter's position (body centre) down to the bottom of the skids. */
export const SKIDS = 1.5;
const RED: Rgb = [206, 22, 44], CREAM: Rgb = [244, 234, 206], DARK: Rgb = [52, 56, 62], GLASS: Rgb = [84, 134, 166], SHINE: Rgb = [150, 196, 218], METAL: Rgb = [150, 154, 158];
type Point = readonly [number, number, number];

/** Flat-shaded coloured triangles. */
class Shape {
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

const SIDES = 12;
/** The Magpie: a small two-seater with a glass nose. */
export const bodyShape = (): THREE.BufferGeometry => {
  const s = new Shape();
  // Cabin. Side 0 is the top; the front upper part is glass.
  s.loft([
    [-2.75, 0.22, -0.55, -0.15], [-2.5, 0.62, -0.78, 0.25], [-1.9, 0.92, -0.92, 0.75], [-1, 1.05, -0.96, 1.08], [0.1, 1.08, -0.96, 1.16], [1.1, 1, -0.85, 1.14], [2, 0.6, -0.35, 1.02],
  ], SIDES, (section, side) => {
    const up = Math.cos(((side + 1) / SIDES) * 2 * Math.PI);
    if (section <= 2 && up > -0.3) return section === 1 && up > 0.6 ? SHINE : GLASS;
    if (section === 3 && up > -0.1 && up < 0.8) return GLASS;
    return up < -0.45 ? CREAM : RED;
  });
  // Engine housing, exhaust and mast.
  s.loft([[-0.7, 0.3, 0.95, 1.3], [-0.2, 0.5, 0.95, 1.55], [1.1, 0.5, 0.9, 1.55], [2, 0.3, 0.75, 1.25]], 8, () => CREAM);
  s.box(0, 1.35, 2.05, 0.34, 0.28, 0.5, DARK).box(0, 1.78, 0.1, 0.16, 0.6, 0.16, METAL).box(0, 2.08, 0.1, 0.5, 0.16, 0.5, DARK);
  // Tail boom with a cream band, stabiliser and swept fin.
  s.loft([[1.8, 0.42, 0.05, 0.95], [3.6, 0.27, 0.3, 0.88], [4.4, 0.23, 0.38, 0.86], [6.3, 0.14, 0.52, 0.82]], 8, (section) => (section === 1 ? CREAM : RED));
  s.box(0, 0.68, 5.1, 2.3, 0.08, 0.55, RED).box(1.15, 0.72, 5.15, 0.08, 0.5, 0.6, CREAM).box(-1.15, 0.72, 5.15, 0.08, 0.5, 0.6, CREAM);
  s.box(0, 1.28, 6.15, 0.12, 1.3, 0.7, RED, 0.55).box(0, 1.86, 6.62, 0.13, 0.24, 0.72, CREAM, 0.1).box(0, 0.25, 6.2, 0.1, 0.6, 0.5, CREAM, -0.25);
  // Skids: their undersides are exactly SKIDS below the origin.
  const low = -SKIDS + 0.06;
  for (const side of [-1, 1]) {
    s.box(side * 1.12, low, 0.1, 0.12, 0.12, 3.9, METAL).box(side * 1.12, low + 0.13, -1.98, 0.12, 0.26, 0.14, METAL, -0.1);
    for (const z of [-0.95, 1.05]) s.box(side * 1.12, -1.22, z, 0.09, 0.45, 0.1, DARK).box(side * 0.85, -0.98, z, 0.6, 0.1, 0.11, DARK);
  }
  s.box(0, -0.98, -1.5, 0.22, 0.16, 0.22, SHINE);
  return s.build();
};

const ROTOR_Y = 2.12;
const RADIUS = 5.2;
/** Shadow cells per side. Each corner takes the height of what lies below it. */
const CELLS = 8;

export const createHelicopter = () => {
  const material = propMaterial();
  const tint = material.uniforms.uTint!.value as THREE.Vector3;
  const disc = discMaterial();
  const body = new THREE.Mesh(bodyShape(), material);

  const blade = new Shape().box(0, 0, -RADIUS / 2, 0.3, 0.12, RADIUS, DARK).box(0, 0.002, -RADIUS + 0.2, 0.31, 0.13, 0.4, CREAM).build();
  const blades = mergeGeometries([0, 1, 2].map((k) => blade.clone().rotateY((k * 2 * Math.PI) / 3)));
  const rotor = new THREE.Mesh(blades, material);
  rotor.position.set(0, ROTOR_Y, 0.1);
  const tailBlades = new Shape().box(0, 0, 0, 0.05, 1.5, 0.14, DARK).box(0, 0, 0, 0.05, 0.14, 1.5, DARK).build();
  const tail = new THREE.Mesh(tailBlades, material);
  tail.position.set(0.2, 0.95, 6.35);
  const discs = new THREE.Mesh(mergeGeometries([
    new THREE.PlaneGeometry(RADIUS * 2, RADIUS * 2).rotateX(-Math.PI / 2).translate(0, ROTOR_Y, 0.1),
    new THREE.PlaneGeometry(1.5, 1.5).rotateY(Math.PI / 2).translate(0.24, 0.95, 6.35),
  ]), disc);
  const group = new THREE.Group();
  group.rotation.order = 'YXZ';
  group.add(body, rotor, tail, discs);

  const side = CELLS + 1;
  const spots = new Float32Array(side * side * 3);
  const uv = new Float32Array(side * side * 2);
  const index = new Uint16Array(CELLS * CELLS * 6);
  for (let j = 0, n = 0; j < side; j++) for (let i = 0; i < side; i++, n++) { uv[n * 2] = i / CELLS; uv[n * 2 + 1] = j / CELLS; }
  const spotAttribute = new THREE.BufferAttribute(spots, 3).setUsage(THREE.DynamicDrawUsage);
  const indexAttribute = new THREE.BufferAttribute(index, 1).setUsage(THREE.DynamicDrawUsage);
  const shadowGeometry = new THREE.BufferGeometry();
  shadowGeometry.setAttribute('position', spotAttribute);
  shadowGeometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  shadowGeometry.setIndex(indexAttribute);
  const shadowMaterial = blobMaterial();
  const shadow = new THREE.Mesh(shadowGeometry, shadowMaterial);
  shadow.frustumCulled = false;

  let spin = 0.4;
  return {
    group, shadow,
    /** From the cockpit only the blur of the rotor overhead is drawn. */
    setInside: (inside: boolean) => { body.visible = tail.visible = rotor.visible = !inside; },
    animate: (effort: number, wrecked: boolean, dt: number) => {
      spin = (spin + dt * (wrecked ? 0 : 8 + effort * 26)) % (2 * Math.PI);
      // Bent and still after a crash, and sooty.
      rotor.rotation.set(wrecked ? 0.16 : 0, spin, wrecked ? -0.1 : 0);
      tail.rotation.x = spin * 3;
      disc.uniforms.uStrength!.value = wrecked ? 0 : 1;
      if (wrecked) tint.set(0.34, 0.33, 0.35); else tint.set(1, 1, 1);
    },
    /** Drapes the shadow over ground and roofs. Fainter and wider with height. */
    placeShadow: (x: number, z: number, above: number, floor: (x: number, z: number) => number) => {
      const size = 9 + Math.min(12, above * 0.08);
      shadow.position.set(x, 0, z);
      shadowMaterial.uniforms.uStrength!.value = 0.55 / (1 + above / 80);
      for (let j = 0, n = 0; j < side; j++) for (let i = 0; i < side; i++, n++) {
        const px = (i / CELLS - 0.5) * size, pz = (j / CELLS - 0.5) * size;
        spots[n * 3] = px; spots[n * 3 + 1] = floor(x + px, z + pz) + 0.12; spots[n * 3 + 2] = pz;
      }
      for (let j = 0, n = 0; j < CELLS; j++) for (let i = 0; i < CELLS; i++, n += 6) {
        const a = j * side + i, b = a + 1, c = a + side, d = c + 1;
        const ya = spots[a * 3 + 1]!, yb = spots[b * 3 + 1]!, yc = spots[c * 3 + 1]!, yd = spots[d * 3 + 1]!;
        // Leave a gap where a roof ends instead of hanging a curtain down the wall.
        const broken = Math.max(ya, yb, yc, yd) - Math.min(ya, yb, yc, yd) > 2;
        index[n] = a; index[n + 1] = broken ? a : c; index[n + 2] = broken ? a : b;
        index[n + 3] = b; index[n + 4] = broken ? b : c; index[n + 5] = broken ? b : d;
      }
      spotAttribute.needsUpdate = true;
      indexAttribute.needsUpdate = true;
    },
    dispose: () => { for (const d of [body.geometry, blades, tailBlades, discs.geometry, shadowGeometry, material, disc, shadowMaterial]) d.dispose(); },
  };
};

/** Window posts, a low instrument hood and an artificial horizon, seen from the pilot's eye at the origin looking along −Z. */
export const createCockpit = () => {
  const FRAME: Rgb = [66, 70, 76], HOOD: Rgb = [48, 52, 58], TRIM: Rgb = [104, 104, 98];
  const s = new Shape();
  // Posts lean outwards towards the bottom.
  for (const k of [-1, 1]) {
    const post = (tint: Rgb, x0: number, x1: number, x2: number, x3: number) => {
      const p: Point[] = [[x0 * k, -0.7, -1], [x1 * k, -0.7, -1], [x2 * k, 0.7, -1], [x3 * k, 0.7, -1]];
      s.face(tint, ...(k > 0 ? p : p.reverse()));
    };
    post(FRAME, 1.02, 1.1, 0.86, 0.79);
    post(TRIM, 1.0, 1.02, 0.79, 0.77);
  }
  s.face(FRAME, [-1.6, 0.46, -1], [1.6, 0.46, -1], [1.6, 0.8, -1], [-1.6, 0.8, -1]);
  // Hood: only the middle, so the ground stays visible past both sides.
  s.face(HOOD, [-0.4, -0.7, -1], [0.4, -0.7, -1], [0.3, -0.33, -1], [-0.3, -0.33, -1]);
  s.face(TRIM, [-0.3, -0.33, -0.999], [0.3, -0.33, -0.999], [0.27, -0.31, -0.999], [-0.27, -0.31, -0.999]);
  const material = propMaterial();
  const frame = new THREE.Mesh(s.build(), material);
  const dial = horizonMaterial();
  const horizon = new THREE.Mesh(new THREE.PlaneGeometry(0.17, 0.17), dial);
  horizon.position.set(0, -0.42, -0.99);
  const group = new THREE.Group();
  group.add(frame, horizon);
  const scene = new THREE.Scene();
  scene.add(group);
  return {
    scene, group,
    setTilt: (noseDown: number, roll: number) => { (dial.uniforms.uTilt!.value as THREE.Vector2).set(-noseDown, roll); },
    dispose: () => { for (const d of [frame.geometry, material, horizon.geometry, dial]) d.dispose(); },
  };
};
