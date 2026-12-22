import { describe, expect, it } from 'vitest';
import { createFakeWorld } from '../contracts/fakeWorld.ts';
import { createRng, DECK_THICKNESS, type Input } from '../contracts/index.ts';
import { count, groundSpeed, landscape, pilot, rect, startingAt, town, withBridge } from './testPilot.ts';

const STEP = 1 / 60;
/** Holds the controls until something is true; fails after a minute. */
const until = (p: ReturnType<typeof pilot>, done: () => boolean, controls: Partial<Input> = {}) => {
  for (let i = 0; !done(); i++) {
    if (i > 3600) throw new Error(`still waiting at ${JSON.stringify(p.heli.pos)}`);
    p.fly(STEP, controls);
  }
};
const HEAD = 1.8, SKIDS = 1.5;
const river = { ...landscape(() => 0), surfaceAt: () => 1 as const };
/** East to west over water, 9 m up, made of 4 m pieces, its middle `z` metres north or south of the start. */
const crossing = (z: number, top = 9) => withBridge(river, Array.from({ length: 101 }, (_, i): [number, number, number] => [-200 + i * 4, top, z]));
const lowHover = (p: ReturnType<typeof pilot>, height: number) => {
  until(p, () => !(p.clearance > height + 0.9), { lift: -1 });
  p.fly(2);
};

describe('on top', () => {
  it('lands on a bridge over water like on ground, with no splash, and takes off again', () => {
    const p = pilot(crossing(0));
    expect(p.fly(15, { lift: -1 })).toMatchObject({ grounded: true, damage: 0 });
    expect(p.heli.pos.y).toBeCloseTo(9 + SKIDS, 5);
    expect(p.fly(20).pos.y).toBeCloseTo(9 + SKIDS, 5);
    expect(p.events).toEqual([]);
    expect(p.fly(2, { lift: 1 }).pos.y).toBeGreaterThan(15);
  });
  it('settles by itself from a low hover, though water is underneath', () => {
    const p = pilot(crossing(0));
    until(p, () => !(p.heli.pos.y > 9 + SKIDS + 0.3), { lift: -0.3 });
    expect(p.fly(5).grounded).toBe(true);
    expect(p.events).toEqual([]);
  });
  it('slides over joints without a snag, level or sloping', () => {
    for (const rise of [0, 0.1, -0.1]) {
      const pieces = Array.from({ length: 200 }, (_, i): [number, number, number] => [0, 40 + i * 0.5 * rise * 3, 20 - i * 1.5]);
      const p = pilot(startingAt(withBridge({ ...river, heightAt: () => 15 }, pieces), 0, 0));
      const deck = (z: number) => 40 + ((20 - z) / 1.5) * 0.5 * rise * 3;
      until(p, () => !(p.heli.pos.y > deck(p.heli.pos.z) + SKIDS + 1), { lift: -0.5 });
      // Skids down at about 3 m/s: free, and it keeps sliding.
      p.fly(1, { pitch: 0.05 });
      until(p, () => !(!p.heli.grounded), { pitch: 0.05, lift: -0.2 });
      let speed = groundSpeed(p.heli);
      for (let i = 0; i < 60; i++) {
        p.fly(STEP);
        expect(p.heli.grounded).toBe(true);
        expect(p.heli.pos.y).toBeCloseTo(deck(p.heli.pos.z) + SKIDS, 1);
        // Friction only: about 0.23 m/s per step.
        expect(speed - groundSpeed(p.heli)).toBeLessThan(0.35);
        speed = groundSpeed(p.heli);
      }
      expect(p.heli.damage).toBe(0);
    }
  });
  it('follows a rising bridge at speed instead of flying into it', () => {
    const p = pilot(withBridge(river, [[0, 9, 40], [0, 9, -100], [0, 29, -300], [0, 29, -900]]));
    until(p, () => !(p.heli.pos.y > 9 + SKIDS + 2), { lift: -1 });
    p.fly(2);
    p.fly(12, { pitch: 0.7 });
    expect(p.heli.pos.z).toBeLessThan(-300);
    expect(p.heli.pos.y).toBeGreaterThan(29 + SKIDS);
    expect(p.events).toEqual([]);
  });
  it('half off the side it slips away; well over it, it stays', () => {
    const off = pilot(startingAt(withBridge(landscape(() => 0), [[-100, 9, 0], [0, 9, 0], [100, 9, 0]]), 0, 7.2));
    expect(off.fly(20, { lift: -1 }).pos.y).toBeCloseTo(SKIDS, 5);
    expect(count(off.events, 'crash')).toBe(0);
    const on = pilot(startingAt(crossing(0), 0, 4));
    expect(on.fly(20, { lift: -1 }).pos.y).toBeCloseTo(9 + SKIDS, 5);
  });
});

