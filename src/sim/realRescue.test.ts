import { expect, it, vi } from 'vitest';
import { Surface } from '../contracts/index.ts';
import { loadWorldFromDisk } from '../world/disk.ts';
import { contains, createPrismFinder } from './buildings.ts';
import { pilotWith } from './testCalls.ts';
import { count } from './testPilot.ts';
import { callOf, doRescue } from './testRescue.ts';

vi.setConfig({ testTimeout: 60_000 });
const world = await loadWorldFromDisk(), parts = createPrismFinder(world);
const arch = { flying: 'chinook-arch' as const, hangar: { magpie: { fuel: 1, damage: 0 }, 'chinook-arch': { fuel: 1, damage: 0 } } };

it.each([[0, 1, {}], [100, 3, {}], [100, 5, arch]])('at reputation %i (seed %i) a careful pilot saves everybody, and the raft never leaves the open water', (reputation, seed, change) => {
  const { p, m } = pilotWith(world, 'rescue', { reputation, ...change }, seed);
  const seats = p.heli.model === 'magpie' ? 2 : 4, fly = p.fly;
  let previous = p.last.rafts[0]!.pos;
  p.fly = (seconds, controls, watch) => fly(seconds, controls, (h) => {
    watch?.(h);
    if (h.passengers > seats) throw new Error('more people than seats');
    for (const { id, pos } of p.last.rafts) if (id === m.id) {
      const at = `at ${pos.x.toFixed(0)}, ${pos.z.toFixed(0)}`;
      if (world.surfaceAt(pos.x, pos.z) !== Surface.water) throw new Error(`on land ${at}`);
      if (parts(pos.x, pos.z, 0).some((q) => contains(q, pos.x, pos.z) && q.bottom < pos.y + 1 && q.top > pos.y)) throw new Error(`in a pier ${at}`);
      if (Math.hypot(pos.x - previous.x, pos.z - previous.z) > 0.15) throw new Error(`jumped ${at}`);
      previous = pos;
    }
    const c = callOf(p, m.id);
    // The bank to land on is dry.
    if (c?.stage === 'deliver' && world.surfaceAt(c.target.x, c.target.z) === Surface.water) throw new Error('the bank is water');
  });
  expect(doRescue(p, m)).toBe(true);
  expect(callOf(p, m.id)!.status).toBe('won');
  expect(count(p.events, 'crash')).toBe(0);
  p.fly(5);
});

it('a raft nobody fetches stays on the river until time is up', () => {
  for (const seed of [6]) {
    const { p, m } = pilotWith(world, 'rescue', { reputation: 100 }, seed);
    p.fly(m.timeLimit + 5, {}, () => { for (const { pos } of p.last.rafts) if (world.surfaceAt(pos.x, pos.z) !== Surface.water) throw new Error('on land'); });
    expect(callOf(p, m.id)?.status).toBe('lost');
    p.fly(60);
  }
});
