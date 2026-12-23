import { expect, it, vi } from 'vitest';
import { createFakeWorld } from '../contracts/fakeWorld.ts';
import { Person, PERSON_STRIDE, Surface } from '../contracts/index.ts';
import { RESCUE_LINES } from './missions/radio.ts';
import { over, pilotWith } from './testCalls.ts';
import { lines } from './testMedevac.ts';
import { count, flyTo, type pilot } from './testPilot.ts';
import { callOf, doRescue, raftOf, toRaft } from './testRescue.ts';

vi.setConfig({ testTimeout: 30_000 });
const world = createFakeWorld();
type Pilot = ReturnType<typeof pilot>;
const states = (p: Pilot) => Array.from({ length: p.last.people.length / PERSON_STRIDE }, (_, i) => p.last.people[i * PERSON_STRIDE + 3]!).filter((s) => !Number.isNaN(s));
/** Over the raft with Shift held until so many are aboard. */
const lift = (p: Pilot, id: number, people: number) => {
  expect(toRaft(p, id)).toBe(true);
  for (let i = 0; i < 60 * 60 && p.heli.passengers < people && callOf(p, id)?.status === 'active'; i++) p.fly(1 / 60, { lift: -1 });
  expect(p.heli.passengers).toBe(people);
};
/** Everybody who was in the water ends up standing on dry land. */
const allAshore = (p: Pilot) => {
  p.fly(60);
  const { people } = p.last;
  for (let i = 0; i < people.length; i += PERSON_STRIDE) if (people[i + 3] === Person.stand || people[i + 3] === Person.cheer) expect(world.surfaceAt(people[i]!, people[i + 2]!)).not.toBe(Surface.water);
  expect(states(p)).not.toContain(Person.sit);
};

it('is won from a hover that holds itself, one person after the other, and pays', () => {
  const { p, m } = pilotWith(world, 'rescue', { reputation: 60 }, 5);
  expect(m).toMatchObject({ stage: 'reach', type: 'rescue' });
  expect(raftOf(p, m.id)).toBeDefined();
  expect(states(p)).toContain(Person.sit);
  let climbing = 0, most = 0;
  const fly = p.fly;
  p.fly = (seconds, controls, watch) => fly(seconds, controls, (h) => { climbing += states(p).includes(Person.climb) ? 1 : 0; most = Math.max(most, h.passengers); watch?.(h); });
  const before = p.last.money;
  expect(doRescue(p, m)).toBe(true);
  expect(callOf(p, m.id)).toMatchObject({ status: 'won' });
  expect(p.last.money).toBeGreaterThan(before + 600);
  expect(climbing).toBeGreaterThan(60);
  expect(most).toBeLessThanOrEqual(2);
  expect(p.heli).toMatchObject({ passengers: 0, damage: 0 });
  expect(count(p.events, 'board')).toBe(count(p.events, 'unboard'));
  let cheering = false;
  p.fly(8, {}, () => { cheering ||= states(p).includes(Person.cheer); });
  expect(cheering).toBe(true);
});

it('hands off above the raft, the helicopter drifts along with it and stays dry', () => {
  const { p, m } = pilotWith(world, 'rescue', { reputation: 0 }, 5);
  expect(toRaft(p, m.id)).toBe(true);
  p.fly(5, { lift: -1 });
  p.fly(4, {}, (h) => {
    const raft = raftOf(p, m.id);
    if (callOf(p, m.id)!.stage === 'deliver' || !raft) return;
    expect(Math.hypot(raft.pos.x - h.pos.x, raft.pos.z - h.pos.z)).toBeLessThan(9);
    expect(h.ladder).toBe(true);
  });
  expect(count(p.events, 'splash')).toBe(0);
});

it('is lost when nobody comes: they swim ashore, wet, and nobody is left on the raft', () => {
  const { p, m } = pilotWith(world, 'rescue');
  const { reputation, money } = p.last;
  for (let i = 0; i < 400 && callOf(p, m.id)?.status === 'active'; i++) p.fly(1);
  expect(callOf(p, m.id)).toMatchObject({ status: 'lost', timeLeft: 0 });
  expect(p.last.reputation).toBeLessThan(reputation);
  expect(p.last.money).toBe(money);
  allAshore(p);
});

