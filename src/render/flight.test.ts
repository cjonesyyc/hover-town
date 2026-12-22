import { describe, expect, it } from 'vitest';
import { createRng, type Building, type World } from '../contracts/index.ts';
import { createFakeWorld } from '../contracts/fakeWorld.ts';
import { createChase, type ChaseTarget } from './chase.ts';
import { bodyShape, SKIDS } from './helicopter.ts';
import { addBuilding } from './mesh/buildings.ts';
import { MeshWriter } from './mesh/writer.ts';
import { createObstacles } from './obstacles.ts';

const square = [0, 0, 200, 0, 200, 200, 0, 200];
const withBuilding = (parts: Building['parts']): World => ({
  ...createFakeWorld(), heightAt: () => 0, buildingsNear: () => [{ b: { id: 1, kind: 'office', base: 0, parts }, ox: 0, oz: 0 }],
});
const still: ChaseTarget = { x: 0, y: 0, z: 0, heading: 0, speed: 0, climb: 0, above: 0 };

describe('obstacles', () => {
  it('measures to whatever is really below', () => {
    const o = createObstacles(withBuilding([{ ring: square, top: 90, bottom: 50 }]));
    o.gather(10, 10);
    expect([o.floor(10, 10, 20), o.floor(10, 10, 9), o.floor(10, 10, 3), o.floor(21, 10, 20), o.floor(21, 10, 20, 1.9)]).toEqual([9, 9, 0, 0, 9]);
    expect([o.blocked(10, 7, 10, 1), o.blocked(10, 2, 10, 1), o.blocked(10, 11, 10, 1)]).toEqual([true, false, false]);
  });
});

describe('chase camera', () => {
  it('never enters a building or the ground, wherever the helicopter fits', () => {
    const world = createFakeWorld();
    const o = createObstacles(world);
    const chase = createChase(world, o);
    const rng = createRng(3);
    let tested = 0, pulledIn = 0;
    for (let i = 0; i < 4000; i++) {
      const x = (rng() - 0.5) * 500, z = -100 + (rng() - 0.5) * 500;
      o.gather(x, z);
      const y = world.heightAt(x, z) + SKIDS + rng() * 70;
      if (o.blocked(x, y, z, 2)) continue;
      if (i % 3 === 0) chase.cut();
      let heading = rng() * 6.28;
      for (let k = 0; k < 20; k++) {
        heading = (heading + 0.03) % 6.283;
        const c = chase.update({ x, y, z, heading, speed: rng() * 60, climb: (rng() - 0.5) * 20, above: y - SKIDS - world.heightAt(x, z) }, 1 / 60);
        expect(o.blocked(c.x, c.y, c.z, 0.7)).toBe(false);
        expect(c.y).toBeGreaterThan(world.heightAt(c.x, c.z) + 1);
        if (c.close) pulledIn++;
        tested++;
      }
    }
    expect(tested).toBeGreaterThan(10_000);
    expect(pulledIn).toBeGreaterThan(100);
  });
  it('glides round a pier that comes between it and the helicopter', () => {
    const pier = [100, 60, 114, 60, 114, 140, 100, 140];
    const world = withBuilding([{ ring: pier, top: 120 }]);
    const o = createObstacles(world);
    const chase = createChase(world, o);
    let was: { x: number; y: number; z: number } | null = null, nearest = Infinity, biggest = 0;
    // Sideways past the pier at 8 m/s with the nose north, so the pier crosses the view behind the helicopter.
    for (let x = -30; x < 50; x += 8 / 60) {
      o.gather(x, 0);
      const c = chase.update({ ...still, x, y: 5, speed: 8, above: 3.5 }, 1 / 60);
      expect(o.blocked(c.x, c.y, c.z, 0.7)).toBe(false);
      nearest = Math.min(nearest, Math.hypot(c.x - x, c.y - 5, c.z));
      if (was) biggest = Math.max(biggest, Math.hypot(c.x - x - was.x, c.y - was.y, c.z - was.z));
      was = { x: c.x - x, y: c.y, z: c.z };
    }
    expect(nearest).toBeGreaterThan(6);
    expect(biggest).toBeLessThan(1);
  });
  it('opens looking up, and only until the helicopter moves', () => {
    const world = withBuilding([]);
    const o = createObstacles(world);
    o.gather(0, 0);
    const chase = createChase(world, o);
    const rise = (c: { y: number; lookY: number }) => c.lookY - c.y;
    chase.open();
    for (let i = 0; i < 300; i++) expect(rise(chase.update({ ...still, y: 30, above: 28 }, 1 / 60))).toBeGreaterThan(0);
    let c = chase.update({ ...still, y: 30, above: 28, speed: 10 }, 1 / 60);
    for (let i = 0; i < 600; i++) c = chase.update({ ...still, y: 30, above: 28 }, 1 / 60);
    expect(rise(c)).toBeLessThan(-2);
  });
  it('follows a turn late, then catches up, and widens at speed', () => {
    const world = withBuilding([]);
    const o = createObstacles(world);
    o.gather(0, 0);
    const chase = createChase(world, o);
    const behind = chase.update({ ...still, y: 50, above: 48 }, 0);
    expect([behind.x, behind.z > 10, behind.fov]).toEqual([expect.closeTo(0), true, 58]);
    const early = { ...chase.update({ ...still, y: 50, above: 48, heading: Math.PI / 2 }, 0.05) };
    expect(early.z).toBeGreaterThan(10);
    let late = early;
    for (let i = 0; i < 180; i++) late = chase.update({ ...still, y: 50, above: 48, heading: Math.PI / 2, speed: 60 }, 1 / 60);
    expect(late.x).toBeLessThan(-15);
    expect(late.fov).toBeGreaterThan(73);
  });
});

it('the skids are the lowest part and touch the ground', () => {
  const g = bodyShape();
  g.computeBoundingBox();
  expect(g.boundingBox!.min.y).toBeCloseTo(-SKIDS, 5);
});

it('raised parts are closed boxes with air below', () => {
  const out = new MeshWriter();
  addBuilding(out, { id: 1, kind: 'office', base: 0, parts: [{ ring: square, top: 90, bottom: 50 }] }, 0, 0, undefined, new Float32Array(53 * 53));
  const { box, position: p, index } = out.finish()!;
  expect([box[1], box[4]]).toEqual([5, 9]);
  let volume = 0;
  for (let i = 0; i < index.length; i += 3) {
    const [a, b, c] = [index[i]! * 3, index[i + 1]! * 3, index[i + 2]! * 3] as [number, number, number];
    volume += (p[a]! * (p[b + 1]! * p[c + 2]! - p[b + 2]! * p[c + 1]!) + p[a + 1]! * (p[b + 2]! * p[c]! - p[b]! * p[c + 2]!) + p[a + 2]! * (p[b]! * p[c + 1]! - p[b + 1]! * p[c]!)) / 6;
  }
  expect(volume).toBeCloseTo(1600, 0);
});
