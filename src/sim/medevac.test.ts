import { describe, expect, it, vi } from 'vitest';
import { Person, PERSON_STRIDE, type GameEvent, type Heli } from '../contracts/index.ts';
import { createFakeWorld } from '../contracts/fakeWorld.ts';
import { createRng } from '../contracts/index.ts';
import type { Call } from './missions/call.ts';
import { medevac } from './missions/medevac.ts';
import { CHINOOK_LINES } from './chinook.ts';
import { FIRE_LINES, JAM_LINES, LOW_FUEL, MEDEVAC_LINES, NEW_KIND_LINES, PURSUIT_LINES, RESCUE_LINES, UNLOCK_LINES } from './missions/radio.ts';
import { roadsOf } from './roads.ts';
import { call, hop, lines, spotFor, until, waitForCall } from './testMedevac.ts';
import { count, landscape, pilot } from './testPilot.ts';

// Long flights on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

const world = createFakeWorld();
const hospital = world.places.find((p) => p.kind === 'hospital')!;
/** Above every tower of the test city. */
const HIGH = 210;
const statesOf = (p: ReturnType<typeof pilot>) => Array.from({ length: p.last.people.length / PERSON_STRIDE }, (_, i) => p.last.people[i * PERSON_STRIDE + 3]!).filter((s) => !Number.isNaN(s));

const pickUp = (seed = 1) => {
  const p = pilot(world, seed);
  const spot = spotFor(p, waitForCall(p));
  expect(hop(p, spot, HIGH)).toBe(true);
  expect(until(p, 'deliver')).toBe(true);
  return p;
};

