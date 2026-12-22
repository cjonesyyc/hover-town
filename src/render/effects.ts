import * as THREE from 'three';
import { createRng, Surface } from '../contracts/index.ts';
import type { GameEvent, SurfaceType, Vec3 } from '../contracts/index.ts';
import type { Rgb } from './look.ts';
import { puffMaterial } from './materials.ts';

const MAX = 160;
const DUST: Record<SurfaceType, Rgb> = {
  [Surface.ground]: [206, 184, 130], [Surface.water]: [214, 234, 238], [Surface.grass]: [168, 176, 116], [Surface.paved]: [176, 172, 160], [Surface.rail]: [160, 144, 126],
};
const WRECK_SMOKE: Rgb = [52, 50, 52], DAMAGE_SMOKE: Rgb = [120, 118, 118];

export interface EffectState {
  x: number; y: number; z: number;
  /** Height of the skids above whatever is below, and what that is. */
  above: number;
  floor: number;
  surface: SurfaceType;
  rotor: number;
  damage: number;
  wrecked: boolean;
  wind: Vec3;
}

/** Smoke, dust and splashes: square puffs in one instanced mesh, plus how hard the camera shakes. */
export const createEffects = () => {
  const rng = createRng(77);
  const place = new Float32Array(MAX * 4);
  const paint = new Float32Array(MAX * 4);
  const vel = new Float32Array(MAX * 3);
  /** Age, lifetime, growth per second, gravity. */
  const life = new Float32Array(MAX * 4);
  let next = 0, owedSmoke = 0, owedDust = 0, trauma = 0;

  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  const placeAttribute = new THREE.InstancedBufferAttribute(place, 4).setUsage(THREE.DynamicDrawUsage);
  const paintAttribute = new THREE.InstancedBufferAttribute(paint, 4).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('place', placeAttribute);
  geometry.setAttribute('paint', paintAttribute);
  geometry.instanceCount = MAX;
  const material = puffMaterial();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.visible = false;

  const puff = (x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, grow: number, seconds: number, gravity: number, [r, g, b]: Rgb, solid: number) => {
    const i = next;
    next = (next + 1) % MAX;
    place[i * 4] = x; place[i * 4 + 1] = y; place[i * 4 + 2] = z; place[i * 4 + 3] = size;
    vel[i * 3] = vx; vel[i * 3 + 1] = vy; vel[i * 3 + 2] = vz;
    life[i * 4] = 0; life[i * 4 + 1] = seconds; life[i * 4 + 2] = grow; life[i * 4 + 3] = gravity;
    paint[i * 4] = r / 255; paint[i * 4 + 1] = g / 255; paint[i * 4 + 2] = b / 255; paint[i * 4 + 3] = solid;
  };
  const spread = (r: number) => (rng() - 0.5) * 2 * r;

  return {
    mesh,
    /** 0…1, fading. */
    get shake(): number { return trauma; },
    /** Drops everything in the air, for a cut to another place. */
    clear(): void { place.fill(0); life.fill(0); trauma = 0; },
    update(s: EffectState, events: readonly GameEvent[], dt: number): void {
      trauma = Math.max(0, trauma - dt * 1.3);
      for (const e of events) {
        if (e.t === 'bump') trauma = Math.max(trauma, 0.55);
        else if (e.t === 'hardLanding') trauma = Math.max(trauma, 0.7);
        else if (e.t === 'crash') {
          trauma = 1;
          // No fireball in the river.
          if (events.some((o) => o.t === 'splash')) continue;
          for (let i = 0; i < 26; i++) {
            const hot = i < 16;
            puff(e.at.x + spread(1.5), e.at.y + spread(1), e.at.z + spread(1.5), spread(7), 2 + rng() * 8, spread(7), 0.7 + rng(), hot ? 2.2 : 0, 0.5 + rng() * 0.7, hot ? 0 : -14, hot ? (rng() < 0.5 ? [255, 176, 64] : [255, 226, 140]) : [58, 54, 52], 1);
          }
        } else if (e.t === 'splash' || e.t === 'scoop') {
          for (let i = 0; i < 44; i++) {
            const a = rng() * 6.283, out = 2 + rng() * 6;
            puff(e.at.x + Math.cos(a) * 2, e.at.y - 1, e.at.z + Math.sin(a) * 2, Math.cos(a) * out, 6 + rng() * 9, Math.sin(a) * out, 0.18 + rng() * 0.35, 0.25, 1 + rng() * 0.8, -15, rng() < 0.6 ? [236, 246, 248] : [140, 200, 210], 1);
          }
        }
      }
      if (s.wrecked || s.damage >= 70) {
        owedSmoke += dt * (s.wrecked ? 22 : 5 + (s.damage - 70) * 0.25);
        for (; owedSmoke >= 1; owedSmoke--) {
          puff(s.x + spread(0.6), s.y + 1.2, s.z + spread(0.6), spread(0.6), 3 + rng() * 2, spread(0.6), 0.6, 1.3, 1.6 + rng(), 0, s.wrecked ? WRECK_SMOKE : DAMAGE_SMOKE, s.wrecked ? 0.85 : 0.5);
        }
      }
      // The rotor stirs up dust or spray when low, which also gives away the height.
      if (s.above < 9 && s.above > 0.1 && !s.wrecked && s.rotor > 0.35) {
        owedDust += dt * 34 * (1 - s.above / 9);
        for (; owedDust >= 1; owedDust--) {
          const a = rng() * 6.283, r = 3.5 + rng() * 2;
          puff(s.x + Math.cos(a) * r, s.floor + 0.3, s.z + Math.sin(a) * r, Math.cos(a) * 7, 0.6 + rng(), Math.sin(a) * 7, 0.35, 1, 0.6 + rng() * 0.4, 0, DUST[s.surface], 0.5);
        }
      }
      let alive = false;
      for (let i = 0; i < MAX; i++) {
        const a = i * 4, v = i * 3;
        if (life[a + 1] === 0) continue;
        life[a]! += dt;
        const left = 1 - life[a]! / life[a + 1]!;
        if (left <= 0) { life[a + 1] = 0; place[a + 3] = 0; continue; }
        alive = true;
        vel[v + 1]! += life[a + 3]! * dt;
        const drift = life[a + 3] === 0 ? 1 : 0;
        place[a]! += (vel[v]! + s.wind.x * drift) * dt;
        place[a + 1]! += vel[v + 1]! * dt;
        place[a + 2]! += (vel[v + 2]! + s.wind.z * drift) * dt;
        place[a + 3]! += life[a + 2]! * dt;
        paint[a + 3] = Math.min(paint[a + 3]!, left * 1.6);
      }
      mesh.visible = alive;
      if (alive) { placeAttribute.needsUpdate = true; paintAttribute.needsUpdate = true; }
    },
    dispose(): void { geometry.dispose(); material.dispose(); },
  };
};
