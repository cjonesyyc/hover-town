import type { Mission, Vec3 } from '../contracts/index.ts';
import { fit, plain, textWidth } from './font.ts';
import { AMBER, EDGE, GREEN, LCD, PALE, SOFT, WHITE, type Pen } from './pen.ts';

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
/** Seconds left at which the clock starts to shout. */
export const HURRY = 30;
/** Water on the instruments and maps. Always with the word or a W. */
export const WATER = '#74c8ee';
/** Height of one line, and the most the card may take across. */
const ROW = 10, CARD_WIDTH = 262;

export const compass = (radians: number): string => COMPASS[((Math.round((radians * 4) / Math.PI) % 8) + 8) % 8]!;
export const clock = (seconds: number): string => {
  // Rounded up, so 0:00 means it is over.
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
export const showDistance = (metres: number): string => (metres < 7.5 ? 'HERE' : metres < 995 ? `${Math.round(metres / (metres < 100 ? 5 : 10)) * (metres < 100 ? 5 : 10)} M` : `${(metres / 1000).toFixed(1)} KM`);

const ORDERS: Record<Mission['type'], Partial<Record<Mission['stage'], string>>> = {
  medevac: { reach: 'LAND NEAR THE PATIENT', board: 'STAY DOWN! PATIENT BOARDING', deliver: 'LAND AT THE HOSPITAL', unload: 'STAY DOWN! PATIENT UNLOADING' },
  fire: { reach: 'FLY TO THE FIRE', work: 'HOLD F TO DROP THE WATER' },
  jam: { reach: 'FLY TO THE TRAFFIC JAM', work: 'HOLD M TO SHOUT AT THE CARS' },
};
const FALLBACK: Record<Mission['stage'], string> = { reach: 'FLY TO THE MARKER', board: 'STAY DOWN! BOARDING', deliver: 'FLY TO THE MARKER', unload: 'STAY DOWN! UNLOADING', work: 'WORK AT THE MARKER' };
/** What to do now, in words. */
export const orders = ({ type, stage }: Pick<Mission, 'type' | 'stage'>): string => ORDERS[type][stage] ?? FALLBACK[stage];
const NAMES: Record<Mission['type'], string> = { medevac: 'MEDEVAC', fire: 'FIRE CALL', jam: 'TRAFFIC CALL' };
export const result = ({ type, status, reward }: Pick<Mission, 'type' | 'status' | 'reward'>): [string, string] =>
  status === 'lost' && type === 'jam' ? ['ROAD CLEAR. NO PAY', 'THE CARS SORTED IT OUT'] : status === 'won' ? [`WELL DONE! +$${Math.round(reward).toLocaleString('en-CA')}`, `${NAMES[type]} COMPLETE`] : ['CALL LOST. NO PAY', `${NAMES[type]} FAILED`];

/** What the pilot carries and where water is, for the advice on the card. */
export interface Situation { pos: Vec3; water: number; pouring: boolean; shouting: boolean; /** Water is rising in the bucket. */ filling: boolean; /** Open water is right below, not a bank or a bridge. */ overWater: boolean; /** In the cockpit, looking ahead: what is below cannot be seen. */ blind: boolean; /** Where to fill the bucket for the call on show. */ river: { x: number; z: number } | null }
export const direction = (from: Vec3, to: { x: number; z: number }): string => {
  const dx = to.x - from.x, dz = to.z - from.z, metres = Math.hypot(dx, dz);
  return metres < 7.5 ? 'HERE' : `${showDistance(metres)} ${compass(Math.atan2(dx, -dz))}`;
};
/** Metres from the edge of the circle at which it is time to act. */
const SOON = 25;
/** Less than this share of a bucket is not worth flying to a fire. */
const DREGS = 0.05;
export const needsWater = (s: Pick<Situation, 'water' | 'filling'>): boolean => s.filling || s.water < DREGS;
/** Where to go first: the water while the bucket is empty, else null for the call's own target. */
export const waterFirst = (s: Situation): { x: number; z: number } | null => (s.river && needsWater(s) ? s.river : null);
const percent = (n: number): string => `${Math.round(n * 100)}%`;
/** What the progress bar of a call measures. */
const MEASURES = { fire: 'FIRE OUT', jam: 'ROAD CLEAR', board: 'BOARDING', unload: 'GETTING OUT' } as const;
/** What to do now and how, naming the key. The second line is empty when the first says it all. */
export const advice = (m: Mission, s: Situation): [string, string] => {
  const near = Math.hypot(m.target.x - s.pos.x, m.target.z - s.pos.z) < m.radius + SOON;
  if (m.type === 'fire' && (m.stage === 'reach' || m.stage === 'work')) {
    if (s.filling) return ['HOLD STILL! BUCKET FILLING', `${percent(s.water)} FULL. ${s.blind ? 'HOLD V TO LOOK DOWN' : 'THEN FLY TO THE FIRE'}`];
    if (s.water < DREGS) {
      if (s.overWater) return ['LOWER THE BUCKET INTO THE WATER', s.blind ? 'HOLD SHIFT. HOLD V TO LOOK DOWN' : 'HOLD SHIFT UNTIL IT STARTS TO FILL'];
      const todo = m.progress > 0 ? `GET MORE WATER. FIRE ${percent(m.progress)} OUT` : 'FILL THE BUCKET WITH WATER';
      if (!s.river) return [todo, 'LOWER THE BUCKET INTO A RIVER'];
      return [todo, Math.hypot(s.river.x - s.pos.x, s.river.z - s.pos.z) >= 60 ? 'FLY TO THE RIVER, THEN LOWER THE BUCKET' : s.blind ? 'MOVE OVER THE RIVER. HOLD V TO LOOK DOWN' : 'MOVE OVER THE RIVER, THEN GO DOWN'];
    }
    if (near) return ['HOLD F TO DROP THE WATER', s.blind ? 'HOVER LOW ABOVE IT. HOLD V TO LOOK DOWN' : 'HOVER LOW, RIGHT ABOVE THE FLAMES'];
    return ['TAKE THE WATER TO THE FIRE', 'THEN HOLD F TO DROP IT ON THE FLAMES'];
  }
  if (m.type === 'jam' && (m.stage === 'reach' || m.stage === 'work')) {
    return near ? ['HOLD M TO SHOUT AT THE CARS', 'STAY BELOW 40 M, INSIDE THE CIRCLE'] : ['FLY TO THE TRAFFIC JAM', 'THEN GO BELOW 40 M AND HOLD M TO SHOUT'];
  }
  return [orders(m), ''];
};

/** Remembers which call the panel, marker and maps are about. */
export const createPicker = () => {
  let id = NaN;
  const active = (missions: readonly Mission[]) => missions.filter((m) => m.status === 'active');
  return {
    /** Stays with the same call, and with its result once it has ended. Allocates nothing. */
    current(missions: readonly Mission[]): Mission | null {
      let pick: Mission | null = null;
      for (const m of missions) if (m.id === id) pick = m;
      if (!pick) for (const m of missions) if (m.status === 'active' || !pick) { pick = m; if (m.status === 'active') break; }
      id = pick ? pick.id : NaN;
      return pick;
    },
    next(missions: readonly Mission[]): void {
      const list = active(missions);
      if (list.length) id = list[(list.findIndex((m) => m.id === id) + 1) % list.length]!.id;
    },
  };
};
export const callInWords = (m: Mission, s: Situation): string => {
  if (m.status !== 'active') return `${result(m).join('. ')}. ${plain(m.place)}`;
  const first = m.type === 'fire' ? waterFirst(s) : null, to = first ?? m.target;
  return `${advice(m, s).filter(Boolean).join('. ')}. ${plain(m.place)}, ${first ? 'WATER ' : ''}${first && s.overWater ? 'HERE' : showDistance(Math.hypot(to.x - s.pos.x, to.z - s.pos.z))}. ${clock(m.timeLeft)} LEFT`;
};
/** Which of the running calls this is, when there are several. */
export const whichCall = (missions: readonly Mission[], m: Mission): string => {
  let many = 0, at = 0;
  for (const o of missions) if (o.status === 'active') { many++; if (o.id === m.id) at = many; }
  if (m.status !== 'active') return many ? `PRESS N FOR YOUR OTHER ${many === 1 ? 'CALL' : 'CALLS'}` : '';
  return many > 1 ? `CALL ${at} OF ${many}. N FOR NEXT` : '';
};

/** The current call along the top edge between `left` and `right`: clock, orders, then where and how far, or how far along. Returns its height. `fame` = change of reputation it brought. */
export const drawCard = ({ glass, rect, text, centred }: Pen, m: Mission, s: Situation, which: string, left: number, right: number, blink: boolean, fame: number): number => {
  const y = 4, most = Math.min(right - left - 8, CARD_WIDTH), middle = (left + right) / 2;
  // In steps, so the card does not breathe with every digit.
  const across = (...lines: string[]) => Math.min(most, Math.ceil((Math.max(...lines.map((l) => textWidth(l))) + 12) / 24) * 24);
  if (m.status !== 'active') {
    const won = m.status === 'won', [head, tail] = result(m), news = Math.round(fame);
    const under = news ? `${tail}. REPUTATION ${news > 0 ? '+' : ''}${news}` : `${tail}: ${plain(m.place)}`;
    const size = textWidth(head, 2) + 12 <= most ? 2 : 1, w = Math.min(most, Math.max(across(under, which), textWidth(head, size) + 12)), h = 20 + ROW + (which ? ROW : 0);
    glass(Math.round(middle - w / 2), y, w, h, won ? 'rgba(20,74,44,0.8)' : 'rgba(96,28,24,0.8)');
    centred(head, middle, y + (size === 2 ? 3 : 7), won ? GREEN : AMBER, size);
    centred(fit(under, w - 8), middle, y + 20, WHITE);
    if (which) centred(fit(which, w - 8), middle, y + 20 + ROW, AMBER);
    return h;
  }
  const [todo, how] = advice(m, s), hurry = m.timeLeft <= HURRY, time = clock(m.timeLeft);
  const first = m.type === 'fire' ? waterFirst(s) : null;
  // On the way with water, where the fire is matters more than how much of it is left.
  const away = m.type === 'fire' && Math.hypot(m.target.x - s.pos.x, m.target.z - s.pos.z) > m.radius + SOON;
  const working = (m.progress > 0 && !away && !first) || m.stage === 'board' || m.stage === 'unload';
  const measure = m.stage === 'board' || m.stage === 'unload' ? MEASURES[m.stage] : m.type === 'medevac' ? '' : MEASURES[m.type];
  const place = plain(m.place), far = working ? `${measure} ${percent(m.progress)}`.trim() : first ? `WATER ${s.overWater ? 'HERE' : direction(s.pos, first)}` : direction(s.pos, m.target);
  const w = Math.max(Math.min(most, 168), across(`${time}  ${todo}`, how, `${place}  ${working ? `${measure} 100%` : far}`, which));
  const x = Math.round(middle - w / 2), h = 3 + ROW * (2 + Number(!!how) + Number(!!which)) + 3;
  glass(x, y, w, h);
  if (hurry) {
    // A blinking frame as well as the clock.
    const edge = blink ? '#ff5a3c' : AMBER;
    rect(x - 1, y - 1, w + 2, 1, edge); rect(x - 1, y + h, w + 2, 1, edge); rect(x - 1, y, 1, h, edge); rect(x + w, y, 1, h, edge);
    if (blink) rect(x + 2, y + 2, textWidth(time) + 3, 9, AMBER);
  }
  let line = y + 3;
  text(time, x + 4, line, hurry ? (blink ? EDGE : AMBER) : GREEN);
  text(fit(todo, w - textWidth(time) - 16), x + 4 + textWidth(time) + 8, line, WHITE);
  if (how) text(fit(how, w - 8), x + 4, line += ROW, SOFT);
  line += ROW;
  text(fit(place, w - textWidth(far) - 14), x + 4, line, PALE);
  text(far, x + w - 4 - textWidth(far), line, first ? WATER : GREEN);
  if (which) text(fit(which, w - 8), x + 4, line += ROW, AMBER);
  // Along the bottom edge: how much is done while there is something to do, else the time that is left.
  const share = Math.min(1, Math.max(0, working ? m.progress : m.timeLeft / Math.max(1, m.timeLimit)));
  rect(x, y + h - 2, w, 2, LCD);
  rect(x, y + h - 2, Math.round(w * share), 2, hurry && !working ? AMBER : GREEN);
  return h;
};
