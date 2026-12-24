import type { DeckSpan, Mission, Vec3 } from '../contracts/index.ts';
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
  medevac: { reach: 'LAND NEAR THE PATIENT', board: 'STAY DOWN! PATIENT BOARDING', deliver: 'LAND ON THE HOSPITAL ROOF', unload: 'STAY DOWN! PATIENT UNLOADING' },
  fire: { reach: 'FLY TO THE FIRE', work: 'HOLD F TO DROP THE WATER' },
  jam: { reach: 'FLY TO THE TRAFFIC JAM', work: 'HOLD M TO SHOUT AT THE CARS' },
  rescue: { reach: 'FLY TO THE RAFT', board: 'HOLD STILL! THEY ARE CLIMBING UP', deliver: 'LAND IN THE CIRCLE ON THE BANK', unload: 'STAY DOWN! THEY ARE GETTING OUT' },
  pursuit: { reach: 'FIND THE CAR', work: 'KEEP THE CAR IN SIGHT' },
};
const FALLBACK: Record<Mission['stage'], string> = { reach: 'FLY TO THE MARKER', board: 'STAY DOWN! BOARDING', deliver: 'FLY TO THE MARKER', unload: 'STAY DOWN! UNLOADING', work: 'WORK AT THE MARKER' };
/** What to do now, in words. */
export const orders = ({ type, stage }: Pick<Mission, 'type' | 'stage'>): string => ORDERS[type][stage] ?? FALLBACK[stage];
const NAMES: Record<Mission['type'], string> = { medevac: 'MEDEVAC', fire: 'FIRE CALL', jam: 'TRAFFIC CALL', rescue: 'RIVER RESCUE', pursuit: 'CAR CHASE' };
export const result = ({ type, status, reward }: Pick<Mission, 'type' | 'status' | 'reward'>): [string, string] =>
  status === 'lost' && type === 'jam' ? ['ROAD CLEAR. NO PAY', 'THE CARS SORTED IT OUT'] : status === 'lost' && type === 'pursuit' ? ['IT GOT AWAY. NO PAY', 'CAR CHASE FAILED'] : status === 'won' ? [`WELL DONE! +$${Math.round(reward).toLocaleString('en-CA')}`, `${NAMES[type]} COMPLETE`] : ['CALL LOST. NO PAY', `${NAMES[type]} FAILED`];

/** What the pilot carries and where water is, for the advice on the card. */
export interface Situation { pos: Vec3; water: number; pouring: boolean; shouting: boolean; /** Water is rising in the bucket. */ filling: boolean; /** Open water is right below, not a bank or a bridge. */ overWater: boolean; /** In the cockpit, looking ahead: what is below cannot be seen. */ blind: boolean; /** Where to fill the bucket for the call on show. */ river: { x: number; z: number } | null;
  /** Which way the nose points, radians. */ heading?: number;
  /** For a raft: people already aboard and still down there, and metres from the end of the ladder down to it. */ aboard?: number; waiting?: number; gap?: number;
  /** Somebody is on the ladder, or was a moment ago. */ climbing?: boolean; /** The raft is under a bridge, out of reach. */ covered?: boolean;
  /** The car of this chase has been in sight before. */ lost?: boolean }
