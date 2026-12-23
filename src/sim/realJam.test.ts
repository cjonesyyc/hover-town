import { expect, it } from 'vitest';
import { loadWorldFromDisk } from '../world/disk.ts';
import { clearJam, pilotWith } from './testCalls.ts';

const world = await loadWorldFromDisk();

it('a jam on the real map is won by shouting and lost by staying away', () => {
  const { p, m } = pilotWith(world, 'jam');
  const other = pilotWith(world, 'jam').p;
  expect(clearJam(p, m)).toBe(true);
  expect(p.last.missions.find((q) => q.id === m.id)!.status).toBe('won');
  expect(p.last.money).toBeGreaterThan(300);
  for (let i = 0; i < 500 && other.last.missions.find((q) => q.id === m.id)?.status === 'active'; i++) other.fly(1);
  expect(other.last.missions.find((q) => q.id === m.id)!.status).toBe('lost');
  expect(other.last.money).toBe(0);
}, 60_000);
