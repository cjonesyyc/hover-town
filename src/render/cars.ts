import * as THREE from 'three';
import { CAR_STRIDE, JUMP, type World } from '../contracts/index.ts';
import { hash2, type Rgb } from './look.ts';
import { CARS_FADE, carMaterial } from './materials.ts';
import { Shape, type Point } from './shape.ts';
import { blendSlot, type Spot } from './slots.ts';

/** Slots beyond this are not drawn. The budget is 300. */
export const MAX_CARS = 512;
/** Negative red marks body paint in the shader; the figure is its brightness. */
export const PAINT: Rgb = [-255, 0, 0], SHADE: Rgb = [-185, 0, 0];
const GLASS: Rgb = [46, 62, 78], TYRE: Rgb = [30, 30, 34], LAMP: Rgb = [255, 244, 200], TAIL: Rgb = [214, 36, 30], SIGN: Rgb = [255, 236, 150], BED: Rgb = [58, 56, 56];

/** Colours of 1996: plenty of white, teal, maroon and beige. Nothing bright: that is for the car in a pursuit. */
const PAINTS: readonly Rgb[] = [
  [236, 234, 226], [236, 234, 226], [184, 188, 192], [52, 54, 62], [136, 62, 56], [32, 104, 110], [46, 62, 104], [98, 46, 56], [206, 186, 142], [58, 88, 68], [178, 146, 96], [110, 116, 126],
];
/** Mint, because a bright yellow car may be the one to look for. */
const TAXI: Rgb = [146, 208, 188];
const BUSES: readonly Rgb[] = [[232, 226, 208], [158, 104, 72], [74, 112, 140]];

/** Closed box whose top may be shorter and narrower: half widths, and front and back z, at the bottom and top. Drives towards −Z. */
export const hull = (s: Shape, y0: number, y1: number, bottom: readonly [number, number, number], top: readonly [number, number, number], walls: Rgb, roof: Rgb) => {
  const [w0, f0, b0] = bottom, [w1, f1, b1] = top;
  const p = (side: number, high: boolean, back: boolean): Point => (high ? [side * w1, y1, back ? b1 : f1] : [side * w0, y0, back ? b0 : f0]);
  s.face(roof, p(-1, true, true), p(1, true, true), p(1, true, false), p(-1, true, false));
  s.face(walls, p(-1, false, true), p(1, false, true), p(1, true, true), p(-1, true, true));
  s.face(walls, p(1, false, false), p(-1, false, false), p(-1, true, false), p(1, true, false));
  s.face(walls, p(1, false, true), p(1, false, false), p(1, true, false), p(1, true, true));
  s.face(walls, p(-1, false, false), p(-1, false, true), p(-1, true, true), p(-1, true, false));
};
/** Wheels, lamps and a dark underside, for a body `l` long and `w` wide. */
export const rolling = (s: Shape, l: number, w: number, lampY: number) => {
  for (const z of [-0.31, 0.31]) s.box(0, 0.34, z * l, w + 0.08, 0.68, 0.72, TYRE);
  const x = w / 2 - 0.08, f = -l / 2 - 0.01, b = l / 2 + 0.01, h = 0.13;
  for (const [x0, x1] of [[-x, -x + 0.5], [x - 0.5, x]] as const) {
    s.face(LAMP, [x1, lampY - h, f], [x0, lampY - h, f], [x0, lampY + h, f], [x1, lampY + h, f]);
    s.face(TAIL, [x0, lampY - h, b], [x1, lampY - h, b], [x1, lampY + h, b], [x0, lampY + h, b]);
  }
};
const sedan = (taxi: boolean) => {
  const s = new Shape();
  hull(s, 0.3, 1.0, [1.02, -2.45, 2.45], [0.98, -2.4, 2.4], SHADE, PAINT);
  hull(s, 1.0, 1.62, [0.95, -1.15, 1.75], [0.74, -0.4, 1.15], GLASS, PAINT);
  rolling(s, 4.9, 2.04, 0.75);
  if (taxi) s.box(0, 1.77, 0.35, 0.95, 0.3, 0.42, SIGN);
  return s.build();
};
const pickup = () => {
  const s = new Shape();
  hull(s, 0.42, 1.12, [1.06, -2.65, 2.65], [1.04, -2.6, 2.65], SHADE, PAINT);
  hull(s, 1.12, 1.85, [1.0, -1.35, 0.55], [0.8, -0.75, 0.4], GLASS, PAINT);
  s.face(BED, [-0.86, 1.14, 2.5], [0.86, 1.14, 2.5], [0.86, 1.14, 0.68], [-0.86, 1.14, 0.68]);
  rolling(s, 5.3, 2.12, 0.85);
  return s.build();
};
const van = () => {
  const s = new Shape();
  hull(s, 0.35, 1.15, [1.06, -2.5, 2.5], [1.04, -2.35, 2.5], SHADE, PAINT);
  hull(s, 1.15, 1.62, [1.04, -2.1, 2.5], [0.98, -1.35, 2.47], GLASS, PAINT);
  hull(s, 1.62, 2.08, [0.98, -1.35, 2.47], [0.92, -1.1, 2.4], SHADE, PAINT);
  rolling(s, 5.0, 2.12, 0.8);
  return s.build();
};
/** Short enough for the space the traffic leaves between car middles (6.6 m, behind a 4.9 m car). */
const bus = () => {
  const s = new Shape();
  hull(s, 0.4, 1.35, [1.2, -3.8, 3.8], [1.2, -3.8, 3.8], SHADE, PAINT);
  hull(s, 1.35, 2.3, [1.19, -3.78, 3.78], [1.17, -3.65, 3.75], GLASS, PAINT);
  hull(s, 2.3, 2.95, [1.2, -3.7, 3.78], [1.1, -3.6, 3.7], PAINT, [236, 232, 220]);
  rolling(s, 7.6, 2.4, 0.85);
  return s.build();
};

