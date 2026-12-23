import { Person, type GameEvent, type Heli, type Mission, type PersonState, type Place, type Vec3, type World } from '../../contracts/index.ts';
import type { Splash } from '../bucket.ts';
import type { Prism } from '../buildings.ts';
import type { Driver, Street } from '../chase.ts';
import { clamp } from '../math.ts';
import type { Roads } from '../roads.ts';
import type { Rusher } from '../traffic.ts';
import { CALLS, DT, FUEL } from '../tuning.ts';

/** Somebody with a part in a call. Change it freely; the director shows it and keeps its slot. */
export interface Actor extends Vec3 { state: PersonState }

/** What a kind of call may use when it looks for a place. */
export interface Setting {
  world: World;
  roads: Roads;
  /** The call's own random numbers, from the seed. */
  rng: () => number;
  /** Buildings, piers and bridge decks near a point. */
  findPrisms(x: number, z: number, r: number): Prism[];
  /** Where the player starts and gets fuel. */
  base: Place;
  heli: Readonly<Heli>;
  /** Calls offered before this one. */
  earlier: number;
  /** 0…100. Better pilots get harder calls. */
  reputation: number;
  /** Free seats that no other call needs. */
  seats: number;
  /** Buildings that burn already. */
  burning: ReadonlySet<number>;
  /** Trouble on the road that this call should be about. Only jams know what to do with it. */
  cause?: Cause;
}
/** Something that made drivers stop: a fire or a patient to look at, or a helicopter parked on the road. */
export interface Cause { x: number; z: number; why: 'fire' | 'patient' | 'parked' }
export interface Fire { building: number; at: Vec3; radius: number; heat: number }
/** A knot of drivers who will not move. `hold` is how firmly it is stuck, 1…0; traffic lets cars go as it drops. */
export interface Jam { x: number; y: number; z: number; r: number; hold: number }

/** A raft adrift, how fast it moves, how many still wait for the ladder, and how many of its people are in the helicopter. */
export interface Raft { id: number; pos: Vec3; heading: number; vel: { x: number; z: number }; waiting: number; aboard: number }

/** What a running call sees and may do during one step. */
export interface Turn {
  heli: Readonly<Heli>;
  /** What happened to the helicopter in this step. */
  events: readonly GameEvent[];
  /** Points of damage taken in this step. */
  harm: number;
  /** Free seats. */
  seats: number;
  /** Water that came down in this step. */
  water: readonly Splash[];
  /** The traffic, as it was a moment ago, and the people of all running calls. */
  street: Street;
  people: readonly Actor[];
  /** Passengers get in (positive) or out (negative). */
  board(people: number): void;
  /** News for the panel. */
  say(text: string): void;
  emit(event: GameEvent): void;
}

/** One running call: a small state machine. */
export interface Call {
  /** Copied into every snapshot. The call changes `stage`, `target`, `timeLeft`, `progress`; the director the rest. */
  mission: Mission;
  people: readonly Actor[];
  /** The first radio line. */
  opening: string;
  /** What burns because of this call. It stays on show after the end until the list is empty. */
  fires?: readonly Fire[];
  /** The jam it is about, while the call runs. */
  jam?: Jam;
  /** The raft it is about. It stays on show after the end as long as the people do. */
  raft?: Raft;
  /** Cars that hunt or flee because of it, on show until the list is empty, and the ways they will take next. */
  readonly chasers?: readonly Driver[];
  ways?(): Rusher[];
  /** Seats it will still need. */
  needs?(): number;
  /** 0…1. The time bonus, when it is not simply the share of time left. */
  bonus?(): number;
  /** The tank was low when it came in, so the pilot is told. */
  lowFuel: boolean;
  /** Returns the last radio line with the result once it is over. After that it is not called again. */
  step(turn: Turn): { result: 'won' | 'lost'; text: string } | null;
  /** Called instead once it is over, while its people or fires are still on show. */
  after?(around: Pick<Turn, 'heli' | 'street' | 'people'>): void;
}

/** A kind of call. `offer` gets one try per call and returns null when it found no good place this time. */
export interface CallKind { offer(setting: Setting, id: number): Call | null }

export const flat = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);
/** A number that goes from an easy to a hard value as the reputation grows. */
export const harder = (easy: number, hard: number, reputation: number) => easy + (hard - easy) * clamp(reputation / 100, 0, 1);

/**
 * Seconds for a call: `overhead` plus the flight to `first` and `rest` metres after that. New pilots get more, and so does
 * a tank that needs filling on the way.
 */
export const allow = ({ heli, base, reputation }: Pick<Setting, 'heli' | 'base' | 'reputation'>, first: { x: number; z: number }, rest: number, overhead: number) => {
  const route = flat(heli.pos, first) + rest;
  const lowFuel = heli.fuel < (overhead + route / CALLS.pace) / FUEL.lasts + CALLS.reserve;
  const way = lowFuel ? flat(heli.pos, base.pos) + flat(base.pos, first) + rest : route;
  const patience = 1 + (CALLS.patience - 1) * clamp(1 - reputation / CALLS.strictAt, 0, 1);
  return { seconds: Math.round((overhead + way / CALLS.pace) * patience + (lowFuel ? CALLS.refuel : 0)), lowFuel, route };
};

/** Lets people who cheer calm down after a while. Call it once per step. */
export const calming = () => {
  const since = new Map<Actor, number>();
  return (people: readonly Actor[]) => {
    for (const a of people) {
      if (a.state !== Person.cheer) continue;
      const t = (since.get(a) ?? 0) + DT;
      since.set(a, t);
      if (t > CALLS.cheer) a.state = Person.stand;
    }
  };
};

/** Picks a random line, never the same one of a list twice in a row. */
export const picker = (rng: () => number) => {
  const last = new Map<readonly unknown[], unknown>();
  return <T>(lines: readonly T[]): T => {
    const fresh = lines.filter((l) => lines.length < 2 || l !== last.get(lines)), line = fresh[Math.floor(rng() * fresh.length)]!;
    last.set(lines, line);
    return line;
  };
};
