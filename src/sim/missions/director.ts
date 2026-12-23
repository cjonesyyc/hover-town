import { createRng, type GameEvent, type Heli, type Mission, type Place, type World } from '../../contracts/index.ts';
import type { Splash } from '../bucket.ts';
import type { Prism } from '../buildings.ts';
import { NEW_KINDS, UNLOCKS, type Career, type NewKind } from '../career.ts';
import type { Driver, Street } from '../chase.ts';
import { riverOf } from '../river.ts';
import { roadsOf } from '../roads.ts';
import type { Slots } from '../slots.ts';
import type { Rusher } from '../traffic.ts';
import { CALLS, CHINOOK, DT } from '../tuning.ts';
import { flat, type Actor, type Call, type CallKind, type Cause, type Fire, type Jam, type Raft } from './call.ts';
import { fire } from './fire.ts';
import { jam } from './jam.ts';
import { medevac } from './medevac.ts';
import { pursuit } from './pursuit.ts';
import { rescue } from './rescue.ts';
import { LOW_FUEL, NEW_KIND_LINES, UNLOCK_LINES } from './radio.ts';

/** Every kind of call there is. A new kind needs its own file and a place in this list. */
const KINDS: Record<Mission['type'], CallKind> = { medevac, fire, jam, rescue, pursuit };
type Kind = keyof typeof KINDS;

export interface Around {
  heli: Heli;
  /** This step's events; the calls add theirs. */
  events: GameEvent[];
  reputation: number;
  /** Seats of the helicopter, taken or not. */
  seats: number;
  water: readonly Splash[];
  /** Cars standing close to a helicopter that is parked on the ground. */
  waiting: number;
  /** The traffic. */
  street: Street;
  /** What a call won now is paid, as a multiple. */
  pays: number;
  board(people: number): void;
}

/**
 * Chooses when and where calls come in, runs them, pays for them, and shows their people. The career so far
 * says how many calls there were and which unlocks were announced; `luck` decides everything random.
 */