export type CarKind = 'sedan' | 'pickup' | 'van' | 'taxi' | 'bus';
export const CAR_KINDS: readonly CarKind[] = ['sedan', 'pickup', 'van', 'taxi', 'bus'];
export const carShape = (kind: CarKind): THREE.BufferGeometry => (kind === 'pickup' ? pickup() : kind === 'van' ? van() : kind === 'bus' ? bus() : sedan(kind === 'taxi'));
/** A car's look follows from its slot, so it stays the same for as long as the car exists. */
export const carLook = (slot: number): { kind: CarKind; paint: Rgb } => {
  const pick = hash2(slot, 71);
  const kind: CarKind = pick < 0.52 ? 'sedan' : pick < 0.71 ? 'pickup' : pick < 0.88 ? 'van' : pick < 0.95 ? 'taxi' : 'bus';
  const from = kind === 'bus' ? BUSES : PAINTS;
  return { kind, paint: kind === 'taxi' ? TAXI : from[Math.floor(hash2(slot, 72) * from.length)]! };
};

/** Bridge decks are drawn this far above their data; on plain ground it only hides the bottom of the tyres' tread. */
const LIFT = 0.12;
/** Half the length and width over which the road's slope is measured, metres. */
const REACH = 2, ACROSS = 1.2;
/** Seconds for a new car to grow to full size. */
const GROW = 0.4;

interface Batch { mesh: THREE.Mesh<THREE.InstancedBufferGeometry>; place: Float32Array; pose: Float32Array; paint: Float32Array; trim: Float32Array | null; attributes: THREE.InstancedBufferAttribute[]; count: number }

