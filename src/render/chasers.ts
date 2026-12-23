import * as THREE from 'three';
import { CAR_STRIDE, type Chaser, type World } from '../contracts/index.ts';
import { createFleet, hull, PAINT, rolling, SHADE } from './cars.ts';
import type { Rgb } from './look.ts';
import { carMaterial, CHASERS_FADE, glowMaterial } from './materials.ts';
import { Shape } from './shape.ts';

/** Cars with a part in a pursuit drawn at once. */
export const MAX_CHASERS = 8;
/** See carMaterial: the second colour, and lamps that flash red and blue. */
const TRIM: Rgb = [-510, 0, 0], TRIM_SHADE: Rgb = [-440, 0, 0], RED: Rgb = [0, 510, 0], BLUE: Rgb = [0, 765, 0];
const GLASS: Rgb = [40, 54, 70], BED: Rgb = [48, 46, 46];

type Body = Chaser['body'];
const BODIES: readonly Body[] = ['car', 'van', 'pickup'];
/** Brighter than anything in the traffic. */
const PAINTS: Record<Chaser['color'], Rgb> = { red: [240, 24, 28], yellow: [255, 218, 16], blue: [28, 92, 246], green: [28, 196, 66], white: [255, 255, 255], black: [20, 20, 24] };
const WHITE: Rgb = [255, 255, 255], BLACK: Rgb = [18, 18, 22];
/** Everybody's idea of a police car, and nobody's own: violet-blue with a cream roof and doors. */
const POLICE: Rgb = [66, 62, 176], CREAM: Rgb = [255, 246, 220];
const stripeOn = (color: string): 'black' | 'white' => (color === 'yellow' || color === 'white' ? 'black' : 'white');

/** A little longer and lower than the traffic's cars. Drives towards −Z. */
const shape = (body: Body, police: boolean): THREE.BufferGeometry => {
  const s = new Shape();
  // [height, front, back] of each level surface, where the stripe or the lamps go.
  const tops: [y: number, front: number, back: number][] = [];
  const roof = police ? TRIM : PAINT;
  let half = 1.04, side = [0.5, 0.92], long = 4.9;
  if (body === 'car') {
    hull(s, 0.3, 1.0, [1.04, -2.5, 2.45], [1.0, -2.45, 2.4], SHADE, PAINT);
    hull(s, 1.0, 1.6, [0.96, -1.1, 1.7], [0.76, -0.35, 1.1], GLASS, roof);
    tops.push([1.0, -2.45, -1.1], [1.6, -0.35, 1.1], [1.0, 1.7, 2.4]);
  } else if (body === 'van') {
    hull(s, 0.35, 1.2, [1.08, -2.6, 2.6], [1.06, -2.45, 2.6], SHADE, PAINT);
    hull(s, 1.2, 1.7, [1.06, -2.1, 2.6], [1.0, -1.35, 2.57], GLASS, PAINT);
    hull(s, 1.7, 2.25, [1.0, -1.35, 2.57], [0.96, -1.1, 2.5], SHADE, roof);
    tops.push([1.2, -2.45, -2.1], [2.25, -1.1, 2.5]);
    half = 1.09; side = [0.55, 1.05]; long = 5.2;
  } else {
    hull(s, 0.42, 1.14, [1.08, -2.7, 2.7], [1.06, -2.65, 2.7], SHADE, PAINT);
    hull(s, 1.14, 1.88, [1.02, -1.35, 0.55], [0.82, -0.75, 0.4], GLASS, roof);
    s.face(BED, [-0.86, 1.16, 2.55], [0.86, 1.16, 2.55], [0.86, 1.16, 0.7], [-0.86, 1.16, 0.7]);
    tops.push([1.14, -2.65, -1.35], [1.88, -0.75, 0.4]);
    half = 1.1; side = [0.6, 1.0]; long = 5.4;
  }
  rolling(s, long, half * 2 - 0.02, 0.78);
  const [low, high] = side as [number, number];
  // Cream doors on the police cars, a band from end to end on the other.
  const [from, to] = police ? [-0.9, 0.95] : [-long / 2 + 0.15, long / 2 - 0.15];
  s.face(TRIM_SHADE, [half, low, to], [half, low, from], [half, high, from], [half, high, to]);
  s.face(TRIM_SHADE, [-half, low, from], [-half, low, to], [-half, high, to], [-half, high, from]);
  if (police) {
    const [y, front, back] = tops.find(([h]) => h > 1.5)!, z = (front + back) / 2;
    s.box(-0.42, y + 0.16, z, 0.8, 0.32, 0.5, RED).box(0.42, y + 0.16, z, 0.8, 0.32, 0.5, BLUE);
  } else for (const [y, front, back] of tops) s.face(TRIM, [-0.36, y + 0.03, back], [0.36, y + 0.03, back], [0.36, y + 0.03, front], [-0.36, y + 0.03, front]);
  return s.build();
};

