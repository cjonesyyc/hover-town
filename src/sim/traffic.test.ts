import { describe, expect, it } from 'vitest';
import { CAR_STRIDE, JUMP, type Snapshot } from '../contracts/index.ts';
import { createFakeWorld } from '../contracts/fakeWorld.ts';
import { pilot, startingAt } from './testPilot.ts';

const world = createFakeWorld();
interface Seen { slot: number; x: number; y: number; z: number; heading: number }
const carsOf = ({ cars }: Snapshot): Seen[] => Array.from({ length: cars.length / CAR_STRIDE }, (_, slot) => {
  const [x, y, z, heading] = cars.subarray(slot * CAR_STRIDE) as unknown as [number, number, number, number];
  return { slot, x, y, z, heading };
}).filter((c) => !Number.isNaN(c.x));
const facing = (c: Seen, heading: number) => Math.cos(c.heading - heading) > 0.995;

describe('traffic', () => {
  it('keeps to the right, follows the one-way street and stays on the road', () => {
    const p = pilot(world);
    let north = 0, oneWay = 0;
    p.fly(90, {}, () => {
      if (p.last.tick % 20) return;
      for (const c of carsOf(p.last)) {
        // On the straight parts of the north-south road at x = -125, away from its junctions.
        const middle = [-300, -150, -25].some((z) => Math.abs(c.z - z) < 25);
        if (middle && Math.abs(c.x + 125) < 6) {
          if (facing(c, 0)) { north++; expect(c.x).toBeGreaterThan(-124); }
          else if (facing(c, Math.PI)) expect(c.x).toBeLessThan(-126);
          else throw new Error(`across the road at ${c.x},${c.z}, heading ${c.heading}`);
        }
        if (Math.abs(c.z - 425) < 5 && [-250, 0, 250].some((x) => Math.abs(c.x - x) < 60)) { oneWay++; expect(facing(c, Math.PI / 2)).toBe(true); }
        expect(world.surfaceAt(c.x, c.z) === 3 || c.y > world.heightAt(c.x, c.z) || nearJunction(c)).toBe(true);
        expect(c.y).toBeGreaterThanOrEqual(world.heightAt(c.x, c.z) - 0.01);
      }
    });
    expect(north).toBeGreaterThan(5);
    expect(oneWay).toBeGreaterThan(5);
  });

  it('moves without jumps, turns smoothly, and never puts a new car into a slot that was just seen nearby', () => {
    const p = pilot(world);
    let before = p.last;
    let turned = 0;
    p.fly(120, { pitch: 0.3, turn: 0.3 }, () => {
      const old = before.cars;
      for (const c of carsOf(p.last)) {
        const at = c.slot * CAR_STRIDE;
        if (Number.isNaN(old[at]!)) continue;
        const moved = Math.hypot(c.x - old[at]!, c.z - old[at + 2]!);
        if (moved > JUMP) continue;
        const swing = Math.abs(Math.atan2(Math.sin(c.heading - old[at + 3]!), Math.cos(c.heading - old[at + 3]!)));
        if (moved > 0.4 || swing > 0.05 || Math.abs(c.y - old[at + 1]!) > 0.1) throw new Error(`slot ${c.slot} jumped ${moved} m, ${swing} rad`);
        if (swing > 0.01) turned++;
      }
      before = p.last;
    });
    expect(turned).toBeGreaterThan(100);
  });

  it('crosses the bridge on its deck', () => {
    const p = pilot(world);
    let crossing = 0;
    p.fly(120, {}, () => {
      for (const c of carsOf(p.last)) if (world.surfaceAt(c.x, c.z) === 1) { crossing++; expect(c.y).toBeCloseTo(8.5, 1); }
    });
    expect(crossing).toBeGreaterThan(0);
  });

  it('appears and disappears only far from the player', () => {
    const p = pilot(world);
    let before = p.last, came = 0;
    p.fly(120, { pitch: 1, turn: 0.4 }, (h) => {
      const now = new Set(carsOf(p.last).map((c) => c.slot)), then = carsOf(before);
      const had = new Set(then.map((c) => c.slot));
      for (const c of carsOf(p.last)) if (!had.has(c.slot)) { came++; expect(Math.hypot(c.x - h.pos.x, c.z - h.pos.z)).toBeGreaterThan(400); }
      for (const c of then) if (!now.has(c.slot)) expect(Math.hypot(c.x - h.pos.x, c.z - h.pos.z)).toBeGreaterThan(400);
      before = p.last;
    });
    expect(came).toBeGreaterThan(0);
  });

  it('stops for a helicopter on the road, queues with a gap, and drives on when it leaves', () => {
    // The busiest road, between two junctions.
    const p = pilot(startingAt(world, 0, -75));
    p.fly(12, { lift: -1 });
    expect(p.heli.grounded).toBe(true);
    const close = () => carsOf(p.last).filter((c) => Math.abs(c.z + 75) < 6 && Math.abs(c.x) < 60);
    let waiting: Seen[] = [];
    for (let i = 0; i < 180 && waiting.length < 3; i++) {
      p.fly(1);
      const then = close();
      p.fly(0.5);
      waiting = close().filter((c) => then.some((t) => t.slot === c.slot && Math.hypot(t.x - c.x, t.z - c.z) < 0.01));
      for (const c of close()) expect(Math.hypot(c.x, c.z + 75)).toBeGreaterThan(4);
    }
    expect(waiting.length).toBeGreaterThanOrEqual(3);
    for (const a of waiting) for (const b of waiting) if (a.slot < b.slot) expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(4);
    p.fly(20, { lift: 1 });
    for (const old of waiting) {
      const now = carsOf(p.last).find((c) => c.slot === old.slot)!;
      expect(Math.hypot(now.x - old.x, now.z - old.z)).toBeGreaterThan(20);
    }
  });

  it('is not bothered by a helicopter passing well above', () => {
    const p = pilot(startingAt(world, 0, -75));
    let slowest = Infinity;
    const passing = new Map<number, number>();
    p.fly(60, {}, () => {
      for (const c of carsOf(p.last)) if (Math.abs(c.z + 75) < 5 && Math.abs(c.x) < 8) {
        const x = passing.get(c.slot);
        if (x !== undefined) slowest = Math.min(slowest, Math.abs(c.x - x) * 60);
        passing.set(c.slot, c.x);
      } else passing.delete(c.slot);
    });
    expect(slowest).toBeGreaterThan(5);
    expect(slowest).toBeLessThan(Infinity);
  });

  it('is the same for the same seed and input, and different for another seed', () => {
    const run = (seed: number) => { const p = pilot(world, seed); p.fly(45, { pitch: 0.4, turn: 0.2 }); return JSON.stringify([...p.last.cars, ...p.last.people, p.last.missions]); };
    expect(run(3)).toBe(run(3));
    expect(run(3)).not.toBe(run(4));
  });
});

/** Curves cut the corners of the painted road a little. */
const nearJunction = (c: Seen) => [-375, -125, 125, 375].some((x) => Math.abs(c.x - x) < 14) && [-375, -225, -75, 25, 275, 425].some((z) => Math.abs(c.z - z) < 14);
