import { CAR_STRIDE, JUMP, Surface, type Chaser, type ModelId, type Vec3, type World } from '../contracts/index.ts';
import type { CameraMode, ViewFrame } from '../contracts/view.ts';
import { LEVELS, MIX, REACH } from './levels.ts';
import type { LoopName } from './sounds.ts';
import { LOUDNESS } from './synth.ts';

/** What the pilot hears of the world: how loud, how high and from which side. Only numbers, no WebAudio. */
const clamp = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v));
/** Strength for a loudness from levels.ts. */
export const strength = (level: number): number => 10 ** ((level - LOUDNESS) / 20);
/** 1 right here, a half at `half` metres, nothing from `far` on. */
export const nearness = (metres: number, [half, far]: readonly [number, number]): number => clamp(1.25 * (1 - metres / far), 0, 1) / (1 + (metres / half) ** 2);
/** −1…1 = left to right, for somebody at `from` who looks towards `heading`. What is close or below stays in the middle. */
export const side = (from: Vec3, heading: number, to: { x: number; z: number }): number => {
  const dx = to.x - from.x, dz = to.z - from.z;
  return (MIX.width * (dx * Math.cos(heading) + dz * Math.sin(heading))) / Math.max(25, Math.hypot(dx, dz));
};
const far3 = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
/** Change of pitch of something that comes nearer at so many m/s. Less than in nature. */
export const doppler = (closing: number): number => clamp(1 + (0.7 * closing) / 340, 0.88, 1.14);

/** One endless sound. `tone` = the highest frequency let through, `lag` = seconds it takes to follow. */
export interface Channel { sound: LoopName; level: number; rate: number; tone: number; pan: number; lag: number }
const channel = (sound: LoopName, tone = 6000, lag = 0.12): Channel => ({ sound, level: 0, rate: 1, tone, pan: 0, lag });

/** m/s at which the wind is at its loudest and the rotor works hardest. */
const FAST = 60;
const PROBES = 12;
export const POLICE = 2;

