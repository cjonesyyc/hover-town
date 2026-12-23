import { expect, it, vi } from 'vitest';
import { createFakeWorld } from '../contracts/fakeWorld.ts';
import { createPrismFinder } from './buildings.ts';
import { clearView } from './missions/pursuit.ts';
import { over, pilotWith } from './testCalls.ts';
import { lines } from './testMedevac.ts';
import { count, flyTo, landscape, rect, town } from './testPilot.ts';
import { doPursuit, getaway } from './testPursuit.ts';
import { callOf } from './testRescue.ts';

vi.setConfig({ testTimeout: 30_000 });
const world = createFakeWorld();

it('is won by finding the car the radio described and staying above it until the police have it', () => {
  const { p, m } = pilotWith(world, 'pursuit');
  const car = getaway(p, m.id)!;
  expect(m.clue).toBe(`${car.color} ${car.body}`);
  expect(m.clue!.length).toBeLessThan(20);
  expect(lines(p, 'dispatch').at(-1)).toContain(m.clue);
  // It is in the circle, but the marker does not give it away.
  expect(Math.hypot(car.pos.x - m.target.x, car.pos.z - m.target.z)).toBeLessThan(m.radius);
  let progress = 0;
  const fly = p.fly, { money } = p.last;
  p.fly = (seconds, controls, watch) => fly(seconds, controls, (h) => {
    watch?.(h);
    const c = callOf(p, m.id);
    if (!c) return;
    expect(c.progress).toBeGreaterThanOrEqual(progress);
    progress = c.progress;
  });
  expect(doPursuit(p, m)).toBe(true);
  expect(callOf(p, m.id)!.status).toBe('won');
  expect(progress).toBe(1);
  expect(p.last.money).toBeGreaterThan(money + 500);
  expect(count(p.events, 'spotted')).toBeGreaterThan(0);
  expect(count(p.events, 'caught')).toBe(1);
  expect(p.last.chasers.some((c) => c.kind === 'police')).toBe(true);
});

it('is lost, with little harm to the name, when nobody looks for it', () => {
  const { p, m } = pilotWith(world, 'pursuit');
  const { reputation } = p.last;
  // High above base, where the car cannot be seen.
  over(p, p.heli.pos, 320);
  for (let i = 0; i < 400 && callOf(p, m.id)?.status === 'active'; i++) p.fly(1);
  expect(callOf(p, m.id)!.status).toBe('lost');
  expect(p.last.reputation).toBeGreaterThanOrEqual(reputation - 2);
  expect(count(p.events, 'caught')).toBe(0);
});

it('losing sight costs no progress, starts a clock, and staying away loses it', () => {
  const { p, m } = pilotWith(world, 'pursuit');
  const follow = (until: () => boolean) => { for (let i = 0; i < 100 * 60 && !until(); i++) { const { pos } = getaway(p, m.id)!; if (flyTo(p, { ...pos, y: 120 }, 1 / 60)) p.fly(1 / 60); } };
  over(p, m.target, 120);
  follow(() => callOf(p, m.id)!.stage === 'work');
  const { tick } = p.last;
  follow(() => p.last.tick > tick + 6 * 60);
  expect(callOf(p, m.id)!.stage).toBe('work');
  const { progress } = callOf(p, m.id)!;
  expect(progress).toBeGreaterThan(0);
  for (let i = 0; i < 60 && callOf(p, m.id)!.stage === 'work'; i++) p.fly(1, { lift: 1, pitch: 1 });
  const lost = callOf(p, m.id)!;
  expect(lost).toMatchObject({ stage: 'reach', status: 'active' });
  expect(lost.progress).toBeGreaterThanOrEqual(progress);
  expect(lost.timeLeft).toBeGreaterThan(20);
  expect(count(p.events, 'lostSight')).toBe(1);
  p.fly(60, { lift: 1 });
  expect(p.events.some((e) => e.t === 'missionEnd' && e.mission === m.id)).toBe(true);
  expect(count(p.events, 'caught')).toBe(0);
});

it('buildings and hills block the view, open air does not', () => {
  const see = (w: ReturnType<typeof landscape>, y: number) => {
    const parts = createPrismFinder(w);
    return clearView({ world: w, findPrisms: parts }, { x: -60, y, z: 0 }, { x: 60, y: 1.6, z: 0 });
  };
  const block = town([[{ ring: rect(-10, -30, 10, 30), top: 40 }]]);
  expect(see(landscape(() => 0), 30)).toBe(true);
  expect(see(block, 30)).toBe(false);
  expect(see(block, 200)).toBe(true);
  expect(see(landscape((x) => (Math.abs(x) < 15 ? 30 : 0)), 30)).toBe(false);
});

it('is found only ahead or close below, where the picture shows it', () => {
  const { p, m } = pilotWith(world, 'pursuit');
  let seen = 0;
  const fly = p.fly;
  p.fly = (seconds, controls, watch) => fly(seconds, controls, (h) => {
    watch?.(h);
    for (const e of p.last.events) if (e.t === 'spotted') {
      seen++;
      const dx = e.at.x - h.pos.x, dz = e.at.z - h.pos.z, far = Math.hypot(dx, dz), ahead = dx * Math.sin(h.heading) - dz * Math.cos(h.heading);
      expect(Math.hypot(far, e.at.y - h.pos.y)).toBeLessThan(far > 70 ? 175 : 205);
      if (far > 45) expect(ahead / far).toBeGreaterThan(far > 70 ? 0.74 : 0.45);
    }
  });
  doPursuit(p, m);
  expect(seen).toBeGreaterThan(0);
});

it('a crash during the chase leaves time to fly back and still win', () => {
  const { p, m } = pilotWith(world, 'pursuit');
  over(p, m.target, 120);
  for (let i = 0; i < 100 * 60 && callOf(p, m.id)!.stage !== 'work'; i++) { const { pos } = getaway(p, m.id)!; if (flyTo(p, { ...pos, y: 120 }, 1 / 60)) p.fly(1 / 60); }
  expect(callOf(p, m.id)!.stage).toBe('work');
  for (let i = 0; i < 60 * 60 && !p.heli.wrecked; i++) p.fly(1 / 60, { pitch: p.clearance < 25 ? 1 : 0, lift: -1 });
  expect(p.heli.wrecked).toBe(true);
  for (let i = 0; i < 10 * 60 && p.heli.wrecked; i++) p.fly(1 / 60);
  p.fly(0.1);
  const call = callOf(p, m.id)!;
  expect(call.status).toBe('active');
  expect(call.timeLeft).toBeGreaterThan(30);
  expect(call.timeLeft).toBeLessThanOrEqual(call.timeLimit);
  expect(doPursuit(p, m)).toBe(true);
  expect(callOf(p, m.id)!.status).toBe('won');
});
