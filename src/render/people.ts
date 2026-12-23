import * as THREE from 'three';
import { JUMP, Person, PERSON_STRIDE } from '../contracts/index.ts';
import { hash2, type Rgb } from './look.ts';
import type { Rafts } from './rafts.ts';
import { HELP_FADE, personMaterial } from './materials.ts';
import { Shape } from './shape.ts';
import { blendSlot, type Spot } from './slots.ts';

/** Slots beyond this are not drawn. */
export const MAX_PEOPLE = 256;
/** Seconds for somebody new to grow to full size. */
const GROW = 0.3;
const SHIRT: Rgb = [-255, 0, 0], TROUSERS: Rgb = [-510, 0, 0], SKIN: Rgb = [-765, 0, 0], HAIR: Rgb = [-1020, 0, 0];
const BLANKET: Rgb = [255, 104, 20], EDGE: Rgb = [255, 240, 214], FLAG: Rgb = [255, 226, 40];
const SHIRTS: readonly Rgb[] = [[214, 52, 48], [40, 92, 176], [238, 236, 228], [52, 142, 92], [150, 72, 150], [236, 178, 52], [74, 82, 96], [70, 166, 184]];
const LEGWEAR: readonly Rgb[] = [[46, 62, 100], [70, 66, 62], [156, 138, 104], [38, 38, 46]];
/** People who need help wear clothes that stand out from the ground, whatever their slot. */
const WAVER: Rgb = [255, 84, 28], PATIENT: Rgb = [250, 250, 246];
/** Life jackets, on the raft and on the ladder. */
const JACKET: Rgb = [255, 70, 24];

/** One figure facing −Z, feet at 0, with every limb tagged so the shader can move it. */
export const personShape = (): THREE.BufferGeometry => {
  const parts: [limb: number, pivotY: number, pivotX: number, shape: Shape][] = [
    [0, 0, 0, new Shape().box(0, 1.16, 0, 0.52, 0.64, 0.3, SHIRT).box(0, 1.65, 0, 0.32, 0.3, 0.32, SKIN).box(0, 1.83, 0.03, 0.36, 0.12, 0.36, HAIR)],
    [1, 1.42, -0.34, new Shape().box(-0.34, 1.25, 0, 0.17, 0.4, 0.2, SHIRT).box(-0.34, 0.92, 0, 0.14, 0.28, 0.15, SKIN)],
    [2, 1.42, 0.34, new Shape().box(0.34, 1.25, 0, 0.17, 0.4, 0.2, SHIRT).box(0.34, 0.92, 0, 0.14, 0.28, 0.15, SKIN)],
    [3, 0.86, -0.14, new Shape().box(-0.14, 0.43, 0, 0.22, 0.86, 0.24, TROUSERS)],
    [4, 0.86, 0.14, new Shape().box(0.14, 0.43, 0, 0.22, 0.86, 0.24, TROUSERS)],
    [5, 0, 0, new Shape().box(0, 0.08, 0, 1.5, 0.12, 2.3, BLANKET).box(0, 0.09, 0, 1.52, 0.12, 0.3, EDGE)],
    // Held out beyond the right hand, so it swings with the arm.
    [6, 1.42, 0.34, new Shape().box(0.34, 0.5, 0, 0.07, 0.7, 0.07, EDGE).box(0.66, 0.38, 0, 0.6, 0.5, 0.05, FLAG)],
  ];
  const all = { position: [] as number[], normal: [] as number[], color: [] as number[], part: [] as number[] };
  for (const [limb, py, px, shape] of parts) {
    const g = shape.build();
    for (const name of ['position', 'normal', 'color'] as const) for (const v of g.getAttribute(name).array) all[name].push(v);
    for (let i = 0; i < g.getAttribute('position').count; i++) all.part.push(limb, py, px);
  }
  const out = new THREE.BufferGeometry();
  for (const [name, list] of Object.entries(all)) out.setAttribute(name, new THREE.Float32BufferAttribute(list, 3));
  return out;
};

