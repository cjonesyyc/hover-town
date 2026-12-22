import type { GameEvent, Heli, Mission, PersonState, Place, Vec3, World } from '../../contracts/index.ts';
import type { Prism } from '../buildings.ts';
import type { Roads } from '../roads.ts';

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
}

/** What a running call sees and may do during one step. */
export interface Turn {
  heli: Readonly<Heli>;
  /** What happened to the helicopter in this step. */
  events: readonly GameEvent[];
  /** Points of damage taken in this step. */
  harm: number;
  /** Free seats. */
  seats: number;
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
  /** Returns the last radio line with the result once it is over. After that it is not called again. */
  step(turn: Turn): { result: 'won' | 'lost'; text: string } | null;
  /** Called instead once it is over, while its people are still on show. */
  after?(): void;
}

/** A kind of call. `offer` gets one try per call and returns null when it found no good place this time. */
export interface CallKind { offer(setting: Setting, id: number): Call | null }
