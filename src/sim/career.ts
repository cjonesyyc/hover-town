import type { ModelId } from '../contracts/index.ts';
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
  flying: ModelId;
  /** The helicopters owned, each with its own tank and damage. */
  hangar: Partial<Record<ModelId, Machine>>;
}

const VERSION = 1;
/** Reputation that unlocks fires, two calls at once and three, in this order. */
export const UNLOCKS = [CALLS.fires, ...CALLS.room.slice(1)];
export const unlocked = (reputation: number): number => UNLOCKS.filter((at) => reputation >= at).length;
export const newCareer = (seed: number): Career => ({ seed, money: 0, reputation: 0, calls: 0, heard: 0, flying: 'magpie', hangar: { magpie: { fuel: 1, damage: 0 } } });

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
    return { seed: c.seed as number, money: c.money, reputation: c.reputation, calls: c.calls, heard, flying, hangar };
  } catch { return newCareer(seed); }
};

/** `wrecked`: the bill is paid already, so what is kept is the helicopter that will stand ready. */
export const saveCareer = ({ seed, money, reputation, calls, heard, flying, hangar }: Career, wrecked: boolean): string => JSON.stringify({
  version: VERSION, seed, money, reputation, calls, ...(heard === unlocked(reputation) ? {} : { heard }), flying,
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
