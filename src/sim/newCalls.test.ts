import { expect, it, vi } from 'vitest';
import { createFakeWorld } from '../contracts/fakeWorld.ts';
import { loadCareer, saveCareer } from './career.ts';
import { createSim } from './index.ts';
import { NEW_KIND_LINES } from './missions/radio.ts';
import { active, careerWith, doMedevac, fightFire, clearJam, pilotWith } from './testCalls.ts';
import { lines } from './testMedevac.ts';
import { pilot } from './testPilot.ts';
import { doPursuit } from './testPursuit.ts';
import { doRescue } from './testRescue.ts';

vi.setConfig({ testTimeout: 30_000 });
const world = createFakeWorld();
/** What M4 wrote. */
const old = (reputation: number, calls: number) => JSON.stringify({ version: 1, seed: 3, money: 4200, reputation, calls, flying: 'magpie', hangar: { magpie: { fuel: 0.8, damage: 5 } } });
/** The kinds of the next calls when nobody ever answers. */
const kinds = (save: string | undefined, seed: number, count: number) => {
  const p = pilot(world, seed, save), seen = new Map<number, string>();
  for (let i = 0; i < 40 * 60 && seen.size < count; i++) { p.fly(1); for (const m of p.last.missions) seen.set(m.id, m.type); }
  return [...seen.values()];
};

it('a new career begins with a patient, has a river rescue by its third call and a chase by its fifth', () => {
  for (const seed of [1, 2, 3]) {
    expect(kinds(undefined, seed, 1)).toEqual(['medevac']);
    // With no reputation at all.
    expect(kinds(careerWith(seed, { reputation: 0, calls: 2, met: [] }), seed, 1)).toEqual(['rescue']);
    expect(kinds(careerWith(seed, { reputation: 0, calls: 4, met: ['rescue'] }), seed, 1)).toEqual(['pursuit']);
  }
});

it('a career saved before these calls existed loads as it was, and meets both within its next two calls', () => {
  for (const [reputation, calls] of [[8, 3], [100, 50]] as const) {
    const save = old(reputation, calls);
    expect(saveCareer(loadCareer(9, save), false)).toBe(save);
    if (calls > 4) expect(kinds(save, 3, 2).sort()).toEqual(['pursuit', 'rescue']);
  }
});

it('every kind keeps coming round, also when the game is reloaded after each call', () => {
  for (const seed of [1, 2, 3, 4]) {
    let save = careerWith(seed, { reputation: 20, calls: 6 });
    const came: string[] = [];
    for (let i = 0; i < 18; i++) { const p = pilot(world, seed, save); for (let t = 0; t < 60 && !active(p); t++) p.fly(1); came.push(active(p)!.type); save = p.save(); }
    for (const kind of ['medevac', 'fire', 'jam', 'rescue', 'pursuit']) {
      const at = [-1, ...came.flatMap((k, i) => (k === kind ? [i] : [])), came.length], gap = Math.max(...at.slice(1).map((v, i) => v - at[i]! - 1));
      expect(gap, `${kind} in ${came.join(' ')}`).toBeLessThanOrEqual(8);
    }
  }
});

it('somebody whose save says nothing about it gets a patient next', () => {
  const save = JSON.stringify({ ...JSON.parse(old(40, 20)) as object, news: 2, met: ['rescue', 'pursuit'] });
  for (const seed of [1, 2, 3]) expect(kinds(save, seed, 1)).toEqual(['medevac']);
});

it('the radio announces the new kinds, once, and not after they were met', () => {
  const told = (p: ReturnType<typeof pilot>) => lines(p, 'update').filter((t) => (NEW_KIND_LINES as readonly string[]).includes(t));
  const p = pilot(world, 1, careerWith(1, { reputation: 7, calls: 1, heard: 1, news: 0, met: [] }));
  p.fly(18);
  expect(told(p)).toEqual([NEW_KIND_LINES[0]]);
  const again = pilot(world, 1, p.save());
  again.fly(18);
  expect(told(again)).toEqual([]);
  const met = pilot(world, 1, careerWith(1, { reputation: 7, calls: 1, heard: 1, news: 0, met: ['rescue'] }));
  met.fly(18);
  expect(told(met)).toEqual([]);
});

it('nonsense in the new part of a save does no harm', () => {
  for (const extra of [{ news: -3, met: 'rescue' }, { news: 1e9, met: ['rescue', 'rescue', 'bank robbery', 7] }, { news: null, met: null }, { recent: 'jam' }, { recent: ['jam', 'tea'] }]) {
    const p = pilot(world, 1, JSON.stringify({ ...JSON.parse(old(30, 9)) as object, ...extra }));
    p.fly(5);
    expect(createSim(world, 5, p.save()).save()).toBe(p.save());
  }
});

it('the same seed, save and inputs give the same rescue and the same chase', () => {
  for (const kind of ['rescue', 'pursuit'] as const) {
    const run = () => {
      const { p, m } = pilotWith(world, kind, { reputation: 50 }, 2);
      if (kind === 'rescue') doRescue(p, m); else doPursuit(p, m);
      return JSON.stringify([p.last.tick, p.last.heli, p.last.rafts, p.last.chasers, [...p.last.cars], [...p.last.people], p.last.missions, p.save()]);
    };
    expect(run()).toBe(run());
  }
});

it('saved in the middle of a rescue or a chase, a career goes on with a fresh call', () => {
  for (const kind of ['rescue', 'pursuit'] as const) {
    const { p } = pilotWith(world, kind);
    p.fly(10);
    const q = pilot(world, 1, p.save());
    q.fly(1);
    expect(q.last).toMatchObject({ rafts: [], chasers: [], money: p.last.money, reputation: p.last.reputation });
    for (let i = 0; i < 60 && !active(q); i++) q.fly(1);
    const m = active(q)!;
    expect(m.type === 'medevac' ? doMedevac(q, m) : m.type === 'fire' ? fightFire(q, m) >= 0 : m.type === 'rescue' ? doRescue(q, m) : m.type === 'pursuit' ? doPursuit(q, m) : clearJam(q, m)).toBe(true);
  }
});
