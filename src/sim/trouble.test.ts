import { expect, it, vi } from 'vitest';
import { createFakeWorld } from '../contracts/fakeWorld.ts';
import { careerWith } from './testCalls.ts';
import { pilot, startingAt } from './testPilot.ts';

// Long flights on a busy machine.
vi.setConfig({ testTimeout: 30_000 });
const world = createFakeWorld();

it('parking on a busy road can become the next call', () => {
  let caused = 0;
  // It is a matter of chance; the first seed here is one where it happens.
  for (let seed = 5; seed <= 12 && !caused; seed++) {
    const p = pilot(startingAt(world, 0, -75), seed, careerWith(seed, { reputation: 30, calls: 1 }));
    p.fly(200, { lift: -1 });
    const e = p.events.find((q) => q.t === 'dispatch' && q.text.includes('You parked there'));
    if (e) caused++;
    const m = p.last.missions.find((q) => e && 'mission' in e && q.id === e.mission);
    if (m) expect(Math.hypot(m.target.x, m.target.z + 75)).toBeLessThan(90);
  }
  expect(caused).toBeGreaterThan(0);
});

it('calls overlap only for pilots with a name', () => {
  const most = (reputation: number, seed = 2) => {
    let n = 0;
    const p = pilot(world, seed, careerWith(seed, { reputation, calls: 1 }));
    p.fly(240, {}, () => { n = Math.max(n, p.last.missions.filter((m) => m.status === 'active').length); });
    return n;
  };
  expect(most(5)).toBe(1);
  expect(Math.max(most(100, 1), most(100, 2))).toBe(3);
});
