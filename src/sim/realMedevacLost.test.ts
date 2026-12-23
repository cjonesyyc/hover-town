import { expect, it } from 'vitest';
import { loadWorldFromDisk } from '../world/disk.ts';
import { call, hop, spotFor, until, waitForCall } from './testMedevac.ts';
import { count, pilot } from './testPilot.ts';

const world = await loadWorldFromDisk();

it('a pilot who dawdles with the patient aboard loses the same medevac', () => {
  const p = pilot(world, 1);
  const m = waitForCall(p);
  expect(hop(p, spotFor(p, m), 250, 45)).toBe(true);
  expect(until(p, 'deliver')).toBe(true);
  p.fly(10, { lift: 1 });
  expect(until(p, 'over', m.timeLimit)).toBe(true);
  expect(call(p)!.status).toBe('lost');
  expect(count(p.events, 'missionEnd')).toBe(1);
  expect(p.last.money).toBe(0);
  expect(p.heli.passengers).toBe(0);
}, 60_000);
