import { describe, expect, it } from 'vitest';
import { createRng } from '../contracts/index.ts';
import { count, groundSpeed, holeRect, pilot, rect, town } from './testPilot.ts';

// The helicopter starts 30 m above (0, 0), facing north.
const land = (p: ReturnType<typeof pilot>, seconds = 15) => p.fly(seconds, { lift: -1 });

describe('walls', () => {
  it('nothing gets through a 0.3 m wall, at any angle or speed', () => {
    const world = town([[{ ring: rect(-1500, -200.3, 1500, -200), top: 400 }]]);
    for (const turn of [0, 0.3, 0.7, 1]) for (const pitch of [0.2, 0.6, 1]) {
      const p = pilot(world);
      p.fly(0.8, { turn });
      p.fly(25, { pitch, strafe: turn / 2 }, (h) => expect(h.pos.z).toBeGreaterThan(-200));
    }
  });
  it('nothing enters corners, thin fins, wedges or narrow gaps on a random flight', () => {
    const blocks = [
      { ring: [0, -60, 40, -61, 0, -62], top: 90 }, { ring: rect(-30, -90, -29.7, -40), top: 90 },
      { ring: [-60, -20, -40, -40, -20, -20, -40, 0], top: 90 }, { ring: rect(30, -40, 60, 0), top: 90 }, { ring: rect(63, -40, 90, 0), top: 90 },
    ];
    const world = town(blocks.map((b) => [b]));
    const inside = (ring: number[], x: number, z: number) => {
      // All shapes here are convex and clockwise: inside means right of every side.
      for (let i = 0; i < ring.length; i += 2) {
        const j = (i + 2) % ring.length;
        if ((ring[j]! - ring[i]!) * (z - ring[i + 1]!) - (ring[j + 1]! - ring[i + 1]!) * (x - ring[i]!) < 0) return false;
      }
      return true;
    };
    const rng = createRng(7);
    let bumps = 0;
    for (let flight = 0; flight < 25; flight++) {
      const p = pilot(world, flight);
      for (let i = 0; i < 20; i++) {
        const before = p.heli.damage;
        p.fly(0.8, { pitch: rng() * 2 - 0.7, turn: rng() * 2 - 1, strafe: rng() * 2 - 1, lift: (rng() - 0.5) * 0.4 }, (h) => {
          if (h.pos.y - 1.5 < 89) for (const { ring } of blocks) expect(inside(ring, h.pos.x, h.pos.z)).toBe(false);
        });
        if (p.heli.damage !== before) bumps++;
      }
    }
    expect(bumps).toBeGreaterThan(20);
  });
  it('being stopped in a narrowing notch is a hit, not a silent stop', () => {
    // Two walls closing to a point, each so slanted that it is barely hit head on.
    const p = pilot(town([[{ ring: [-6, -10, -0.2, -60, -40, -60, -40, -10], top: 90 }], [{ ring: [6, -10, 40, -10, 40, -60, 0.2, -60], top: 90 }]]));
    let previous = groundSpeed(p.heli);
    p.fly(8, { pitch: 0.15 }, (h) => {
      if (previous - groundSpeed(h) > 3) expect(p.events.length).toBeGreaterThan(0);
      previous = groundSpeed(h);
    });
    expect(p.heli.pos.z).toBeGreaterThan(-60);
  });
  it('a moderate bump bounces and hurts in proportion; top speed is a crash', () => {
    const world = town([[{ ring: rect(-50, -40, 50, -20), top: 100 }]]);
    const bump = (pitch: number) => {
      const p = pilot(world);
      let back = 0;
      p.fly(5, { pitch }, (h) => { back = Math.max(back, h.vel.z); });
      return { p, back };
    };
    const soft = bump(0.1), firm = bump(0.2);
    expect(count(firm.p.events, 'crash')).toBe(0);
    expect(firm.back).toBeGreaterThan(1);
    expect(firm.p.heli.damage).toBeGreaterThan(soft.p.heli.damage);

    const far = pilot(town([[{ ring: rect(-50, -320, 50, -300), top: 100 }]]));
    far.fly(8, { pitch: 1 });
    expect(count(far.events, 'crash')).toBe(1);
  });
});

