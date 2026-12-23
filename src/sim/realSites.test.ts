import { expect, it } from 'vitest';
import { createRng, Surface, type Heli } from '../contracts/index.ts';
import { loadWorldFromDisk } from '../world/disk.ts';
import { contains, createDeckFinder, createPrismFinder, overlap } from './buildings.ts';
import { medevac } from './missions/medevac.ts';
import { roadsOf } from './roads.ts';
import { spotFor } from './testMedevac.ts';
import { CALLS, MEDEVAC } from './tuning.ts';

const world = await loadWorldFromDisk();
const parts = createPrismFinder(world), decks = createDeckFinder(world);
const findPrisms = (x: number, z: number, r: number) => [...parts(x, z, r), ...decks(x, z, r)];
const places = world.places.filter((p) => p.kind !== 'landmark');
const hospitals = world.places.filter((p) => p.kind === 'hospital');
const base = world.places.find((p) => p.kind === 'base')!;

it('patients all over the map are on dry, open, gentle ground with room to land beside them', () => {
  const rng = createRng(7);
  let tries = 0, calls = 0;
  const towns = new Set<string>();
  for (const from of places) for (let earlier = 0; earlier < 13; earlier++) {
    const heli = { pos: { ...from.pos }, fuel: 1 } as unknown as Heli;
    for (let i = 0; i < 400; i++) {
      tries++;
      const c = medevac.offer({ world, roads: roadsOf(world), rng, findPrisms, base, heli, earlier, reputation: Math.min(100, earlier * 9), seats: 2, burning: new Set() }, 1);
      if (!c) continue;
      calls++;
      towns.add(c.mission.place);
      const { bounds: { minX, maxX, minZ, maxZ } } = world;
      const patient = c.mission.target, spot = spotFor({ world }, c.mission);
      for (const p of [...c.people, spot]) {
        expect(p.x > minX + 50 && p.x < maxX - 50 && p.z > minZ + 50 && p.z < maxZ - 50).toBe(true);
        expect([Surface.water, Surface.rail]).not.toContain(world.surfaceAt(p.x, p.z));
        expect(findPrisms(p.x, p.z, 1).some((q) => contains(q, p.x, p.z))).toBe(false);
      }
      expect(findPrisms(spot.x, spot.z, 8).some((q) => overlap(q, spot.x, spot.z, 7.9))).toBe(false);
      expect(Math.hypot(spot.x - c.mission.target.x, spot.z - c.mission.target.z)).toBeLessThan(c.mission.radius);
      // However far it is, one full tank is enough, and the time is enough for a slow flight there and to the hospital.
      expect(c.lowFuel).toBe(false);
      const way = Math.hypot(from.pos.x - patient.x, from.pos.z - patient.z) + Math.min(...hospitals.map((h) => Math.hypot(h.pos.x - patient.x, h.pos.z - patient.z)));
      expect(c.mission.timeLimit).toBeGreaterThanOrEqual(Math.floor(MEDEVAC.overhead + way / CALLS.pace));
      break;
    }
  }
  // Every place on the map can get calls, without a long search.
  expect(calls).toBe(places.length * 13);
  expect(tries / calls).toBeLessThan(60);
  expect(towns.size).toBeGreaterThan(25);
}, 30_000);
