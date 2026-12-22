import { expect, it } from 'vitest';
import { loadWorldFromDisk } from '../world/disk.ts';
import { call, hop, spotFor, until, waitForCall } from './testMedevac.ts';
import { count, pilot } from './testPilot.ts';

const world = await loadWorldFromDisk();
const hospital = world.places.find((p) => p.kind === 'hospital')!;

it('a dawdling pilot loses the same medevac on the way to the hospital', () => {
  const p = pilot(world, 1);
  const m = waitForCall(p);
  expect(hop(p, spotFor(p, m), 250, 20)).toBe(true);
  expect(until(p, 'deliver')).toBe(true);
  let result = '';
  // It keeps flying slowly for as long as the call lasts.
  hop({ ...p, get heli() { return p.heli; }, fly: (s, c) => { const h = p.fly(s, c); result ||= call(p)?.status === 'lost' ? 'lost' : ''; return h; } } as typeof p, hospital.pos, 250, 20);
  expect(result).toBe('lost');
  expect(count(p.events, 'missionEnd')).toBe(1);
  expect(p.last.money).toBe(0);
  expect(p.heli.passengers).toBe(0);
}, 40_000);
