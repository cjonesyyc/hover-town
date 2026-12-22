import { describe, expect, it } from 'vitest';
import { count, landscape, pilot, rect, town } from './testPilot.ts';

// The south face of the wall is at z = -20; the helicopter starts at z = 0 facing it.
const wall = town([[{ ring: rect(-1500, -40, 1500, -20), top: 100 }]]);
const STEP = 1 / 60;

describe('bump', () => {
  it('marks the point on the wall, on the step the damage happens', () => {
    const p = pilot(wall);
    while (p.heli.damage === 0) p.fly(STEP, { pitch: 0.3 });
    expect(p.last.events).toHaveLength(1);
    const bump = p.last.events[0]!;
    if (bump.t !== 'bump') throw new Error(`got ${bump.t}`);
    expect(bump.at.z).toBeCloseTo(-20, 5);
    expect(bump.at.x).toBeCloseTo(p.heli.pos.x, 5);
    expect(bump.at.y).toBeCloseTo(p.heli.pos.y, 5);
  });
  it('stays silent for a harmless touch', () => {
    const p = pilot(wall);
    p.fly(20, { pitch: 0.03 }, (h) => expect(h.pos.z).toBeGreaterThan(-18.01));
    expect(p.heli.pos.z).toBeLessThan(-16);
    expect(p.heli.damage).toBe(0);
    expect(p.events).toEqual([]);
  });
  it('does not repeat during a long scrape', () => {
    // Nose 57 degrees off, so it keeps pressing into the wall while sliding along it.
    const p = pilot(wall);
    while (p.heli.heading < 1) p.fly(STEP, { turn: 1 });
    p.fly(1);
    let touching = 0;
    p.fly(20, { pitch: 0.5 }, (h) => { if (h.pos.z < -17.5) touching++; });
    expect(p.heli.pos.x).toBeGreaterThan(200);
    expect(touching).toBeGreaterThan(300);
    expect(count(p.events, 'bump')).toBeGreaterThan(0);
    expect(count(p.events, 'bump')).toBeLessThanOrEqual(3);
    expect(count(p.events, 'crash')).toBe(0);
  });
  it('is announced again after getting clear', () => {
    const p = pilot(wall);
    const hit = () => { const n = count(p.events, 'bump'); while (count(p.events, 'bump') === n) p.fly(STEP, { pitch: 0.2 }); };
    hit();
    p.fly(3, { pitch: -0.2 });
    hit();
    expect(count(p.events, 'bump')).toBe(2);
  });
});

it('a crash is wrecked until the respawn step, which is back at base', () => {
  const p = pilot(town([[{ ring: rect(-100, -220, 100, -200), top: 100 }]]));
  while (count(p.events, 'crash') === 0) {
    expect(p.heli.wrecked).toBe(false);
    p.fly(STEP, { pitch: 1 });
  }
  expect(p.heli.wrecked).toBe(true);
  expect(count(p.events, 'bump')).toBe(0);
  while (count(p.last.events, 'respawn') === 0) {
    expect(p.heli.wrecked).toBe(true);
    p.fly(STEP);
  }
  expect(p.heli.wrecked).toBe(false);
  expect(p.last.events).toEqual([{ t: 'respawn', at: p.heli.pos }]);
  expect(p.heli.pos).toEqual({ x: 0, y: 30, z: 0 });
  p.fly(5);
  expect(count(p.events, 'respawn')).toBe(1);
  expect(count(p.events, 'tow')).toBe(0);
});

it('an empty helicopter is towed from where it stands, without being wrecked', () => {
  const p = pilot(landscape(() => 0));
  p.fly(20, { pitch: 1 });
  while (p.heli.fuel > 0) p.fly(1, { pitch: 0.5, turn: 0.5 });
  let before = p.heli.pos;
  while (count(p.events, 'tow') === 0) {
    before = p.heli.pos;
    p.fly(STEP);
    expect(p.heli.wrecked).toBe(false);
  }
  expect(p.last.events).toEqual([{ t: 'tow', at: before }, { t: 'respawn', at: p.heli.pos }]);
  expect(p.heli.pos).toEqual({ x: 0, y: 30, z: 0 });
  p.fly(5);
  expect(count(p.events, 'tow')).toBe(1);
  expect(count(p.events, 'respawn')).toBe(1);
});