export const createDirector = (world: World, luck: number, base: Place, findPrisms: (x: number, z: number, r: number) => Prism[], slots: Slots, career: Pick<Career, 'calls' | 'heard' | 'news' | 'met' | 'recent'>) => {
  let offered = career.calls, { heard, news } = career, met: readonly NewKind[] = career.met, quiet = 0;
  const rng = createRng(luck ^ 0xca115);
  const roads = roadsOf(world);
  // Looked at now, so the first of these calls does not make the picture stop.
  // No roads, no calls.
  if (world.graph.edges.length) { riverOf(world); roads.middle(0); }
  const between = (a: number, b: number) => a + rng() * (b - a);
  let running: Call[] = [];
  /** Calls that are over but still have people or fires on show. */
  let ended: Call[] = [];
  let finished: { mission: Mission; left: number }[] = [];
  /** Everybody on show and their slots; those of finished calls stay until the player is gone. */
  let cast: { actor: Actor; slot: number; call: Call }[] = [];
  let untilNext: number = CALLS.first;
  let damage = 0;
  /** The kind being looked for, the trouble it is about, and the places tried so far. */
  let wanted: { kind: Kind; cause?: Cause; tries: number; skip: readonly Kind[] } | null = null;
  let recent: readonly Kind[] = career.recent;
  const remember = (kind: Kind) => { recent = [...recent, kind].slice(-CALLS.overdue); };
  /** Calls since a kind last came; at least as many as are remembered. */
  const waits = (kind: Kind) => { const i = recent.lastIndexOf(kind); return i < 0 ? recent.length : recent.length - 1 - i; };
  let troubles: (Cause & { left: number; call: Call | null })[] = [];
  let parked = 0;
  const age = new Map<Call, number>();

  /** The people of calls in progress: cars stop for them. */
  const people = () => running.flatMap((c) => c.people);
  const fires = (): Fire[] => [...running, ...ended].flatMap((c) => c.fires ?? []);
  const jams = (): Jam[] => running.flatMap((c) => (c.jam ? [c.jam] : []));

  const rafts = (): Raft[] => [...running, ...ended].flatMap((c) => (c.raft ? [c.raft] : []));
  const chasers = (): Driver[] => [...running, ...ended].flatMap((c) => c.chasers ?? []);
  const rushers = (): Rusher[] => [...running, ...ended].flatMap((c) => (c.chasers?.length ? c.ways?.() ?? [] : []));
  /** The nearest raft within r metres with somebody still on it. */
  const raftNear = (at: { x: number; z: number }, r: number): Raft | null => running.reduce<Raft | null>((best, { raft }) => (raft?.waiting && flat(raft.pos, at) < Math.min(r, best ? flat(best.pos, at) : Infinity) ? raft : best), null);
  /** Is somebody from a raft in the helicopter? */
  const carrying = (): boolean => running.some(({ raft }) => !!raft?.aboard);

  /** Newer kinds come with some reputation, or simply after a few calls. */
  const comes = (kind: NewKind, reputation: number) => reputation >= CALLS.unlocks[kind] || offered >= CALLS.anyway[kind];
  /** `skip`: kinds there was no place for just now. */
  const choose = (reputation: number, skip: readonly Kind[] = []): NonNullable<typeof wanted> => {
    // Everybody starts with the same kind, the one that needs only flying and landing.
    if (offered === 0 && !skip.length) return { kind: 'medevac', tries: 0, skip };
    // Then nobody waits long for something they have never done.
    const fresh = NEW_KINDS.find((k) => !skip.includes(k) && offered >= CALLS.anyway[k] && !met.includes(k));
    if (fresh) return { kind: fresh, tries: 0, skip };
    const kinds = (Object.keys(KINDS) as Kind[]).filter((k) => !skip.includes(k) && (k !== 'fire' || reputation >= CALLS.fires) && ((k !== 'rescue' && k !== 'pursuit') || comes(k, reputation)));
    // No place for any of them: start over.
    if (!kinds.length) return { kind: 'medevac', tries: 0, skip: [] };
    const overdue = kinds.find((k) => waits(k) >= CALLS.overdue);
    if (overdue) return { kind: overdue, tries: 0, skip };
    // Never one jam right after another.
    const cause = recent.at(-1) === 'jam' ? undefined : troubles.find((t) => !running.some((c) => c.jam && flat(c.jam, t) < 200));
    if (cause && rng() < CALLS.caused) { troubles = troubles.filter((t) => t !== cause); return { kind: 'jam', cause, tries: 0, skip }; }
    const weights = kinds.map((k) => CALLS.often[k] * (CALLS.again + CALLS.waited * waits(k)));
    let pick = rng() * weights.reduce((sum, w) => sum + w, 0);
    return { kind: kinds.find((_, i) => (pick -= weights[i]!) < 0) ?? 'medevac', tries: 0, skip };
  };

  const step = ({ heli, events, reputation, seats, water, waiting, street, pays, board }: Around): { missions: Mission[]; paid: number; credit: number } => {
    let paid = 0, credit = 0, aboard = heli.passengers;
    const now = events.slice();
    const harm = Math.max(0, heli.damage - damage);
    damage = heli.damage;
    const room = CALLS.room.filter((r) => reputation >= r).length;
    finished = finished.filter((f) => (f.left -= DT) > 0);
    const before = running, everybody = people();
    running = running.filter((call) => {
      const { mission } = call;
      const say = (text: string) => events.push({ t: 'update', mission: mission.id, text });
      const old = age.get(call)!;
      age.set(call, old + DT);
      if (call.lowFuel && old < CALLS.hint && old + DT >= CALLS.hint) events.push({ t: 'update', mission: 0, text: LOW_FUEL });
      const end = call.step({
        heli, events: now, harm, seats: seats - aboard, water, say, street, people: everybody,
        board: (n) => { aboard += n; board(n); },
        emit: (e) => events.push(e),
      });
      if (!end) return true;
      mission.status = end.result;
      const untouched = mission.stage === 'reach' && before.length > 1;
      credit += end.result === 'won' ? CALLS.won[mission.type] : untouched ? 0 : -CALLS.lost[mission.type];
      if (end.result === 'won') {
        const share = 1 + CALLS.bonus * (call.bonus?.() ?? mission.timeLeft / mission.timeLimit);
        mission.reward = Math.round((mission.reward * share * pays) / CALLS.round) * CALLS.round;
        paid += mission.reward;
      }
      events.push({ t: 'missionEnd', mission: mission.id, text: end.text });
      finished.push({ mission, left: CALLS.linger });
      ended.push(call);
      age.delete(call);
      untilNext = between(CALLS.pauseShortest, CALLS.pauseLongest);
      return false;
    });

    // Drivers held up by a parked helicopter do not simply forget it.
    parked = heli.grounded && waiting >= CALLS.parkedCars ? parked + DT : heli.grounded ? parked : 0;
    if (parked > CALLS.parkedTime) {
      parked = -Infinity;
      troubles.push({ x: heli.pos.x, z: heli.pos.z, why: 'parked', left: CALLS.trouble, call: null });
    }
    troubles = troubles.filter((t) => (t.call && running.includes(t.call)) || (t.left -= DT) > 0);

    if (running.length < room) untilNext -= DT;
    // A pilot in a wreck has other worries.
    for (let i = 0; i < CALLS.tries && untilNext <= 0 && running.length < room && !heli.wrecked; i++) {
      wanted ??= choose(reputation);
      const { kind, cause } = wanted;
      const call = KINDS[kind].offer({
        world, roads, rng, findPrisms, base, heli, earlier: offered, reputation, seats: seats - aboard - running.reduce((sum, c) => sum + (c.needs?.() ?? 0), 0), burning: new Set(fires().map((f) => f.building)), ...(cause ? { cause } : {}),
      }, offered + 1);
      if (!call) {
        // Not every world has room for every kind.
        if (++wanted.tries >= CALLS.persist / (cause ? 5 : 1)) {
          wanted = choose(reputation, [...wanted.skip, kind]);
        }
        continue;
      }
      wanted = null;
      remember(kind);
      offered++;
      if ((kind === 'rescue' || kind === 'pursuit') && !met.includes(kind)) met = [...met, kind];
      running.push(call);
      age.set(call, 0);
      events.push({ t: 'dispatch', mission: call.mission.id, text: call.opening });
      if (kind === 'fire' || (kind === 'medevac' && rng() < CALLS.crowd)) {
        const { x, z } = call.mission.target;
        troubles.push({ x, z, why: kind === 'fire' ? 'fire' : 'patient', left: CALLS.trouble, call });
      }
      untilNext = between(CALLS.nextShortest, CALLS.nextLongest);
    }

    // What a better name has unlocked, in a pause and well before the next call.
    quiet = events.some((e) => 'text' in e) ? 0 : quiet + DT;
    if (quiet > CALLS.quiet && !heli.wrecked && (running.length >= room || untilNext > CALLS.quiet)) {
      const kind = NEW_KINDS[news];
      let text: string | null = null;
      if (heard < UNLOCKS.length && reputation >= UNLOCKS[heard]!) text = UNLOCK_LINES[heard++]!;
      // No news for somebody who has had one already.
      else if (kind && (met.includes(kind) || reputation >= CALLS.unlocks[kind])) { text = met.includes(kind) ? null : NEW_KIND_LINES[news]!; news++; }
      if (text) { events.push({ t: 'update', mission: 0, text }); quiet = 0; }
    }

    for (const call of ended) if (!before.includes(call)) call.after?.({ heli, street, people: everybody });
    cast = cast.filter(({ actor, slot, call }) => {
      const stays = call.people.includes(actor)
        && (running.includes(call) || Math.hypot(actor.x - heli.pos.x, actor.y - heli.pos.y, actor.z - heli.pos.z) < CALLS.forget);
      if (!stays) slots.free(slot);
      return stays;
    });
    // Including calls that ended in this step: somebody may just have got out.
    for (const call of new Set([...before, ...running])) for (const actor of call.people) {
      if (cast.some((c) => c.actor === actor)) continue;
      const slot = slots.take(actor.x, actor.z);
      if (slot >= 0) cast.push({ actor, slot, call });
    }
    ended = ended.filter((call) => call.fires?.length || call.chasers?.length || cast.some((c) => c.call === call));
    for (const { actor, slot } of cast) slots.put(slot, actor.x, actor.y, actor.z, actor.state);
    return { missions: [...running.map((c) => c.mission), ...finished.map((f) => f.mission)].map((m) => ({ ...m, target: { ...m.target } })), paid, credit };
  };
  /** Are the first calls of the career over? */
  const settled = (): boolean => offered >= CHINOOK.calmCalls && !running.some((c) => c.mission.id <= CHINOOK.calmCalls);
  return { step, settled, people, fires, jams, rafts, chasers, rushers, raftNear, carrying, get offered() { return offered; }, get heard() { return heard; }, get news() { return news; }, get met(): NewKind[] { return [...met]; }, get recent(): Kind[] { return [...recent]; } };
};