it('landing close to a second deck at another height is level, with no kick', () => {
  for (const other of [8, 10.2]) {
    // Two carriageways side by side, their edges touching.
    const mine = crossing(0), beside = withBridge(river, [[-200, other, -12], [200, other, -12]]);
    const both = { ...mine, decksNear: (x: number, z: number, r: number) => [...mine.decksNear(x, z, r), ...beside.decksNear(x, z, r)] };
    // On the lower deck it must stay clear of the higher one's side; on the higher one it may stand near the edge.
    const p = pilot(startingAt(both, 0, other > 9 ? -3.8 : -4.8));
    until(p, () => p.heli.pos.y < 9 + SKIDS + 0.001, { lift: -1 });
    p.fly(1, { lift: -1 }, (h) => expect(h.vel.y).toBeLessThan(0.05));
    expect(p.heli).toMatchObject({ grounded: true, damage: 0 });
  }
});

describe('from below and beside', () => {
  it('can be flown under, slowly and at speed', () => {
    for (const pitch of [0.15, 1]) {
      const p = pilot(crossing(-150));
      lowHover(p, 1.5);
      p.fly(pitch === 1 ? 6 : 28, { pitch });
      expect(p.heli.pos.z).toBeLessThan(-170);
      expect(p.heli.pos.y).toBeLessThan(6);
      expect(p.events).toEqual([]);
    }
  });
  it('hovers underneath hands off, and climbing hits the underside', () => {
    const p = pilot(crossing(-40, 12));
    lowHover(p, 1.5);
    until(p, () => !(p.heli.pos.z > -39), { pitch: 0.05 });
    p.fly(30);
    expect(p.events).toEqual([]);
    p.fly(4, { lift: 1 }, (h) => expect(h.pos.y + HEAD).toBeLessThanOrEqual(12 - DECK_THICKNESS + 1e-9));
    const bump = p.events.find((e) => e.t === 'bump');
    if (bump?.t !== 'bump') throw new Error('no bump');
    expect(bump.at.y).toBeCloseTo(11, 5);
  });
  it('a rotor that only grazes the rim ducks under it: no invisible wall, at any speed', () => {
    // Found on the real map: the rim stopped it dead, with no bump and no damage.
    for (const graze of [0.05, 0.2, 0.3]) for (const pitch of [0.15, 0.5, 1]) for (const release of [false, true]) {
      const feet = 6;
      const bottom = feet + SKIDS + HEAD - graze;
      const p = pilot(crossing(-150, bottom + DECK_THICKNESS));
      until(p, () => p.heli.pos.y <= feet + SKIDS + 0.02, { lift: -0.2 });
      // Hold that height with small corrections until it is under the bridge.
      let previous = p.heli;
      for (let i = 0; i < 1800 && p.heli.pos.z > -165; i++) {
        const off = feet + SKIDS - p.heli.pos.y;
        const coast = release && p.heli.pos.z < -141 && groundSpeed(p.heli) > 5;
        p.fly(STEP, { pitch: coast ? 0 : pitch, lift: p.heli.pos.z > -142 && Math.abs(off) > 0.02 ? Math.max(-0.2, Math.min(0.2, off)) : 0 });
        expect(Math.abs(p.heli.vel.z - previous.vel.z), `graze ${graze} pitch ${pitch}`).toBeLessThan(0.6);
        previous = p.heli;
      }
      expect(p.heli.pos.z).toBeLessThan(-165);
      expect(p.events).toEqual([]);
    }
  });
  it('its side is a wall', () => {
    const p = pilot(crossing(-60));
    until(p, () => p.heli.pos.y <= 9.5, { lift: -1 });
    p.fly(2);
    expect(p.heli.pos.y).toBeLessThan(9 + SKIDS - 0.6);
    p.fly(9, { pitch: 0.12 }, (h) => expect(h.pos.z).toBeGreaterThan(-52.01));
    expect(count(p.events, 'bump')).toBeGreaterThan(0);
  });
});

