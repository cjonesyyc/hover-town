import { mixHeading, type World } from '../contracts/index.ts';
import type { Obstacles } from './obstacles.ts';

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
/** Closes about 63% of the gap every `lag` seconds. */
const follow = (from: number, to: number, lag: number, dt: number) => mix(to, from, Math.exp(-dt / lag));

/** How unwelcome a detour is, as a share of a fully clear view. */
function cost(side: number, up: number): number { return Math.abs(side) * 0.16 + (up > 0 ? 0.12 : up < 0 ? 0.05 : 0); }

/** m/s that counts as flat out for the camera's sense of speed. */
const FAST = 60;
/** Room kept from walls: what the camera insists on, and the wider berth it plans for, so that brushing past a corner never snaps it in. */
const CLEAR = 0.8;
const BERTH = 1.4;
/** Nearer than this the helicopter fills the picture. */
const CRAMPED = 3.5;
const STEP = 0.75;
/** Ways round something in the view: radians to the side, and height from 1 (up and over) down to -1 (low, for bridges). Mildest first. */
const DETOURS = [0, 1, -1].flatMap((up) => [0, 0.45, -0.45, 0.95, -0.95, 1.5, -1.5, 2.2, -2.2].map((side) => ({ side, up })))
  .sort((a, b) => cost(a.side, a.up) - cost(b.side, b.up));
/** Seconds ahead at which the view is checked, so the camera moves before something is in the way. */
const AHEAD = [0, 0.05, 0.1, 0.16, 0.24, 0.34, 0.48, 0.68, 0.9];
/** Seconds in which the camera covers 63% of the way to a new angle. */
const TURN = 0.45;

interface Aim { dx: number; dy: number; dz: number; l: number }
export interface ChaseTarget { x: number; y: number; z: number; heading: number; speed: number; climb: number; above: number }

