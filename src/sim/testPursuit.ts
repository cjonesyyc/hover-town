import type { Chaser, Mission } from '../contracts/index.ts';
import { highest, over } from './testCalls.ts';
import { callOf } from './testRescue.ts';
import { flyTo, type pilot } from './testPilot.ts';

type Pilot = ReturnType<typeof pilot>;
const running = (p: Pilot, id: number) => callOf(p, id)?.status === 'active';
export const getaway = (p: Pilot, id: number): Chaser | undefined => p.last.chasers.find((c) => c.kind === 'getaway' && c.id === id * 10);

/** Searches the circle and follows the car from above, like somebody who only knows what is on the screen. True when it is over. */
export const doPursuit = (p: Pilot, { id }: Pick<Mission, 'id'>, height = 70): boolean => {
  const { target: first } = callOf(p, id)!;
  over(p, first, highest(p.world, first, first) + height);
  let safe = 0, y = 0;
  for (let i = 0; i < 400 * 60 && running(p, id); i++) {
    const { stage, target, radius } = callOf(p, id)!;
    // Round and round inside the circle, or right behind the car.
    const a = i / 60 / 7, r = stage === 'work' ? 0 : radius * 0.55, to = { x: target.x + Math.cos(a) * r, z: target.z + Math.sin(a) * r };
    if (--safe < 0) { safe = 20; const h = p.heli.pos, ahead = { x: h.x + p.heli.vel.x * 3, z: h.z + p.heli.vel.z * 3 }; y = Math.max(highest(p.world, h, ahead) + 12, p.world.heightAt(h.x, h.z) + height); }
    if (flyTo(p, { ...to, y, speed: 45 }, 1 / 60)) p.fly(1 / 60);
    if (p.heli.wrecked) return false;
  }
  return !running(p, id);
};