describe('where it meets the bank', () => {
  // The bank falls from 10 m to 0 between z = 0 and z = -40. The bridge leaves it level at 10 m, sunk in at its start.
  const bank = landscape((_, z) => Math.min(10, Math.max(0, 10 + z * 0.25)));
  const world = withBridge(bank, [[0, 9.9, 20], [0, 10, 5], [0, 10, -20], [0, 10, -200]]);

  it('lands, hovers and takes off anywhere along the end without a trap or a bounce', () => {
    for (const x of [0, 4, 6, 7, 8.5]) for (let z = 26; z > -30; z -= 4) {
      const p = pilot(startingAt(world, x, z));
      p.fly(15, { lift: -1 });
      expect(p.events, `at ${x},${z}`).toEqual([]);
      let previous = p.heli.pos;
      p.fly(5, {}, (h) => { expect(Math.hypot(h.pos.x - previous.x, h.pos.y - previous.y, h.pos.z - previous.z)).toBeLessThan(0.2); previous = h.pos; });
      const y = p.heli.pos.y;
      expect(p.fly(2, { lift: 1 }).pos.y, `at ${x},${z}`).toBeGreaterThan(y + 8);
      expect(p.events).toEqual([]);
    }
  });
  it('slides from the bank onto the bridge', () => {
    const p = pilot(startingAt(world, 0, 25));
    lowHover(p, 0.6);
    p.fly(14, { pitch: 0.08 });
    expect(p.heli.pos.z).toBeLessThan(-10);
    expect(p.heli.pos.y).toBeGreaterThan(11);
    expect(p.events).toEqual([]);
  });
  it('flying up the bank underneath ends in a bump, never inside', () => {
    const p = pilot(startingAt(withBridge(bank, [[0, 9.9, 20], [0, 10, 5], [0, 10, -60]]), 0, -90, Math.PI));
    lowHover(p, 1);
    p.fly(25, { pitch: 0.1 }, (h) => { if (h.pos.z < 0) expect(h.pos.y + HEAD).toBeLessThan(9 + 1e-6); });
    expect(p.heli.pos.z).toBeLessThan(0);
    expect(p.fly(4, { pitch: -0.5 }).pos.z).toBeLessThan(-30);
  });
});

it('the fake world bridge is landable and never splashes', () => {
  const p = pilot(startingAt(createFakeWorld(), 125, 184));
  expect(p.fly(15, { lift: -1 })).toMatchObject({ grounded: true, damage: 0 });
  expect(p.heli.pos.y).toBeCloseTo(10, 5);
  expect(p.events).toEqual([]);
});

it('a roof smaller than the helicopter can be landed on, and the stick is never overruled at a rim', () => {
  const small = pilot(town([[{ ring: rect(-0.9, -1.5, 7, 1.5), top: 20 }]]));
  expect(small.fly(15, { lift: -1 })).toMatchObject({ grounded: true, damage: 0 });
  expect(small.heli.pos.y).toBeCloseTo(21.5, 5);

  const rim = pilot(town([[{ ring: rect(1.2, -30, 40, 30), top: 20 }]]));
  until(rim, () => rim.heli.pos.y <= 21.52, { lift: -1 });
  expect(rim.heli.pos.x).toBeLessThan(0.6);
  // Onto the roof, where it sets down, instead of being pushed off.
  expect(rim.fly(4, { strafe: 0.15 }).pos.x).toBeGreaterThan(1.2);
  expect(rim.heli.grounded).toBe(true);
});

it('slipping off an edge against a wall comes to rest there, unhurt, and can lift off', () => {
  // A ledge 0.4 m wide of the body's reach on one side, a taller wall on the other, and a drop between them.
  const p = pilot(town([[{ ring: rect(1, -30, 40, 30), top: 20 }], [{ ring: rect(-40, -30, -2.6, 30), top: 60 }]]));
  const at = p.fly(15, { lift: -1 }).pos;
  expect(p.heli).toMatchObject({ grounded: true, damage: 0 });
  expect(p.fly(5).pos).toEqual(at);
  expect(p.fly(2, { lift: 1 }).pos.y).toBeGreaterThan(at.y + 8);
  expect(p.events).toEqual([]);
});

it('starts and restarts facing the way the base says', () => {
  const p = pilot(startingAt(town([[{ ring: rect(150, -100, 170, 100), top: 100 }]]), 0, 0, Math.PI / 2));
  expect(p.heli.heading).toBeCloseTo(Math.PI / 2, 5);
  until(p, () => !(count(p.events, 'respawn') === 0), { pitch: 1, turn: 0.02 });
  expect(p.heli.heading).toBeCloseTo(Math.PI / 2, 5);
  expect(pilot(startingAt(landscape(() => 0), 0, 0)).heli.heading).toBe(0);
});

