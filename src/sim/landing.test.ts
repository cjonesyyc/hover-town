import { describe, expect, it } from 'vitest';
import { count, groundSpeed, landscape, pilot, rect, speedOf, town } from './testPilot.ts';

const flat = landscape(() => 0);
const river = { ...landscape(() => 0), surfaceAt: () => 1 as const };

describe('landing', () => {
  it('holding descend is safe from any height', () => {
    for (const climb of [0, 0.3, 1, 5]) for (let seed = 1; seed <= 5; seed++) {
      const p = pilot(flat, seed);
      p.fly(climb, { lift: 1 });
      expect(p.fly(25, { lift: -1 })).toMatchObject({ grounded: true, damage: 0 });
      expect(p.events).toEqual([]);
    }
  });
  it('is safe from just above the ground too', () => {
    for (const from of [1, 2, 4, 7, 10]) {
      const p = pilot(flat);
      while (p.clearance > from) p.fly(1 / 60, { lift: -1 });
      p.fly(2);
      p.fly(8, { lift: -1 });
      expect(p.heli).toMatchObject({ grounded: true, damage: 0 });
    }
  });
  it('a sideways arrival costs damage in proportion, and a very fast one is a crash', () => {
    const arrive = (pitch: number) => {
      const p = pilot(flat);
      while (p.clearance > 6) p.fly(1 / 60, { lift: -1 });
      p.fly(5, { pitch });
      const speed = groundSpeed(p.heli);
      let hit = 0;
      p.fly(3, { pitch, lift: -1 }, (h) => { hit = Math.max(hit, h.damage); });
      return { speed, hit, crashes: count(p.events, 'crash'), hard: count(p.events, 'hardLanding') };
    };
    expect(arrive(0.04)).toMatchObject({ hit: 0, hard: 0 });
    const firm = arrive(0.15), rough = arrive(0.22);
    expect(firm).toMatchObject({ crashes: 0, hard: 1 });
    expect(rough).toMatchObject({ crashes: 0, hard: 1 });
    expect(rough.hit).toBeGreaterThan(firm.hit);
    expect(arrive(1).crashes).toBe(1);
  });
  it('slides down a steep slope instead of resting on it', () => {
    const p = pilot(landscape((x) => (x < 100 ? x * 0.4 : 40)));
    const from = p.fly(12, { lift: -1 }).pos.x;
    expect(p.heli.grounded).toBe(false);
    expect(p.fly(3, { lift: -1 }).pos.x).toBeLessThan(from - 4);
  });
});

describe('crash', () => {
  it('happens once, pauses, then hovers over base repaired, and the game goes on', () => {
    const p = pilot(town([[{ ring: rect(-100, -220, 100, -200), top: 100 }]]));
    while (count(p.events, 'crash') === 0) p.fly(1 / 60, { pitch: 1 });
    expect(p.heli.damage).toBe(100);
    expect(p.fly(2.5, { pitch: 1 }).damage).toBe(100);
    expect(p.fly(0.6)).toMatchObject({ damage: 0, passengers: 0, water: 0 });
    expect(p.heli.fuel).toBeGreaterThan(0.99);
    expect(Math.hypot(p.heli.pos.x, p.heli.pos.z)).toBeLessThan(1);
    expect(p.heli.pos.y).toBeCloseTo(30, 0);
    expect(count(p.events, 'crash')).toBe(1);
    expect(speedOf(p.fly(1, { pitch: 1 }))).toBeGreaterThan(8);
  });
});

describe('water', () => {
  it('touching it is a splash and a crash', () => {
    const p = pilot(river);
    p.fly(12, { lift: -1 });
    expect(p.events.slice(0, 2).map((e) => e.t)).toEqual(['splash', 'crash']);
  });
  it('a low hover over it is safe, hands off, for a minute', () => {
    for (const height of [0.8, 2, 5]) {
      const p = pilot(river, 3);
      while (p.clearance > height + 0.5) p.fly(1 / 60, { lift: -1 });
      p.fly(60);
      expect(p.events).toEqual([]);
      expect(p.clearance).toBeLessThan(height + 0.5);
    }
  });
});

describe('fuel and service', () => {
  it('lasts about 12 minutes, then sinks to a survivable landing and is towed to base', () => {
    const p = pilot(flat);
    p.fly(20, { pitch: 1 });
    let seconds = 20;
    while (p.heli.fuel > 0) { p.fly(1, { pitch: 0.5, turn: 0.5 }); seconds++; }
    expect(seconds / 60).toBeGreaterThan(10);
    expect(seconds / 60).toBeLessThan(14);
    while (!p.heli.grounded) p.fly(1 / 60, { lift: 1 });
    expect(p.heli.damage).toBeLessThan(60);
    expect(count(p.events, 'crash')).toBe(0);
    expect(p.fly(1, { lift: 1 }).grounded).toBe(true);
    expect(p.fly(2.2).grounded).toBe(false);
    expect(p.heli.fuel).toBeGreaterThan(0.99);
    expect(Math.hypot(p.heli.pos.x, p.heli.pos.z)).toBeLessThan(2);
  });
  it('base refuels and repairs; elsewhere does neither', () => {
    const p = pilot(town([[{ ring: rect(-50, -40, 50, -20), top: 100 }]]));
    p.fly(3, { pitch: 0.2 });
    const hurt = p.heli.damage;
    expect(hurt).toBeGreaterThan(0);
    // Down beyond the 15 m pad, to the east.
    p.fly(3, { strafe: 1 });
    p.fly(12, { lift: -1 });
    const away = p.heli;
    expect(away.grounded).toBe(true);
    expect(p.fly(10)).toMatchObject({ damage: away.damage });
    expect(p.heli.fuel).toBeLessThan(away.fuel);

    const home = pilot(town([[{ ring: rect(-50, -40, 50, -20), top: 100 }]]));
    home.fly(1.6, { pitch: 0.4 });
    home.fly(4);
    while (home.heli.pos.z < -6) home.fly(1 / 60, { pitch: -0.3 });
    home.fly(3);
    expect(home.heli.damage).toBeGreaterThan(0);
    home.fly(30, { lift: -1 });
    expect(home.heli).toMatchObject({ grounded: true, damage: 0, fuel: 1 });
  });
});

describe('wind', () => {
  const drift = (world: typeof flat, seed: number) => {
    const p = pilot(world, seed);
    let most = 0, wind = 0;
    p.fly(60, {}, (h) => { most = Math.max(most, Math.hypot(h.pos.x, h.pos.z)); wind = Math.max(wind, Math.hypot(p.last.wind.x, p.last.wind.z)); });
    return { most, wind };
  };
  it('is gentle: a hands-off hover stays over a 12 m pad for a minute, even beside a tower, where gusts are stronger', () => {
    const tower = town([[{ ring: rect(12, -20, 50, 20), top: 150 }]]);
    for (let seed = 1; seed <= 8; seed++) {
      const open = drift(flat, seed), near = drift(tower, seed);
      expect(open.most).toBeGreaterThan(0.05);
      expect(open.most).toBeLessThan(2);
      expect(near.most).toBeLessThan(5);
      expect(near.wind).toBeGreaterThan(open.wind);
    }
  });
  it('comes from the seed', () => {
    const path = (seed: number) => JSON.stringify(pilot(flat, seed).fly(20));
    expect(path(4)).toBe(path(4));
    expect(path(4)).not.toBe(path(5));
  });
});
