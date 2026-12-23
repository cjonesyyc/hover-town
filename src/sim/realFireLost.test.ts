import { expect, it } from 'vitest';
import { loadWorldFromDisk } from '../world/disk.ts';
import { over, pilotWith, waterNear } from './testCalls.ts';
import { count } from './testPilot.ts';

const world = await loadWorldFromDisk();

it('a pilot who stops after one bucket loses the building', () => {
  const { p, m } = pilotWith(world, 'fire', { reputation: 30, money: 100 });
  const mine = () => p.last.missions.find((q) => q.id === m.id);
  const water = waterNear(world, m.target);
  expect(over(p, water, world.heightAt(water.x, water.z) + 5)).toBe(true);
  p.fly(4);
  expect(over(p, m.target, m.target.y + 14)).toBe(true);
  p.fly(4, { tool: true });
  expect(count(p.events, 'drench')).toBeGreaterThan(0);
  for (let i = 0; i < 1200 && mine()?.status === 'active'; i++) p.fly(1);
  expect(mine()!.status).toBe('lost');
  expect(count(p.events, 'burnt')).toBe(1);
  expect(p.last).toMatchObject({ money: 100, reputation: 26 });
}, 60_000);
