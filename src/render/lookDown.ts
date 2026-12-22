import type { Obstacles } from './obstacles.ts';

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const follow = (from: number, to: number, lag: number, dt: number) => to + (from - to) * Math.exp(-dt / lag);

/** Seconds from the normal view to straight down, and back. */
const SWING = 0.2;
/** Metres above the helicopter, and a little more with height so the picture shows more ground. */
const NEAR = 16, FAR = 24;
/** With less room than this overhead the camera moves into the cabin and looks out through the floor. */
const TIGHT = 6;
/** The place in the cabin: above the skids far enough to see both, below the rotor. */
export const FLOOR_EYE = 1.9;
const NAN = Number.NaN;
const CLEAR = 0.8, STEP = 0.75;
/** Seconds ahead at which the room overhead is checked, so the camera comes down before it reaches a bridge. */
const AHEAD = [0.2, 0.4, 0.7];

/** View from above while the look-down key is held. Plain numbers, so it can be tested without a browser. */
export const createLookDown = (obstacles: Obstacles) => {
  /** `share`: 0 = normal view, 1 = straight down. `up`: metres above the helicopter's middle. `floor`: seen from inside the cabin. */
  const out = { share: 0, up: NEAR, floor: false };
  let time = 0, lift = NAN;
  const room = (x: number, y: number, z: number, most: number): number => {
    for (let d = STEP; d < most + STEP; d += STEP) if (obstacles.blocked(x, y + Math.min(d, most), z, CLEAR)) return Math.min(d, most) - STEP;
    return most;
  };
  return {
    /** Forget where it was, after a jump to another place. */
    cut(): void { lift = NAN; },
    /** Skips the swing when something solid is in its way. */
    finish(on: boolean): void { time = on ? 1 : 0; out.share = time; },
    /** `inside`: from the cockpit it always looks through the floor. */
    update(t: { x: number; y: number; z: number; vx: number; vz: number; above: number }, on: boolean, inside: boolean, dt: number): typeof out {
      time = clamp01(time + (on ? dt : -dt) / SWING);
      out.share = time * time * (3 - 2 * time);
      if (time === 0) { lift = NAN; out.floor = false; return out; }
      const most = NEAR + (FAR - NEAR) * clamp01(t.above / 80);
      const here = room(t.x, t.y, t.z, most);
      let coming = here;
      for (const s of AHEAD) coming = Math.min(coming, room(t.x + t.vx * s, t.y, t.z + t.vz * s, most));
      // Down early for what is coming, at once for what is there, and up gently.
      lift = lift === lift ? Math.min(here, follow(lift, coming, coming < lift ? 0.12 : 0.35, dt)) : here;
      out.floor = inside || lift < TIGHT;
      out.up = out.floor ? FLOOR_EYE : lift;
      return out;
    },
  };
};
