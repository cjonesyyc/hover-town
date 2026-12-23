import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { ModelId } from '../contracts/index.ts';
import type { Rgb } from './look.ts';
import { blobMaterial, discMaterial, horizonMaterial, propMaterial } from './materials.ts';
import { Shape, type Point } from './shape.ts';

/** Metres from the helicopter's position (body centre) down to the bottom of the skids. */
export const SKIDS = 1.5;
const RED: Rgb = [206, 22, 44], CREAM: Rgb = [244, 234, 206], DARK: Rgb = [52, 56, 62], GLASS: Rgb = [84, 134, 166], SHINE: Rgb = [150, 196, 218], METAL: Rgb = [150, 154, 158];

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

const TEAL: Rgb = [22, 104, 122], NIGHT: Rgb = [24, 52, 84], GOLD: Rgb = [248, 176, 56], CLOUD: Rgb = [246, 244, 234];
/** The Chinook Arch: longer and taller, two engines, a row of cabin windows, twin fins, and a gold arch over a dark blue roof. */
export const archShape = (): THREE.BufferGeometry => {
  const s = new Shape();
  s.loft([
    [-3.75, 0.28, -0.6, -0.1], [-3.4, 0.8, -0.86, 0.4], [-2.6, 1.18, -0.98, 1.05], [-1.7, 1.3, -1, 1.4], [-0.75, 1.32, -1, 1.46], [-0.6, 1.32, -1, 1.46], [0.45, 1.32, -1, 1.46], [0.6, 1.32, -1, 1.46], [1.6, 1.26, -0.95, 1.42], [2.6, 0.75, -0.3, 1.25],
  ], SIDES, (section, side) => {
    const up = Math.cos(((side + 1) / SIDES) * 2 * Math.PI);
    if (section <= 2 && up > -0.3) return section === 1 && up > 0.6 ? SHINE : GLASS;
    // Cabin windows between narrow posts.
    if ((section === 3 || section === 5 || section === 7) && up > -0.1 && up < 0.4) return GLASS;
    if (up > 0.8) return NIGHT;
    // The arch: a gold band between roof and windows, coming down behind the cabin.
    if (up >= 0.4 || section === 8) return GOLD;
    return up < -0.45 ? CLOUD : TEAL;
  });
  // Two engines side by side, their exhausts, and the mast between them.
  for (const k of [-1, 1]) {
    s.box(k * 0.62, 1.68, 0.55, 0.7, 0.55, 2.2, CLOUD).box(k * 0.62, 1.66, -0.6, 0.5, 0.36, 0.14, DARK).box(k * 0.72, 1.68, 1.85, 0.36, 0.34, 0.5, DARK);
  }
  s.box(0, 1.6, 0.3, 0.56, 0.4, 1.7, NIGHT).box(0, 2.05, 0.1, 0.22, 0.7, 0.22, METAL).box(0, 2.4, 0.1, 0.66, 0.2, 0.66, DARK);
  s.loft([[2.3, 0.6, 0, 1.2], [4.2, 0.36, 0.36, 1.12], [5, 0.31, 0.45, 1.09], [7.4, 0.18, 0.62, 1.02]], 8, (section) => (section === 1 ? GOLD : TEAL));
  // A wide tail wing with a fin at each end.
  s.box(0, 0.86, 6.6, 3.3, 0.1, 0.75, TEAL);
  for (const k of [-1, 1]) s.box(k * 1.65, 1.16, 6.65, 0.12, 1.35, 0.85, NIGHT, 0.4).box(k * 1.65, 1.9, 7.07, 0.13, 0.2, 0.86, GOLD);
  s.box(0, 1.4, 7.25, 0.14, 0.9, 0.7, TEAL, 0.4);
  const low = -SKIDS + 0.07;
  for (const side of [-1, 1]) {
    s.box(side * 1.38, low, 0.1, 0.14, 0.14, 4.9, METAL).box(side * 1.38, low + 0.15, -2.5, 0.14, 0.3, 0.16, METAL, -0.12);
    for (const z of [-1.4, 1.4]) s.box(side * 1.38, -1.2, z, 0.1, 0.5, 0.12, DARK).box(side * 1.05, -1, z, 0.7, 0.11, 0.13, DARK);
  }
  s.box(0, -1.02, -2, 0.26, 0.18, 0.26, SHINE);
  return s.build();
};

