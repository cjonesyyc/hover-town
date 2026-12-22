import { describe, expect, it } from 'vitest';
import { groundSpeed, landscape, pilot, speedOf } from './testPilot.ts';
import { MAGPIE } from './tuning.ts';

const flat = landscape(() => 0);

describe('climbing', () => {
  it('climbs and descends at the tuned speeds', () => {
    const p = pilot(flat);
    expect(p.fly(3, { lift: 1 }).vel.y).toBeCloseTo(MAGPIE.climbSpeed, 0);
    p.fly(10, { lift: 1 });
    expect(p.fly(3, { lift: -1 }).vel.y).toBeCloseTo(-MAGPIE.descendSpeed, 0);
  });
  it('holds its height after release, also at speed', () => {
    const p = pilot(flat);
    p.fly(3, { lift: 1 });
    const held = p.fly(2.5).pos.y;
    p.fly(20, { pitch: 1, turn: 0.4 }, (h) => expect(Math.abs(h.pos.y - held)).toBeLessThan(0.5));
  });
  it('stops at 600 m above the ground', () => {
    const p = pilot(flat);
    p.fly(75, { lift: 1 }, (h) => expect(h.pos.y).toBeLessThan(602));
    expect(p.heli.pos.y).toBeGreaterThan(595);
    p.fly(5, {}, (h) => expect(h.pos.y).toBeLessThan(602));
  });
});

describe('ground', () => {
  it('is cushioned below 8 m: holding descend straight down is always a safe landing', () => {
    const p = pilot(flat);
    p.fly(1, { lift: 1 });
    let fastest = 0, touchdown = 0;
    p.fly(12, { lift: -1 }, (h) => {
      if (!h.grounded) { touchdown = -h.vel.y; fastest = Math.max(fastest, touchdown); }
    });
    expect(p.heli.grounded).toBe(true);
    expect(fastest).toBeGreaterThan(7);
    expect(touchdown).toBeLessThan(3);
    expect(p.heli.damage).toBe(0);
  });
  it('rests still, ignores the stick, and takes off again', () => {
    const p = pilot(flat);
    p.fly(10, { lift: -1 });
    const at = p.heli.pos;
    p.fly(3, { pitch: 1, turn: 1 }, (h) => expect(h.grounded).toBe(true));
    expect(p.heli.pos).toEqual(at);
    expect(speedOf(p.heli)).toBe(0);
    expect(p.fly(1, { lift: 1 }).grounded).toBe(false);
    expect(p.fly(2).pos.y).toBeGreaterThan(at.y + 3);
  });
  it('a low hover stays where the pilot put it', () => {
    const p = pilot(flat);
    while (p.clearance > 4) p.fly(1 / 60, { lift: -1 });
    const low = p.fly(2).pos.y;
    expect(p.clearance).toBeGreaterThan(0.5);
    expect(p.clearance).toBeLessThan(4);
    expect(p.fly(10).pos.y).toBeCloseTo(low, 1);
  });
  it('sits still on a slope', () => {
    const p = pilot(landscape((x) => x * 0.15));
    p.fly(10, { lift: -1 });
    const at = p.fly(1).pos;
    p.fly(5, {}, (h) => expect(h.grounded).toBe(true));
    expect(p.heli.pos).toEqual(at);
  });
  it('slides to a stop after touching down with some speed', () => {
    const p = pilot(flat);
    while (p.clearance > 3) p.fly(1 / 60, { lift: -1 });
    p.fly(1, { pitch: 0.2 });
    p.fly(6, { pitch: 0.2, lift: -1 });
    expect(p.heli.grounded).toBe(true);
    expect(groundSpeed(p.heli)).toBe(0);
  });
});

describe('hills', () => {
  // A 120 m ridge as steep as 31 degrees, 700 m north of the base.
  const ridge = landscape((_, z) => 120 * Math.exp(-((z + 700) ** 2) / (2 * 120 ** 2)));

  it('clears a hill at top speed with no climb input, then keeps its height instead of hugging the far side', () => {
    const p = pilot(ridge);
    let lowest = Infinity;
    p.fly(17, { pitch: 1 }, () => { lowest = Math.min(lowest, p.clearance); });
    expect(lowest).toBeGreaterThan(3);
    expect(p.heli.pos.z).toBeLessThan(-750);
    const top = p.heli.pos.y;
    expect(top).toBeGreaterThan(125);
    expect(top).toBeLessThan(150);
    p.fly(8, { pitch: 1 });
    expect(p.clearance).toBeGreaterThan(110);
    expect(p.heli.pos.y).toBeCloseTo(top, 0);
  });
  it('ignores a valley', () => {
    const p = pilot(landscape((_, z) => 100 - 60 * Math.exp(-((z + 500) ** 2) / (2 * 100 ** 2))));
    const y = p.heli.pos.y;
    p.fly(12, { pitch: 1 }, (h) => expect(Math.abs(h.pos.y - y)).toBeLessThan(0.5));
  });
  it('cannot be forced through terrain, even diving at a cliff', () => {
    for (const lift of [-1, 0, 1]) {
      const p = pilot(landscape((_, z) => (z < -300 ? Math.min(200, (-300 - z) * 3) : 0)));
      p.fly(12, { pitch: 1, lift }, (h) => {
        expect(p.clearance).toBeGreaterThanOrEqual(-1e-9);
        expect(Object.values({ ...h.pos, ...h.vel }).every(Number.isFinite)).toBe(true);
      });
    }
  });
  it('stays above the fake world everywhere on a wild flight', () => {
    const p = pilot();
    for (let i = 0; i < 60; i++) {
      const controls = { pitch: Math.sin(i * 1.7), turn: Math.cos(i * 2.3), strafe: Math.sin(i), lift: Math.sin(i * 0.9) - 0.4 };
      p.fly(1, controls, () => expect(p.clearance).toBeGreaterThanOrEqual(-1e-9));
    }
  });
});

it('slows to a stop at the edge of the world and can turn back', () => {
  const p = pilot();
  p.fly(25, { pitch: 1 }, (h) => expect(h.pos.z).toBeGreaterThanOrEqual(p.world.bounds.minZ));
  expect(p.heli.pos.z).toBeLessThan(p.world.bounds.minZ + 10);
  const edge = p.heli.pos.z;
  expect(p.fly(4, { pitch: -1 }).pos.z).toBeGreaterThan(edge + 20);
});