/** Cars that lean with the road, `most` at once: one instanced mesh per shape, seen up to `far` metres. Nothing is allocated while updating. */
export const createFleet = (world: World, material: THREE.Material, shapes: readonly THREE.BufferGeometry[], most: number, far: number, trimmed = false) => {
  const group = new THREE.Group();
  const batches: Batch[] = shapes.map((shape) => {
    const g = new THREE.InstancedBufferGeometry();
    for (const name of ['position', 'normal', 'color']) g.setAttribute(name, shape.getAttribute(name));
    const place = new Float32Array(most * 4), pose = new Float32Array(most * 3), paint = new Float32Array(most * 3), trim = trimmed ? new Float32Array(most * 3) : null;
    const lists: [string, Float32Array, number][] = [['place', place, 4], ['pose', pose, 3], ['paint', paint, 3]];
    if (trim) lists.push(['trim', trim, 3]);
    const attributes = lists.map(([name, data, size]) => {
      const a = new THREE.InstancedBufferAttribute(data, size).setUsage(THREE.DynamicDrawUsage);
      g.setAttribute(name, a);
      return a;
    });
    g.instanceCount = 0;
    const mesh = new THREE.Mesh(g, material);
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    // Before the other see-through things: shadow, rotor and markers go over them.
    mesh.renderOrder = -2;
    group.add(mesh);
    return { mesh, place, pose, paint, trim, attributes, count: 0 };
  });
  const kinds = new Uint8Array(most), paints = new Float32Array(most * 3), trims = new Float32Array(most * 3);
  /** Per slot: last x and z, age in seconds, slope ahead and to the right. */
  const lastX = new Float32Array(most).fill(NaN), lastY = new Float32Array(most), lastZ = new Float32Array(most);
  const age = new Float32Array(most), ahead = new Float32Array(most), aside = new Float32Array(most);
  const spot: Spot = { x: 0, y: 0, z: 0, heading: 0 };
  let started = false;

  return {
    group,
    /** What the car in a slot looks like; `kind` counts the shapes. */
    look(slot: number, kind: number, paint: Rgb, trim: Rgb = paint): void {
      kinds[slot] = kind;
      for (let c = 0; c < 3; c++) { paints[slot * 3 + c] = paint[c]! / 255; trims[slot * 3 + c] = trim[c]! / 255; }
    },
    /** `cut`: the picture has just jumped, so cars are there at once instead of growing in. */
    update(prev: Float32Array, curr: Float32Array, alpha: number, dt: number, eye: THREE.Vector3, cut: boolean): void {
      const settled = cut || !started;
      started = true;
      for (const b of batches) b.count = 0;
      const ease = 1 - Math.exp(-dt / 0.15);
      const slots = Math.min(most, Math.floor(curr.length / CAR_STRIDE));
      for (let i = 0; i < most; i++) {
        if (i >= slots || !blendSlot(prev, curr, i * CAR_STRIDE, alpha, spot)) { lastX[i] = NaN; continue; }
        const { x, y, z, heading } = spot;
        const sin = Math.sin(heading), cos = Math.cos(heading);
        const mx = x - lastX[i]!, mz = z - lastZ[i]!, moved = mx * mx + mz * mz;
        const fresh = !(moved <= JUMP * JUMP);
        age[i] = fresh ? (settled ? GROW : 0) : Math.min(GROW, age[i]! + dt);
        const dx = x - eye.x, dy = y - eye.y, dz = z - eye.z;
        if (dx * dx + dy * dy + dz * dz > far * far) { lastX[i] = x; lastY[i] = y; lastZ[i] = z; continue; }

        const ground = world.heightAt(x, z);
        let front = ahead[i]!, right = 0;
        if (Math.abs(y - ground) < 0.5) {
          front = (world.heightAt(x + sin * REACH, z - cos * REACH) - world.heightAt(x - sin * REACH, z + cos * REACH)) / (2 * REACH);
          right = (world.heightAt(x + cos * ACROSS, z + sin * ACROSS) - world.heightAt(x - cos * ACROSS, z - sin * ACROSS)) / (2 * ACROSS);
        } else if (fresh) front = 0;
        // Bridges are not in heightAt, but the way the car climbs gives their slope.
        else if (moved > 1e-4) front = (y - lastY[i]!) / Math.sqrt(moved);
        front = Math.max(-0.3, Math.min(0.3, front));
        right = Math.max(-0.2, Math.min(0.2, right));
        ahead[i] = fresh ? front : ahead[i]! + (front - ahead[i]!) * ease;
        aside[i] = fresh ? right : aside[i]! + (right - aside[i]!) * ease;
        lastX[i] = x; lastY[i] = y; lastZ[i] = z;

        const b = batches[kinds[i]!]!, n = b.count++;
        b.place[n * 4] = x; b.place[n * 4 + 1] = y + LIFT; b.place[n * 4 + 2] = z; b.place[n * 4 + 3] = heading;
        b.pose[n * 3] = ahead[i]!; b.pose[n * 3 + 1] = aside[i]!; b.pose[n * 3 + 2] = age[i]! / GROW;
        b.paint[n * 3] = paints[i * 3]!; b.paint[n * 3 + 1] = paints[i * 3 + 1]!; b.paint[n * 3 + 2] = paints[i * 3 + 2]!;
        if (b.trim) { b.trim[n * 3] = trims[i * 3]!; b.trim[n * 3 + 1] = trims[i * 3 + 1]!; b.trim[n * 3 + 2] = trims[i * 3 + 2]!; }
      }
      for (const b of batches) {
        b.mesh.geometry.instanceCount = b.count;
        b.mesh.visible = b.count > 0;
        if (b.count > 0) for (const a of b.attributes) a.needsUpdate = true;
      }
    },
    dispose(): void { for (const b of batches) b.mesh.geometry.dispose(); material.dispose(); },
  };
};

/** The ordinary traffic. */
export const createCars = (world: World) => {
  const fleet = createFleet(world, carMaterial(), CAR_KINDS.map(carShape), MAX_CARS, CARS_FADE[1]);
  for (let i = 0; i < MAX_CARS; i++) { const { kind, paint } = carLook(i); fleet.look(i, CAR_KINDS.indexOf(kind), paint); }
  return fleet;
};
