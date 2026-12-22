import { mixHeading, type World } from '../contracts/index.ts';
import type { Obstacles } from './obstacles.ts';

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
/** Closes about 63% of the gap every `lag` seconds. */
const follow = (from: number, to: number, lag: number, dt: number) => mix(to, from, Math.exp(-dt / lag));

/** m/s that counts as flat out for the camera's sense of speed. */
const FAST = 60;
const CLEAR = 1.2;
const STEP = 0.75;

export interface ChaseTarget { x: number; y: number; z: number; heading: number; speed: number; climb: number; above: number }

/** Camera behind the helicopter. Plain numbers, so it can be tested without a browser. */
export const createChase = (world: World, obstacles: Obstacles) => {
  const out = { x: 0, y: 0, z: 0, lookX: 0, lookY: 0, lookZ: 0, fov: 60, close: false };
  let started = false;
  let heading = 0, pace = 0, landing = 0, sink = 0, raise = 0, reach = 0;

  /** How far from the helicopter the line towards (dx, dy, dz) stays clear of buildings, up to `length`. */
  const clearance = (t: ChaseTarget, dx: number, dy: number, dz: number, length: number): number => {
    for (let d = STEP; d < length + STEP; d += STEP) {
      const at = Math.min(d, length);
      if (obstacles.blocked(t.x + dx * at, t.y + dy * at, t.z + dz * at, CLEAR)) return at - STEP;
    }
    return length;
  };

  return {
    /** Forget all smoothing: the next update starts right behind the helicopter. */
    cut(): void { started = false; },
    update(t: ChaseTarget, dt: number): typeof out {
      const wantPace = clamp01(t.speed / FAST);
      // Strongest just before touchdown; once down, the view lifts to show the surroundings again.
      const wantLanding = mix(0.35, 1, clamp01(t.above / 3)) * clamp01(1 - (t.above - 8) / 14) * clamp01(1 - (t.speed - 8) / 17);
      if (!started) { heading = t.heading; pace = wantPace; landing = wantLanding; sink = 0; }
      heading = mixHeading(heading, t.heading, 1 - Math.exp(-dt / 0.22));
      pace = follow(pace, wantPace, 0.5, dt);
      landing = follow(landing, wantLanding, 0.7, dt);
      // Climbing and sinking show as the helicopter moving in the picture. The aim lags, never the position,
      // so the camera stays on the line that was checked against buildings.
      sink = follow(sink, t.climb * 0.12, 0.25, dt);

      const back = mix(15.5, 17.5, pace);
      const plain = mix(5.2, 3.6, pace) + landing * 4.5;
      const aim = (up: number) => {
        // A blocked view swings up and over the helicopter.
        const flat = mix(back, 5, up), high = mix(plain, 15, up);
        const l = Math.hypot(flat, high);
        return { dx: (-Math.sin(heading) * flat) / l, dy: high / l, dz: (Math.cos(heading) * flat) / l, l };
      };
      const free = aim(0);
      const wantRaise = clearance(t, free.dx, free.dy, free.dz, free.l) < free.l * 0.75 ? 1 : 0;
      raise = started ? follow(raise, wantRaise, 0.35, dt) : wantRaise;
      const { dx, dy, dz, l } = aim(raise);
      const clear = clearance(t, dx, dy, dz, l);
      // In at once, out gently.
      reach = !started || clear < reach ? clear : Math.min(clear, follow(reach, clear, 0.4, dt));
      started = true;

      out.x = t.x + dx * reach;
      out.z = t.z + dz * reach;
      out.y = Math.max(t.y + dy * reach, world.heightAt(out.x, out.z) + 1.6);
      out.close = reach < l * 0.9;
      const ahead = pace * 9;
      out.lookX = t.x + Math.sin(heading) * ahead;
      out.lookZ = t.z - Math.cos(heading) * ahead;
      // Near the ground look lower, so the shadow and the landing spot stay in the picture.
      out.lookY = t.y + mix(2.6, 1.6, pace) - landing * Math.min(6, 1 + t.above * 0.5) - sink;
      out.fov = 58 + 17 * pace * pace;
      return out;
    },
  };
};