describe('roofs', () => {
  const block = (x0: number, z0: number, x1: number, z1: number, top = 20) => town([[{ ring: rect(x0, z0, x1, z1), top }]]);

  it('lands on a roof like on the ground, and takes off again', () => {
    const p = pilot(block(-15, -15, 15, 15));
    expect(land(p)).toMatchObject({ grounded: true, damage: 0 });
    expect(p.heli.pos.y).toBeCloseTo(21.5, 5);
    expect(p.events).toEqual([]);
    expect(p.fly(2, { lift: 1 }).pos.y).toBeGreaterThan(28);
  });
  it('a fast touchdown on a roof hurts', () => {
    const p = pilot(block(-15, -300, 15, 15));
    p.fly(4, { pitch: 0.25, lift: -1 });
    expect(count(p.events, 'hardLanding') + count(p.events, 'crash')).toBeGreaterThan(0);
    expect(p.heli.damage).toBeGreaterThan(0);
  });
  it('half off the edge it slips away and ends on the ground, not on nothing', () => {
    // At least 0.9 m out, because wind can carry a closer one onto the roof.
    for (const edge of [0.9, 1.3, 1.8]) for (const seed of [1, 2, 3]) {
      const p = pilot(block(edge, -15, 30, 15), seed);
      land(p, 20);
      expect(p.heli.grounded).toBe(true);
      expect(p.heli.pos.y).toBeCloseTo(1.5, 5);
      expect(p.heli.pos.x).toBeLessThan(edge - 1.9);
      expect(count(p.events, 'crash')).toBe(0);
    }
  });
  it('rests when its centre is well over the roof', () => {
    const p = pilot(block(-2, -15, 30, 15));
    expect(land(p).pos.y).toBeCloseTo(21.5, 5);
    expect(p.heli.grounded).toBe(true);
  });
  it('rests across the seam between two parts', () => {
    const p = pilot(town([[{ ring: rect(-15, -15, 0, 15), top: 20 }, { ring: rect(0, -15, 15, 15), top: 20 }]]));
    expect(land(p)).toMatchObject({ grounded: true, damage: 0 });
    expect(p.heli.pos.y).toBeCloseTo(21.5, 5);
  });
  it('lands on the lower step beside a tower', () => {
    const p = pilot(town([[{ ring: rect(-30, -8, 8, 30), top: 12 }, { ring: rect(-30, -30, 8, -8), top: 120 }]]));
    expect(land(p).pos.y).toBeCloseTo(13.5, 5);
    expect(p.fly(4, { lift: 0.3, pitch: 0.1 }).pos.z).toBeGreaterThan(-6.01);
    expect(count(p.events, 'crash')).toBe(0);
  });
  it('lands inside a courtyard and is held by its walls', () => {
    const p = pilot(town([[{ ring: rect(-30, -30, 30, 30), holes: [holeRect(-12, -12, 12, 12)], top: 25 }]]));
    expect(land(p).pos.y).toBeCloseTo(1.5, 5);
    p.fly(0.5, { lift: 1 });
    p.fly(6, { pitch: 0.12 }, (h) => expect(h.pos.z).toBeGreaterThan(-10.01));
  });
  it('drops off the end when it slides over the edge', () => {
    const p = pilot(block(-15, -20, 15, 15));
    land(p);
    p.fly(0.6, { lift: 1 });
    p.fly(8, { pitch: 0.2 });
    p.fly(14, { lift: -1 });
    expect(p.heli.pos.y).toBeCloseTo(1.5, 5);
    expect(groundSpeed(p.heli)).toBe(0);
  });
});
