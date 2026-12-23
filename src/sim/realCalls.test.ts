import { expect, it } from 'vitest';
import { createRng, Surface, type Heli } from '../contracts/index.ts';
import { loadWorldFromDisk } from '../world/disk.ts';
import { createDeckFinder, createPrismFinder, overlap } from './buildings.ts';
import { fire } from './missions/fire.ts';
import { jam } from './missions/jam.ts';
import { roadsOf } from './roads.ts';
import { waterNear } from './testCalls.ts';

const world = await loadWorldFromDisk();
const parts = createPrismFinder(world), decks = createDeckFinder(world);
const findPrisms = (x: number, z: number, r: number) => [...parts(x, z, r), ...decks(x, z, r)];
const places = world.places.filter((p) => p.kind !== 'landmark');
const base = world.places.find((p) => p.kind === 'base')!;
const { minX, maxX, minZ, maxZ } = world.bounds;
const search = (kind: typeof fire, seed: number) => {
  const rng = createRng(seed), found: NonNullable<ReturnType<typeof fire.offer>>[] = [];
  let tries = 0;
  for (const from of places) for (const reputation of [0, 30, 60, 100]) {
    const heli = { pos: { ...from.pos }, fuel: 1 } as unknown as Heli;
    for (let i = 0; i < 3000; i++) {
      tries++;
      const c = kind.offer({ world, roads: roadsOf(world), rng, findPrisms, base, heli, earlier: 1, reputation, seats: 2, burning: new Set() }, 1);
      if (c) { found.push(c); break; }
    }
  }
  return { found, tries };
};

it('fires are on roofs a helicopter can hover over, with water it can reach', () => {
  const { found, tries } = search(fire, 3);
  // A few corners of the map are too far from a river for a new pilot.
  expect(found.length).toBeGreaterThan(places.length * 4 * 0.75);
  expect(tries / found.length).toBeLessThan(2000);
  for (const { mission: { target: t, timeLimit } } of found) {
    expect(t.x > minX + 50 && t.x < maxX - 50 && t.z > minZ + 50 && t.z < maxZ - 50).toBe(true);
    expect(t.y).toBeGreaterThan(world.heightAt(t.x, t.z) + 1);
    // From 5 m over the roof up there is nothing within 5 m.
    expect(findPrisms(t.x, t.z, 5).filter((p) => p.top > t.y + 5 && overlap(p, t.x, t.z, 5))).toEqual([]);
    const water = waterNear(world, t);
    expect(world.surfaceAt(water.x, water.z)).toBe(Surface.water);
    expect(Math.hypot(water.x - t.x, water.z - t.z)).toBeLessThan(720);
    expect(timeLimit).toBeGreaterThan(100);
    expect(timeLimit).toBeLessThanOrEqual(600);
  }
}, 40_000);

it('jams are on open roads with open sky, dry and in bounds', () => {
  const { found, tries } = search(jam, 4);
  expect(found.length).toBe(places.length * 4);
  expect(tries / found.length).toBeLessThan(100);
  for (const { mission: { target: t }, people } of found) {
    expect(t.x > minX + 50 && t.x < maxX - 50 && t.z > minZ + 50 && t.z < maxZ - 50).toBe(true);
    expect(world.surfaceAt(t.x, t.z)).not.toBe(Surface.water);
    expect(findPrisms(t.x, t.z, 4).filter((p) => p.top > t.y + 1 && overlap(p, t.x, t.z, 4))).toEqual([]);
    for (const p of people) expect(findPrisms(p.x, p.z, 1).some((q) => overlap(q, p.x, p.z, 0.5))).toBe(false);
  }
}, 40_000);
