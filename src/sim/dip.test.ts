import { expect, it, vi } from 'vitest';
import { createFakeWorld } from '../contracts/fakeWorld.ts';
import { loadWorldFromDisk } from '../world/disk.ts';
import { createDeckFinder, createPrismFinder } from './buildings.ts';
import { canDip } from './missions/fire.ts';
import { careerWith, fightFire, holdShift, pilotWith } from './testCalls.ts';
import { count, pilot, startingAt } from './testPilot.ts';
import type { World } from '../contracts/index.ts';

vi.setConfig({ testTimeout: 40_000 });
const real = await loadWorldFromDisk(), fake = createFakeWorld();
const MODELS = ['magpie', 'chinook-arch'] as const;
const career = (flying: (typeof MODELS)[number], fuel = 1) => careerWith(1, { flying, hangar: { magpie: { fuel, damage: 0 }, 'chinook-arch': { fuel, damage: 0 } } });
/** Over the water with the bucket out: opening it is enough for that, as during a fire. */
const above = (world: World, at: { x: number; z: number }, model: (typeof MODELS)[number] = 'magpie', heading?: number) => pilot(startingAt(world, at.x, at.z, heading), 1, career(model));
const dipOpen = { lift: -1, tool: true };

it.each(MODELS)('holding Shift over the river fills the bucket and stays dry, in the %s', (model) => {
  for (const height of [12, 25, 60, 150]) for (const speed of [0, 8, 18]) {
    const p = above(fake, { x: -100 - speed * 3, z: 122 }, model, Math.PI / 2);
    p.fly(20, { lift: height > 30 ? 1 : 0 }, () => {});
    for (let i = 0; i < 6000 && Math.abs(p.clearance - height) > 1; i++) p.fly(1 / 60, { lift: Math.sign(height - p.clearance) });
    const side = speed / 60;
    // Still moving when it starts down.
    p.fly(speed ? 1.5 : 0, { pitch: side });
    let hardest = 0, before = p.heli.vel.y;
    const feel = (h: { vel: { y: number } }) => { hardest = Math.max(hardest, (h.vel.y - before) * 60); before = h.vel.y; };
    while (p.heli.water === 0 && !p.heli.wrecked && p.clearance > 3.6) p.fly(1 / 60, dipOpen, feel);
    p.fly(6, { lift: -1 }, feel);
    const lowest = holdShift(p, 8);
    expect(count(p.events, 'crash') + count(p.events, 'splash'), `${height} m, ${speed} m/s`).toBe(0);
    expect(lowest).toBeGreaterThan(2);
    expect(p.clearance).toBeGreaterThan(3);
    expect(p.clearance).toBeLessThan(4);
    expect(p.heli).toMatchObject({ water: 1, damage: 0 });
    // m/s²: softer than letting go of Shift, which brakes with up to 12.
    expect(hardest).toBeLessThan(9);
  }
});

it('works in every kind of place on the real rivers, next to banks and bridges too', () => {
  const parts = createPrismFinder(real), decks = createDeckFinder(real);
  const finder = { world: real, findPrisms: (x: number, z: number, r: number) => [...parts(x, z, r), ...decks(x, z, r)] };
  const narrow: { x: number; z: number }[] = [], bridge: { x: number; z: number }[] = [], open: { x: number; z: number }[] = [];
  for (let x = -5400; x < 3400; x += 30) for (let z = -2900; z < 2900; z += 30) {
    if (real.surfaceAt(x, z) !== 1 || finder.findPrisms(x, z, 5).length) continue;
    if (decks(x, z, 12).length) bridge.push({ x, z });
    else if (canDip(finder, x, z)) open.push({ x, z });
    else narrow.push({ x, z });
  }
  const some = <T>(list: T[], n: number) => Array.from({ length: Math.min(n, list.length) }, (_, i) => list[Math.floor((i * list.length) / n)]!);
  expect(Math.min(narrow.length, bridge.length, open.length)).toBeGreaterThan(5);
  for (const at of [...some(narrow, 14), ...some(bridge, 10), ...some(open, 10)]) for (const model of MODELS) {
    const p = above(real, at, model);
    while (p.heli.water === 0 && !p.heli.wrecked && p.clearance > 3.6) p.fly(1 / 60, dipOpen);
    holdShift(p, 6);
    expect(p.heli, `${at.x},${at.z}`).toMatchObject({ water: 1, damage: 0, wrecked: false });
    expect(count(p.events, 'crash')).toBe(0);
  }
});

it('does not save anybody else: bucket away, empty tank, a fast pass, or dry land', () => {
  const river = { x: 0, z: 150 };
  const away = above(fake, river);
  away.fly(12, { lift: -1 });
  expect(count(away.events, 'splash')).toBe(1);

  const dry = pilot(startingAt(fake, river.x, river.z), 1, career('magpie', 0));
  dry.fly(20, dipOpen);
  expect(count(dry.events, 'splash')).toBe(1);

  const fast = above(real, { x: -4300, z: -1330 }, 'magpie', Math.PI / 2);
  fast.fly(4, { pitch: 1 });
  for (let i = 0; i < 1200 && !fast.heli.wrecked && !fast.heli.grounded; i++) fast.fly(1 / 60, { pitch: 1, ...dipOpen });
  expect(count(fast.events, 'crash')).toBe(1);

  const land = above(fake, { x: -250, z: 350 });
  land.fly(15, dipOpen);
  expect(land.heli).toMatchObject({ grounded: true, damage: 0 });
});

it('a pilot who holds Shift puts out a fire in the Chinook Arch', () => {
  const { p, m } = pilotWith(real, 'fire', { flying: 'chinook-arch', hangar: { magpie: { fuel: 1, damage: 0 }, 'chinook-arch': { fuel: 1, damage: 0 } } });
  expect(fightFire(p, m)).toBeGreaterThan(0);
  expect(p.last.missions.find((q) => q.id === m.id)!.status).toBe('won');
  expect(p.heli).toMatchObject({ model: 'chinook-arch', damage: 0 });
});
