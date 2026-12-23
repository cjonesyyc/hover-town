import * as THREE from 'three';
import { createRng, type GameEvent, type Snapshot, type Vec3, type World } from '../contracts/index.ts';
import { fireMaterial } from './materials.ts';
import { createObstacles } from './obstacles.ts';

/** Fires drawn at once, those going out included. */
export const MAX_FIRES = 8;
const SMOKE = 60, FLAMES = 42, EACH = SMOKE + FLAMES;
const follow = (from: number, to: number, lag: number, dt: number) => to + (from - to) * Math.exp(-dt / lag);

/**
 * Flames on roofs and the smoke above them, in one draw call. The graphics card moves everything from the clock alone,
 * so nothing is uploaded or allocated per frame but a few numbers per fire.
 */
export const createFires = (world: World, time: THREE.IUniform<number>) => {
  const rng = createRng(4711);
  const count = MAX_FIRES * EACH;
  /** Own phase, two free random numbers, and rank 0…1: weak fires show only the low ranks. */
  const seed = new Float32Array(count * 4);
  /** Fire number, and 0 for smoke or 1 for a flame. */
  const role = new Float32Array(count * 2);
  /** Offset from the middle of the fire, metres. */
  const spot = new Float32Array(count * 3);
  // All smoke first, so flames shine through it.
  const flameAt = (fire: number, k: number) => MAX_FIRES * SMOKE + fire * FLAMES + k;
  for (let f = 0; f < MAX_FIRES; f++) for (let k = 0; k < EACH; k++) {
    const flame = k >= SMOKE, n = flame ? flameAt(f, k - SMOKE) : f * SMOKE + k, of = flame ? FLAMES : SMOKE, j = flame ? k - SMOKE : k;
    // Evenly spread phases, visited in a jumbled order by rank, so that a thinning column keeps no gaps.
    seed.set([((j * 0.618034) % 1), rng(), rng(), (j + 0.5) / of], n * 4);
    role.set([f, flame ? 1 : 0], n * 2);
  }
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  geometry.setAttribute('seed', new THREE.InstancedBufferAttribute(seed, 4));
  geometry.setAttribute('role', new THREE.InstancedBufferAttribute(role, 2));
  const spots = new THREE.InstancedBufferAttribute(spot, 3);
  geometry.setAttribute('spot', spots);
  geometry.instanceCount = count;
  const material = fireMaterial(MAX_FIRES, time);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.visible = false;
  mesh.renderOrder = 1;
  /** x, y, z, radius. */
  const at = material.uniforms.uFire!.value as THREE.Vector4[];
  /** Flames 0…1, smoke 0…1, share of steam 0…1, free. */
  const look = material.uniforms.uLook!.value as THREE.Vector4[];
  const wind = material.uniforms.uWind!.value as THREE.Vector2;
  const slots = Array.from({ length: MAX_FIRES }, () => ({ building: NaN, burning: false, heat: 0, steam: 0 }));
  const around = createObstacles(world);
  let started = false;

  /** Flames stand on the roof, not in the air beside it. Only when a fire starts. */
  const plant = (f: number, { x, y, z }: Vec3, radius: number) => {
    around.gather(x, z);
    for (let k = 0; k < FLAMES; k++) {
      let dx = 0, dz = 0, floor = y;
      for (let tries = 0; tries < 12; tries++) {
        const a = rng() * 6.283, r = Math.sqrt(rng()) * radius * 0.85;
        dx = Math.sin(a) * r; dz = Math.cos(a) * r;
        floor = around.floor(x + dx, z + dz, y + 3);
        if (Math.abs(floor - y) < 3) break;
        dx = dz = 0; floor = y;
      }
      spot.set([dx, floor - y, dz], flameAt(f, k) * 3);
    }
    spots.needsUpdate = true;
  };

  return {
    mesh,
    /** Call every frame; `events` tell a fire that was put out from one that burnt down. */
    update(fires: Snapshot['fires'], events: readonly GameEvent[], air: Vec3, dt: number): void {
      wind.set(follow(wind.x, air.x, 3, dt), follow(wind.y, air.z, 3, dt));
      for (const s of slots) s.burning = false;
      for (const fire of fires) {
        let f = -1, spare = -1;
        for (let i = 0; i < MAX_FIRES; i++) {
          if (slots[i]!.building === fire.building) f = i;
          else if (look[i]!.y <= 0 && spare < 0) spare = i;
        }
        if (f < 0) {
          if (spare < 0) continue;
          f = spare;
          slots[f]!.building = fire.building;
          slots[f]!.steam = 0;
          plant(f, fire.at, fire.radius);
          at[f]!.set(fire.at.x, fire.at.y, fire.at.z, fire.radius);
          // Fires that burn when the picture opens have been burning for a while.
          if (!started) look[f]!.set(fire.heat, fire.heat, 0, 0);
        }
        const s = slots[f]!;
        s.burning = true;
        s.heat = fire.heat;
        at[f]!.w = follow(at[f]!.w, fire.radius, 0.8, dt);
      }
      started = true;
      let any = false;
      for (let f = 0; f < MAX_FIRES; f++) {
        const s = slots[f]!, l = look[f]!;
        if (s.building !== s.building) continue;
        for (const e of events) if ((e.t === 'quench' || e.t === 'drench') && Math.hypot(e.at.x - at[f]!.x, e.at.z - at[f]!.z) < at[f]!.w + 4) s.steam = 1;
        // Water turns the smoke white for a few seconds; a fire that is out stays white.
        if (s.burning) s.steam = Math.max(0, s.steam - dt / 4);
        const want = s.burning ? s.heat : 0;
        l.x = follow(l.x, want, 0.5, dt);
        l.y = follow(l.y, want, s.burning ? 1.2 : 4, dt);
        l.z = follow(l.z, s.steam, 0.6, dt);
        if (!s.burning && l.y < 0.015) { l.set(0, 0, 0, 0); s.building = NaN; continue; }
        any = true;
      }
      mesh.visible = any;
    },
    dispose(): void { geometry.dispose(); material.dispose(); },
  };
};
