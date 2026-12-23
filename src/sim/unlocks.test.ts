import { expect, it, vi } from 'vitest';
import { createFakeWorld } from '../contracts/fakeWorld.ts';
import { loadCareer, saveCareer } from './career.ts';
import { UNLOCK_LINES } from './missions/radio.ts';
import { careerWith, clearJam, pilotWith } from './testCalls.ts';
import { lines } from './testMedevac.ts';
import { pilot } from './testPilot.ts';

vi.setConfig({ testTimeout: 30_000 });
const world = createFakeWorld();
const told = (p: ReturnType<typeof pilot>) => lines(p, 'update').filter((t) => (UNLOCK_LINES as readonly string[]).includes(t));

it.each([[2, 0], [22, 1], [57, 2]])('from reputation %i a good call unlocks something, and the radio says what, once', (reputation, n) => {
  const { p, m } = pilotWith(world, 'jam', { reputation, heard: n });
  expect(told(p)).toEqual([]);
  expect(clearJam(p, m)).toBe(true);
  const over = p.last.tick;
  p.fly(60);
  // With two calls running there may be no pause long enough yet.
  for (let i = 0; i < 300 && !told(p).length; i++) p.fly(1);
  expect(told(p)).toEqual([UNLOCK_LINES[n]]);
  expect(p.events.find((e) => 'text' in e && e.text === UNLOCK_LINES[n])).toMatchObject({ t: 'update', mission: 0 });
  expect(p.last.tick - over).toBeGreaterThan(5 * 60);
  // Never right on top of another line.
  const again = pilot(world, 1, p.save());
  again.fly(40);
  expect(told(again)).toEqual([]);
});

it('losing the reputation and earning it again is no news, and a save made before the news still brings it', () => {
  const lower = careerWith(1, { reputation: 20, heard: 2 });
  expect(loadCareer(1, lower).heard).toBe(2);
  expect(saveCareer(loadCareer(1, lower), false)).toBe(lower);
  const p = pilot(world, 1, careerWith(1, { reputation: 25, heard: 1, calls: 3 }));
  p.fly(15);
  expect(told(p)).toEqual([UNLOCK_LINES[1]]);
  // Saves from before the news existed.
  const old = JSON.stringify({ version: 1, seed: 1, money: 10, reputation: 30, calls: 4, flying: 'magpie', hangar: { magpie: { fuel: 1, damage: 0 } } });
  expect(saveCareer(loadCareer(9, old), false)).toBe(old);
  expect(loadCareer(9, old)).toMatchObject({ seed: 1, heard: 2 });
});
