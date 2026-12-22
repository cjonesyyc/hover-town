import { describe, expect, it } from 'vitest';
import { createRng } from '../contracts/index.ts';
import { count, groundSpeed, landscape, pilot, rect, town } from './testPilot.ts';
import { MAGPIE } from './tuning.ts';

/** Two 60 m buildings 24 m apart with a skywalk between them, 5 m wide, open below `bottom`, roof 4 m above that. */
const street = (north: number, bottom = 5, base = landscape(() => 0)) => town([
  [{ ring: rect(-42, north - 15, -12, north + 20), top: 60 }, { ring: rect(-12, north, 12, north + 5), top: bottom + 4, bottom }],
  [{ ring: rect(12, north - 15, 42, north + 20), top: 60 }],
], base);
const STEP = 1 / 60;
const HEAD = 1.8;

/** Straight down to a hands-off hover at some skid height. */
const lowHover = (p: ReturnType<typeof pilot>, height: number) => {
  while (p.clearance > height + 0.9) p.fly(STEP, { lift: -1 });
  p.fly(2);
};
/** Moves north, gently, until z is reached. */
const creepTo = (p: ReturnType<typeof pilot>, z: number) => {
  for (let i = 0; p.heli.pos.z > z && i < 6000; i++) p.fly(STEP, { pitch: 0.05 });
  p.fly(2);
};

describe('skywalk', () => {
  it('can be flown under slowly, in both directions, untouched', () => {
    const p = pilot(street(-40));
    lowHover(p, 0.8);
    creepTo(p, -50);
    expect(p.heli.pos.z).toBeLessThan(-49);
    while (p.heli.pos.z < -20) p.fly(STEP, { pitch: -0.2 });
    expect(p.events).toEqual([]);
    expect(p.heli.damage).toBe(0);
  });
  it('can be passed under at full speed', () => {
    const p = pilot(street(-300));
    lowHover(p, 0.6);
    let under = 0;
    p.fly(8, { pitch: 1 }, (h) => { if (h.pos.z < -295 && h.pos.z > -300) { under++; expect(groundSpeed(h)).toBeGreaterThan(55); } });
    expect(under).toBeGreaterThan(3);
    expect(p.events).toEqual([]);
    expect(p.heli.pos.z).toBeLessThan(-310);
  });
  it('holds a hands-off hover squeezed underneath for a minute', () => {
    for (let seed = 1; seed <= 4; seed++) {
      const p = pilot(street(-40), seed);
      lowHover(p, 0.8);
      creepTo(p, -37);
      p.fly(60, {}, (h) => expect(h.pos.y + HEAD).toBeLessThan(5));
      expect(Math.abs(p.heli.pos.z + 37.5)).toBeLessThan(4);
      expect(p.heli.grounded).toBe(false);
      expect(p.events).toEqual([]);
      // The street, not the skywalk roof, is what lies below.
      expect(p.fly(6, { lift: -1 })).toMatchObject({ grounded: true, damage: 0 });
      expect(p.heli.pos.y).toBeCloseTo(1.5, 5);
    }
  });
  it('climbing into the underside hits it and never comes out on top', () => {
    const p = pilot(street(-40, 12));
    // High enough underneath to gather speed.
    p.fly(20, { lift: -1 });
    while (p.clearance < 0.5) p.fly(STEP, { lift: 1 });
    p.fly(1);
    creepTo(p, -37);
    p.fly(3, { lift: -1 });
    let previous = p.heli.pos;
    const hits: number[] = [];
    p.fly(6, { lift: 1 }, (h) => {
      expect(h.pos.y + HEAD).toBeLessThanOrEqual(12 + 1e-9);
      expect(Math.hypot(h.pos.x - previous.x, h.pos.y - previous.y, h.pos.z - previous.z)).toBeLessThan(0.5);
      previous = h.pos;
      if (p.last.events.length) hits.push(h.damage);
    });
    const bump = p.events.find((e) => e.t === 'bump');
    if (bump?.t !== 'bump') throw new Error('no bump');
    expect(bump.at.y).toBeCloseTo(12, 5);
    // 3 points per m/s above 2, at no more than full climb speed, plus a little for wind.
    expect(hits[0]).toBeGreaterThan(5);
    expect(hits[0]).toBeLessThan((MAGPIE.climbSpeed - 2) * 3 + 1);
  });
  it('flying into its side is a wall hit', () => {
    const p = pilot(street(-40));
    lowHover(p, 5.5);
    p.fly(4, { pitch: 0.3 }, (h) => expect(h.pos.z).toBeGreaterThan(-33.01));
    expect(count(p.events, 'bump')).toBeGreaterThan(0);
  });
  it('its roof is landable, and half off it slips away', () => {
    const on = pilot(street(-2.5));
    expect(on.fly(15, { lift: -1 })).toMatchObject({ grounded: true, damage: 0 });
    expect(on.heli.pos.y).toBeCloseTo(10.5, 5);
    expect(on.fly(2, { lift: 1 }).pos.y).toBeGreaterThan(15);

    const off = pilot(street(1.2));
    off.fly(20, { lift: -1 });
    expect(off.heli.pos.y).toBeCloseTo(1.5, 5);
    expect(count(off.events, 'crash')).toBe(0);
  });
  it('a gap too low for the rotor cannot be entered from the ground', () => {
    const p = pilot(street(-40, 3.2));
    lowHover(p, 0.3);
    p.fly(10, { pitch: 0.2 }, (h) => expect(h.pos.z).toBeGreaterThan(-33.01));
    expect(p.heli.pos.y + HEAD).toBeLessThan(6);
  });
  it('rising ground does not push it up into the underside', () => {
    // The street climbs 3 m across the skywalk, leaving 5 m at its north side.
    const slope = landscape((_, z) => Math.min(3, Math.max(0, (-20 - z) * 0.1)));
    const p = pilot(street(-55, 8, slope));
    lowHover(p, 0.8);
    creepTo(p, -65);
    expect(p.heli.pos.z).toBeLessThan(-64);
    expect(count(p.events, 'bump') + count(p.events, 'crash')).toBe(0);
  });
});

it('a wild flight never ends a step inside the skywalk, and never jumps', () => {
  const rng = createRng(11);
  let touched = 0;
  for (let flight = 0; flight < 30; flight++) {
    const p = pilot(street(-6), flight);
    // Alternate between starting above and starting below.
    if (flight % 2) { p.fly(3, { pitch: -0.3 }); p.fly(2); lowHover(p, 0.8); }
    let previous = p.heli.pos;
    for (let i = 0; i < 25; i++) {
      const homing = p.heli.pos.z > -3 ? 0.25 : -0.25;
      const controls = { pitch: homing + rng() * 0.6 - 0.3, strafe: rng() - 0.5, lift: rng() * 2 - 1 };
      p.fly(0.5, controls, (h) => {
        const { x, y, z } = h.pos;
        const over = x > -12 && x < 12 && z > -6 && z < -1;
        // Fully above its roof or fully below its underside, whenever the centre is over or under it.
        if (over && !(y - 1.5 >= 9 - 1e-6 || y + HEAD <= 5 + 1e-6)) throw new Error(`inside at ${JSON.stringify(h.pos)}`);
        if (p.last.events.some((e) => e.t === 'respawn')) previous = h.pos;
        // Settling onto a ledge may add 0.3 m to one step of flight.
        expect(Math.hypot(x - previous.x, y - previous.y, z - previous.z)).toBeLessThan(2);
        previous = h.pos;
      });
    }
    touched += count(p.events, 'bump');
  }
  expect(touched).toBeGreaterThan(10);
});
