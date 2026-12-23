import { describe, expect, it, vi } from 'vitest';
import { createFakeWorld } from '../contracts/fakeWorld.ts';
import type { Offer, Order } from '../contracts/index.ts';
import { createSim } from './index.ts';
import { ask, careerWith, goHome } from './testCalls.ts';
import { count, landscape, pilot, rect, town } from './testPilot.ts';
import { CRASH, SHOP } from './tuning.ts';

// Long flights on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

const world = createFakeWorld();
const flat = landscape(() => 0);
type Pilot = ReturnType<typeof pilot>;
const parked = (change: Parameters<typeof careerWith>[1] = {}, land = flat, seed = 1): Pilot => {
  const p = pilot(land, seed, careerWith(seed, change));
  p.fly(15, { lift: -1 });
  expect(p.last.shop).not.toBe(null);
  return p;
};
const offer = (p: Pilot, what: Order['do']): Offer => p.last.shop!.find((o) => o.order.do === what)!;
const worn = (fuel: number, damage: number) => ({ magpie: { fuel, damage } });

describe('the shop', () => {
  it('is open only while parked at base', () => {
    const p = pilot(flat);
    expect(p.last.shop).toBe(null);
    expect(ask(p, { do: 'refuel' })).toMatchObject({ ok: false, amount: 0 });
    p.fly(15, { lift: -1 });
    expect(p.last.shop).toHaveLength(4);
    for (const o of p.last.shop!) {
      expect(o.label.length).toBeLessThan(28);
      expect(o.label).toMatch(/^[ -~]+$/);
    }
    p.fly(3, { lift: 1 });
    expect(p.last.shop).toBe(null);
  });
  it('sells fuel and repairs at fair prices, once', () => {
    const p = parked({ money: 2000, hangar: worn(0.5, 30) });
    const fuel = offer(p, 'refuel'), repair = offer(p, 'repair');
    expect(fuel.price).toBeGreaterThan(150);
    expect(fuel.price).toBeLessThan(160);
    expect(repair).toMatchObject({ price: 300, state: 'open' });
    expect(ask(p, { do: 'refuel' })).toMatchObject({ ok: true });
    expect(p.heli.fuel).toBeGreaterThan(0.999);
    expect(ask(p, { do: 'repair' })).toMatchObject({ ok: true, amount: 300 });
    expect(p.heli.damage).toBe(0);
    expect(p.last.money).toBeLessThanOrEqual(2000 - 300 - fuel.price);
    const left = p.last.money;
    expect(ask(p, { do: 'refuel' })).toMatchObject({ ok: false, amount: 0 });
    expect(ask(p, { do: 'repair' })).toMatchObject({ ok: false, amount: 0 });
    expect(p.last.money).toBe(left);
  });
  it('never leaves a pilot without money on the ground: tank and repair are on the house', () => {
    const p = parked({ money: 0, hangar: worn(0, 80) });
    p.fly(20);
    expect(count(p.events, 'tow')).toBe(0);
    expect(p.fly(2, { lift: 1 }).grounded).toBe(true);
    expect(offer(p, 'refuel')).toMatchObject({ price: 0, state: 'open' });
    expect(ask(p, { do: 'repair' })).toMatchObject({ ok: true, amount: 0 });
    expect(p.heli.damage).toBe(0);
    expect(ask(p, { do: 'refuel' })).toMatchObject({ ok: true, amount: 0 });
    expect(p.fly(3, { lift: 1 }).grounded).toBe(false);
  });
  it('repairs all of it for a share of the money when that is short, and fills up with the rest', () => {
    const p = parked({ money: 100, hangar: worn(0.2, 50) });
    expect(offer(p, 'repair')).toMatchObject({ price: 40, state: 'open', label: 'Repair all damage' });
    expect(ask(p, { do: 'repair' }).amount).toBe(40);
    expect(p.heli.damage).toBe(0);
    expect(ask(p, { do: 'refuel' }).amount).toBe(60);
    expect(p.last.money).toBe(0);
    expect(p.heli.fuel).toBeGreaterThan(0.999);
  });
  it('sells the Chinook Arch: faster, more seats, and each helicopter keeps its own tank and damage', () => {
    const poor = parked({ money: 14999 });
    expect(offer(poor, 'buy')).toMatchObject({ price: 15000, state: 'short' });
    expect(ask(poor, { do: 'buy', model: 'chinook-arch' })).toMatchObject({ ok: false });
    expect(poor.last.money).toBe(14999);

    const p = parked({ money: 15100, hangar: worn(0.6, 20) });
    expect(ask(p, { do: 'buy', model: 'chinook-arch' })).toMatchObject({ ok: true, amount: 15000 });
    expect(p.heli).toMatchObject({ model: 'chinook-arch', fuel: expect.closeTo(1, 2) as number, damage: 0, grounded: true });
    expect(p.last.money).toBe(100);
    expect(ask(p, { do: 'buy', model: 'chinook-arch' }).ok).toBe(false);
    expect(ask(p, { do: 'fly', model: 'magpie' })).toMatchObject({ ok: true, amount: 0 });
    expect(p.heli).toMatchObject({ model: 'magpie', damage: 20 });
    expect(p.heli.fuel).toBeLessThan(0.6);
    ask(p, { do: 'fly', model: 'chinook-arch' });
    // Straight down with Shift held is as safe as in the Magpie.
    p.fly(5, { lift: 1 });
    expect(p.fly(20, { lift: -1 })).toMatchObject({ grounded: true, damage: 0 });
    p.fly(4, { lift: 1 });
    const h = p.fly(12, { pitch: 1 });
    expect(Math.hypot(h.vel.x, h.vel.z)).toBeGreaterThan(70);
  });
  it('shrugs off nonsense', () => {
    const p = parked({ money: 99999 });
    for (const order of [{ do: 'sell' }, { do: 'buy', model: 'zeppelin' }, { do: 'fly', model: 'chinook-arch' }, {}] as unknown as Order[]) expect(ask(p, order)).toMatchObject({ ok: false, amount: 0 });
    expect(p.last.money).toBe(99999);
  });
});

