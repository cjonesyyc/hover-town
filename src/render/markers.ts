import * as THREE from 'three';
import type { Mission, Vec3, World } from '../contracts/index.ts';
import type { Rgb } from './look.ts';
import { beamMaterial, propMaterial, SIGNAL, WET, zoneMaterial } from './materials.ts';
import { createObstacles } from './obstacles.ts';
import { Shape } from './shape.ts';

/** The most calls at once in game-design.md. */
const MARKERS = 3;
const BEAM = 320;
const SEGMENTS = 72;
type Tints = readonly [side: Rgb, top: Rgb, dark: Rgb];
const ORANGE: Tints = [[255, 124, 26], [255, 214, 120], [226, 88, 14]], BLUE: Tints = [[58, 160, 240], [190, 232, 255], [30, 112, 196]];
/** Metres round the place to fill the bucket. */
const DIP = 12;
const smooth = (a: number, b: number, v: number) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

/** A chunky arrow pointing down at the origin, 3.4 m tall. */
const arrowShape = ([side, top, dark]: Tints): THREE.BufferGeometry => {
  const s = new Shape();
  const w = 1.5, y = 1.7;
  const corners = [[-w, y, -w], [w, y, -w], [w, y, w], [-w, y, w]] as const;
  for (let i = 0; i < 4; i++) s.face(i % 2 ? dark : side, corners[(i + 1) % 4]!, corners[i]!, [0, 0, 0]);
  s.face(top, [-w, y, w], [w, y, w], [w, y, -w], [-w, y, -w]);
  return s.box(0, 2.55, 0, 1.3, 1.7, 1.3, side).build();
};