it('low, fast passes tip the raft over', () => {
  const { p, m } = pilotWith(world, 'rescue');
  for (let pass = 0; pass < 12 && callOf(p, m.id)?.status === 'active' && !p.heli.wrecked; pass++) {
    const { pos } = raftOf(p, m.id)!, side = pass % 2 ? 1 : -1;
    over(p, { x: pos.x + 170 * side, z: pos.z }, pos.y + 9);
    for (let i = 0; i < 12 * 60 && callOf(p, m.id)?.status === 'active'; i++) {
      const now = raftOf(p, m.id)!.pos;
      if ((p.heli.pos.x - now.x) * side < -120) break;
      flyTo(p, { x: now.x - 250 * side, z: now.z, y: now.y + 8 }, 1 / 60);
    }
  }
  expect(p.events.find((e) => e.t === 'missionEnd' && e.mission === m.id)).toMatchObject({ text: expect.stringMatching(/tipped/) as string });
  expect(count(p.events, 'overboard')).toBe(1);
  expect(count(p.events, 'splash')).toBe(0);
  allAshore(p);
});

it('leaving with somebody on the ladder drops them back on the raft, and they can try again', () => {
  const { p, m } = pilotWith(world, 'rescue');
  expect(toRaft(p, m.id)).toBe(true);
  for (let i = 0; i < 30 * 60 && !states(p).includes(Person.climb); i++) p.fly(1 / 60, { lift: -1 });
  expect(states(p)).toContain(Person.climb);
  p.fly(4, { pitch: 1, lift: 0.5 });
  expect(p.heli.passengers).toBe(0);
  expect(states(p)).not.toContain(Person.climb);
  // That splash is a person, not the helicopter.
  expect(count(p.events, 'overboard')).toBe(1);
  expect(count(p.events, 'splash')).toBe(0);
  expect(callOf(p, m.id)).toMatchObject({ status: 'active' });
  expect(doRescue(p, m)).toBe(true);
  expect(callOf(p, m.id)!.status).toBe('won');
});

it('a crash with people aboard loses the call, and nobody stays in the wreck', () => {
  const { p, m } = pilotWith(world, 'rescue');
  lift(p, m.id, 1);
  p.fly(3, { lift: 1 });
  for (let i = 0; i < 60 * 60 && !p.heli.wrecked; i++) p.fly(1 / 60, { pitch: 1, lift: -1 });
  expect(p.heli.wrecked).toBe(true);
  expect(callOf(p, m.id)!.status).toBe('lost');
  expect(p.heli.passengers).toBe(0);
  p.fly(10);
  expect(p.heli.wrecked).toBe(false);
});

it('climbing away with one aboard and one still waiting asks for the ladder again, without flicker or chatter', () => {
  const { p, m } = pilotWith(world, 'rescue', { reputation: 60 }, 5);
  expect(raftOf(p, m.id)).toBeDefined();
  lift(p, m.id, 1);
  expect(callOf(p, m.id)!.stage).toBe('board');
  const stages: string[] = [], { length } = lines(p, 'update');
  for (let i = 0; i < 20 * 60; i++) {
    // Straight up at once, then a wait far above the raft.
    const { pos } = raftOf(p, m.id)!;
    if (i < 5 * 60) p.fly(1 / 60, { lift: 1 });
    else if (flyTo(p, { ...pos, y: pos.y + 35 }, 1 / 60)) p.fly(1 / 60);
    const { stage } = callOf(p, m.id)!;
    if (stage !== stages.at(-1)) stages.push(stage);
  }
  expect(stages).toEqual(['board', 'reach']);
  expect(lines(p, 'update').length - length).toBeLessThanOrEqual(3);
  expect(doRescue(p, m)).toBe(true);
  expect(callOf(p, m.id)!.status).toBe('won');
});

it('the radio calls it too high only for somebody who waits up there, not on the way down', () => {
  const said = (p: Pilot) => lines(p, 'update').filter((t) => t === RESCUE_LINES.high).length;
  const down = pilotWith(world, 'rescue');
  expect(toRaft(down.p, down.m.id, 30)).toBe(true);
  for (let i = 0; i < 20 * 60 && callOf(down.p, down.m.id)!.stage === 'reach'; i++) down.p.fly(1 / 60, { lift: -0.5 });
  expect(said(down.p)).toBe(0);
  const waits = pilotWith(world, 'rescue');
  expect(toRaft(waits.p, waits.m.id, 16)).toBe(true);
  waits.p.fly(8);
  expect(said(waits.p)).toBe(1);
});