describe('bills', () => {
  const wall = town([[{ ring: rect(-50, -200, 50, -180), top: 100 }]]);
  const crash = (money: number) => { const p = pilot(wall, 1, careerWith(1, { money, reputation: 20 })); while (!p.heli.wrecked) p.fly(1 / 60, { pitch: 1 }); p.fly(4); return p; };
  it('a crash costs money, never more than half of it, and a little reputation', () => {
    for (const [money, cost] of [[0, 0], [700, 350], [5000, 1300]] as const) {
      const p = crash(money);
      expect(count(p.events, 'crash')).toBe(1);
      expect(p.last).toMatchObject({ money: money - cost, reputation: 18 });
      expect(p.events.filter((e) => e.t === 'bill').map((e) => 'amount' in e && e.amount)).toEqual(cost ? [cost] : []);
      expect(p.heli).toMatchObject({ damage: 0, wrecked: false });
    }
  });
  it('a repair is never dearer than a crash, nor is the worst repair with a full tank', () => {
    for (const money of [100, 700, 1500, 2600, 9000]) {
      const p = parked({ money, hangar: worn(1, 99) }), crashed = Math.min(CRASH.price, money * SHOP.mostBill);
      expect(offer(p, 'repair').price).toBeLessThan(crashed);
    }
    const p = parked({ money: 9000, hangar: worn(0, 99) });
    expect(offer(p, 'repair').price + offer(p, 'refuel').price).toBeLessThan(CRASH.price);
  });
  it('a tow costs more than a full tank', () => {
    const p = pilot(flat, 1, careerWith(1, { money: 2000, hangar: worn(0.05, 0) }));
    p.fly(10, { pitch: 1 });
    p.fly(120, { pitch: 0.2 });
    expect(count(p.events, 'tow')).toBe(1);
    expect(p.last.money).toBe(1600);
    expect(p.heli.fuel).toBeGreaterThan(0.85);
  });
});

describe('saving', () => {
  const futureOf = (save: string, seed: number) => {
    const p = pilot(world, seed, save);
    p.fly(60, { pitch: 0.4, turn: 0.2, lift: 0.1 });
    p.fly(20, { pitch: 1 });
    return JSON.stringify([p.last.heli, p.last.missions, p.last.wind, [...p.last.cars], [...p.last.people], p.events, p.save()]);
  };
  it('keeps the career, gives the same text right after loading, and always the same future', () => {
    const p = pilot(world, 5);
    p.fly(30, { pitch: 0.3, turn: 0.5 });
    p.fly(60);
    expect(goHome(p)).toBe(true);
    const save = p.save(), again = pilot(world, 99, save);
    expect(JSON.parse(save)).toMatchObject({ seed: 5, calls: 1, flying: 'magpie' });
    expect(createSim(world, 99, save).save()).toBe(save);
    // The helper has made one step already, in which a hovering helicopter burns a drop of fuel.
    expect(JSON.parse(again.save())).toMatchObject({ seed: 5, calls: 1, money: p.last.money, reputation: p.last.reputation });
    expect(futureOf(save, 1)).toBe(futureOf(save, 2));
    expect(futureOf(save, 1)).not.toBe(futureOf(careerWith(5, { calls: 2 }), 1));
  });
  it('starts a new career from a save it cannot read', () => {
    const fresh = futureOf('', 7);
    const good = JSON.parse(careerWith(1, { money: 50 })) as Record<string, unknown>;
    const bad = ['{}', 'null', '[]', '7', 'garbage', '{"version":1}', ...[
      { version: 0 }, { money: -1 }, { money: '5' }, { money: null }, { reputation: 101 }, { seed: 1.5 }, { calls: -1 }, { flying: 'zeppelin' }, { flying: 'chinook-arch' }, { flying: '__proto__' },
      { hangar: {} }, { hangar: null }, { hangar: { magpie: { fuel: 2, damage: 0 } } }, { hangar: { magpie: { fuel: 1, damage: 100 } } }, { hangar: { magpie: null } }, { hangar: { magpie: { fuel: 1, damage: 0 }, ufo: { fuel: 1, damage: 0 } } },
    ].map((change) => JSON.stringify({ ...good, ...change }))];
    for (const save of bad) {
      const p = pilot(world, 7, save);
      expect(JSON.parse(p.save()), save).toMatchObject({ seed: 7, money: 0, reputation: 0, calls: 0 });
    }
    expect(futureOf('{}', 7)).toBe(fresh);
  });
  it('saved in a wreck, it goes on with the helicopter that comes back', () => {
    const p = pilot(town([[{ ring: rect(-50, -200, 50, -180), top: 100 }]]), 1, careerWith(1, { money: 1000 }));
    while (!p.heli.wrecked) p.fly(1 / 60, { pitch: 1 });
    expect(JSON.parse(p.save())).toMatchObject({ money: 500, hangar: { magpie: { fuel: 1, damage: 0 } } });
  });
});