/** The getaway car, painted as its clue says and with a wide stripe, and the police cars after it. */
export const createChasers = (world: World, time: THREE.IUniform<number>) => {
  const material = carMaterial(time);
  const shapes = [...BODIES.map((b) => shape(b, false)), ...BODIES.map((b) => shape(b, true))];
  const fleet = createFleet(world, material, shapes, MAX_CHASERS, CHASERS_FADE[1], true);
  const was = new Float32Array(MAX_CHASERS * CAR_STRIDE), now = new Float32Array(MAX_CHASERS * CAR_STRIDE);
  /** The car in each slot; NaN = free. */
  const ids = new Float64Array(MAX_CHASERS).fill(NaN), police = new Uint8Array(MAX_CHASERS);

  const glow = new THREE.InstancedBufferGeometry();
  glow.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  glow.setIndex([0, 1, 2, 0, 2, 3]);
  const spots = new Float32Array(MAX_CHASERS * 2 * 4);
  const spotAttribute = new THREE.InstancedBufferAttribute(spots, 4).setUsage(THREE.DynamicDrawUsage);
  glow.setAttribute('place', spotAttribute);
  glow.setAttribute('side', new THREE.InstancedBufferAttribute(Float32Array.from({ length: MAX_CHASERS * 2 }, (_, i) => (i % 2 ? 1 : -1)), 1));
  const glowLook = glowMaterial(time), lights = new THREE.Mesh(glow, glowLook);
  lights.frustumCulled = false;
  lights.renderOrder = 1;
  const group = new THREE.Group();
  group.add(fleet.group, lights);

  const put = (list: readonly Chaser[], out: Float32Array) => {
    out.fill(NaN);
    for (const { id, pos, heading } of list) for (let i = 0; i < MAX_CHASERS; i++) if (ids[i] === id) {
      const at = i * CAR_STRIDE;
      out[at] = pos.x; out[at + 1] = pos.y; out[at + 2] = pos.z; out[at + 3] = heading;
    }
  };
  return {
    group,
    /** Everything that comes and goes. */
    meshes: [...fleet.group.children, lights],
    update(prev: readonly Chaser[], curr: readonly Chaser[], alpha: number, dt: number, eye: THREE.Vector3, cut: boolean): void {
      for (let i = 0; i < MAX_CHASERS; i++) {
        let there = false;
        for (const c of curr) if (c.id === ids[i]) there = true;
        if (!there) ids[i] = NaN;
      }
      for (const c of curr) {
        let slot = -1, free = -1;
        for (let i = 0; i < MAX_CHASERS; i++) { if (ids[i] === c.id) slot = i; else if (ids[i] !== ids[i] && free < 0) free = i; }
        if (slot >= 0 || free < 0) continue;
        ids[free] = c.id;
        police[free] = c.kind === 'police' ? 1 : 0;
        const body = BODIES.indexOf(c.body);
        if (police[free]) fleet.look(free, BODIES.length + body, POLICE, CREAM);
        else fleet.look(free, body, PAINTS[c.color], stripeOn(c.color) === 'black' ? BLACK : WHITE);
      }
      put(prev, was);
      put(curr, now);
      fleet.update(was, now, alpha, dt, eye, cut);
      // The lights go where the cars were just drawn.
      let n = 0;
      for (let k = BODIES.length; k < fleet.group.children.length; k++) {
        const m = fleet.group.children[k] as THREE.Mesh<THREE.InstancedBufferGeometry>;
        if (!m.visible) continue;
        const g = m.geometry, place = g.getAttribute('place').array;
        for (let i = 0; i < g.instanceCount; i++) for (let two = 0; two < 2; two++, n++) for (let c = 0; c < 4; c++) spots[n * 4 + c] = place[i * 4 + c]!;
      }
      glow.instanceCount = n;
      lights.visible = n > 0;
      if (n > 0) spotAttribute.needsUpdate = true;
    },
    dispose(): void { fleet.dispose(); glow.dispose(); glowLook.dispose(); },
  };
};
