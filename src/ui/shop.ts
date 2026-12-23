import type { Offer, Snapshot } from '../contracts/index.ts';
import { fit, GLYPH, plain, textWidth } from './font.ts';
import { AMBER, DARK, FACE, GREEN, INK, LCD, LIGHT, type Pen } from './pen.ts';
import { wrap } from './radio.ts';
import type { Box } from './scope.ts';

const LETTER = GLYPH + 1;
/** Width of the column at the left edge in wide windows, and the title above the lines. */
export const COLUMN = 152;
const TITLE = 14;
const dollars = (n: number) => `$${Math.round(n).toLocaleString('en-CA')}`;

/** The price and, when a line cannot be bought, the reason, in plain words. A line with nothing left to do says so in its label. */
export const priceInWords = ({ price, state }: Offer, money: number): { price: string; why: string } => {
  if (state === 'done') return { price: '', why: '' };
  const cost = price > 0 ? dollars(price) : 'FREE';
  if (state === 'short') return { price: cost, why: `YOU NEED ${dollars(Math.max(1, Math.ceil(price - money)))} MORE` };
  if (state === 'busy') return { price: cost, why: 'DROP OFF YOUR PASSENGER FIRST' };
  return { price: cost, why: '' };
};
/** The answer to the last order. */
export interface Answer { ok: boolean; text: string }

interface Row { key: string; label: string[]; price: string; why: string[]; open: boolean; done: boolean; h: number }
/** Splits the offers into lines that fit `w` panel pixels. In a wide box the price shares the first line. */
const layout = (shop: readonly Offer[], money: number, w: number): Row[] => shop.slice(0, 9).map((o, i) => {
  const { price, why } = priceInWords(o, money), room = Math.floor((w - 24) / LETTER);
  const beside = price ? price.length + 2 : 0;
  const label = wrap(plain(o.label), w >= 200 ? room - beside : room);
  const reasons = why ? wrap(why, room) : [];
  const own = w >= 200 || !price ? 0 : 1;
  return { key: String(i + 1), label, price, why: reasons, open: o.state === 'open', done: o.state === 'done', h: Math.max(13, (label.length + own + reasons.length) * 9 + 2) };
});
export const shopHeight = (shop: readonly Offer[], money: number, answer: Answer | null, w: number): number =>
  TITLE + layout(shop, money, w).reduce((h, r) => h + r.h + 3, 0) + footer(answer, w).length * 9 + 8;
const footer = (answer: Answer | null, w: number): string[] => wrap(answer ? plain(answer.text) : 'PRESS A NUMBER KEY', Math.floor((w - 12) / LETTER));

/** The shop: one line per number key, what it costs, and why not when it cannot be had. */
export const drawShop = ({ bevel, rect, text, centred }: Pen, shop: readonly Offer[], { money }: Pick<Snapshot, 'money'>, answer: Answer | null, box: Box): void => {
  const { x, y, w, h } = box;
  bevel(x, y, w, h, true, FACE);
  centred('BASE SHOP', x + w / 2, y + 4, INK);
  let at = y + TITLE;
  for (const r of layout(shop, money, w)) {
    // A key that can be pressed stands out; one that cannot is sunk and grey, and says why.
    bevel(x + 4, at, 13, 13, r.open, r.open ? LIGHT : FACE);
    text(r.key, x + 8, at + 3, r.open ? INK : DARK);
    let line = at + 3;
    for (const l of r.label) { text(l, x + 21, line, r.done ? DARK : INK); line += 9; }
    if (r.price) {
      if (w >= 200) text(r.price, x + w - 5 - textWidth(r.price), at + 3, INK);
      else { text(r.price, x + 21, line, INK); line += 9; }
    }
    for (const l of r.why) { text(l, x + 21, line, '#8a2a14'); line += 9; }
    at += r.h + 3;
  }
  const words = footer(answer, w), fh = words.length * 9 + 4;
  const color = answer ? (answer.ok ? GREEN : AMBER) : GREEN;
  bevel(x + 3, y + h - fh - 3, w - 6, fh, false, LCD);
  if (answer) rect(x + 4, y + h - fh - 2, 2, fh - 2, color);
  words.forEach((l, i) => text(fit(l, w - 12), x + 7, y + h - fh + i * 9, color));
};
export const shopInWords = (shop: readonly Offer[], money: number): string =>
  shop.map((o, i) => { const { price, why } = priceInWords(o, money); return `${i + 1}: ${[plain(o.label), price, why].filter(Boolean).join(', ')}`; }).join('. ');