/** Camera behind the helicopter. Plain numbers, so it can be tested without a browser. */
export const createChase = (world: World, obstacles: Obstacles) => {
  const out = { x: 0, y: 0, z: 0, lookX: 0, lookY: 0, lookZ: 0, fov: 60, close: false };
  let started = false;
  let heading = 0, pace = 0, landing = 0, sink = 0, raise = 0, swing = 0, reach = 0, opening = 0;
  let moved = false;
  let wasX = 0, wasZ = 0, vx = 0, vz = 0, spin = 0, want = DETOURS[0]!;

  /** How far from (x, y, z) the line towards (dx, dy, dz) stays clear of buildings and bridges, up to `length`. */
  const clearance = (x: number, y: number, z: number, a: Aim, room: number): number => {
    for (let d = STEP; d < a.l + STEP; d += STEP) {
      const at = Math.min(d, a.l);
      if (obstacles.blocked(x + a.dx * at, y + a.dy * at, z + a.dz * at, room)) return at - STEP;
    }
    return a.l;
  };
  /** Reused every frame. */
  const trial: Aim = { dx: 0, dy: 0, dz: 0, l: 1 }, chosen: Aim = { dx: 0, dy: 0, dz: 0, l: 1 };

  return {
    /** Forget all smoothing: the next update starts right behind the helicopter. */
    cut(): void { started = false; opening = 0; },
    /** Start low and looking up at the city, until the helicopter moves off. Call after `cut`. */
    open(): void { opening = 1; moved = false; },
    update(t: ChaseTarget, dt: number): typeof out {
      const wantPace = clamp01(t.speed / FAST);
      // Strongest just before touchdown; once down, the view lifts to show the surroundings again.
      const wantLanding = mix(0.35, 1, clamp01(t.above / 3)) * clamp01(1 - (t.above - 8) / 14) * clamp01(1 - (t.speed - 8) / 17);
      if (!started) { heading = t.heading; pace = wantPace; landing = wantLanding; sink = 0; }
      const before = heading;
      heading = mixHeading(heading, t.heading, 1 - Math.exp(-dt / 0.22));
      pace = follow(pace, wantPace, 0.5, dt);
      landing = follow(landing, wantLanding, 0.7, dt);
      // Climbing and sinking show as the helicopter moving in the picture. The aim lags, never the position,
      // so the camera stays on the line that was checked against buildings.
      sink = follow(sink, t.climb * 0.12, 0.25, dt);

      // The opening shot ends for good with the first real movement.
      if (t.speed > 3 || Math.abs(t.climb) > 1.5 || Math.abs(t.heading - heading) > 0.05) moved = true;
      if (moved) opening = follow(opening, 0, 1.2, dt);

      const back = mix(15.5, 17.5, pace);
      const plain = mix(mix(5.2, 3.6, pace) + landing * 4.5, 2.6, opening);
      const aim = (out: Aim, side: number, up: number): Aim => {
        const flat = up > 0 ? mix(back, 5, up) : mix(back, 14, -up), high = up > 0 ? mix(plain, 15, up) : mix(plain, 1.4, -up);
        out.l = Math.hypot(flat, high);
        out.dx = (-Math.sin(heading + side) * flat) / out.l;
        out.dy = high / out.l;
        out.dz = (Math.cos(heading + side) * flat) / out.l;
        return out;
      };
      if (!started) { wasX = t.x; wasZ = t.z; vx = vz = spin = 0; want = DETOURS[0]!; }
      if (dt > 0) { vx = follow(vx, (t.x - wasX) / dt, 0.15, dt); vz = follow(vz, (t.z - wasZ) / dt, 0.15, dt); }
      if (dt > 0) spin = follow(spin, Math.atan2(Math.sin(heading - before), Math.cos(heading - before)) / dt, 0.1, dt);
      wasX = t.x;
      wasZ = t.z;
      /** Share of the view that stays clear while the camera turns to this detour and the helicopter flies on. Gives up below `enough`. */
      const worth = (d: typeof want, enough = 0): number => {
        let least = 1;
        for (const s of AHEAD) {
          const x = t.x + vx * s, z = t.z + vz * s, turned = started ? 1 - Math.exp(-s / TURN) : 1;
          // Heading straight for a wall says nothing about the view.
          if (s > 0 && obstacles.blocked(x, t.y, z, CLEAR)) break;
          const a = aim(trial, mix(swing, d.side, turned) + spin * s, mix(raise, d.up, turned));
          least = Math.min(least, clearance(x, t.y, z, a, BERTH) / a.l);
          if (least < enough) break;
        }
        return least;
      };
      // The clearest view wins, but only a clearly better one is worth moving for.
      let share = worth(DETOURS[0]!, 1);
      if (share >= 1) want = DETOURS[0]!;
      else {
        share = worth(want);
        let best = share - cost(want.side, want.up) + 0.12;
        for (const d of DETOURS) {
          if (1 - cost(d.side, d.up) <= best) break;
          const w = worth(d, best + cost(d.side, d.up));
          if (w - cost(d.side, d.up) > best) { best = w - cost(d.side, d.up); share = w; want = d; }
        }
      }
      raise = started ? follow(raise, want.up, TURN, dt) : want.up;
      swing = started ? follow(swing, want.side, TURN, dt) : want.side;
      aim(chosen, swing, raise);
      let clear = clearance(t.x, t.y, t.z, chosen, CLEAR);
      if (clear < CRAMPED) {
        // Wedged against a wall, for instance after a bump: cut to an open side rather than sit inside the helicopter.
        let best = clear + CRAMPED, to: typeof want | null = null;
        for (const d of DETOURS) {
          const a = aim(trial, d.side, d.up), room = clearance(t.x, t.y, t.z, a, CLEAR) - cost(d.side, d.up) * a.l * 0.5;
          if (room > best) { best = room; to = d; }
        }
        if (to) {
          want = to;
          swing = to.side;
          raise = to.up;
          aim(chosen, swing, raise);
          reach = clear = clearance(t.x, t.y, t.z, chosen, CLEAR);
          share = 1;
        }
      }
      const { dx, dy, dz, l } = chosen;
      // Drawn in early by what is coming, at once by what is there, and out gently.
      const coming = Math.max(3, share * l);
      reach = !started ? clear : Math.min(clear, follow(reach, Math.min(clear, coming), coming < reach ? 0.15 : 0.4, dt));
      started = true;

      out.x = t.x + dx * reach;
      out.z = t.z + dz * reach;
      out.y = Math.max(t.y + dy * reach, world.heightAt(out.x, out.z) + 1.6);
      out.close = reach < l * 0.9 || share < 1;
      const ahead = pace * 9;
      out.lookX = t.x + Math.sin(heading) * ahead;
      out.lookZ = t.z - Math.cos(heading) * ahead;
      // Near the ground look lower, so the shadow and the landing spot stay in the picture.
      out.lookY = t.y + mix(mix(2.6, 1.6, pace) - landing * Math.min(6, 1 + t.above * 0.5), 3.2, opening) - sink;
      out.fov = 58 + 17 * pace * pace;
      return out;
    },
  };
};
