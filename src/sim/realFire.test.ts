import { expect, it } from 'vitest';
import { loadWorldFromDisk } from '../world/disk.ts';
import { fightFire, pilotWith } from './testCalls.ts';
import { count } from './testPilot.ts';

const world = await loadWorldFromDisk();

it('a relaxed pilot puts out a fire on the real map with time to spare', () => {
  const { p, m } = pilotWith(world, 'fire');
  expect(fightFire(p, m)).toBeLessThan(6);
  const done = p.last.missions.find((q) => q.id === m.id)!;
  expect(done.status).toBe('won');
  expect(done.timeLeft / done.timeLimit).toBeGreaterThan(0.25);
  expect(p.last.money).toBeGreaterThanOrEqual(1200);
  expect(count(p.events, 'crash')).toBe(0);
}, 40_000);

it('the hardest fires can still be won with the small bucket', () => {
  const { p, m } = pilotWith(world, 'fire', { reputation: 100 });
  expect(fightFire(p, m)).toBeGreaterThan(2);
  expect(p.last.missions.find((q) => q.id === m.id)!.status).toBe('won');
}, 40_000);