/** Everybody on the ground, in one instanced mesh. Nothing is allocated while updating. */
export const createPeople = (time: THREE.IUniform<number>) => {
  const shape = personShape();
  const geometry = new THREE.InstancedBufferGeometry();
  for (const name of ['position', 'normal', 'color', 'part']) geometry.setAttribute(name, shape.getAttribute(name));
  const place = new Float32Array(MAX_PEOPLE * 4), mood = new Float32Array(MAX_PEOPLE * 3), shirt = new Float32Array(MAX_PEOPLE * 3), trousers = new Float32Array(MAX_PEOPLE * 3);
  const attributes = ([['place', place, 4], ['mood', mood, 3], ['shirt', shirt, 3], ['trousers', trousers, 3]] as const).map(([name, data, size]) => {
    const a = new THREE.InstancedBufferAttribute(data, size).setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute(name, a);
    return a;
  });
  geometry.instanceCount = 0;
  const material = personMaterial(time);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  mesh.renderOrder = -1;

  const lastX = new Float32Array(MAX_PEOPLE).fill(NaN), lastZ = new Float32Array(MAX_PEOPLE), facing = new Float32Array(MAX_PEOPLE), age = new Float32Array(MAX_PEOPLE);
  let started = false;
  const spot: Spot = { x: 0, y: 0, z: 0, heading: 0 };
  const dye = (to: Float32Array, n: number, [r, g, b]: Rgb) => { to[n * 3] = r / 255; to[n * 3 + 1] = g / 255; to[n * 3 + 2] = b / 255; };

  return {
    mesh,
    /** `heliX` and `heliZ`: what people look at when they are not walking; `heliHeading` turns whoever is on its ladder. `rafts`: they grow with the distance, and whoever sits on one moves apart with it. `cut`: the picture has just jumped, so everybody is there at once. */
    update(prev: Float32Array, curr: Float32Array, alpha: number, dt: number, eye: THREE.Vector3, heliX: number, heliZ: number, heliHeading: number, rafts: Pick<Rafts, 'spread'>, cut: boolean): void {
      let n = 0;
      const settled = cut || !started;
      started = true;
      const far = HELP_FADE[1] * HELP_FADE[1], slots = Math.min(MAX_PEOPLE, Math.floor(curr.length / PERSON_STRIDE));
      for (let i = 0; i < MAX_PEOPLE; i++) {
        const at = i * PERSON_STRIDE;
        if (i >= slots || !blendSlot(prev, curr, at, alpha, spot)) { lastX[i] = NaN; continue; }
        const state = curr[at + 3]!;
        if (state === Person.sit) rafts.spread(spot);
        const { x, y, z } = spot;
        const mx = x - lastX[i]!, mz = z - lastZ[i]!, moved = mx * mx + mz * mz;
        const fresh = !(moved <= JUMP * JUMP);
        age[i] = fresh ? (settled ? GROW : 0) : Math.min(GROW, age[i]! + dt);
        const own = hash2(i, 73);
        if (state === Person.hurt) facing[i] = own * 6.283;
        // Right below the helicopter there is no telling where it is.
        else if (state === Person.climb) facing[i] = heliHeading;
        else {
          // Walkers face where they go; the rest turn to the helicopter.
          const walking = state === Person.walk || state === Person.run;
          const px = walking ? mx : heliX - x, pz = walking ? mz : heliZ - z;
          if (fresh && walking) facing[i] = own * 6.283;
          else if (px * px + pz * pz > 1e-5) {
            const want = Math.atan2(px, -pz), off = want - facing[i]!;
            facing[i] = fresh ? want : facing[i]! + Math.atan2(Math.sin(off), Math.cos(off)) * (1 - Math.exp(-dt / 0.12));
          }
        }
        // Tiny steps add up until they are worth a direction.
        if (fresh || moved > 1e-5) { lastX[i] = x; lastZ[i] = z; }
        const dx = x - eye.x, dy = y - eye.y, dz = z - eye.z;
        if (dx * dx + dy * dy + dz * dz > far) continue;
        place[n * 4] = x; place[n * 4 + 1] = y; place[n * 4 + 2] = z; place[n * 4 + 3] = facing[i]!;
        mood[n * 3] = state; mood[n * 3 + 1] = own; mood[n * 3 + 2] = age[i]! / GROW;
        dye(shirt, n, state === Person.wave ? WAVER : state === Person.sit || state === Person.climb ? JACKET : state === Person.hurt ? PATIENT : SHIRTS[Math.floor(hash2(i, 74) * SHIRTS.length)]!);
        dye(trousers, n, LEGWEAR[Math.floor(hash2(i, 75) * LEGWEAR.length)]!);
        n++;
      }
      geometry.instanceCount = n;
      mesh.visible = n > 0;
      if (n > 0) for (const a of attributes) a.needsUpdate = true;
    },
    dispose(): void { geometry.dispose(); material.dispose(); },
  };
};