describe('medevac', () => {
  it('comes about 20 s after the start, with a patient and somebody waving', () => {
    const p = pilot(world);
    p.fly(18);
    expect(p.last.missions).toEqual([]);
    const m = waitForCall(p);
    expect(p.last.tick / 60).toBeLessThan(25);
    expect(m).toMatchObject({ type: 'medevac', stage: 'reach', status: 'active', radius: 25 });
    expect(m.timeLeft).toBeCloseTo(m.timeLimit, 0);
    expect(lines(p, 'dispatch')).toHaveLength(1);
    expect(statesOf(p)).toEqual(expect.arrayContaining([Person.hurt, Person.wave]));
  });

  it('is won by landing, waiting and delivering, and pays with a time bonus', () => {
    const p = pickUp();
    expect(p.heli.passengers).toBe(1);
    expect(statesOf(p)).not.toContain(Person.hurt);
    expect(count(p.events, 'board')).toBe(1);
    const basic = call(p)!.reward;
    expect(call(p)!.target).toEqual(hospital.pos);
    expect(hop(p, hospital.pos, HIGH)).toBe(true);
    expect(until(p, 'over')).toBe(true);
    expect(call(p)).toMatchObject({ status: 'won', stage: 'unload' });
    expect(p.heli.passengers).toBe(0);
    expect(count(p.events, 'unboard')).toBe(1);
    expect(p.last.money).toBe(call(p)!.reward);
    expect(p.last.money).toBeGreaterThan(basic);
    expect(p.last.money).toBeLessThanOrEqual(basic * 1.5 + 5);
    // The patient walks away from the helicopter, then cheers.
    const far = () => Math.max(...Array.from({ length: p.last.people.length / PERSON_STRIDE }, (_, i) => i * PERSON_STRIDE)
      .map((i) => Math.hypot(p.last.people[i]! - p.heli.pos.x, p.last.people[i + 2]! - p.heli.pos.z)).filter((d) => d < 12));
    const near = far();
    p.fly(2);
    expect(far()).toBeGreaterThan(near + 2);
    // The result stays for a moment, and the next call takes a while.
    p.fly(2);
    expect(call(p)!.status).toBe('won');
    p.fly(4);
    expect(far()).toBeGreaterThan(9);
    expect(statesOf(p)).toContain(Person.cheer);
    expect(p.last.missions).toEqual([]);
    p.fly(5);
    expect(statesOf(p)).not.toContain(Person.wave);
    const nearest = () => Array.from({ length: p.last.people.length / PERSON_STRIDE }, (_, i) => i * PERSON_STRIDE)
      .map((i) => ({ d: Math.hypot(p.last.people[i]! - p.heli.pos.x, p.last.people[i + 2]! - p.heli.pos.z), state: p.last.people[i + 3]! })).filter((q) => q.d < 14).map((q) => q.state);
    expect(nearest()).toContain(Person.stand);
    // Still on the pad when the next call comes: no remark about a landing made before it.
    p.fly(45);
    expect(call(p)).toMatchObject({ id: 2, status: 'active' });
    expect(p.events.filter((e) => e.t === 'update' && e.mission === 2)).toEqual([]);
  });

  it('is lost when nobody comes', () => {
    const p = pilot(world);
    const m = waitForCall(p);
    expect(until(p, 'over', m.timeLimit + 2)).toBe(true);
    expect(call(p)).toMatchObject({ status: 'lost', timeLeft: 0 });
    expect(p.last.money).toBe(0);
    expect(lines(p, 'missionEnd')).toHaveLength(1);
    expect(statesOf(p)).not.toContain(Person.hurt);
  });

  it('crashing with the patient aboard loses the call, once', () => {
    const p = pickUp();
    for (let i = 0; i < 20 && !count(p.events, 'crash'); i++) {
      p.fly(4, { lift: 1, pitch: 1, turn: 0.3 });
      p.fly(6, { pitch: 1, lift: -1 });
    }
    p.fly(4);
    expect(count(p.events, 'crash')).toBe(1);
    expect(lines(p, 'missionEnd')).toHaveLength(1);
    expect(p.heli).toMatchObject({ passengers: 0, wrecked: false });
    expect(p.last.money).toBe(0);
  });

  it('crashing before the pickup keeps the call and its clock running', () => {
    const p = pilot(world);
    const m = waitForCall(p);
    for (let i = 0; i < 40 && !count(p.events, 'respawn'); i++) p.fly(1, { pitch: 1, lift: -1 });
    expect(count(p.events, 'crash')).toBe(1);
    expect(call(p)).toMatchObject({ id: m.id, status: 'active', stage: 'reach' });
    expect(call(p)!.timeLeft).toBeLessThan(m.timeLimit - 3);
    expect(hop(p, spotFor(p, m), HIGH)).toBe(true);
    expect(until(p, 'deliver')).toBe(true);
  });

  it('taking off while they walk sends them back, and landing again picks them up', () => {
    const p = pilot(world);
    const m = waitForCall(p), spot = spotFor(p, m);
    expect(hop(p, spot, HIGH)).toBe(true);
    expect(until(p, 'board')).toBe(true);
    p.fly(1);
    expect(call(p)!.progress).toBeGreaterThan(0);
    p.fly(2, { lift: 1 });
    expect(call(p)).toMatchObject({ stage: 'reach', progress: 0, status: 'active' });
    expect(p.heli.passengers).toBe(0);
    p.fly(6);
    expect(statesOf(p)).toEqual(expect.arrayContaining([Person.hurt, Person.wave]));
    p.fly(12, { lift: -1 });
    expect(until(p, 'deliver')).toBe(true);
    expect(p.heli.passengers).toBe(1);
  });

  it('taking off from the pad too early keeps the patient aboard', () => {
    const p = pickUp();
    expect(hop(p, hospital.pos, HIGH)).toBe(true);
    expect(until(p, 'unload')).toBe(true);
    p.fly(2, { lift: 1 });
    expect(call(p)).toMatchObject({ stage: 'deliver', status: 'active' });
    expect(p.heli.passengers).toBe(1);
    p.fly(12, { lift: -1 });
    expect(until(p, 'over')).toBe(true);
    expect(call(p)!.status).toBe('won');
  });

  it('landing at the hospital first only earns a friendly hint', () => {
    const p = pilot(world);
    waitForCall(p);
    const before = lines(p, 'update').length;
    expect(hop(p, hospital.pos, HIGH)).toBe(true);
    p.fly(5);
    expect(call(p)).toMatchObject({ stage: 'reach', status: 'active' });
    expect(lines(p, 'update').length).toBe(before + 1);
    expect(p.last.money).toBe(0);
  });

  it('a world without a hospital has no medevac calls', () => {
    const p = pilot(landscape(() => 0));
    p.fly(40);
    expect(p.last.missions).toEqual([]);
  });

  describe('in cases that are slow to fly', () => {
    const base = world.places.find((p) => p.kind === 'base')!;
    const heli = { pos: { ...base.pos }, vel: { x: 0, y: 0, z: 0 }, heading: 0, damage: 0, fuel: 1, grounded: false, wrecked: false } as unknown as Heli;
    const make = (fuel = 1): Call => {
      const rng = createRng(5);
      for (let i = 0; i < 5000; i++) {
        const c = medevac.offer({ world, roads: roadsOf(world), rng, findPrisms: () => [], base, heli: { ...heli, fuel }, earlier: 0, reputation: 0, seats: 2, burning: new Set() }, 1);
        if (c) return c;
      }
      throw new Error('no call');
    };
    const drive = (c: Call, h: Partial<Heli>, seconds: number, seats = 2, harm = 0, events: GameEvent[] = []) => {
      let aboard = 0;
      const said: string[] = [];
      for (let i = 0; i < seconds * 60; i++) {
        const end = c.step({ street: { cars: [], later: (car) => car }, people: [], heli: { ...heli, ...h }, events: i ? [] : events, harm: i ? 0 : harm, seats, water: [], board: (n) => { aboard += n; }, say: (t) => said.push(t), emit: () => {} });
        if (end) return { end, aboard, said };
      }
      return { end: null, aboard, said };
    };
    const beside = (c: Call): Partial<Heli> => {
      const { x, z } = c.mission.target;
      return { grounded: true, pos: { x: x + 6, y: world.heightAt(x + 6, z) + 1.5, z } };
    };
    it('a full helicopter takes nobody', () => {
      const c = make(), r = drive(c, beside(c), 10, 0);
      expect(c.mission.stage).toBe('reach');
      expect(r).toMatchObject({ aboard: 0, said: [MEDEVAC_LINES.full] });
    });
    it('being towed with the patient aboard loses the call and empties the seat', () => {
      const c = make();
      expect(drive(c, beside(c), 10).aboard).toBe(1);
      const r = drive(c, {}, 1, 2, 0, [{ t: 'tow', at: heli.pos }]);
      expect(r.end?.result).toBe('lost');
      expect(r.aboard).toBe(-1);
    });
    it('being towed before the pickup does not', () => {
      expect(drive(make(), {}, 1, 2, 0, [{ t: 'tow', at: heli.pos }]).end).toBe(null);
    });
    it('bumps cost time only with the patient aboard', () => {
      const c = make();
      const lost = (harm: number) => { const t = c.mission.timeLeft; drive(c, {}, 1, 2, harm); return t - c.mission.timeLeft; };
      expect(lost(20)).toBeCloseTo(1, 3);
      drive(c, beside(c), 10);
      expect(lost(20)).toBeCloseTo(31, 3);
    });
    it('a low tank gives time to fill up first', () => {
      expect(make(0.1).mission.timeLimit).toBeGreaterThan(make(1).mission.timeLimit + 20);
    });
  });
});