it('a wild flight around a bridge never ends a step inside it, and never jumps', () => {
  const rng = createRng(5);
  let bumps = 0;
  const top = (z: number) => 9 + Math.min(3, Math.max(-3, z * 0.1));
  const world = withBridge(landscape(() => 0), [[0, 6, -80], [0, 6, -30], [0, 9, 0], [0, 12, 30], [0, 12, 80]]);
  for (let flight = 0; flight < 30; flight++) {
    const p = pilot(startingAt(world, 12, 0), flight);
    if (flight % 2) lowHover(p, 0.8);
    let previous = p.heli.pos;
    for (let i = 0; i < 25; i++) {
      const strafe = (p.heli.pos.x > 0 ? -0.3 : 0.3) + rng() * 0.8 - 0.4;
      p.fly(0.5, { strafe, pitch: (p.heli.pos.z > 0 ? 0.2 : -0.2) + rng() * 0.6 - 0.3, lift: rng() * 2 - 1.1 }, (h) => {
        const { x, y, z } = h.pos;
        if (Math.abs(x) < 6 && Math.abs(z) < 80 && !(y - SKIDS >= top(z) - 1e-6 || y + HEAD <= top(z) - 1 + 1e-6)) throw new Error(`inside at ${JSON.stringify(h.pos)}`);
        if (p.last.events.some((e) => e.t === 'respawn')) previous = h.pos;
        expect(Math.hypot(x - previous.x, y - previous.y, z - previous.z)).toBeLessThan(2);
        previous = h.pos;
      });
    }
    bumps += count(p.events, 'bump');
  }
  expect(bumps).toBeGreaterThan(10);
});

describe('holding a height near a bridge', () => {
  /** Flies level at the bridge from 60 m away with the skids this far above the road, at 20 m/s. */
  const approach = (above: number, bridge = crossing(-60, 12)) => {
    const p = pilot(bridge);
    until(p, () => p.heli.pos.y <= 12 + SKIDS + above, { lift: -0.3 });
    p.fly(1);
    until(p, () => Math.abs(p.heli.pos.y - 12 - SKIDS - above) < 0.03, { lift: p.heli.pos.y > 12 + SKIDS + above ? -0.05 : 0.05 });
    p.fly(1);
    const y = p.heli.pos.y;
    let highest = -Infinity, damage = 0;
    for (let i = 0; i < 480 && p.heli.pos.z > -90 && count(p.events, 'bump') === 0; i++) {
      p.fly(STEP, { pitch: 0.33 });
      highest = Math.max(highest, p.heli.pos.y - y);
      damage = p.heli.damage;
    }
    return { p, highest, damage };
  };
  it('just below road level it hits the side with wall damage, and is not lifted onto the road', () => {
    for (const above of [-0.15, -0.4, -1, -2, -3]) {
      const { p, highest, damage } = approach(above);
      expect(highest, `${above}`).toBeLessThan(0.2);
      expect(p.events.map((e) => e.t), `${above}`).toEqual(['bump']);
      // 3 points per m/s above 2, at 18 to 20 m/s.
      expect(damage).toBeGreaterThan(40);
      expect(damage).toBeLessThan(60);
      // Still pressing forward afterwards, it stays outside.
      p.fly(3, { pitch: 0.05 }, (h) => expect(h.pos.z).toBeGreaterThan(-52.01));
    }
  });
  it('clearly lower it passes under and clearly higher it passes over, without a change of height', () => {
    for (const above of [-6, 0.5, 1, 3]) {
      const { p, highest, damage } = approach(above);
      expect(p.heli.pos.z).toBeLessThan(-89);
      expect(highest, `${above}`).toBeLessThan(0.5);
      expect(damage).toBe(0);
    }
  });
  it('a lower footbridge beside the road does not lift it onto the road', () => {
    const road = crossing(-60, 12), path = withBridge(river, [[-200, 9.8, -48], [200, 9.8, -48]], 4);
    const { p, highest } = approach(-1.2, { ...road, decksNear: (x, z, r) => [...road.decksNear(x, z, r), ...path.decksNear(x, z, r)] });
    expect(highest).toBeLessThan(0.3);
    expect(p.heli.pos.z).toBeGreaterThan(-52.01);
    expect(p.events.map((e) => e.t)).toEqual(['bump']);
  });
});

it('a pier that sticks out beside its bridge is no ledge', () => {
  // The deck is 12 m wide; this pier reaches 0.6 m past its south side.
  const pier = town([[{ ring: rect(-0.7, -5, 0.7, 6.6), top: 11 }]], crossing(0, 12));
  const world = startingAt({ ...pier, surfaceAt: () => 0, buildingsNear: (x, z, r) => pier.buildingsNear(x, z, r).map((q) => ({ ...q, b: { ...q.b, id: -1 } })) }, 0, 8.3);
  const p = pilot(world);
  p.fly(15, { lift: -1 }, (h) => { if (h.pos.y > 2) expect(h.grounded).toBe(false); });
  expect(p.heli).toMatchObject({ grounded: true, damage: 0 });
  expect(p.heli.pos.y).toBeCloseTo(SKIDS, 5);
});
