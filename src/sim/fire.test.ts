import { describe, expect, it, vi } from 'vitest';
import { createRng, type Heli } from '../contracts/index.ts';
import { createFakeWorld } from '../contracts/fakeWorld.ts';
import type { Splash } from './bucket.ts';
import { createPrismFinder } from './buildings.ts';
import type { Call } from './missions/call.ts';
import { fire } from './missions/fire.ts';
import { roadsOf } from './roads.ts';
import { active, fightFire, over, pilotWith, waterNear } from './testCalls.ts';
import { lines } from './testMedevac.ts';
import { count, flyTo, landscape, pilot, rect, town } from './testPilot.ts';

// Long flights on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

const world = createFakeWorld();

describe('the bucket', () => {
  const river = { x: 0, z: 150 };
  const dip = () => {
    const p = pilot(world);
    // Opening the bucket brings it out, so there is something to dip.
    expect(over(p, river, world.heightAt(river.x, river.z) + 5)).toBe(true);
    p.fly(4, { tool: true });
    return p;
  };
  it('fills by itself under water, hangs out, and makes the helicopter sluggish', () => {
    const p = dip();
    expect(p.heli).toMatchObject({ water: 1, bucket: true, pouring: false });
    expect(count(p.events, 'scoop')).toBe(1);
    expect(count(p.events, 'splash')).toBe(0);
    const speedAfter = (q: ReturnType<typeof pilot>) => { const h = q.fly(1.5, { pitch: 1 }); return Math.hypot(h.vel.x, h.vel.z); };
    const empty = pilot(world);
    empty.fly(1);
    expect(speedAfter(p)).toBeLessThan(speedAfter(empty) * 0.85);
  });
  it('pours only while held open, and is empty after a few seconds', () => {
    const p = dip();
    p.fly(3, { lift: 1 });
    expect(p.heli.water).toBe(1);
    p.fly(1, { tool: true });
    expect(p.heli.pouring).toBe(true);
    const left = p.heli.water;
    expect(left).toBeGreaterThan(0.4);
    p.fly(1);
    expect(p.heli).toMatchObject({ water: left, pouring: false });
    p.fly(3, { tool: true });
    expect(p.heli.water).toBe(0);
    p.fly(0.1);
    expect(p.heli.bucket).toBe(false);
  });
  it('is put away for a landing and never hits anything', () => {
    const p = dip();
    const bank = { x: -250, z: 350 };
    expect(over(p, bank, world.heightAt(bank.x, bank.z) + 14)).toBe(true);
    expect(p.heli.bucket).toBe(true);
    expect(flyTo(p, { ...bank, y: 0, land: true })).toBe(true);
    expect(p.heli).toMatchObject({ bucket: false, damage: 0, water: 1 });
  });
  it('stays away when there is no use for it', () => {
    const p = pilot(world);
    p.fly(10);
    expect(p.heli.bucket).toBe(false);
  });
});