/** The car is out of sight: `target` is the middle of an area to search, not the car. */
export const isSearch = (m: Pick<Mission, 'type' | 'stage'>): boolean => m.type === 'pursuit' && m.stage === 'reach';
/** The stripe the renderer paints on a car of this clue. */
const stripe = (clue: string): string => (/YELLOW|WHITE/.test(clue) ? 'BLACK STRIPE' : 'WHITE STRIPE');
/** Nearer than this the raft is right below, metres. */
const OVER = 3.5;
/** Metres down per metre ahead from which the cockpit's instruments hide a car. */
const STEEP = 0.8;
/** Metres around a bridge that still count as under it: half a raft, and the gaps where its pieces meet at a bend. */
const EAVES = 1.5;
/** Metres from the water to the road that a helicopter needs to hover over a raft under it, ladder and rotor included. */
const ROOM = 9;
/** Is a point under one of these bridges where the helicopter cannot get at it: from above, or because the bridge is too low to fly under? */
export const underBridge = (decks: readonly DeckSpan[], at: Vec3, heli: Vec3): boolean => {
  for (const { a, b, width } of decks) {
    const dx = b.x - a.x, dz = b.z - a.z, long = Math.hypot(dx, dz) || 1;
    const along = ((at.x - a.x) * dx + (at.z - a.z) * dz) / long, beside = Math.abs((at.x - a.x) * dz - (at.z - a.z) * dx) / long;
    if (along < -EAVES || along > long + EAVES || beside > width / 2 + EAVES) continue;
    const y = a.y + ((b.y - a.y) * along) / long;
    if (y > at.y + 1 && (heli.y > y || y < at.y + ROOM)) return true;
  }
  return false;
};
/** Which way to nudge the helicopter, as the pilot sees it. */
const nudge = (s: Situation, to: Vec3): string => {
  const dx = to.x - s.pos.x, dz = to.z - s.pos.z, sin = Math.sin(s.heading ?? 0), cos = Math.cos(s.heading ?? 0);
  const ahead = dx * sin - dz * cos, right = dx * cos + dz * sin, metres = Math.max(5, Math.round(Math.hypot(dx, dz) / 5) * 5);
  return `RAFT IS ${metres} M ${Math.abs(ahead) >= Math.abs(right) ? (ahead > 0 ? 'AHEAD' : 'BEHIND YOU') : right > 0 ? 'TO THE RIGHT' : 'TO THE LEFT'}`;
};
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
const MEASURES = { fire: 'FIRE OUT', jam: 'ROAD CLEAR', rescue: '', pursuit: '', board: 'BOARDING', unload: 'GETTING OUT' } as const;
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
  if (m.type === 'rescue' && (m.stage === 'reach' || m.stage === 'board')) {
    const board = m.stage === 'board', count = `${s.aboard ?? 0} ABOARD, ${s.waiting ?? 0} STILL TO COME`;
    if (board && s.climbing) return [orders(m), count];
    if (!near) return ['FLY TO THE RAFT', 'IT IS DRIFTING DOWN THE RIVER'];
    if (s.covered) return ['THE RAFT IS UNDER THE BRIDGE', 'WAIT FOR IT TO COME OUT'];
    // Once boarding has begun, anywhere in the circle will do.
    const off = Math.hypot(m.target.x - s.pos.x, m.target.z - s.pos.z) > (board ? m.radius : OVER);
    if (off) return ['HOVER LOW, RIGHT ABOVE THE RAFT', `${nudge(s, m.target)}${s.blind ? '. V LOOKS DOWN' : ''}`];
    return (s.gap ?? 0) > 0 ? ['GO DOWN UNTIL THE LADDER REACHES', s.blind ? 'HOLD SHIFT. HOLD V TO LOOK DOWN' : 'HOLD SHIFT. STAY RIGHT ABOVE THE RAFT'] : ['HOLD STILL, RIGHT ABOVE THE RAFT', board ? count : 'THE LADDER IS DOWN'];
  }
  if (m.type === 'rescue' && m.stage === 'deliver') return near ? [orders(m), ''] : ['TAKE THEM TO THE RIVER BANK', 'LAND IN THE ORANGE CIRCLE'];
  if (m.type === 'pursuit') {
    const clue = plain(m.clue ?? 'car').replace(/^AN? /, ''), police = percent(m.progress);
    // From the cockpit it is behind the instruments when it is nearly below.
    const hidden = s.blind && s.pos.y - m.target.y > STEEP * Math.hypot(m.target.x - s.pos.x, m.target.z - s.pos.z);
    if (m.stage === 'work') return [clue.length > 15 ? 'KEEP IT IN SIGHT' : `KEEP THE ${clue} IN SIGHT`, hidden ? `POLICE COMING: ${police}. V LOOKS DOWN` : `POLICE ARE ON THEIR WAY: ${police}`];
    if (s.lost || m.progress > 0) return [`FIND THE ${clue} AGAIN`, 'LOST IT! SEARCH WHERE YOU LAST SAW IT'];
    return [`LOOK FOR A ${clue}`, Math.hypot(m.target.x - s.pos.x, m.target.z - s.pos.z) > m.radius ? 'FLY TO THE BIG CIRCLE AND SEARCH IT' : `IT IS IN THIS CIRCLE. ${stripe(clue)}`];
  }
  return [orders(m), ''];
};

/** Remembers which call the panel, marker and maps are about. */
export const createPicker = () => {
  let id = NaN;
  /** The chase whose car was in sight last. */
  let seen = NaN;
  const active = (missions: readonly Mission[]) => missions.filter((m) => m.status === 'active');
  return {
    /** Stays with the same call, and with its result once it has ended. Allocates nothing. */
    current(missions: readonly Mission[]): Mission | null {
      let pick: Mission | null = null;
      for (const m of missions) { if (m.id === id) pick = m; if (m.type === 'pursuit' && m.stage === 'work') seen = m.id; }
      if (!pick) for (const m of missions) if (m.status === 'active' || !pick) { pick = m; if (m.status === 'active') break; }
      id = pick ? pick.id : NaN;
      return pick;
    },
    /** Out of sight after it had been found. */
    lost: (m: Mission): boolean => isSearch(m) && (m.id === seen || m.progress > 0),
    next(missions: readonly Mission[]): void {
      const list = active(missions);
      if (list.length) id = list[(list.findIndex((m) => m.id === id) + 1) % list.length]!.id;
    },
  };
};
export const callInWords = (m: Mission, s: Situation): string => {
  if (m.status !== 'active') return `${result(m).join('. ')}. ${plain(m.place)}`;
  const first = m.type === 'fire' ? waterFirst(s) : null, to = first ?? m.target;
  const metres = Math.hypot(to.x - s.pos.x, to.z - s.pos.z);
  const far = isSearch(m) ? (metres > m.radius ? `CIRCLE ${showDistance(metres - m.radius)}` : 'IN THE CIRCLE') : `${first ? 'WATER ' : ''}${first && s.overWater ? 'HERE' : showDistance(metres)}`;
  return `${advice(m, s).filter(Boolean).join('. ')}. ${plain(m.place)}, ${far}. ${clock(m.timeLeft)} LEFT`;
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
  const search = isSearch(m), off = Math.hypot(m.target.x - s.pos.x, m.target.z - s.pos.z) - m.radius;
  const working = (m.progress > 0 && !away && !first && !search) || m.stage === 'board' || m.stage === 'unload';
  const measure = m.stage === 'board' || m.stage === 'unload' ? MEASURES[m.stage] : m.type === 'medevac' ? '' : MEASURES[m.type];
  // In a chase the line above already tells how far the police are.
  const chase = m.type === 'pursuit' && !search;
  const place = plain(m.place), far = search ? (off > 0 ? `CIRCLE ${showDistance(off)}` : 'SEARCH HERE') : chase ? direction(s.pos, m.target) : working ? `${measure} ${percent(m.progress)}`.trim() : first ? `WATER ${s.overWater ? 'HERE' : direction(s.pos, first)}` : direction(s.pos, m.target);
  const w = Math.max(Math.min(most, 168), across(`${time}  ${todo}`, how, `${place}  ${working && !chase ? `${measure} 100%` : far}`, which));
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
