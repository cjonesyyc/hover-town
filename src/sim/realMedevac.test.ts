import { expect, it } from 'vitest';
import { loadWorldFromDisk } from '../world/disk.ts';
import { createRng, type Heli } from '../contracts/index.ts';
import { createPrismFinder } from './buildings.ts';
import type { Call } from './missions/call.ts';
import { medevac } from './missions/medevac.ts';
import { roadsOf } from './roads.ts';
import { GROUND } from './tuning.ts';
import { call, hop, spotFor, until, waitForCall } from './testMedevac.ts';
import { pilot } from './testPilot.ts';

const world = await loadWorldFromDisk();
const hospital = world.places.find((p) => p.kind === 'hospital')!;

it('a relaxed pilot wins a medevac on the real map with time to spare', () => {
  const p = pilot(world, 1);
  const m = waitForCall(p);
  expect(hop(p, spotFor(p, m), 250, 45)).toBe(true);
  expect(until(p, 'deliver')).toBe(true);
  expect(hop(p, hospital.pos, 250, 45)).toBe(true);
  expect(until(p, 'over')).toBe(true);
  expect(call(p)!.status).toBe('won');
  expect(call(p)!.timeLeft / m.timeLimit).toBeGreaterThan(0.1);
  expect(p.last.money).toBe(call(p)!.reward);
  expect(p.heli).toMatchObject({ damage: 0, passengers: 0 });
}, 40_000);

it('the pad is on the roof, and the patient gets out and stays up there, also from its edge', () => {
  expect(hospital.pos.y - world.heightAt(hospital.pos.x, hospital.pos.z)).toBeGreaterThan(40);
  const near = createPrismFinder(world), prisms = (x: number, z: number, r: number) => near(x, z, r);
  for (const off of [0, 8]) for (const turned of [0, 1, 2, 3, 4, 5]) {
    const x = hospital.pos.x + Math.cos(turned) * off, z = hospital.pos.z + Math.sin(turned) * off, y = hospital.pos.y;
    const rng = createRng(3), base = world.places.find((p) => p.kind === 'base')!;
    const flying = { pos: { ...base.pos, y: base.pos.y + 60 }, vel: { x: 0, y: 0, z: 0 }, heading: turned, damage: 0, fuel: 1, grounded: false, wrecked: false } as unknown as Heli;
    let c: Call | null = null;
    for (let i = 0; i < 5000 && !c; i++) c = medevac.offer({ world, roads: roadsOf(world), rng, findPrisms: prisms, base, heli: flying, earlier: 0, reputation: 0, seats: 2, burning: new Set() }, 1);
    const at = c!.mission.target;
    const step = (pos: { x: number; y: number; z: number }) => c!.step({ street: { cars: [], later: (car) => car }, people: [], heli: { ...flying, grounded: true, pos }, events: [], harm: 0, seats: 2, water: [], board: () => {}, say: () => {}, emit: () => {} });
    const spot = spotFor({ world }, c!.mission);
    for (let i = 0; i < 1800 && c!.mission.stage !== 'deliver'; i++) step({ x: spot.x, y: at.y + GROUND.skids, z: spot.z });
    expect(c!.mission).toMatchObject({ stage: 'deliver', target: hospital.pos });
    let end: ReturnType<typeof step> = null;
    for (let i = 0; i < 1800 && !end; i++) end = step({ x, y: y + GROUND.skids, z });
    expect(end?.result).toBe('won');
    const patient = c!.people.at(-1)!;
    for (let i = 0; i < 900; i++) { c!.after!({ heli: flying, street: { cars: [], later: (car) => car }, people: [] }); expect(patient.y).toBeCloseTo(y, 1); }
    expect(Math.hypot(patient.x - x, patient.z - z)).toBeGreaterThan(6);
  }
});