export const createHearing = (world: World) => {
  const rotors: Record<ModelId, [Channel, Channel]> = { magpie: [channel('rotorMagpie'), channel('turbineMagpie')], 'chinook-arch': [channel('rotorArch'), channel('turbineArch')] };
  const wind = channel('wind', 500, 0.4), river = channel('river', 1200, 0.5), fire = channel('fire', 3000, 0.25), traffic = channel('traffic', 900, 0.5);
  const sirens = Array.from({ length: POLICE }, () => channel('siren', 2500, 0.1)), getaway = channel('getaway', 1200, 0.1), pour = channel('pour', 3000, 0.06), megaphone = channel('megaphone', 3000, 0.04);
  const channels: readonly Channel[] = [...rotors.magpie, ...rotors['chinook-arch'], wind, river, fire, traffic, ...sirens, getaway, pour, megaphone];
  /** Metres to water at each of the places looked at in turn, around and ahead of the helicopter; Infinity = dry. */
  const wet = new Float64Array(PROBES).fill(Infinity), wetX = new Float64Array(PROBES), wetZ = new Float64Array(PROBES);
  let probe = 0, cars = 0, carsPan = 0, untilCars = 0, untilProbe = 0, ground = 0, gusts = 0;
  const heard = new Int32Array(POLICE).fill(-1);

  /** How strongly a point is heard, and how fast it comes nearer. */
  const closing = (c: Chaser, before: readonly Chaser[], from: Vec3, was: Vec3): number => {
    for (const b of before) if (b.id === c.id) { const d = far3(b.pos, was) - far3(c.pos, from); return far3(b.pos, c.pos) > JUMP || Math.abs(d) > JUMP ? 0 : d * 60; }
    return 0;
  };
  return {
    channels,
    /** Call about 30 times a second; `dt` = seconds since the last time. Allocates nothing. */
    listen({ prev, curr }: ViewFrame, camera: CameraMode, dt: number): void {
      const { heli } = curr, { pos, vel, heading } = heli, inside = camera === 'cockpit', world_ = inside ? MIX.cockpitWorld : 1;
      const speed = Math.hypot(vel.x, vel.z), fast = clamp(speed / FAST, 0, 1.25);
      // Rotor and turbine: they turn slower and fall silent on a wreck.
      const effort = clamp(heli.rotor, 0, 1), turning = clamp(effort / 0.3, 0, 1), work = (effort - 0.6) / 0.4;
      for (const model in rotors) {
        const mine = model === heli.model, [blades, engine] = rotors[model as ModelId], share = inside ? MIX.cockpitRotor : 1;
        // Coming down makes the blades slap.
        const slap = clamp(-vel.y / 9, 0, 1) * (heli.grounded ? 0 : 0.2);
        blades.level = mine ? strength(LEVELS.rotor) * turning ** 1.5 * (1 + 0.3 * work + 0.12 * fast + slap) * share : 0;
        blades.rate = heli.wrecked ? 0.35 + 0.65 * turning : 1 + 0.11 * work + 0.02 * fast;
        blades.tone = (inside ? 480 : 850) + (inside ? 250 : 750) * effort + 500 * slap;
        engine.level = mine ? strength(LEVELS.turbine) * turning ** 2 * (1 + 0.25 * work) * (inside ? 0.8 : 1) : 0;
        engine.rate = heli.wrecked ? 0.3 + 0.7 * turning : 1 + 0.16 * work;
        engine.tone = inside ? 900 : 1800;
        blades.lag = heli.wrecked ? 0.7 : 0.2; engine.lag = heli.wrecked ? 0.9 : 0.35;
      }
      if ((untilProbe -= dt) <= 0) {
        // One look a tenth of a second, on two rings that lean the way it flies.
        untilProbe = 0.1;
        ground = world.heightAt(pos.x, pos.z);
        const a = (probe / PROBES) * 4 * Math.PI, r = probe === 0 ? 0 : probe % 2 ? 40 : 100, x = pos.x + Math.sin(a) * r + vel.x * 0.5, z = pos.z - Math.cos(a) * r + vel.z * 0.5;
        const dry = world.surfaceAt(x, z) !== Surface.water;
        wetX[probe] = x; wetZ[probe] = z; wet[probe] = dry ? Infinity : world.heightAt(x, z);
        probe = (probe + 1) % PROBES;
      }
      const high = Math.max(0, pos.y - ground);
      // The Chinook: a soft wind that comes and goes in slow swells, heard most at a hover.
      gusts += dt;
      const warm = curr.chinook * 0.2 * (0.7 + 0.2 * Math.sin(gusts * 0.55) + 0.1 * Math.sin(gusts * 0.23 + 1)) * (1 - 0.6 * fast);
      wind.level = strength(LEVELS.wind) * clamp(fast ** 1.6 * 0.9 + clamp(high / 300, 0, 1) * 0.18 + warm, 0, 1.2) * (heli.wrecked ? 0.3 : 1) * (inside ? 0.8 : 1);
      wind.tone = 260 + 520 * fast + 120 * curr.chinook;
      wind.rate = 0.85 + 0.3 * fast;
      let nearest = Infinity, water = -1;
      for (let i = 0; i < PROBES; i++) if (wet[i]! < Infinity) { const d = Math.hypot(wetX[i]! - pos.x, wetZ[i]! - pos.z, pos.y - wet[i]!); if (d < nearest) { nearest = d; water = i; } }
      river.level = water < 0 ? 0 : strength(LEVELS.river) * nearness(nearest, REACH.river) * world_;
      if (water >= 0) river.pan = side(pos, heading, { x: wetX[water]!, z: wetZ[water]! }) * 0.6;
      // All fires together, from the side of the loudest.
      let sum = 0, most = 0;
      for (const f of curr.fires) {
        const n = Math.sqrt(clamp(f.heat, 0, 1)) * nearness(Math.max(0, far3(f.at, pos) - f.radius), REACH.fire);
        sum += n * n;
        if (n > most) { most = n; fire.pan = side(pos, heading, f.at); }
      }
      fire.level = strength(LEVELS.fire) * Math.min(1.3, Math.sqrt(sum)) * world_;
      if ((untilCars -= dt) <= 0) {
        untilCars = 0.2;
        let many = 0, lean = 0;
        // Up high the street is out of reach anyway.
        if (high < REACH.traffic[1]) for (let i = 0; i < curr.cars.length; i += CAR_STRIDE) {
          const dx = curr.cars[i]! - pos.x, dz = curr.cars[i + 2]! - pos.z;
          // An empty slot is NaN and fails the test.
          if (!(Math.abs(dx) < REACH.traffic[1] && Math.abs(dz) < REACH.traffic[1])) continue;
          const n = nearness(Math.hypot(dx, dz, curr.cars[i + 1]! - pos.y), REACH.traffic);
          many += n; lean += (n * (dx * Math.cos(heading) + dz * Math.sin(heading))) / Math.max(25, Math.hypot(dx, dz));
        }
        cars = clamp(Math.sqrt(many / 4), 0, 1); carsPan = many > 0 ? (lean / many) * MIX.width : 0;
      }
      traffic.level = strength(LEVELS.traffic) * cars * world_;
      traffic.pan = carsPan;

      let hunt = false;
      for (const m of curr.missions) if (m.type === 'pursuit' && m.status === 'active') hunt = true;
      // Each siren stays with its car, so two cars never swap voices in the middle of a wail.
      getaway.level = 0;
      for (let i = 0; i < POLICE; i++) sirens[i]!.level = 0;
      let taken = 0;
      for (const c of curr.chasers) {
        const away = far3(c.pos, pos), pan = side(pos, heading, c.pos), near = closing(c, prev.chasers, pos, prev.heli.pos);
        if (c.kind === 'getaway') {
          const level = strength(LEVELS.getaway) * nearness(away, REACH.getaway) * world_;
          if (level <= getaway.level) continue;
          let pace = 0;
          for (const b of prev.chasers) if (b.id === c.id) pace = Math.min(30, far3(b.pos, c.pos) * 60);
          getaway.level = level * (0.5 + pace / 40); getaway.pan = pan; getaway.rate = (0.8 + pace / 30) * doppler(near);
          continue;
        }
        if (!hunt || away > REACH.siren[1]) continue;
        let slot = heard.indexOf(c.id);
        if (slot < 0) for (let i = 0; i < POLICE && slot < 0; i++) { let used = false; for (const o of curr.chasers) if (o.id === heard[i] && far3(o.pos, pos) <= REACH.siren[1]) used = true; if (!used) { slot = i; heard[i] = c.id; } }
        if (slot < 0) continue;
        const s = sirens[slot]!;
        taken++;
        s.level = strength(LEVELS.siren) * nearness(away, REACH.siren) * world_; s.pan = pan;
        // Two of them never sound quite alike.
        s.rate = (slot ? 1.07 : 1) * doppler(near);
      }
      if (taken > 1) for (let i = 0; i < POLICE; i++) sirens[i]!.level *= 0.75;
      pour.level = heli.pouring ? strength(LEVELS.pour) * world_ : 0;
      pour.lag = heli.pouring ? 0.05 : 0.15;
      megaphone.level = heli.shouting ? strength(LEVELS.megaphone) * (inside ? 0.8 : 1) : 0;
      megaphone.rate = heli.model === 'magpie' ? 1.05 : 0.92;
    },
    /** After a cut to another place, what was near is not near any more. */
    forget(): void { wet.fill(Infinity); cars = 0; untilCars = untilProbe = 0; },
  };
};