it('every radio line is short plain ASCII, with any place name', async () => {
  const { loadWorldFromDisk } = await import('../world/disk.ts');
  const { placeName } = await import('./missions/site.ts');
  const real = await loadWorldFromDisk();
  const names = real.places.map((p) => placeName(real, p.pos.x, p.pos.z));
  const longest = names.reduce((a, b) => (a.length >= b.length ? a : b));
  const all = [MEDEVAC_LINES, FIRE_LINES, { ...JAM_LINES, caused: Object.values(JAM_LINES.caused) }, RESCUE_LINES, PURSUIT_LINES, { LOW_FUEL, UNLOCK_LINES, NEW_KIND_LINES }, { ...CHINOOK_LINES, here: CHINOOK_LINES.here(20) }].flatMap((l) => Object.values(l)).flat() as (string | ((place: string, about: never) => string))[];
  for (const line of all) {
    // What a call is about: how many people, or the longest description of a car.
    const about = (RESCUE_LINES.call as readonly unknown[]).includes(line) ? 4 : 'yellow pickup';
    const text = typeof line === 'string' ? line : line(longest, about as never);
    expect(text.length, text).toBeLessThan(60);
    expect(text).toMatch(/^[ -~]+$/);
  }
  // With several calls running the panel puts the place in front of everything but the first line.
  const hospital = real.places.find((p) => p.kind === 'hospital')!.name;
  for (const { call: _call, ...rest } of [MEDEVAC_LINES, FIRE_LINES, { ...JAM_LINES, caused: [] }, RESCUE_LINES, PURSUIT_LINES]) {
    for (const line of (Object.values(rest).flat() as (string | ((name: string) => string))[])) {
      const text = `${longest}: ${typeof line === 'string' ? line : line(hospital)}`;
      expect(text.length, text).toBeLessThan(60);
    }
  }
});
