import type { ModelId, Offer, Order } from '../contracts/index.ts';
import type { Career } from './career.ts';
import { MODELS, SHOP } from './tuning.ts';

const NAMES: Record<ModelId, string> = { magpie: 'the Magpie', 'chinook-arch': 'the Chinook Arch' };
/** Points of damage worth selling a repair for; the last bit counts as a whole one. */
const pointsOf = (damage: number) => (damage < SHOP.leastDamage ? 0 : Math.ceil(damage));

/** What base offers now, always in the same order. `loaded`: somebody is aboard, so nobody changes helicopters. */
export const offersFor = ({ money, flying, hangar }: Career, loaded: boolean): Offer[] => {
  const craft = hangar[flying]!;
  // A pilot who cannot pay for a tank gets it for whatever is left, so there is always a way to earn again.
  const missing = 1 - craft.fuel, tank = Math.ceil(missing * SHOP.tank), full = missing < SHOP.leastFuel;
  const fuel: Offer = full ? { order: { do: 'refuel' }, label: 'Tank is full', price: 0, state: 'done' }
    : { order: { do: 'refuel' }, label: money >= tank ? 'Fill the tank' : money > 0 ? 'Fill up for all you have' : 'Fill up on the house', price: Math.min(tank, Math.floor(money)), state: 'open' };
  // It is always all of it: a pilot with little money pays a share of that, or crashing would be the cheaper repair.
  const points = pointsOf(craft.damage), cost = Math.floor(Math.min(points * SHOP.repair, Math.max(0, money) * SHOP.mostRepair) / 10) * 10;
  const repair: Offer = points === 0 ? { order: { do: 'repair' }, label: 'No damage', price: 0, state: 'done' }
    : { order: { do: 'repair' }, label: cost ? 'Repair all damage' : 'Repair it on the house', price: cost, state: 'open' };
  const craftOffers = (Object.keys(MODELS) as ModelId[]).map((model): Offer => {
    const { price } = MODELS[model];
    if (model === flying) return { order: { do: 'fly', model }, label: `Flying ${NAMES[model]}`, price: 0, state: 'done' };
    if (hangar[model]) return { order: { do: 'fly', model }, label: `Fly ${NAMES[model]}`, price: 0, state: loaded ? 'busy' : 'open' };
    return { order: { do: 'buy', model }, label: `Buy ${NAMES[model]}`, price, state: money < price ? 'short' : loaded ? 'busy' : 'open' };
  });
  return [fuel, repair, ...craftOffers];
};

const REFUSED: Record<Exclude<Offer['state'], 'open'>, string> = {
  short: 'Not enough money for that yet.', done: 'Nothing to do there.', busy: 'Drop off your passenger first.',
};

/** Carries out an order and answers it. `offers` is null away from base. */
export const place = (order: Order, offers: readonly Offer[] | null, career: Career): { ok: boolean; amount: number; text: string } => {
  const no = (text: string) => ({ ok: false, amount: 0, text });
  if (!offers) return no('Land at base first.');
  const wanted = 'model' in order ? order.model : null;
  const offer = offers.find((o) => o.order.do === order.do && ('model' in o.order ? o.order.model : null) === wanted);
  if (!offer) return no('We do not have that here.');
  if (offer.state !== 'open') return no(REFUSED[offer.state]);
  const { price } = offer, craft = career.hangar[career.flying]!;
  const yes = (text: string) => { career.money -= price; return { ok: true, amount: price, text }; };
  if (order.do === 'refuel') { craft.fuel = 1; return yes(price > 0 ? 'Tank full.' : 'Tank full. This one is on us.'); }
  if (!('model' in order)) { craft.damage = 0; return yes(price > 0 ? 'Good as new.' : 'Good as new. This one is on us.'); }
  const { model } = order;
  if (order.do === 'buy') career.hangar[model] = { fuel: 1, damage: 0 };
  career.flying = model;
  return yes(order.do === 'buy' ? `${NAMES[model][0]!.toUpperCase()}${NAMES[model].slice(1)} is yours. Mind the paint!` : `Keys for ${NAMES[model]}. Have fun!`);
};
