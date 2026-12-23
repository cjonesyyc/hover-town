import { expect, it } from 'vitest';
import { loadWorldFromDisk } from '../world/disk.ts';
import { ask, goHome, playCareer } from './testCalls.ts';
import { count, pilot } from './testPilot.ts';

const world = await loadWorldFromDisk();

it('a 15-minute career earns, spends, never gets stuck, and goes on the same way from its save every time', () => {
  const p = pilot(world, 2);
  const log = playCareer(p, 15 * 60).join('\n');
  expect(p.last.tick, log).toBeGreaterThan(15 * 3600 - 1);
  expect(p.events.filter((e) => e.t === 'missionEnd').length, log).toBeGreaterThanOrEqual(3);
  expect(p.last.money, log).toBeGreaterThan(1500);
  expect(p.last.reputation, log).toBeGreaterThan(10);
  expect(p.events.some((e) => e.t === 'order' && e.ok && e.amount > 0), log).toBe(true);
  expect(count(p.events, 'crash')).toBe(0);
  expect(log).not.toContain('did not get home');

  const save = p.save();
  const next = () => {
    const q = pilot(world, 77, save);
    const start = q.save();
    q.fly(30, { pitch: 0.5, turn: 0.1 });
    q.fly(15);
    return [start, JSON.stringify([q.last.heli, q.last.missions, [...q.last.cars], q.last.people, q.save()])];
  };
  expect(next()).toEqual(next());
}, 90_000);

it('a rich pilot buys the big helicopter at base', () => {
  const p = pilot(world, 1, JSON.stringify({ version: 1, seed: 1, money: 16000, reputation: 50, calls: 9, flying: 'magpie', hangar: { magpie: { fuel: 0.7, damage: 10 } } }));
  expect(goHome(p)).toBe(true);
  expect(ask(p, { do: 'buy', model: 'chinook-arch' }).ok).toBe(true);
  expect(p.fly(5, { lift: 1 })).toMatchObject({ model: 'chinook-arch', grounded: false });
});
