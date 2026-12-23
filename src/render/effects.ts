import { createRng, Surface } from '../contracts/index.ts';
import type { GameEvent, SurfaceType, Vec3 } from '../contracts/index.ts';
import type { Rgb } from './look.ts';
import { createPuffs } from './puffs.ts';

/** Enough for a full bucket falling from 60 m with its splashes, and the dust under the rotor. */
const MAX = 900;
const DUST: Record<SurfaceType, Rgb> = {
  [Surface.ground]: [206, 184, 130], [Surface.water]: [214, 234, 238], [Surface.grass]: [168, 176, 116], [Surface.paved]: [176, 172, 160], [Surface.rail]: [160, 144, 126],
};
const WRECK_SMOKE: Rgb = [52, 50, 52], DAMAGE_SMOKE: Rgb = [120, 118, 118];
const FOAM: Rgb = [238, 248, 252], WATER: Rgb = [112, 184, 220], DEEP: Rgb = [66, 142, 190], STEAM: Rgb = [246, 246, 242], ASH: Rgb = [66, 62, 62], SPARK: Rgb = [255, 190, 70];
/** m/s² for falling water, for show. */
const FALL = 9.8;
/** Share of the helicopter's speed the water keeps. Close to what the sim uses, so it lands where it counts. */
const CARRY = 0.6;
/** Drops a second while the bucket is open. */
const POUR = 240;
/** Seconds of steam after water has hit a fire. */
const HISS = 0.5;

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
  vx: number; vy: number; vz: number;
  /** The bucket's rim, and what it is doing. */
  bucketX: number; bucketY: number; bucketZ: number;
  pouring: boolean;
  /** Water is rising in the bucket. */
  filling: boolean;
  /** Height of the ground, roof or bridge at a point, for falling water. */
  land(x: number, z: number, from: number): number;
}

/** Smoke, dust, falling water, splashes and steam, plus how hard the camera shakes. */
export const createEffects = () => {
  const rng = createRng(77);
  const pool = createPuffs(MAX);
  const { puff } = pool;
  let owedSmoke = 0, owedDust = 0, owedWater = 0, owedSteam = 0, owedFoam = 0, trauma = 0;
  /** Where water last hit a fire, and how long it still hisses. */
  let hiss = 0, hitX = 0, hitY = 0, hitZ = 0;
  const spread = (r: number) => (rng() - 0.5) * 2 * r;
  const steam = (x: number, y: number, z: number, size: number, seconds: number) =>
    puff(x, y, z, spread(1.6), 4 + rng() * 5, spread(1.6), size, size * 0.8, seconds, 0, STEAM, 0.42);
  /** A drop that hits the ground bounces as two smaller ones: a white crown, wherever it lands. */
  const landed = (x: number, y: number, z: number) => {
    if (rng() < 0.3) return;
    const a = rng() * 6.283, out = 1.5 + rng() * 3;
    puff(x, y + 0.2, z, Math.cos(a) * out, 2.5 + rng() * 3, Math.sin(a) * out, 0.22 + rng() * 0.36, 0.9, 0.5 + rng() * 0.3, -12, rng() < 0.6 ? FOAM : WATER, 1);
  };

  return {
    mesh: pool.mesh,
    get alive(): number { return pool.alive; },
    /** 0…1, fading. */
    get shake(): number { return trauma; },
    /** Drops everything in the air, for a cut to another place. */
    clear(): void { pool.clear(); trauma = 0; hiss = 0; },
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
        } else if (e.t === 'splash' || e.t === 'overboard' || e.t === 'scoop') {
          // The bucket dips in under the helicopter; a crash is where the helicopter is, a metre up; a raft lies on the water.
          const scoop = e.t === 'scoop', x = scoop ? s.bucketX : e.at.x, y = scoop ? s.floor : e.t === 'overboard' ? e.at.y : e.at.y - 1, z = scoop ? s.bucketZ : e.at.z, k = scoop ? 0.6 : 1;
          for (let i = 0; i < 44; i++) {
            const a = rng() * 6.283, out = (2 + rng() * 6) * k;
            puff(x + Math.cos(a) * 2 * k, y, z + Math.sin(a) * 2 * k, Math.cos(a) * out, (6 + rng() * 9) * k, Math.sin(a) * out, (0.18 + rng() * 0.35) * k, 0.2 * k, 1 + rng() * 0.8, -15, rng() < 0.6 ? FOAM : [140, 200, 210], 1);
          }
        } else if (e.t === 'drench') { hiss = HISS; hitX = e.at.x; hitY = e.at.y; hitZ = e.at.z; }
        else if (e.t === 'quench') for (let i = 0; i < 24; i++) steam(e.at.x + spread(8), e.at.y + rng() * 2, e.at.z + spread(8), 1 + rng(), 1.6 + rng() * 1.6);
        else if (e.t === 'ignite' || e.t === 'burnt') {
          for (let i = 0; i < 30; i++) {
            const hot = i % 3 > 0;
            puff(e.at.x + spread(4), e.at.y + 0.5, e.at.z + spread(4), spread(6), 5 + rng() * 9, spread(6), hot ? 0.25 + rng() * 0.3 : 1.2 + rng(), hot ? 0 : 1.6, 1 + rng(), hot ? -9 : 0, hot ? SPARK : ASH, hot ? 1 : 0.8);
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
      if (s.pouring) {
        owedWater += dt * POUR;
        for (; owedWater >= 1; owedWater--) {
          // It keeps part of the helicopter's speed, so it lands ahead of where it was let go.
          const x = s.bucketX + spread(0.45), z = s.bucketZ + spread(0.45), y = s.bucketY - 0.9 - rng() * 0.4;
          const vx = s.vx * CARRY + spread(1), vy = -rng(), vz = s.vz * CARRY + spread(1);
          let time = 0.1;
          for (let k = 0, floor = s.land(x, z, y); k < 2; k++) {
            const drop = Math.max(0.2, y - floor);
            time = (vy + Math.sqrt(vy * vy + 2 * FALL * drop)) / FALL;
            if (k === 0) floor = s.land(x + vx * time, z + vz * time, y);
          }
          const pick = rng();
          puff(x, y, z, vx, vy, vz, 0.1 + rng() * 0.16, 0.05, Math.min(6, time), -FALL, pick < 0.4 ? FOAM : pick < 0.8 ? WATER : DEEP, 1, true);
        }
      } else owedWater = 0;
      if (s.filling) {
        owedFoam += dt * 40;
        for (; owedFoam >= 1; owedFoam--) {
          const a = rng() * 6.283;
          puff(s.bucketX + Math.cos(a), s.floor + 0.2, s.bucketZ + Math.sin(a), Math.cos(a) * 3, 1.5 + rng() * 2, Math.sin(a) * 3, 0.14 + rng() * 0.18, 0.3, 0.5 + rng() * 0.3, -9, FOAM, 0.9);
        }
      }
      if (hiss > 0) {
        hiss -= dt;
        owedSteam += dt * 45;
        for (; owedSteam >= 1; owedSteam--) steam(hitX + spread(4), hitY + rng(), hitZ + spread(4), 0.9 + rng(), 1.4 + rng() * 1.4);
      }
      pool.update(s.wind.x, s.wind.z, dt, landed);
    },
    dispose(): void { pool.dispose(); },
  };
};
