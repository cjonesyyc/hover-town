import { describe, expect, it, vi } from 'vitest';
import { CAR_STRIDE, Person, PERSON_STRIDE } from '../contracts/index.ts';
import { createFakeWorld } from '../contracts/fakeWorld.ts';
import { clearJam, over, pilotWith } from './testCalls.ts';
import { lines } from './testMedevac.ts';
import { count, type pilot } from './testPilot.ts';
import { JAM } from './tuning.ts';

// Long flights on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

const world = createFakeWorld();
type Pilot = ReturnType<typeof pilot>;
/** Cars within r metres of a point that moved less than 5 cm in the last second, and all of them. */
const carsAt = (p: Pilot, at: { x: number; z: number }, r: number) => {
  const old = p.last.cars;
  p.fly(1);
  let standing = 0, all = 0;
  for (let i = 0; i < p.last.cars.length; i += CAR_STRIDE) {
    const x = p.last.cars[i]!, z = p.last.cars[i + 2]!;
    if (!(Math.hypot(x - at.x, z - at.z) < r)) continue;
    all++;
    if (Math.hypot(x - old[i]!, z - old[i + 2]!) < 0.05) standing++;
  }
  return { standing, all };
};
const found = (p: Pilot, id: number) => p.last.missions.find((m) => m.id === id);

describe('a jam call', () => {
  it('has standing cars, and shouting from low above gets them moving', () => {
    const { p, m } = pilotWith(world, 'jam');
    p.fly(20);
    expect(carsAt(p, m.target, 40).standing).toBeGreaterThan(2);
    const before = p.last.money;
    expect(clearJam(p, m)).toBe(true);
    expect(found(p, m.id)).toMatchObject({ status: 'won', progress: 1 });
    expect(p.last.money - before).toBe(found(p, m.id)!.reward);
    p.fly(20);
    expect(carsAt(p, m.target, 40).standing).toBeLessThan(3);
    const cheering = Array.from({ length: p.last.people.length / PERSON_STRIDE }, (_, i) => p.last.people[i * PERSON_STRIDE + 3]);
    expect(cheering).not.toContain(Person.wave);
  });
  it('only listens to somebody low and close, and only to the megaphone', () => {
    const { p, m } = pilotWith(world, 'jam');
    expect(over(p, m.target, m.target.y + 60)).toBe(true);
    p.fly(5, { megaphone: true });
    expect(p.heli.shouting).toBe(true);
    expect(found(p, m.id)!.progress).toBe(0);
    expect(lines(p, 'update').at(-1)).toContain('Too high');
    expect(over(p, m.target, m.target.y + 20)).toBe(true);
    p.fly(3);
    expect(found(p, m.id)).toMatchObject({ progress: 0, stage: 'work' });
    p.fly(3, { megaphone: true });
    const half = found(p, m.id)!.progress;
    expect(half).toBeGreaterThan(0.1);
    // What was won stays won.
    p.fly(3);
    expect(found(p, m.id)!.progress).toBe(half);
  });
  it('pays less the longer it takes, then clears by itself: no pay, but no harm to the name either', () => {
    const { p, m } = pilotWith(world, 'jam');
    p.fly(60);
    const later = found(p, m.id)!.reward;
    expect(later).toBeLessThan(m.reward);
    // At its smallest it waits a good while longer.
    while (found(p, m.id)!.timeLeft > 80) p.fly(1);
    expect(found(p, m.id)).toMatchObject({ status: 'active', reward: Math.round(m.reward * JAM.least) });
    for (let i = 0; i < 400 && found(p, m.id)?.status === 'active'; i++) p.fly(1);
    expect(found(p, m.id)).toMatchObject({ status: 'lost', timeLeft: 0 });
    expect(p.last).toMatchObject({ money: 0, reputation: 10 });
    p.fly(40);
    expect(carsAt(p, m.target, 40).standing).toBeLessThan(3);
  });
  it('goes on after a crash on the way', () => {
    const { p, m } = pilotWith(world, 'jam');
    for (let i = 0; i < 40 && !count(p.events, 'respawn'); i++) p.fly(1, { pitch: 1, lift: -1 });
    expect(count(p.events, 'crash')).toBe(1);
    expect(clearJam(p, m)).toBe(true);
    expect(found(p, m.id)!.status).toBe('won');
  });
});
