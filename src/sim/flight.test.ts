import { describe, expect, it } from 'vitest';
import type { Input } from '../contracts/index.ts';
import { createFlight, loadOf, stepFlight } from './flight.ts';
import { groundSpeed, landscape, pilot, speedOf } from './testPilot.ts';
import { DT, MAGPIE } from './tuning.ts';

const flat = landscape(() => 0);

describe('speed', () => {
  it('reaches 55 to 60 m/s after 5 s of full forward, and never much more than 60', () => {
    const p = pilot(flat);
    expect(groundSpeed(p.fly(5, { pitch: 1 }))).toBeGreaterThan(55);
    p.fly(10, { pitch: 1 }, (h) => expect(groundSpeed(h)).toBeLessThanOrEqual(62));
    expect(groundSpeed(p.heli)).toBeGreaterThan(59);
  });
  it('builds up gradually instead of jumping', () => {
    const p = pilot(flat);
    expect(groundSpeed(p.fly(0.1, { pitch: 1 }))).toBeLessThan(1);
    const oneSecond = groundSpeed(p.fly(0.9, { pitch: 1 }));
    expect(oneSecond).toBeGreaterThan(8);
    expect(oneSecond).toBeLessThan(20);
  });
  it('is no faster on the diagonal', () => {
    expect(groundSpeed(pilot(flat).fly(12, { pitch: 1, strafe: 1 }))).toBeLessThanOrEqual(62);
  });
});

describe('directions', () => {
  const cases: [string, Partial<Input>, number, number, number][] = [
    ['forward is north', { pitch: 1 }, 0, 0, -1], ['back is south', { pitch: -1 }, 0, 0, 1],
    ['right is east', { strafe: 1 }, 1, 0, 0], ['left is west', { strafe: -1 }, -1, 0, 0],
    ['up', { lift: 1 }, 0, 1, 0], ['down', { lift: -1 }, 0, -1, 0],
  ];
  it.each(cases)('%s', (_, controls, x, y, z) => {
    const p = pilot(flat);
    const from = p.heli.pos;
    const to = p.fly(1, controls).pos;
    const along = (to.x - from.x) * x + (to.y - from.y) * y + (to.z - from.z) * z;
    expect(along).toBeGreaterThan(3);
    // Wind may nudge it off the line, but only a little.
    expect(Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z) - along).toBeLessThan(0.1);
  });
  it('turning right goes clockwise and forward then follows the nose', () => {
    const p = pilot(flat);
    while (p.heli.heading < Math.PI / 2 - 0.2) p.fly(1 / 60, { turn: 1 });
    p.fly(1);
    const from = p.heli;
    const to = p.fly(3, { pitch: 1 });
    expect(from.heading).toBeCloseTo(Math.PI / 2, 0);
    expect(to.pos.x - from.pos.x).toBeGreaterThan(40);
  });
  it('keeps the heading in 0…2π both ways round', () => {
    for (const turn of [1, -1]) {
      pilot(flat).fly(12, { turn }, (h) => {
        expect(h.heading).toBeGreaterThanOrEqual(0);
        expect(h.heading).toBeLessThan(2 * Math.PI);
      });
    }
  });
});

describe('hover', () => {
  it('brakes from top speed to a level hover within about 3 s and stays there', () => {
    const p = pilot(flat);
    p.fly(8, { pitch: 1 });
    expect(speedOf(p.fly(3.2))).toBeLessThan(1);
    const still = p.fly(2);
    expect(speedOf(still)).toBeLessThan(0.8);
    expect(Math.abs(still.pitch) + Math.abs(still.roll)).toBeLessThan(0.1);
    expect(Math.hypot(p.fly(20).pos.x - still.pos.x, p.heli.pos.z - still.pos.z)).toBeLessThan(1.5);
  });
  it('barely rolls backwards after stopping', () => {
    const p = pilot(flat);
    p.fly(8, { pitch: 1 });
    p.fly(6, {}, (h) => expect(h.vel.z).toBeLessThan(1.5));
  });
});

describe('leaning', () => {
  it('noses down to speed up, up to brake, and banks into turns, within the limits', () => {
    const p = pilot(flat);
    const limit = (h: { pitch: number; roll: number }) => {
      expect(Math.abs(h.pitch)).toBeLessThanOrEqual(25 * Math.PI / 180);
      expect(Math.abs(h.roll)).toBeLessThanOrEqual(35 * Math.PI / 180);
    };
    expect(p.fly(1, { pitch: 1 }, limit).pitch).toBeGreaterThan(0.25);
    p.fly(6, { pitch: 1 }, limit);
    expect(p.fly(1.5, { pitch: 1, turn: 1 }, limit).roll).toBeGreaterThan(0.35);
    expect(p.fly(3, { pitch: 1, turn: -1 }, limit).roll).toBeLessThan(-0.35);
    expect(p.fly(0.7, {}, limit).pitch).toBeLessThan(-0.25);
  });
});

describe('load', () => {
  // Nothing in the game loads the helicopter yet, so this drives the flight model directly.
  const speedAfter = (load: number) => {
    const s = createFlight({ x: 0, y: 50, z: 0 });
    const input: Input = { pitch: 1, turn: 0, strafe: 0, lift: 0, tool: false, megaphone: false };
    for (let i = 0; i < 120; i++) stepFlight(s, input, { below: 0, above: Infinity, terrainAt: () => 0, canSit: true, wind: { x: 0, y: 0, z: 0 } }, MAGPIE, load, DT);
    return -s.vel.z;
  };
  it('passengers and water make it sluggish', () => {
    const empty = speedAfter(loadOf(0, 0));
    expect(speedAfter(loadOf(2, 0))).toBeLessThan(empty * 0.9);
    expect(speedAfter(loadOf(0, 1))).toBeLessThan(speedAfter(loadOf(2, 0)));
  });
});

it('the same inputs give exactly the same flight', () => {
  const run = () => {
    const p = pilot();
    const path: unknown[] = [];
    p.fly(3, { pitch: 1, turn: 0.3 }, (h) => path.push(h));
    p.fly(2, { strafe: -1, lift: -1 }, (h) => path.push(h));
    p.fly(3, { pitch: -0.5, lift: 1, turn: -1 }, (h) => path.push(h));
    return JSON.stringify(path);
  };
  expect(run()).toBe(run());
});
it('never changes a snapshot after returning it', () => {
  const p = pilot(flat);
  const before = p.last;
  const copy = JSON.stringify(before.heli);
  p.fly(2, { pitch: 1, turn: 1, lift: 1 });
  expect(JSON.stringify(before.heli)).toBe(copy);
});
