import { expect, it } from 'vitest';
import { loadWorldFromDisk } from '../world/disk.ts';
import { createSim } from './index.ts';
import { playCareer } from './testCalls.ts';
import { count, pilot } from './testPilot.ts';

const world = await loadWorldFromDisk();

it('a 15-minute career meets all five kinds of call, and its save knows them', () => {
  const p = pilot(world, 11), text = playCareer(p, 15 * 60).join('\n'), save = p.save();
  expect(createSim(world, 5, save).save()).toBe(save);
  expect(JSON.parse(save)).toMatchObject({ met: ['rescue', 'pursuit'], money: p.last.money, reputation: p.last.reputation });
  for (const kind of ['medevac', 'fire', 'jam', 'rescue', 'pursuit']) expect(text).toMatch(new RegExp(`: ${kind} .*: won`));
  expect(count(p.events, 'crash')).toBe(0);
  expect(text).not.toContain('did not get home');
}, 90_000);