/** What differs between the two helicopters, metres. */
interface Frame { body: () => THREE.BufferGeometry; mast: number; radius: number; blades: number; tail: readonly [number, number, number]; fan: number }
const FRAMES: Record<ModelId, Frame> = {
  magpie: { body: bodyShape, mast: 2.12, radius: 5.2, blades: 3, tail: [0.2, 0.95, 6.35], fan: 1.5 },
  'chinook-arch': { body: archShape, mast: 2.46, radius: 6.3, blades: 4, tail: [0.26, 1.4, 7.4], fan: 1.7 },
};
/** Shadow cells per side. Each corner takes the height of what lies below it. */
const CELLS = 8;

export const createHelicopter = () => {
  const material = propMaterial();
  const tint = material.uniforms.uTint!.value as THREE.Vector3;
  const disc = discMaterial();
  const group = new THREE.Group();
  group.rotation.order = 'YXZ';
  const build = ({ body: shape, mast, radius, blades: many, tail: at, fan }: Frame) => {
    const body = new THREE.Mesh(shape(), material);
    const blade = new Shape().box(0, 0, -radius / 2, 0.3, 0.12, radius, DARK).box(0, 0.002, -radius + 0.2, 0.31, 0.13, 0.4, CREAM).build();
    const rotor = new THREE.Mesh(mergeGeometries(Array.from({ length: many }, (_, k) => blade.clone().rotateY((k * 2 * Math.PI) / many))), material);
    rotor.position.set(0, mast, 0.1);
    const tail = new THREE.Mesh(new Shape().box(0, 0, 0, 0.05, fan, 0.14, DARK).box(0, 0, 0, 0.05, 0.14, fan, DARK).build(), material);
    tail.position.set(...at);
    const discs = new THREE.Mesh(mergeGeometries([
      new THREE.PlaneGeometry(radius * 2, radius * 2).rotateX(-Math.PI / 2).translate(0, mast, 0.1),
      new THREE.PlaneGeometry(fan, fan).rotateY(Math.PI / 2).translate(at[0] + 0.04, at[1], at[2]),
    ]), disc);
    const whole = new THREE.Group();
    whole.visible = false;
    whole.add(body, rotor, tail, discs);
    group.add(whole);
    return { whole, body, rotor, tail, discs };
  };
  const frames = { magpie: build(FRAMES.magpie), 'chinook-arch': build(FRAMES['chinook-arch']) } satisfies Record<ModelId, unknown>;
  let model: ModelId = 'magpie', now = frames.magpie;
  now.whole.visible = true;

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
    setModel: (m: ModelId) => {
      if (m === model) return;
      now.whole.visible = false;
      model = m;
      now = frames[m];
      now.whole.visible = true;
    },
    /**
     * From the cockpit only the blur of the rotor overhead is drawn. From above the cabin is half see-through,
     * so the skids and the ground under them show; through the floor only the skids are left. `glass`: from outside, while what the pilot must watch is behind the helicopter.
     */
    setLook: (from: 'outside' | 'cockpit' | 'above' | 'floor' | 'glass') => {
      now.body.visible = from !== 'cockpit';
      now.tail.visible = now.rotor.visible = from !== 'cockpit' && from !== 'floor';
      now.discs.visible = from !== 'floor';
      material.uniforms.uClear!.value = from === 'above' || from === 'glass' ? 0.5 : from === 'floor' ? 1 : 0;
    },
    animate: (effort: number, wrecked: boolean, dt: number) => {
      spin = (spin + dt * (wrecked ? 0 : 8 + effort * 26)) % (2 * Math.PI);
      // Bent and still after a crash, and sooty.
      now.rotor.rotation.set(wrecked ? 0.16 : 0, spin, wrecked ? -0.1 : 0);
      now.tail.rotation.x = spin * 3;
      disc.uniforms.uStrength!.value = wrecked ? 0 : 1;
      if (wrecked) tint.set(0.34, 0.33, 0.35); else tint.set(1, 1, 1);
    },
    /** Drapes the shadow over ground and roofs. Fainter and wider with height. */
    placeShadow: (x: number, z: number, above: number, floor: (x: number, z: number) => number) => {
      const size = FRAMES[model].radius * 1.73 + Math.min(12, above * 0.08);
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
    dispose: () => { for (const f of Object.values(frames)) for (const m of [f.body, f.rotor, f.tail, f.discs]) m.geometry.dispose(); for (const d of [shadowGeometry, material, disc, shadowMaterial]) d.dispose(); },
  };
};

/** The hood's top edge, metres below the pilot's eye at one metre ahead. */
export const HOOD_TOP = 0.31;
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
