// A scripted pilot that only produces Input, so flights go through the real flight model. Node and browser.
import type { Heli, Input } from '../../src/contracts/index.ts';

export interface Goal {
  x: number;
  z: number;
  /** World y of the body centre (1.5 m above the skids). */
  y: number;
  /** m/s cap on the way there. */
  speed?: number;
  /** Once over the point, hold Shift until the skids are down. */
  land?: boolean;
  /** Metres from the goal that count as there. */
  within?: number;
  /** Keep the nose where it is and use forward and strafe only: for gaps and pads. */
  crab?: boolean;
}

export const IDLE: Input = { pitch: 0, turn: 0, strafe: 0, lift: 0, tool: false, megaphone: false };
const clamp = (v: number) => Math.min(1, Math.max(-1, v));
const flat = (h: Heli, g: Goal) => Math.hypot(g.x - h.pos.x, g.z - h.pos.z);

export const arrived = (h: Heli, g: Goal): boolean =>
  g.land ? h.grounded && flat(h, g) < (g.within ?? 6) : flat(h, g) < (g.within ?? 3) && Math.abs(g.y - h.pos.y) < 2 && Math.hypot(h.vel.x, h.vel.z) < 3;

export const steer = (h: Heli, g: Goal): Input => {
  const dx = g.x - h.pos.x, dz = g.z - h.pos.z, far = Math.hypot(dx, dz);
  const sin = Math.sin(h.heading), cos = Math.cos(h.heading);
  let turn = 0;
  let speed = Math.min(g.speed ?? 45, far * 0.6);
  if (!g.crab && far > 40) {
    const bearing = Math.atan2(dx, -dz);
    const off = Math.atan2(Math.sin(bearing - h.heading), Math.cos(bearing - h.heading));
    turn = clamp(off * 2);
    if (Math.abs(off) > 0.7) speed = 0;
  }
  const vx = far > 0.05 ? (dx / far) * speed : 0, vz = far > 0.05 ? (dz / far) * speed : 0;
  const ahead = vx * sin - vz * cos, right = vx * cos + vz * sin;
  const dy = g.y - h.pos.y;
  let lift = Math.abs(dy) < 0.4 ? 0 : clamp(dy * (dy > 0 ? 0.4 : 0.25));
  if (g.land) {
    if (far < 2.5 && Math.hypot(h.vel.x, h.vel.z) < 1.5) lift = -1;
    else if (dy < 0) lift = 0; // never sink on the way in
  }
  return { ...IDLE, turn, pitch: clamp(ahead > 0 ? ahead / 60 : ahead / 20), strafe: clamp(right / 18), lift };
};
