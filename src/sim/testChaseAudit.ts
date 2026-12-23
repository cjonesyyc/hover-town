import { expect } from 'vitest';
import { CAR_STRIDE, type Chaser, type World } from '../contracts/index.ts';
import { contains, createPrismFinder } from './buildings.ts';
import { carsTouch } from './chase.ts';
import { highest, over, pilotWith } from './testCalls.ts';
import { doPursuit, getaway } from './testPursuit.ts';
import { callOf } from './testRescue.ts';

// Apart from testPursuit.ts, which scripts use without the test runner.
/** Flies one chase on a map and looks at every car with a part in it, in every step, until all have driven off. */
export const auditPursuit = (world: World, reputation: number, seed: number): void => {
  const { p, m } = pilotWith(world, 'pursuit', { reputation }, seed), parts = createPrismFinder(world), fly = p.fly;
  /** How deep a corner may scrape along another car, m. */
  const scrape = 0.7;
  let before = new Map<number, Chaser>(), standing = 0, chased = 0;
  p.fly = (seconds, controls, watch) => fly(seconds, controls, (h) => {
    watch?.(h);
    const { chasers, cars, tick } = p.last;
    for (const c of chasers) {
      const { x, y, z } = c.pos, at = `${c.kind} at ${x.toFixed(0)}, ${z.toFixed(0)}, step ${tick}`, was = before.get(c.id);
      if (parts(x, z, 0).some((q) => q.bottom < y + 1.5 && q.top > y + 0.8 && contains(q, x, z))) throw new Error(`in a building: ${at}`);
      if (was && Math.hypot(x - was.pos.x, z - was.pos.z) > 0.7) throw new Error(`jumped: ${at}`);
      for (let k = 0; k < cars.length; k += CAR_STRIDE) if (Math.abs(cars[k + 1]! - y) < 2 && carsTouch(x, z, c.heading, cars[k]!, cars[k + 2]!, cars[k + 3]!, -scrape)) throw new Error(`in another car: ${at}`);
      for (const o of chasers) if (o.id > c.id && Math.abs(o.pos.y - y) < 2 && carsTouch(x, z, c.heading, o.pos.x, o.pos.z, o.heading, -scrape)) throw new Error(`in each other: ${at}`);
      if (was && c.kind === 'getaway' && callOf(p, m.id)?.stage === 'work' && callOf(p, m.id)?.status === 'active') { chased++; if (Math.hypot(x - was.pos.x, z - was.pos.z) < 0.002) standing++; }
    }
    before = new Map(chasers.map((c) => [c.id, c]));
  });
  expect(doPursuit(p, m)).toBe(true);
  expect(callOf(p, m.id)!.status).toBe('won');
  // It flees most of the time.
  expect(standing / chased).toBeLessThan(0.6);
  // Afterwards they drive off, and a normal street moves again.
  const { x, z } = p.heli.pos, ends = getaway(p, m.id)!.pos, mine = () => p.last.chasers.filter((c) => Math.floor(c.id / 10) === m.id);
  // They may come past again, but nobody stays.
  const left = new Set<number>();
  p.fly(45, {}, () => { const there = new Set(mine().filter(({ pos }) => Math.hypot(pos.x - ends.x, pos.z - ends.z) < 40).map((c) => c.id)); for (const c of [0, 1, 2]) if (!there.has(m.id * 10 + c)) left.add(c); });
  expect([...left].sort()).toEqual([0, 1, 2]);
  over(p, { x: x + 700, z }, highest(world, p.heli.pos, { x: x + 700, z }) + 20);
  p.fly(15);
  // Nobody is left standing where it ended.
  over(p, { x, z }, highest(world, p.heli.pos, { x, z }) + 20);
  p.fly(5);
  const { cars } = p.last, near: number[] = [];
  for (let k = 0; k < cars.length; k += CAR_STRIDE) if (Math.hypot(cars[k]! - x, cars[k + 2]! - z) < 150) near.push(k);
  p.fly(40);
  const stuck = near.filter((k) => Math.hypot(p.last.cars[k]! - cars[k]!, p.last.cars[k + 2]! - cars[k + 2]!) < 2);
  expect(stuck.length, `${stuck.length} of ${near.length} cars stand`).toBeLessThanOrEqual(Math.max(1, near.length * 0.25));
};
