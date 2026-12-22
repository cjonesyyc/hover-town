import { createRng } from '../contracts/index.ts';
import { pilot } from './testPilot.ts';

/** Five minutes of random, partly broken input. Throws at the first bad number and returns the number of crashes. */
export const wildFlight = (seed: number): number => {
  const extremes = [NaN, Infinity, -Infinity, 1e300, -1e300, 1, -1, 0];
  const rng = createRng(seed);
  const p = pilot(undefined, seed);
  const { bounds } = p.world;
  const any = () => (rng() < 0.15 ? extremes[Math.floor(rng() * extremes.length)]! : rng() * 2 - 1);
  // Biased downwards: climbing is faster than sinking, and crashes only happen near the ground.
  for (let i = 0; i < 600; i++) {
    p.fly(0.5, { pitch: any() + 0.3, turn: any(), strafe: any(), lift: any() - 0.3 }, (h) => {
      const numbers = [...Object.values(h.pos), ...Object.values(h.vel), ...Object.values(p.last.wind), h.heading, h.pitch, h.roll, h.rotor, h.fuel, h.damage];
      // One check per step keeps this quick.
      const good = numbers.every(Number.isFinite) && p.clearance > -1e-9
        && h.pos.x > bounds.minX - 2 && h.pos.x < bounds.maxX + 2 && h.pos.z > bounds.minZ - 2 && h.pos.z < bounds.maxZ + 2
        && h.rotor >= 0 && h.rotor <= 1 && h.damage >= 0 && h.damage <= 100 && h.fuel >= 0 && h.fuel <= 1
        && h.heading >= 0 && h.heading < 2 * Math.PI && Math.hypot(h.vel.x, h.vel.z) < 75;
      if (!good) throw new Error(`seed ${seed}, tick ${p.last.tick}: ${JSON.stringify(h)}`);
    });
  }
  return p.events.filter((e) => e.t === 'crash').length;
};
