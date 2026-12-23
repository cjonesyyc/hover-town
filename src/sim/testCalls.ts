import type { Input, Mission, Order, World } from '../contracts/index.ts';
import { NEW_KINDS, newCareer, saveCareer, type Career } from './career.ts';
import { createDeckFinder, createPrismFinder } from './buildings.ts';
import { canDip } from './missions/fire.ts';
import { hop, spotFor } from './testMedevac.ts';
import { flyTo, pilot } from './testPilot.ts';
import { doPursuit } from './testPursuit.ts';
import { doRescue } from './testRescue.ts';

type Pilot = ReturnType<typeof pilot>;
export const active = (p: Pilot): Mission | undefined => p.last.missions.find((m) => m.status === 'active');
export const careerWith = (seed: number, change: Partial<Career>): string => saveCareer({ ...newCareer(seed), news: NEW_KINDS.length, met: [...NEW_KINDS], ...change }, false);

const foundAt = new Map<string, number>();
/** A pilot with some experience whose first call is of the wanted kind, a few seconds after it came in. */
export const pilotWith = (world: World, type: Mission['type'], change: Partial<Career> = {}, seed = 1): { p: Pilot; m: Mission } => {
  // A new kind that was never met is the next call.
  if (type === 'rescue' || type === 'pursuit') change = { met: NEW_KINDS.filter((k) => k !== type), ...change };
  const key = JSON.stringify([type, change, seed, world.bounds]);
  for (let calls = foundAt.get(key) ?? (type === 'rescue' || type === 'pursuit' ? 5 : 1); calls < 60; calls++) {
    const p = pilot(world, seed, careerWith(seed, { reputation: 10, ...change, calls }));
    for (let i = 0; i < 40 * 60 && !active(p); i++) p.fly(1 / 60);
    const m = active(p);
    if (m?.type === type) { foundAt.set(key, calls); return { p, m }; }
  }
  throw new Error(`no ${type}`);
};

export const highest = (world: World, a: { x: number; z: number }, b: { x: number; z: number }): number => {
  let top = 0;
  const steps = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 60) + 1;
  for (let i = 0; i <= steps; i++) {
    const x = a.x + ((b.x - a.x) * i) / steps, z = a.z + ((b.z - a.z) * i) / steps;
    top = Math.max(top, world.heightAt(x, z));
    for (const { b: q } of world.buildingsNear(x, z, 45)) for (const part of q.parts) top = Math.max(top, part.top / 10);
  }
  return top;
};
/** Up, straight across above everything in between, and down to a height. */
export const over = (p: Pilot, to: { x: number; z: number }, y: number, speed = 45): boolean => {
  const { x, z } = p.heli.pos, cruise = Math.max(highest(p.world, p.heli.pos, to) + 12, y);
  return flyTo(p, { x, z, y: cruise }) && flyTo(p, { ...to, y: cruise, speed }) && flyTo(p, { ...to, y });
};
/** The nearest place to a point where the bucket can be filled. */
export const waterNear = (world: World, at: { x: number; z: number }): { x: number; z: number } => {
  const parts = createPrismFinder(world), decks = createDeckFinder(world);
  const finder = { world, findPrisms: (x: number, z: number, r: number) => [...parts(x, z, r), ...decks(x, z, r)] };
  for (let r = 20; r < 3000; r += 10) for (let i = 0; i < 48; i++) {
    const x = at.x + Math.cos((i * Math.PI) / 24) * r, z = at.z + Math.sin((i * Math.PI) / 24) * r;
    if (canDip(finder, x, z)) return { x, z };
  }
  throw new Error('no water');
};
const isOver = (p: Pilot, id: number) => p.last.missions.find((m) => m.id === id)?.status !== 'active';

/** From wherever it is: holds Shift until the bucket is full and some seconds longer. The lowest skid clearance on the way. */
export const holdShift = (p: Pilot, seconds = 5): number => {
  let lowest = Infinity;
  const watch = () => { lowest = Math.min(lowest, p.clearance); };
  for (let i = 0; i < 40 * 60 && p.heli.water < 1 && !p.heli.wrecked; i++) p.fly(1 / 60, { lift: -1 }, watch);
  p.fly(seconds, { lift: -1 }, watch);
  return lowest;
};

