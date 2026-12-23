import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFakeWorld } from '../contracts/fakeWorld.ts';
import { CHINOOK_LINES, createChinook } from './chinook.ts';
import { careerWith, fightFire, pilotWith } from './testCalls.ts';
import { landscape, pilot, town } from './testPilot.ts';
import { doRescue } from './testRescue.ts';
import { CALLS, CHINOOK } from './tuning.ts';

// Long flights on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

const usual = { ...CHINOOK };
const change = (values: Partial<Record<keyof typeof CHINOOK, number>>) => Object.assign(CHINOOK, values);
/** From the first step on, for longer than any test. */
const blowing = { firstSoonest: 0, firstLatest: 0, warning: 0, shortest: 3000, longest: 3000, rise: 5 };
afterEach(() => { change(usual); });

describe('when it comes', () => {
  /** The weather of a session: every start and end, what was said when, and the pay, in steps of a tenth of a second. */
  const session = (seed: number, minutes: number, ready = (_t: number) => true) => {
    const weather = createChinook(seed), blows: { from: number; to: number }[] = [], said: { t: number; text: string }[] = [];
    let last = 0, steepest = 0, top = 0;
    for (let t = 0; t < minutes * 60; t += 0.1) {
      const { level, pays, text } = weather(ready(t), false, 0.1);
      if (level > 0 && last === 0) blows.push({ from: t, to: Infinity });
      if (level === 0 && last > 0) blows.at(-1)!.to = t;
      if (text) said.push({ t, text });
      if (level > 0.6 && pays !== 1 + CHINOOK.bonus) throw new Error(`no bonus at ${t}`);
      if (level === 0 && pays !== 1) throw new Error(`bonus at ${t}`);
      steepest = Math.max(steepest, Math.abs(level - last));
      top = Math.max(top, level);
      last = level;
    }
    return { blows, said, steepest, top };
  };

  it('after 5 to 8 minutes, then every 12 to 20, for 2 to 4, rising and falling gently', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const { blows, said, steepest, top } = session(seed, 70);
      expect(blows.length).toBeGreaterThanOrEqual(3);
      expect(blows[0]!.from).toBeGreaterThan(5 * 60);
      expect(blows[0]!.from).toBeLessThan(8.6 * 60);
      blows.forEach(({ from, to }, i) => {
        if (to === Infinity) return;
        expect(to - from).toBeGreaterThan(119);
        expect(to - from).toBeLessThan(241);
        const next = blows[i + 1];
        if (next) expect(next.from - to).toBeGreaterThan(12 * 60 - 1);
        if (next) expect(next.from - to).toBeLessThan(20.6 * 60);
      });
      expect(top).toBe(1);
      // 0…1 takes at least 15 s.
      expect(steepest).toBeLessThan(0.1 / 15);
      // Announced before it is felt, once more when the pay changes, and at its end.
      expect((CHINOOK_LINES.soon as readonly string[]).includes(said[0]!.text)).toBe(true);
      expect(said[0]!.t).toBeLessThan(blows[0]!.from);
      expect(said[1]!.text).toContain('20%');
      expect((CHINOOK_LINES.over as readonly string[]).includes(said[2]!.text)).toBe(true);
    }
  });
  it('is decided by the seed', () => {
    expect(session(7, 40)).toEqual(session(7, 40));
    expect(session(7, 40).blows).not.toEqual(session(8, 40).blows);
  });
  it('waits for the first calls of a career', () => {
    expect(session(3, 40, () => false).said).toEqual([]);
    expect(session(3, 40, (t) => t > 1500).blows[0]!.from).toBeGreaterThan(1500);
    change({ ...blowing });
    const fresh = pilot(landscape(() => 0), 1);
    fresh.fly(60);
    expect(fresh.last.chinook).toBe(0);
  });
});

describe('flying in it', () => {
  const flat = landscape(() => 0);
  const flight = (heading: number) => {
    const p = pilot({ ...flat, places: flat.places.map((q) => (q.kind === 'base' ? { ...q, heading } : q)) }, 2, careerWith(2, { calls: 9 }));
    p.fly(9, { lift: 1 });
    return p;
  };
  const speed = (heading: number) => { const { vel } = flight(heading).fly(14, { pitch: 1 }); return Math.hypot(vel.x, vel.z); };

  it('is faster with the wind and slower against it, but it always gets home', () => {
    change({ firstSoonest: 1e9, firstLatest: 1e9 });
    const calm = speed(Math.PI / 2);
    change(blowing);
    expect(speed(Math.PI / 2)).toBeGreaterThan(calm + 8);
    const home = speed(-Math.PI / 2);
    expect(home).toBeLessThan(calm - 8);
    expect(home).toBeGreaterThan(40);
  });
  it('blows from the west, and the news says so', () => {
    change(blowing);
    const p = flight(0);
    expect(p.last.chinook).toBeGreaterThan(0.99);
    expect(p.last.wind.x).toBeGreaterThan(10);
    expect(Math.abs(p.last.wind.z)).toBeLessThan(p.last.wind.x / 2);
    p.fly(20);
    expect(p.events.filter((e) => e.t === 'update' && e.mission === 0).length).toBeGreaterThanOrEqual(2);
  });
  it('hands off it stays where it is, beside a tower too, and it lands softly', () => {
    change(blowing);
    const { x, z } = flat.places.find((q) => q.kind === 'base')!.pos;
    const beside = town([[{ ring: [x + 25, z - 20, x + 65, z - 20, x + 65, z + 20, x + 25, z + 20], top: 150 }]], flat);
    for (const world of [flat, beside]) {
      const p = pilot(world, 4, careerWith(4, { calls: 9 }));
      p.fly(5, { lift: 1 });
      p.fly(5);
      const from = { ...p.heli.pos };
      let furthest = 0;
      p.fly(40, {}, ({ pos }) => { furthest = Math.max(furthest, Math.hypot(pos.x - from.x, pos.y - from.y, pos.z - from.z)); });
      expect(furthest).toBeLessThan(3);
      p.fly(20, { lift: -1 });
      expect(p.heli).toMatchObject({ grounded: true, damage: 0 });
    }
  });
});

describe('calls won in it', () => {
  const world = createFakeWorld();
  const win = (kind: 'fire' | 'rescue') => {
    change({ ...blowing, calmCalls: 0 });
    const { p, m } = pilotWith(world, kind), { reward, timeLimit } = m;
    if (kind === 'fire') fightFire(p, m); else doRescue(p, m);
    const end = p.last.missions.find((q) => q.id === m.id)!;
    expect(end.status).toBe('won');
    expect(p.last.chinook).toBe(1);
    expect(p.heli.damage).toBeLessThan(15);
    expect(Math.abs(end.reward - reward * (1 + CALLS.bonus * (end.timeLeft / timeLimit)) * (1 + CHINOOK.bonus))).toBeLessThan(15);
  };
  it('a raft: hovering above it and landing at the bank still work, and it pays extra', () => { win('rescue'); });
  it('a fire: dipping and pouring still work', () => { win('fire'); });
});