/** Shows where each call wants the helicopter: a beam for far off, a bouncing arrow and a landing circle for close in. */
export const createMarkers = (world: World) => {
  const group = new THREE.Group();
  const quad = new THREE.BufferGeometry();
  quad.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0]), 3));
  quad.setIndex([0, 1, 2, 0, 2, 3]);
  const arrow = arrowShape(ORANGE), wetArrow = arrowShape(BLUE);
  const paint = propMaterial();
  /** For the lie of the ground around a target. */
  const around = createObstacles(world);
  const RINGS = 6;

  const markers = Array.from({ length: MARKERS + 1 }, (_, n) => {
    // The last one is for water.
    const wet = n === MARKERS, color = wet ? WET : SIGNAL;
    const spots = new Float32Array((SEGMENTS + 1) * RINGS * 3), outs = new Float32Array((SEGMENTS + 1) * RINGS);
    const index = new Uint16Array(SEGMENTS * (RINGS - 1) * 6);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(spots, 3));
    g.setAttribute('out_', new THREE.BufferAttribute(outs, 1));
    g.setIndex(new THREE.BufferAttribute(index, 1));
    const zoneLook = zoneMaterial(color), beamLook = beamMaterial(BEAM, color);
    const zone = new THREE.Mesh(g, zoneLook), beam = new THREE.Mesh(quad, beamLook), pointer = new THREE.Mesh(wet ? wetArrow : arrow, paint);
    for (const m of [zone, beam, pointer]) m.frustumCulled = false;
    beam.renderOrder = 1;
    const parts = new THREE.Group();
    parts.add(zone, beam, pointer);
    group.add(parts);
    return { parts, zone, beam, pointer, spots, outs, index, x: NaN, y: NaN, z: NaN, radius: NaN };
  });
  type Marker = (typeof markers)[number];

  /** Drapes the circle over ground, bridge or roof. Only when the target moves, so not every frame. */
  const drape = (m: Marker, { x, y, z }: Vec3, radius: number) => {
    m.x = x; m.y = y; m.z = z; m.radius = radius;
    around.gather(x, z);
    const outs = [0, radius * 0.35, radius * 0.7, radius - 1.3, radius, radius + 0.45], row = SEGMENTS + 1;
    for (let r = 0, n = 0; r < RINGS; r++) for (let k = 0; k < row; k++, n++) {
      const a = (k / SEGMENTS) * 2 * Math.PI, px = Math.sin(a) * outs[r]!, pz = -Math.cos(a) * outs[r]!;
      // Whatever stands well above the target is a wall, not a place to land.
      m.spots[n * 3] = px; m.spots[n * 3 + 1] = around.floor(x + px, z + pz, y + 2.5) - y + 0.2; m.spots[n * 3 + 2] = pz;
      m.outs[n] = outs[r]!;
    }
    let at = 0;
    m.index.fill(0);
    for (let r = 0; r + 1 < RINGS; r++) for (let k = 0; k < SEGMENTS; k++) {
      const a = r * row + k, b = a + 1, c = a + row, d = c + 1;
      const [ya, yb, yc, yd] = [m.spots[a * 3 + 1]!, m.spots[b * 3 + 1]!, m.spots[c * 3 + 1]!, m.spots[d * 3 + 1]!];
      // Leave a gap at a drop instead of hanging a curtain over it.
      if (Math.max(ya, yb, yc, yd) - Math.min(ya, yb, yc, yd) > 3) continue;
      for (const v of [a, b, d, a, d, c]) m.index[at++] = v;
    }
    const g = m.zone.geometry;
    for (const name of ['position', 'out_']) g.getAttribute(name).needsUpdate = true;
    g.index!.needsUpdate = true;
    m.zone.material.uniforms.uRadius!.value = radius;
    m.parts.position.set(x, y, z);
  };

  /** `main`: the one to go to; the others are faint and without an arrow. `busy`: already there, so only the circle matters. */
  const show = (m: Marker, at: Vec3, radius: number, main: boolean, busy: boolean, now: number, heliX: number, heliZ: number, eye: THREE.Vector3) => {
    const { x, y, z } = at;
    if (m.x !== x || m.y !== y || m.z !== z || m.radius !== radius) drape(m, at, radius);
    const away = Math.hypot(heliX - x, heliZ - z), seen = Math.hypot(eye.x - x, eye.y - y, eye.z - z);
    // From straight above, the arrow would hide whoever it points at.
    // Once they are climbing in or out, only the circle matters.
    // From close by the beam would only be an orange haze over everything.
    const strength = busy ? 0 : (main ? 1 : 0.35) * (0.2 + 0.55 * smooth(25, 140, away)) * smooth(25, 90, Math.hypot(eye.x - x, eye.z - z));
    m.beam.material.uniforms.uStrength!.value = strength;
    m.beam.visible = strength > 0;
    const size = Math.max(0.75, Math.min(9, seen / 55)) * (busy || !main ? 0 : smooth(5, 16, away) * smooth(6, 20, Math.hypot(eye.x - x, eye.z - z)));
    m.pointer.visible = size > 0.01;
    m.pointer.scale.setScalar(Math.max(0.01, size));
    // Clear of the people below, more so when both are drawn larger.
    m.pointer.position.y = 3.4 + size * (1.6 + 1.1 * Math.abs(Math.sin(now * 3.2)));
    m.pointer.rotation.y = now * 1.4;
    m.zone.material.uniforms.uStrength!.value = !main ? 0.4 : busy ? 0.55 : 0.85 + 0.15 * Math.sin(now * 4);
  };

  return {
    group,
    /** `now` in seconds of game time; `heliX`, `heliZ` and `eye` decide what would be in the way. `chosen` is the id of the call the panel shows; the others get a faint beam and circle, and no arrow. `water` is where to fill the bucket first: it then gets the arrow, in blue. */
    update(missions: readonly Mission[], now: number, heliX: number, heliZ: number, eye: THREE.Vector3, chosen = NaN, water: Vec3 | null = null): void {
      let used = 0;
      for (const mission of missions) {
        if (mission.status !== 'active' || used === MARKERS) continue;
        const main = mission.id === chosen && !water;
        const busy = mission.stage === 'board' || mission.stage === 'unload' || (mission.stage === 'work' && !(water && mission.id === chosen));
        show(markers[used++]!, mission.target, mission.radius, main, busy, now, heliX, heliZ, eye);
      }
      for (let i = 0; i < MARKERS; i++) markers[i]!.parts.visible = i < used;
      const pool = markers[MARKERS]!;
      pool.parts.visible = !!water;
      if (water) show(pool, water, DIP, true, false, now, heliX, heliZ, eye);
    },
    dispose(): void {
      for (const m of markers) { m.zone.geometry.dispose(); m.zone.material.dispose(); m.beam.material.dispose(); }
      for (const d of [quad, arrow, wetArrow, paint]) d.dispose();
    },
  };
};
