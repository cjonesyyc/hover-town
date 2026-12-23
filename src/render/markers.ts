import * as THREE from 'three';
import { JUMP, type Mission, type Vec3, type World } from '../contracts/index.ts';
import { isSearch } from '../ui/call.ts';
import type { Rgb } from './look.ts';
import { beamMaterial, propMaterial, SIGNAL, wallMaterial, WET, zoneMaterial } from './materials.ts';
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
/** Radius of the ring where a car was last seen, metres. */
const LAST = 12;
/** Dashes of the hoop that floats round an area to search, how high it is above the ground and how tall, metres: above most roofs, so its shape can be seen. */
const DASHES = 60, HOOP = 55, TALL = 7;
/** A target drifting on the water keeps its circle this far before it is laid out anew, metres. */
const DRIFT = 4;
/** Where the target of a call is between two snapshots: some of them move. */
export const blendTarget = (prev: readonly Mission[], m: Mission, alpha: number, out: Vec3): Vec3 => {
  out.x = m.target.x; out.y = m.target.y; out.z = m.target.z;
  for (const p of prev) if (p.id === m.id && p.stage === m.stage) {
    const dx = out.x - p.target.x, dy = out.y - p.target.y, dz = out.z - p.target.z;
    if (dx * dx + dy * dy + dz * dz > JUMP * JUMP) return out;
    out.x = p.target.x + dx * alpha; out.y = p.target.y + dy * alpha; out.z = p.target.z + dz * alpha;
  }
  return out;
};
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

  /** Round the area where the car must be. The middle says nothing about where it is. */
  const wallSpots = new Float32Array(DASHES * 4 * 3), wallHigh = Float32Array.from({ length: DASHES * 4 }, (_, i) => i % 2);
  const wallShape = new THREE.BufferGeometry();
  wallShape.setAttribute('position', new THREE.BufferAttribute(wallSpots, 3));
  wallShape.setAttribute('out_', new THREE.BufferAttribute(wallHigh, 1));
  wallShape.setIndex(Array.from({ length: DASHES }, (_, k) => [k * 4, k * 4 + 2, k * 4 + 3, k * 4, k * 4 + 3, k * 4 + 1]).flat());
  const wall = new THREE.Mesh(wallShape, wallMaterial(SIGNAL));
  wall.frustumCulled = false;
  wall.renderOrder = 1;
  group.add(wall);
  let wallX = NaN, wallZ = NaN, wallR = NaN;
  const fence = ({ x, y, z }: Vec3, radius: number) => {
    wallX = x; wallZ = z; wallR = radius;
    for (let k = 0; k < DASHES * 2; k++) {
      const a = ((Math.floor(k / 2) + (k % 2) * 0.62) / DASHES) * 2 * Math.PI, px = x + Math.sin(a) * radius, pz = z - Math.cos(a) * radius;
      const foot = Math.max(y, world.heightAt(px, pz)) + HOOP;
      wallSpots.set([px, foot, pz, px, foot + TALL, pz], k * 6);
    }
    wallShape.getAttribute('position').needsUpdate = true;
  };
  const spot: Vec3 = { x: 0, y: 0, z: 0 };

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
    m.zone.visible = radius > 0;
    if (radius > 0 && !(m.radius === radius && Math.abs(m.x - x) + Math.abs(m.y - y) + Math.abs(m.z - z) < DRIFT)) drape(m, at, radius);
    m.parts.position.set(x, y, z);
    const away = Math.hypot(heliX - x, heliZ - z), seen = Math.hypot(eye.x - x, eye.y - y, eye.z - z);
    // From straight above, the arrow would hide whoever it points at.
    // Once they are climbing in or out, only the circle matters.
    // From close by the beam would only be an orange haze over everything.
    // The interface points at a moving car itself; the beam only helps from far off.
    const strength = busy ? 0 : radius === 0 ? 0.6 * smooth(150, 350, away) : (main ? 1 : 0.35) * (0.2 + 0.55 * smooth(25, 140, away)) * smooth(25, 90, Math.hypot(eye.x - x, eye.z - z));
    m.beam.material.uniforms.uStrength!.value = strength;
    m.beam.visible = strength > 0;
    const size = Math.max(0.75, Math.min(9, seen / 55)) * (busy || !main ? 0 : smooth(5, 16, away) * smooth(6, 20, Math.hypot(eye.x - x, eye.z - z)));
    m.pointer.visible = size > 0.01 && radius > 0;
    m.pointer.scale.setScalar(Math.max(0.01, size));
    // Clear of the people below, more so when both are drawn larger.
    m.pointer.position.y = 3.4 + size * (1.6 + 1.1 * Math.abs(Math.sin(now * 3.2)));
    m.pointer.rotation.y = now * 1.4;
    m.zone.material.uniforms.uStrength!.value = !main ? 0.4 : busy ? 0.55 : 0.85 + 0.15 * Math.sin(now * 4);
  };

  /** An area to search: only its edge, and from outside a beam to find it by. `lost`: the car was seen in the middle before, so that spot is marked too. */
  const search = (m: Marker, mission: Mission, main: boolean, lost: boolean, now: number, heliX: number, heliZ: number, eye: THREE.Vector3) => {
    const { target, radius } = mission, away = Math.hypot(heliX - target.x, heliZ - target.z);
    show(m, target, lost ? LAST : 0, main, false, now, heliX, heliZ, eye);
    m.pointer.visible = false;
    const strength = m.beam.material.uniforms.uStrength!;
    strength.value = main ? Math.max(lost ? 0.35 : 0, 0.75 * smooth(radius, radius + 150, away)) : 0.25;
    m.beam.visible = strength.value > 0;
    if (!main && wall.visible) return;
    if (wallX !== target.x || wallZ !== target.z || wallR !== radius) fence(target, radius);
    wall.material.uniforms.uStrength!.value = main ? 1 : 0.4;
    wall.visible = true;
  };

  return {
    group,
    /** `now` in seconds of game time; `heliX`, `heliZ` and `eye` decide what would be in the way. `chosen` is the id of the call the panel shows; the others get a faint beam and circle, and no arrow. `water` is where to fill the bucket first: it then gets the arrow, in blue. `prev` and `alpha`: targets that move are blended like everything else. `lost`: the car of the chosen call has been seen before. */
    update(prev: readonly Mission[], missions: readonly Mission[], alpha: number, now: number, heliX: number, heliZ: number, eye: THREE.Vector3, chosen = NaN, water: Vec3 | null = null, lost = false): void {
      let used = 0;
      wall.visible = false;
      for (const mission of missions) {
        if (mission.status !== 'active' || used === MARKERS) continue;
        const main = mission.id === chosen && !water;
        if (isSearch(mission)) { search(markers[used++]!, mission, main, lost && main, now, heliX, heliZ, eye); continue; }
        // No circle under a moving car.
        const car = mission.type === 'pursuit';
        const busy = mission.stage === 'board' || mission.stage === 'unload' || (mission.stage === 'work' && !car && !(water && mission.id === chosen));
        show(markers[used++]!, blendTarget(prev, mission, alpha, spot), car ? 0 : mission.radius, main, busy, now, heliX, heliZ, eye);
      }
      for (let i = 0; i < MARKERS; i++) markers[i]!.parts.visible = i < used;
      const pool = markers[MARKERS]!;
      pool.parts.visible = !!water;
      if (water) show(pool, water, DIP, true, false, now, heliX, heliZ, eye);
    },
    dispose(): void {
      for (const m of markers) { m.zone.geometry.dispose(); m.zone.material.dispose(); m.beam.material.dispose(); }
      for (const d of [quad, arrow, wetArrow, paint, wallShape, wall.material]) d.dispose();
    },
  };
};