/** Dips by just holding Shift, and drops, until the fire is out or lost. Returns the drops made, or −1 when a flight failed. */
export const fightFire = (p: Pilot, { id }: Mission, speed = 45): number => {
  for (let drops = 0; drops < 20; drops++) {
    if (isOver(p, id)) return drops;
    const { target } = p.last.missions.find((m) => m.id === id)!;
    const water = waterNear(p.world, target), level = p.world.heightAt(water.x, water.z);
    if (!over(p, water, level + 25, speed)) return -1;
    holdShift(p, 1);
    if (p.heli.wrecked) return -1;
    if (!over(p, target, target.y + 14, speed)) return -1;
    for (let i = 0; i < 600 && p.heli.water > 0; i++) p.fly(1 / 60, { tool: true });
    p.fly(2);
  }
  return -1;
};
export const clearJam = (p: Pilot, { id, target }: Mission, speed = 45): boolean => {
  if (!over(p, target, target.y + 18, speed)) return isOver(p, id);
  for (let i = 0; i < 90 * 60 && !isOver(p, id); i++) p.fly(1 / 60, { megaphone: true });
  return isOver(p, id);
};
export const doMedevac = (p: Pilot, m: Mission, speed = 45): boolean => {
  const hospital = p.world.places.find((q) => q.kind === 'hospital')!.pos;
  const height = (to: { x: number; z: number }) => Math.max(20, highest(p.world, p.heli.pos, to) + 12 - Math.max(p.world.heightAt(p.heli.pos.x, p.heli.pos.z), p.world.heightAt(to.x, to.z)));
  /** Waits for a stage of this very call, as others may run beside it. */
  const wait = (there: () => boolean) => { for (let i = 0; i < 1800 && !there(); i++) p.fly(1 / 60); return there(); };
  const spot = spotFor(p, m);
  return hop(p, spot, height(spot), speed) && wait(() => p.last.missions.find((q) => q.id === m.id)?.stage === 'deliver')
    && hop(p, hospital, height(hospital), speed) && wait(() => isOver(p, m.id));
};
export const goHome = (p: Pilot): boolean => {
  const base = p.world.places.find((q) => q.kind === 'base')!.pos;
  return over(p, base, base.y + 14) && flyTo(p, { ...base, land: true }) && p.last.shop !== null;
};
export const ask = (p: Pilot, order: Order, also: Partial<Input> = {}) => { p.fly(1 / 60, { ...also, order }); return p.last.events.find((e) => e.t === 'order')!; };

/** Plays like a sensible beginner: one call after the other, and home for fuel and repairs in between. Returns a log. */
export const playCareer = (p: Pilot, seconds: number, speed = 45): string[] => {
  const log: string[] = [], until = p.last.tick + seconds * 60;
  const note = (text: string) => log.push(`${Math.round(p.last.tick / 60)} s, $${p.last.money}, reputation ${p.last.reputation}: ${text}`);
  const shop = () => {
    if (!goHome(p)) return note('did not get home');
    for (const offer of p.last.shop!) if (offer.state === 'open' && offer.order.do !== 'fly') note(`${offer.label}: ${ask(p, offer.order).text}`);
  };
  while (p.last.tick < until) {
    const m = active(p);
    if (p.heli.fuel < 0.4 || p.heli.damage > 40) shop();
    else if (!m) p.fly(0.5);
    else {
      const ok = m.type === 'medevac' ? doMedevac(p, m, speed) : m.type === 'fire' ? fightFire(p, m, speed) >= 0
        : m.type === 'rescue' ? doRescue(p, m, speed) : m.type === 'pursuit' ? doPursuit(p, m) : clearJam(p, m, speed);
      note(`${m.type} ${m.place}: ${p.last.missions.find((x) => x.id === m.id)?.status ?? 'gone'}${ok ? '' : ' (flight failed)'}, fuel ${p.heli.fuel.toFixed(2)}`);
    }
  }
  return log;
};
