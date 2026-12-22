import { createRng, type GameEvent, type Heli, type Mission, type Place, type World } from '../../contracts/index.ts';
import type { Prism } from '../buildings.ts';
import { roadsOf } from '../roads.ts';
import type { Slots } from '../slots.ts';
import { CALLS, DT } from '../tuning.ts';
import type { Actor, Call, CallKind } from './call.ts';
import { medevac } from './medevac.ts';

/** Every kind of call there is. A new kind needs its own file and a place in this list. */
const KINDS: readonly CallKind[] = [medevac];

/** Chooses when and where calls come in, runs them, pays for them, and shows their people. */
export const createDirector = (world: World, seed: number, base: Place, findPrisms: (x: number, z: number, r: number) => Prism[], slots: Slots, seats: number) => {
  const rng = createRng(seed ^ 0xca115);
  const roads = roadsOf(world);
  let running: Call[] = [];
  let finished: { mission: Mission; left: number }[] = [];
  /** Everybody on show and their slots; those of finished calls stay until the player is gone. */
  let cast: { actor: Actor; slot: number; call: Call }[] = [];
  let untilNext: number = CALLS.first;
  let offered = 0;
  let damage = 0;

  /** The people of calls in progress: cars stop for them. */
  const people = () => running.flatMap((c) => c.people);

  const step = (heli: Heli, events: GameEvent[], board: (people: number) => void): { missions: Mission[]; paid: number } => {
    let paid = 0;
    const now = events.slice();
    const harm = Math.max(0, heli.damage - damage);
    damage = heli.damage;
    finished = finished.filter((f) => (f.left -= DT) > 0);
    const before = running;
    running = running.filter((call) => {
      const { mission } = call;
      const end = call.step({
        heli, events: now, harm, seats: seats - heli.passengers, board,
        say: (text) => events.push({ t: 'update', mission: mission.id, text }),
        emit: (e) => events.push(e),
      });
      if (!end) return true;
      mission.status = end.result;
      if (end.result === 'won') {
        const share = 1 + (CALLS.bonus * mission.timeLeft) / mission.timeLimit;
        mission.reward = Math.round((mission.reward * share) / CALLS.round) * CALLS.round;
        paid += mission.reward;
      }
      events.push({ t: 'missionEnd', mission: mission.id, text: end.text });
      finished.push({ mission, left: CALLS.linger });
      untilNext = CALLS.pauseShortest + rng() * (CALLS.pauseLongest - CALLS.pauseShortest);
      return false;
    });
    untilNext -= DT;
    // A pilot in a wreck has other worries.
    for (let i = 0; i < CALLS.tries && untilNext <= 0 && running.length < CALLS.most && !heli.wrecked; i++) {
      const kind = KINDS[Math.floor(rng() * KINDS.length)]!;
      const call = kind.offer({ world, roads, rng, findPrisms, base, heli, earlier: offered }, offered + 1);
      if (!call) continue;
      offered++;
      running.push(call);
      events.push({ t: 'dispatch', mission: call.mission.id, text: call.opening });
    }

    for (const call of new Set(cast.map((c) => c.call))) if (!running.includes(call)) call.after?.();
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
    for (const { actor, slot } of cast) slots.put(slot, actor.x, actor.y, actor.z, actor.state);
    return { missions: [...running.map((c) => c.mission), ...finished.map((f) => f.mission)].map((m) => ({ ...m, target: { ...m.target } })), paid };
  };
  return { step, people };
};
