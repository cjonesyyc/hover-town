import type { Mission, Vec3 } from '../contracts/index.ts';
import { fit, plain, textWidth } from './font.ts';
import { AMBER, DARK, DIM, EDGE, FACE, GREEN, INK, LCD, WHITE, type Pen } from './pen.ts';

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
/** Seconds left at which the clock starts to shout. */
export const HURRY = 30;
export const CARD = 32;
const CARD_WIDTH = 262;

export const compass = (radians: number): string => COMPASS[((Math.round((radians * 4) / Math.PI) % 8) + 8) % 8]!;
export const clock = (seconds: number): string => {
  // Rounded up, so 0:00 means it is over.
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
export const showDistance = (metres: number): string => (metres < 7.5 ? 'HERE' : metres < 995 ? `${Math.round(metres / (metres < 100 ? 5 : 10)) * (metres < 100 ? 5 : 10)} M` : `${(metres / 1000).toFixed(1)} KM`);

const ORDERS: Record<Mission['type'], Partial<Record<Mission['stage'], string>>> = {
  medevac: { reach: 'LAND NEAR THE PATIENT', board: 'STAY DOWN! PATIENT BOARDING', deliver: 'LAND AT THE HOSPITAL', unload: 'STAY DOWN! PATIENT UNLOADING' },
  fire: { reach: 'FLY TO THE FIRE', work: 'DROP WATER ON THE FIRE' },
  jam: { reach: 'FLY TO THE TRAFFIC JAM', work: 'HOVER LOW AND HOLD M TO SHOUT' },
};
const FALLBACK: Record<Mission['stage'], string> = { reach: 'FLY TO THE MARKER', board: 'STAY DOWN! BOARDING', deliver: 'FLY TO THE MARKER', unload: 'STAY DOWN! UNLOADING', work: 'WORK AT THE MARKER' };
/** What to do now, in words. */
export const orders = ({ type, stage }: Pick<Mission, 'type' | 'stage'>): string => ORDERS[type][stage] ?? FALLBACK[stage];
const NAMES: Record<Mission['type'], string> = { medevac: 'MEDEVAC', fire: 'FIRE CALL', jam: 'TRAFFIC CALL' };
export const result = ({ type, status, reward }: Pick<Mission, 'type' | 'status' | 'reward'>): [string, string] =>
  status === 'won' ? [`WELL DONE! +$${Math.round(reward).toLocaleString('en-CA')}`, `${NAMES[type]} COMPLETE`] : ['CALL LOST. NO PAY', `${NAMES[type]} FAILED`];

/** The call the panel is about: the first active one, or else one that has just ended. */
export const currentCall = (missions: readonly Mission[]): Mission | null => {
  let ended: Mission | null = null;
  for (const m of missions) {
    if (m.status === 'active') return m;
    ended = m;
  }
  return ended;
};
export const callInWords = (m: Mission, from: Vec3): string => {
  if (m.status !== 'active') return `${result(m).join('. ')}. ${plain(m.place)}`;
  return `${orders(m)}. ${plain(m.place)}, ${showDistance(Math.hypot(m.target.x - from.x, m.target.z - from.z))}. ${clock(m.timeLeft)} LEFT`;
};

/** The current call along the top edge: clock, orders, then where and how far, or how far along. */
export const drawCard = ({ bevel, rect, text, centred }: Pen, m: Mission, from: Vec3, W: number, blink: boolean): void => {
  const w = Math.min(W - 8, CARD_WIDTH), x = Math.floor((W - w) / 2), y = 4;
  if (m.status !== 'active') {
    const won = m.status === 'won', [head, tail] = result(m);
    bevel(x, y, w, CARD, true, won ? '#2f7d4c' : '#8e2f2a');
    // Big if it fits, and dark behind the letters so they are easy to read.
    rect(x + 4, y + 4, w - 8, CARD - 8, won ? LCD : '#2b1412');
    const size = textWidth(head, 2) < w - 12 ? 2 : 1;
    centred(head, x + w / 2, y + (size === 2 ? 5 : 8), won ? GREEN : AMBER, size);
    centred(fit(`${tail}: ${plain(m.place)}`, w - 14), x + w / 2, y + 21, WHITE);
    return;
  }
  const hurry = m.timeLeft <= HURRY;
  bevel(x, y, w, CARD, true, FACE);
  if (hurry) {
    // A blinking frame round the whole card as well as the clock.
    const edge = blink ? '#c8341f' : AMBER;
    rect(x - 2, y - 2, w + 4, 2, edge); rect(x - 2, y + CARD, w + 4, 2, edge); rect(x - 2, y, 2, CARD, edge); rect(x + w, y, 2, CARD, edge);
  }
  const cw = 58, inverse = hurry && blink;
  bevel(x + 4, y + 4, cw, 24, false, inverse ? AMBER : LCD);
  const time = clock(m.timeLeft);
  centred(time, x + 4 + cw / 2, y + 7, inverse ? EDGE : hurry ? AMBER : GREEN, 2);
  // Share of the time left, as a bar.
  const left = Math.min(1, Math.max(0, m.timeLeft / Math.max(1, m.timeLimit)));
  rect(x + 7, y + 23, cw - 6, 3, inverse ? DARK : DIM);
  rect(x + 7, y + 23, Math.round((cw - 6) * left), 3, inverse ? EDGE : hurry ? AMBER : GREEN);

  const tx = x + cw + 9, tw = w - cw - 13;
  text(fit(orders(m), tw), tx, y + 6, INK);
  if (m.progress > 0 || m.stage === 'board' || m.stage === 'unload') {
    const cells = Math.floor((tw - 34) / 5), on = Math.round(Math.min(1, Math.max(0, m.progress)) * cells);
    bevel(tx, y + 16, cells * 5 + 3, 12, false, LCD);
    for (let i = 0; i < cells; i++) rect(tx + 2 + i * 5, y + 19, 4, 6, i < on ? GREEN : DIM);
    const share = `${Math.round(m.progress * 100)}%`;
    text(share, x + w - 5 - textWidth(share), y + 19, INK);
    return;
  }
  const dx = m.target.x - from.x, dz = m.target.z - from.z;
  const metres = Math.hypot(dx, dz), far = metres < 7.5 ? 'HERE' : `${showDistance(metres)} ${compass(Math.atan2(dx, -dz))}`;
  const fw = textWidth(far) + 8;
  bevel(x + w - fw - 4, y + 16, fw, 12, false, LCD);
  text(far, x + w - fw, y + 19, GREEN);
  text(fit(plain(m.place), tw - fw - 6), tx, y + 19, INK);
};
