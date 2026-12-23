import { expect, it } from 'vitest';
import type { Offer } from '../contracts/index.ts';
import { createFakeWorld } from '../contracts/fakeWorld.ts';
import { createChange, createRiver } from './river.ts';
import { priceInWords } from './shop.ts';

it('says what a line costs and why it cannot be had', () => {
  const offer = (o: Offer['order'], price: number, state: Offer['state']): Offer => ({ order: o, label: 'X', price, state });
  const refuel = { do: 'refuel' } as const, buy = { do: 'buy', model: 'chinook-arch' } as const;
  expect(priceInWords(offer(refuel, 240, 'open'), 900)).toEqual({ price: '$240', why: '' });
  expect(priceInWords(offer(refuel, 0, 'done'), 900)).toEqual({ price: '', why: '' });
  expect(priceInWords(offer(buy, 15000, 'short'), 1240)).toEqual({ price: '$15,000', why: 'YOU NEED $13,760 MORE' });
  expect(priceInWords(offer({ do: 'fly', model: 'magpie' }, 0, 'open'), 0).price).toBe('FREE');
  for (const state of ['short', 'busy'] as const) expect(priceInWords(offer(buy, 100, state), 0).why.length).toBeGreaterThan(10);
});
it('shows a change for a while, adding up what follows quickly', () => {
  const change = createChange(100);
  expect([change(500, 0), change(500, 1), change(700, 2), change(650, 50), change(650, 150), change(650, 151)]).toEqual([0, 0, 200, 150, 150, 0]);
});
it('finds water on the way to a fire and does not hop about', () => {
  const world = createFakeWorld(), river = createRiver(world);
  const a = { ...river(-200, -200, 200, 0)! };
  expect(world.surfaceAt(a.x, a.z)).toBe(1);
  expect(river(-190, -200, 200, 0)).toEqual(a);
});
