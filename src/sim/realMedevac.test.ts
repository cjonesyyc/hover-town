import { expect, it } from 'vitest';
import { loadWorldFromDisk } from '../world/disk.ts';
import { call, hop, spotFor, until, waitForCall } from './testMedevac.ts';
import { pilot } from './testPilot.ts';

const world = await loadWorldFromDisk();
const hospital = world.places.find((p) => p.kind === 'hospital')!;

it('a relaxed pilot wins a medevac on the real map with time to spare', () => {
  const p = pilot(world, 1);
  const m = waitForCall(p);
  expect(hop(p, spotFor(p, m), 250, 45)).toBe(true);
  expect(until(p, 'deliver')).toBe(true);
  expect(hop(p, hospital.pos, 250, 45)).toBe(true);
  expect(until(p, 'over')).toBe(true);
  expect(call(p)!.status).toBe('won');
  expect(call(p)!.timeLeft / m.timeLimit).toBeGreaterThan(0.1);
  expect(p.last.money).toBe(call(p)!.reward);
  expect(p.heli).toMatchObject({ damage: 0, passengers: 0 });
}, 40_000);
