import type { Mission, ModelId } from '../contracts/index.ts';
import { clamp } from './math.ts';
import { CALLS, CRASH, MODELS, SHOP } from './tuning.ts';

export interface Machine { fuel: number; damage: number }
/** Everything that outlives a flight, and nothing else: this is what a save holds. */
export interface Career {
  seed: number;
  money: number;
  reputation: number;
  /** Calls offered so far. */
  calls: number;
  /** Unlocks the pilot has been told about, counted in the order they come. */
  heard: number;
  /** The same for the later kinds of call, and which of those have come in already: the first of each comes early. */
  news: number;
  met: NewKind[];
  /** The kinds of the latest calls, newest last, so that a reload does not forget whose turn it is. */
  recent: Mission['type'][];
  flying: ModelId;
  /** The helicopters owned, each with its own tank and damage. */
  hangar: Partial<Record<ModelId, Machine>>;
}

const VERSION = 1;
/** Kinds of call added after the first saves were made, in the order they come, and the reputation that unlocks them. */
export const NEW_KINDS = ['rescue', 'pursuit'] as const;
export type NewKind = (typeof NEW_KINDS)[number];
/** Reputation that unlocks fires, two calls at once and three, in this order. */
export const UNLOCKS = [CALLS.fires, ...CALLS.room.slice(1)];
export const unlocked = (reputation: number): number => UNLOCKS.filter((at) => reputation >= at).length;
const ALL_KINDS: readonly unknown[] = ['medevac', 'fire', 'jam', 'rescue', 'pursuit'] satisfies Mission['type'][];
/** What a save without `recent` counts as: everything but a medevac, so that one comes next. */
const UNTOLD: readonly Mission['type'][] = ['jam', 'fire', 'rescue', 'pursuit', 'jam'];
const untold = (calls: number) => (calls ? UNTOLD : []);
export const newCareer = (seed: number): Career => ({ seed, money: 0, reputation: 0, calls: 0, heard: 0, news: 0, met: [], recent: [], flying: 'magpie', hangar: { magpie: { fuel: 1, damage: 0 } } });

const within = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
const isModel = (v: unknown): v is ModelId => typeof v === 'string' && Object.hasOwn(MODELS, v);

/** The career in a save, or a new one when it cannot be read. */
export const loadCareer = (seed: number, save?: string): Career => {
  try {
    const c = JSON.parse(save ?? '') as Record<string, unknown>;
    const hangar: Career['hangar'] = {};
    if (c.version !== VERSION) return newCareer(seed);
    for (const [name, machine] of Object.entries(c.hangar as Record<string, Machine>)) {
      if (!isModel(name) || !within(machine.fuel, 0, 1) || !within(machine.damage, 0, 100) || machine.damage === 100) return newCareer(seed);
      hangar[name] = { fuel: machine.fuel, damage: machine.damage };
    }
    const { flying } = c;
    if (!Number.isSafeInteger(c.seed) || !within(c.money, 0, 1e12) || !within(c.reputation, 0, 100) || !Number.isSafeInteger(c.calls)
      || !within(c.calls, 0, 1e9) || !isModel(flying) || !hangar[flying]) return newCareer(seed);
    // Older saves say nothing about it.
    const heard = c.heard ?? unlocked(c.reputation);
    if (!Number.isInteger(heard) || !within(heard, 0, UNLOCKS.length)) return newCareer(seed);
    const news = c.news ?? 0, met = c.met ?? [];
    if (!Number.isInteger(news) || !within(news, 0, NEW_KINDS.length) || !Array.isArray(met) || new Set(met).size !== met.length || !met.every((k) => (NEW_KINDS as readonly unknown[]).includes(k))) return newCareer(seed);
    const recent = c.recent ?? [...untold(c.calls)];
    if (!Array.isArray(recent) || recent.length > CALLS.overdue || !recent.every((k) => ALL_KINDS.includes(k))) return newCareer(seed);
    return { seed: c.seed as number, money: c.money, reputation: c.reputation, calls: c.calls, heard, news, met: met as NewKind[], recent: recent as Career['recent'], flying, hangar };
  } catch { return newCareer(seed); }
};

/** Can this text be played on? An unreadable one takes the given seed, so two seeds tell. */
export const isSave = (text: string): boolean => loadCareer(1, text).seed === loadCareer(2, text).seed;

/** `wrecked`: the bill is paid already, so what is kept is the helicopter that will stand ready. */
export const saveCareer = ({ seed, money, reputation, calls, heard, news, met, recent, flying, hangar }: Career, wrecked: boolean): string => JSON.stringify({
  version: VERSION, seed, money, reputation, calls, ...(heard === unlocked(reputation) ? {} : { heard }), ...(news ? { news } : {}), ...(met.length ? { met } : {}), ...(recent.join() === untold(calls).join() ? {} : { recent }), flying,
  hangar: Object.fromEntries((Object.keys(MODELS) as ModelId[]).flatMap((m) => (hangar[m] ? [[m, wrecked && m === flying ? { fuel: 1, damage: 0 } : { fuel: hangar[m].fuel, damage: hangar[m].damage }]] : []))),
});

/**
 * The seed for everything random after loading. It needs no generator state: a save made later has more calls behind it,
 * so it leads to other calls and other weather, and the same save always to the same ones.
 */
export const luckOf = ({ seed, calls }: Career): number => (seed + Math.imul(calls, 0x9e3779b1)) >>> 0;

/** Takes money for a crash or a tow: never more than a share of what is there, so nobody is ruined. Returns the amount. */
export const bill = (c: Career, price: number): number => {
  const amount = Math.floor(Math.min(price, c.money * SHOP.mostBill) / 10) * 10;
  c.money -= amount;
  return amount;
};
export const gainReputation = (c: Career, change: number) => { c.reputation = clamp(c.reputation + change, 0, 100); };
export const crashed = (c: Career): number => { gainReputation(c, -CRASH.reputation); return bill(c, CRASH.price); };