describe('a fire call', () => {
  it('is won with water from the river, and pays with a time bonus', () => {
    const { p, m } = pilotWith(world, 'fire');
    p.fly(0.1);
    expect(p.last.fires).toHaveLength(1);
    expect(p.last.fires[0]!.at).toEqual(m.target);
    expect(count(p.events, 'ignite')).toBe(1);
    expect(p.heli.bucket).toBe(true);
    const before = p.last.money;
    expect(fightFire(p, m)).toBeGreaterThan(1);
    const done = p.last.missions.find((q) => q.id === m.id)!;
    expect(done).toMatchObject({ status: 'won', stage: 'work', progress: 1 });
    expect(p.last.money - before).toBe(done.reward);
    expect(done.reward).toBeGreaterThan(m.reward);
    expect(p.last.reputation).toBeGreaterThan(10);
    expect(p.last.fires).toEqual([]);
    expect(count(p.events, 'drench')).toBeGreaterThan(1);
    expect(count(p.events, 'quench')).toBe(1);
    expect(count(p.events, 'burnt')).toBe(0);
  });
  it('is lost when nobody comes, burns itself out, and costs reputation but no money', () => {
    const { p, m } = pilotWith(world, 'fire', { money: 500 });
    for (let i = 0; i < 900 && p.last.missions.find((q) => q.id === m.id)?.status === 'active'; i++) p.fly(1);
    expect(p.last.missions.find((q) => q.id === m.id)).toMatchObject({ status: 'lost', timeLeft: 0 });
    expect(count(p.events, 'burnt')).toBe(1);
    expect(p.last).toMatchObject({ money: 500, reputation: 6 });
    p.fly(21);
    expect(p.last.fires.filter((f) => f.building === m.id)).toEqual([]);
  });
  it('goes on after a crash with a full bucket, which is gone', () => {
    const { p, m } = pilotWith(world, 'fire', { money: 1000 });
    const water = waterNear(world, m.target);
    expect(over(p, water, world.heightAt(water.x, water.z) + 5)).toBe(true);
    p.fly(3);
    expect(p.heli.water).toBe(1);
    for (let i = 0; i < 40 && !count(p.events, 'respawn'); i++) p.fly(1, { pitch: 1, lift: -1 });
    expect(count(p.events, 'crash')).toBe(1);
    expect(p.heli).toMatchObject({ water: 0, damage: 0, wrecked: false });
    expect(p.last.money).toBe(500);
    expect(active(p)).toMatchObject({ id: m.id, status: 'active' });
    expect(fightFire(p, m)).toBeGreaterThan(1);
    expect(p.last.missions.find((q) => q.id === m.id)!.status).toBe('won');
  });
  it('says so when the water misses', () => {
    const { p, m } = pilotWith(world, 'fire');
    const water = waterNear(world, m.target);
    over(p, water, world.heightAt(water.x, water.z) + 5);
    p.fly(3);
    over(p, { x: m.target.x + m.radius + 12, z: m.target.z }, m.target.y + 14);
    const heat = p.last.fires[0]!.heat;
    p.fly(5, { tool: true });
    expect(p.last.fires[0]!.heat).toBeGreaterThanOrEqual(heat);
    expect(lines(p, 'update').at(-1)).toContain('Missed');
  });

  describe('in cases that are slow to fly', () => {
    // Two houses close together, one far away, and water to the west.
    const base = landscape(() => 0);
    const street = { ...town([[{ ring: rect(100, 0, 116, 14), top: 8 }], [{ ring: rect(120, 0, 136, 14), top: 9 }], [{ ring: rect(300, 0, 316, 14), top: 8 }]], base), surfaceAt: (x: number) => (x < 40 ? 1 : 0) } as typeof base;
    const heli = { pos: { x: 200, y: 60, z: 0 }, vel: { x: 0, y: 0, z: 0 }, fuel: 1, water: 0, grounded: false } as unknown as Heli;
    const make = (reputation = 0): Call => {
      const rng = createRng(3);
      for (let i = 0; i < 20000; i++) {
        const c = fire.offer({ world: street, roads: roadsOf(street), rng, findPrisms: createPrismFinder(street), base: street.places[0]!, heli, earlier: 1, reputation, seats: 2, burning: new Set([3]) }, 1);
        if (c) return c;
      }
      throw new Error('no call');
    };
    const run = (c: Call, seconds: number, water: () => Splash[] = () => []) => {
      const said: string[] = [], events: string[] = [];
      for (let i = 0; i < seconds * 60; i++) {
        const end = c.step({ street: { cars: [], later: (car) => car }, people: [], heli, events: [], harm: 0, seats: 2, water: water(), board: () => {}, say: (t) => said.push(t), emit: (e) => events.push(e.t) });
        if (end) return { end, said, events, seconds: i / 60 };
      }
      return { end: null, said, events, seconds };
    };
    const onto = (c: Call, n: number, amount: number, fall = 10) => () => { const { at } = c.fires![n]!; return [{ x: at.x, z: at.z, from: at.y + fall, amount }]; };

    it('jumps to the house next door when left alone, never to one that burns already or is far away', () => {
      const c = make(), first = c.fires![0]!.building;
      const r = run(c, 700);
      expect(r.events.filter((e) => e === 'ignite')).toHaveLength(2);
      expect(new Set(c.fires!.map((f) => f.building))).toEqual(new Set([first, 3 - first]));
      expect(r.end?.result).toBe('lost');
    });
    it('needs both fires out', () => {
      const c = make();
      for (let i = 0; i < 400 && c.fires!.length < 2; i++) run(c, 1);
      expect(c.fires).toHaveLength(2);
      const one = run(c, 1 / 60, onto(c, 0, 5));
      expect(one.events).toContain('quench');
      expect(one.end).toBe(null);
      expect(run(c, 1 / 60, onto(c, 0, 5)).end?.result).toBe('won');
    });
    it('water buys time, and mist from high up does little', () => {
      const low = make(), high = make(), dry = make();
      run(low, 1, onto(low, 0, 0.01));
      run(high, 1, onto(high, 0, 0.01, 90));
      run(dry, 1);
      expect(low.fires![0]!.heat).toBeLessThan(high.fires![0]!.heat);
      expect(high.fires![0]!.heat).toBeLessThan(dry.fires![0]!.heat);
      for (const c of [low, dry]) run(c, 60);
      expect(low.mission.timeLeft).toBeGreaterThan(dry.mission.timeLeft + 2);
    });
    it('is bigger and pays more for a pilot with a name', () => {
      expect(make(100).mission.reward).toBeGreaterThanOrEqual(make(0).mission.reward);
    });
  });
});
