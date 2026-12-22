import * as THREE from 'three';
import type { Mission, World } from '../contracts/index.ts';
import type { Rgb } from './look.ts';
import { beamMaterial, propMaterial, zoneMaterial } from './materials.ts';
import { createObstacles } from './obstacles.ts';
import { Shape } from './shape.ts';

/** The most calls at once in game-design.md. */
const MARKERS = 3;
const BEAM = 320;
const SEGMENTS = 72;
const ORANGE: Rgb = [255, 124, 26], PALE: Rgb = [255, 214, 120], DEEP: Rgb = [226, 88, 14];
const smooth = (a: number, b: number, v: number) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

/** A chunky arrow pointing down at the origin, 3.4 m tall. */
const arrowShape = (): THREE.BufferGeometry => {
  const s = new Shape();
  const w = 1.5, y = 1.7;
  const corners = [[-w, y, -w], [w, y, -w], [w, y, w], [-w, y, w]] as const;
  for (let i = 0; i < 4; i++) s.face(i % 2 ? DEEP : ORANGE, corners[(i + 1) % 4]!, corners[i]!, [0, 0, 0]);
  s.face(PALE, [-w, y, w], [w, y, w], [w, y, -w], [-w, y, -w]);
  return s.box(0, 2.55, 0, 1.3, 1.7, 1.3, ORANGE).build();
};

/** Shows where each call wants the helicopter: a beam for far off, a bouncing arrow and a landing circle for close in. */
export const createMarkers = (world: World) => {
  const group = new THREE.Group();
  const quad = new THREE.BufferGeometry();
  quad.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0]), 3));
  quad.setIndex([0, 1, 2, 0, 2, 3]);
  const arrow = arrowShape();
  const paint = propMaterial();
  /** For the lie of the ground around a target. */
  const around = createObstacles(world);
  const RINGS = 6;

  const markers = Array.from({ length: MARKERS }, () => {
    const spots = new Float32Array((SEGMENTS + 1) * RINGS * 3), outs = new Float32Array((SEGMENTS + 1) * RINGS);
    const index = new Uint16Array(SEGMENTS * (RINGS - 1) * 6);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(spots, 3));
    g.setAttribute('out_', new THREE.BufferAttribute(outs, 1));
    g.setIndex(new THREE.BufferAttribute(index, 1));
    const zoneLook = zoneMaterial(), beamLook = beamMaterial(BEAM);
    const zone = new THREE.Mesh(g, zoneLook), beam = new THREE.Mesh(quad, beamLook), pointer = new THREE.Mesh(arrow, paint);
    for (const m of [zone, beam, pointer]) m.frustumCulled = false;
    beam.renderOrder = 1;
    const parts = new THREE.Group();
    parts.add(zone, beam, pointer);
    group.add(parts);
    return { parts, zone, beam, pointer, spots, outs, index, x: NaN, y: NaN, z: NaN, radius: NaN };
  });
  type Marker = (typeof markers)[number];

  /** Drapes the circle over ground, bridge or roof. Only when the target moves, so not every frame. */
  const drape = (m: Marker, { target: { x, y, z }, radius }: Mission) => {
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

  return {
    group,
    /** `now` in seconds of game time; `heliX`, `heliZ` and `eye` decide what would be in the way. */
    update(missions: readonly Mission[], now: number, heliX: number, heliZ: number, eye: THREE.Vector3): void {
      let used = 0;
      for (const mission of missions) {
        if (mission.status !== 'active' || used === MARKERS) continue;
        const m = markers[used++]!, { x, y, z } = mission.target;
        if (m.x !== x || m.y !== y || m.z !== z || m.radius !== mission.radius) drape(m, mission);
        const away = Math.hypot(heliX - x, heliZ - z), seen = Math.hypot(eye.x - x, eye.y - y, eye.z - z);
        // From straight above, the arrow would hide whoever it points at.
        // Once they are climbing in or out, only the circle matters.
        const busy = mission.stage === 'board' || mission.stage === 'unload' || mission.stage === 'work';
        // From close by the beam would only be an orange haze over everything.
        const strength = busy ? 0 : (0.2 + 0.55 * smooth(25, 140, away)) * smooth(25, 90, Math.hypot(eye.x - x, eye.z - z));
        m.beam.material.uniforms.uStrength!.value = strength;
        m.beam.visible = strength > 0;
        const size = Math.max(0.75, Math.min(9, seen / 55)) * (busy ? 0 : smooth(5, 16, away) * smooth(6, 20, Math.hypot(eye.x - x, eye.z - z)));
        m.pointer.visible = size > 0.01;
        m.pointer.scale.setScalar(Math.max(0.01, size));
        // Clear of the people below, more so when both are drawn larger.
        m.pointer.position.y = 3.4 + size * (1.6 + 1.1 * Math.abs(Math.sin(now * 3.2)));
        m.pointer.rotation.y = now * 1.4;
        m.zone.material.uniforms.uStrength!.value = busy ? 0.55 : 0.85 + 0.15 * Math.sin(now * 4);
      }
      for (let i = 0; i < MARKERS; i++) markers[i]!.parts.visible = i < used;
    },
    dispose(): void {
      for (const m of markers) { m.zone.geometry.dispose(); m.zone.material.dispose(); m.beam.material.dispose(); }
      for (const d of [quad, arrow, paint]) d.dispose();
    },
  };
};
