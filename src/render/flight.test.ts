import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createRng, type Building, type World } from '../contracts/index.ts';
import { createFakeWorld } from '../contracts/fakeWorld.ts';
import { createChase, type ChaseTarget } from './chase.ts';
import { bodyShape, SKIDS } from './helicopter.ts';
import { addBuilding } from './mesh/buildings.ts';
import { createLookDown, FLOOR_EYE } from './lookDown.ts';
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

describe('seeing below', () => {
  /** Flies a height profile and reports, for each frame, where the spot below the helicopter and the helicopter are in the picture, −1…1 up. */
  const fly = (frames: number, state: (i: number) => { above: number; climb: number; speed?: number; goal?: number }, share = 52 / 240) => {
    const o = createObstacles(withBuilding([]));
    // An empty place: the test building is far away.
    o.gather(500, 500);
    const chase = createChase({ ...createFakeWorld(), heightAt: () => 0 }, o);
    const camera = new THREE.PerspectiveCamera(58, 1.78, 1, 1000);
    let was: { y: number; z: number } | null = null, jump = 0;
    const out: { spot: number; heli: number; tilt: number }[] = [];
    for (let i = 0; i < frames; i++) {
      const { above, climb, speed = 0, goal } = state(i), y = above + SKIDS;
      const c = chase.update({ ...still, x: 500, z: 500, y, above, climb, speed, goal: goal ?? Infinity }, 1 / 60);
      camera.fov = c.fov;
      camera.setViewOffset(1000, 562, 0, (562 * share) / 2, 1000, 562);
      camera.position.set(c.x, c.y, c.z);
      camera.lookAt(c.lookX, c.lookY, c.lookZ);
      camera.updateMatrixWorld();
      out.push({ spot: new THREE.Vector3(500, 0, 500).project(camera).y, heli: new THREE.Vector3(500, y, 500).project(camera).y, tilt: Math.atan2(c.y - c.lookY, Math.hypot(c.x - c.lookX, c.z - c.lookZ)) });
      if (was) jump = Math.max(jump, Math.hypot(c.y - y - was.y, c.z - was.z));
      was = { y: c.y - y, z: c.z };
    }
    return { out, jump };
  };
  /** Shift held at 60 m: 8 m/s, gentler near the ground. */
  const descent = () => {
    let above = 60, climb = 0;
    return () => {
      climb += (Math.max(-8, -0.6 - above * 0.5) - climb) / 20;
      above = Math.max(0, above + climb / 60);
      return { above, climb: above > 0 ? climb : 0 };
    };
  };
  it.each([[52 / 240], [78 / 450]])('keeps the landing spot above the panel through a descent from 60 m (panel %f)', (share) => {
    const { out, jump } = fly(60 * 12, descent(), share);
    // A second and a half to believe it and swing; the top fifth belongs to the call card.
    for (const [i, { spot, heli }] of out.entries()) if (i > 90) {
      expect(spot, `frame ${i}`).toBeGreaterThan(-1 + 2 * share);
      expect(heli, `frame ${i}`).toBeLessThan(0.52);
    }
    expect(jump).toBeLessThan(0.5);
  });
  it('looks down when hovering near the target, and eases back when leaving', () => {
    const { out, jump } = fly(900, (i) => ({ above: 40, climb: 0, goal: i < 400 ? 10 : 400 }));
    expect(out[399]!.spot).toBeGreaterThan(-0.56);
    expect(out[899]!.tilt).toBeLessThan(out[399]!.tilt / 2);
    expect(jump).toBeLessThan(0.5);
  });
  it('ignores short taps of Shift and leaves fast level flight alone', () => {
    const calm = fly(600, () => ({ above: 60, climb: 0 })).out[599]!.tilt;
    const taps = fly(600, (i) => ({ above: 60, climb: i % 45 < 14 ? -4 : 0 })).out.map((o) => o.tilt);
    // What is left is the small bob the camera always had.
    expect(Math.max(...taps) - calm).toBeLessThan(0.03);
    const fast = fly(600, () => ({ above: 15, climb: 0, speed: 60, goal: 5 })).out.at(-1)!.tilt;
    expect(fast).toBeLessThan(0.2);
  });
});

describe('look-down key', () => {
  const here = { x: 10, y: 3, z: -40, vx: 0, vz: 0, above: 1.5 };
  it('swings up in about 0.2 s and back', () => {
    const o = createObstacles(withBuilding([]));
    const look = createLookDown(o);
    const shares = Array.from({ length: 26 }, (_, i) => look.update(here, i < 13, false, 1 / 60).share);
    expect(shares[12]).toBe(1);
    expect(shares[25]).toBe(0);
    for (let i = 1; i < 26; i++) expect(Math.abs(shares[i]! - shares[i - 1]!)).toBeLessThan(0.15);
  });
  it('comes down before a skywalk and never has it in between', () => {
    const o = createObstacles(withBuilding([{ ring: square, top: 150, bottom: 100 }]));
    const look = createLookDown(o);
    const seen: number[] = [];
    for (let z = -40; z < 60; z += 8 / 60) {
      o.gather(10, z);
      const { up, floor, share } = look.update({ ...here, z, vz: 8 }, true, false, 1 / 60);
      expect(o.blocked(10, here.y + up, z, 0.7)).toBe(false);
      if (z > 0 && z < 20) expect(here.y + up).toBeLessThan(10);
      if (share === 1) seen.push(floor ? FLOOR_EYE : up);
    }
    expect(seen[0]).toBeGreaterThan(14);
    expect(seen.at(-1)).toBeGreaterThan(14);
    expect(look.update(here, true, true, 1 / 60)).toMatchObject({ floor: true, up: FLOOR_EYE });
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
