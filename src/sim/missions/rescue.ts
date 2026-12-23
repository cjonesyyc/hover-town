import { Person, Surface, type Mission, type Vec3 } from '../../contracts/index.ts';
import { contains, overlap } from '../buildings.ts';
import { clamp, wrapAngle } from '../math.ts';
import { flowAt, riverOf, type Drift } from '../river.ts';
import { DT, GROUND, MEDEVAC, RESCUE } from '../tuning.ts';
import { allow, calming, flat, harder, picker, type Actor, type Call, type CallKind, type Raft, type Setting, type Turn } from './call.ts';
import { RESCUE_LINES as LINES } from './radio.ts';
import { canLand, canStand, placeName } from './site.ts';

type Place = { x: number; z: number };
type Finder = Pick<Setting, 'world' | 'findPrisms'>;

/** The nearest place on the bank where a helicopter can land and people can get out. */
export const bankNear = ({ world, findPrisms }: Finder, from: Place, furthest: number): Place | null => {
  const near = findPrisms(from.x, from.z, furthest + 20);
  const { minX, maxX, minZ, maxZ } = world.bounds;
  for (let r = RESCUE.bankNear; r <= furthest; r += 8) for (let i = 0, n = Math.ceil(r / 2.5); i < n; i++) {
    const a = (i / n) * 2 * Math.PI, x = from.x + Math.cos(a) * r, z = from.z + Math.sin(a) * r;
    // Not on a road: that would only make a traffic jam.
    if (world.surfaceAt(x, z) === Surface.water || world.surfaceAt(x, z) === Surface.paved) continue;
    if (x < minX + 30 || x > maxX - 30 || z < minZ + 30 || z > maxZ - 30) continue;
    const close = near.filter((p) => overlap(p, x, z, RESCUE.bankRoom));
    if (canLand(world, close, x, z) && !close.length) return { x, z };
  }
  return null;
};

const offer = (setting: Setting, id: number): Call | null => {
  const { world, heli, rng, reputation, seats, findPrisms } = setting;
  if (seats < 1) return null;
  const river = riverOf(world), count = river.spots.length / 2;
  if (!count) return null;
  const spot = Math.floor(rng() * count), start = { x: river.spots[spot * 2]!, z: river.spots[spot * 2 + 1]! };
  // Small worlds have less room, so the distances there shrink with them.
  const size = world.bounds.maxX - world.bounds.minX, away = flat(heli.pos, start);
  if (away < Math.min(RESCUE.near, size / 5) || away > harder(RESCUE.far, RESCUE.farHard, reputation)) return null;
  // Any number that fits, the more the better known the pilot is.
  const people = 1 + Math.floor(Math.min(0.999, rng() * harder(1, 1.4, reputation)) * seats);
  const speed = harder(RESCUE.slow, RESCUE.fast, reputation) * (0.75 + rng() * 0.5);
  const { seconds, lowFuel, route } = allow(setting, start, 0, RESCUE.overhead + people * RESCUE.perPerson);
  const metres = speed * seconds * RESCUE.margin;
  if (river.left(spot) < metres) return null;
  const drift = river.drift(spot, metres);
  if (!drift || drift.spare(0) < 4) return null;
  // Open sky for the first part, so nobody has to begin under a bridge, and a bank to go to all along.
  const clear = Math.min(harder(RESCUE.openSky, RESCUE.openSkyHard, reputation), metres / 2);
  for (let s = 0; s < clear; s += 10) { const p = flowAt(drift, s); if (findPrisms(p.x, p.z, 12).some((q) => overlap(q, p.x, p.z, 12))) return null; }
  for (const share of [0, 0.35, 0.7]) if (!bankNear(setting, flowAt(drift, metres * share), RESCUE.bankFar)) return null;
  return begin(setting, id, drift, speed, people, { seconds, lowFuel, route });
};
export const rescue: CallKind = { offer };

/** Seats on the raft, metres to the front and to the right of its middle. */
const SEATS = [[-0.7, -0.3], [0.8, 0.3], [0.1, -0.45], [-1.4, 0.35]] as const;

const begin = (setting: Setting, id: number, drift: Drift, speed: number, count: number, { seconds, lowFuel, route }: { seconds: number; lowFuel: boolean; route: number }): Call => {
  const { world, rng, reputation, findPrisms } = setting;
  const pick = picker(rng);
  const at = flowAt(drift, 0);
  const raft: Raft = { id, pos: { x: at.x, y: world.heightAt(at.x, at.z), z: at.z }, heading: rng() * 2 * Math.PI, vel: { x: at.ux * speed, z: at.uz * speed }, waiting: count, aboard: 0 };
  /** Metres along its way and beside it, and the extra speed that rotor wash gave it. */
  let s = 0, beside = 0, push = { x: 0, z: 0 }, spin = (rng() < 0.5 ? -1 : 1) * RESCUE.spin;
  /** 0…1: how near it is to tipping over. */
  let wobble = 0;
  const people: Actor[] = Array.from({ length: count }, () => ({ ...raft.pos, state: Person.sit }));
  /** Those on the raft, whoever is on the ladder, those aboard, and those who got out or swam, with where they go. */
  const sitting = [...people];
  let climber: { who: Actor; up: number } | null = null;
  const aboard: Actor[] = [], walking = new Map<Actor, { to: Place; then: Actor['state'] }>();
  const climb = harder(RESCUE.climb, RESCUE.climbHard, reputation);
  const calm = calming(), said = new Set<string>();
  const town = placeName(world, at.x, at.z);
  const mission: Mission = {
    id, type: 'rescue', stage: 'reach', target: { ...raft.pos }, radius: RESCUE.radius, place: town, timeLeft: seconds, timeLimit: seconds,
    reward: Math.round((RESCUE.pay + RESCUE.payEach * (count - 1)) * clamp(route / RESCUE.usual, RESCUE.easiest, RESCUE.hardest)), status: 'active', progress: 0,
  };
  /** Seconds held steady over the raft, off the ground, and since the last person got out. */
  let steady = 0, high = 0, gone = 0, spoke = -Infinity, aloft = 0, busy = 0, hinted = false, warned = -Infinity, warnedFirst = Infinity, clock = 0;

  /** The river carries it; the wash of a low helicopter blows it away from under it and turns it round. */
  const float = (heli: Pick<Turn['heli'], 'pos' | 'vel' | 'grounded' | 'wrecked'> | null) => {
    const flow = flowAt(drift, s), left = drift.path.length - s;
    if (heli && !heli.wrecked && !heli.grounded) {
      const dx = raft.pos.x - heli.pos.x, dz = raft.pos.z - heli.pos.z, off = Math.hypot(dx, dz), up = heli.pos.y - raft.pos.y;
      const wash = clamp(1 - (up - RESCUE.washLow) / (RESCUE.washHigh - RESCUE.washLow), 0, 1) * (off < RESCUE.washPeak ? off / RESCUE.washPeak : clamp(1 - (off - RESCUE.washPeak) / RESCUE.washFar, 0, 1));
      if (off > 0.01) { push.x += (dx / off) * wash * RESCUE.wash * DT; push.z += (dz / off) * wash * RESCUE.wash * DT; }
      spin += Math.sign(spin) * wash * RESCUE.washSpin * DT;
      // A fast, low pass makes waves.
      const rush = clamp((Math.hypot(heli.vel.x - raft.vel.x, heli.vel.z - raft.vel.z) - RESCUE.calm) / (RESCUE.wild - RESCUE.calm), 0, 1);
      wobble += rush * clamp(1 - off / RESCUE.waves, 0, 1) * clamp(1 - (up - RESCUE.washLow) / RESCUE.waves, 0, 1) * (DT / RESCUE.tip);
      // The first time is only ever a warning.
      if (clock - warnedFirst < RESCUE.mercy) wobble = Math.min(wobble, RESCUE.nearly);
    }
    wobble = Math.max(0, wobble - DT * RESCUE.settle);
    const keep = Math.exp(-DT / RESCUE.washFades);
    push = { x: push.x * keep, z: push.z * keep };
    spin = Math.sign(spin) * (RESCUE.spin + (Math.abs(spin) - RESCUE.spin) * keep);
    // At the end of its way it turns round in a quiet corner.
    const along = Math.min(speed, left / 6) + clamp(push.x * flow.ux + push.z * flow.uz, -speed * 0.8, RESCUE.pushMost);
    const spare = drift.spare(s), across = clamp(-push.x * flow.uz + push.z * flow.ux, -RESCUE.pushMost, RESCUE.pushMost) - beside * RESCUE.back;
    s = clamp(s + along * DT, 0, drift.path.length);
    beside = clamp(beside + across * DT, -spare, spare);
    const p = flowAt(drift, s), x = p.x - p.uz * beside, z = p.z + p.ux * beside;
    raft.vel = { x: (x - raft.pos.x) / DT, z: (z - raft.pos.z) / DT };
    raft.pos = { x, y: world.heightAt(x, z), z };
    raft.heading = wrapAngle(raft.heading + spin * DT);
    const sin = Math.sin(raft.heading), cos = Math.cos(raft.heading);
    sitting.forEach((a, i) => {
      const [f, r] = SEATS[i % SEATS.length]!;
      Object.assign(a, { x: x + f * sin + r * cos, y: raft.pos.y + 0.2, z: z - f * cos + r * sin, state: Person.sit });
    });
  };

  /** Everybody who is out walks or swims to where they were going. */
  const stroll = () => {
    for (const [a, { to, then }] of walking) {
      const left = flat(a, to), wet = world.surfaceAt(a.x, a.z) === Surface.water, step = (wet ? RESCUE.swim : MEDEVAC.stroll) * DT;
      if (left <= step) { a.state = then; walking.delete(a); continue; }
      a.x += ((to.x - a.x) / left) * step;
      a.z += ((to.z - a.z) / left) * step;
      // Swimmers are in it up to the shoulders.
      a.y += clamp(world.heightAt(a.x, a.z) - (wet ? RESCUE.deep : 0) - a.y, -2 * DT, 2 * DT);
      a.state = wet ? Person.run : Person.walk;
    }
  };
  /** The raft is no place to be any more: all swim to the nearest bank, wet and grumpy. */
  const swim = () => {
    if (climber) sitting.push(climber.who);
    climber = null;
    raft.waiting = 0;
    let shore: Place = raft.pos;
    const near = findPrisms(raft.pos.x, raft.pos.z, 170);
    search: for (let r = 6; r < 150; r += 3) for (let i = 0; i < 32; i++) {
      const x = raft.pos.x + Math.cos((i * Math.PI) / 16) * r, z = raft.pos.z + Math.sin((i * Math.PI) / 16) * r;
      if (canStand(world, near, x, z)) { shore = { x, z }; break search; }
    }
    sitting.splice(0).forEach((a, i) => walking.set(a, { to: { x: shore.x + (i % 2) * 1.5, z: shore.z + (i >> 1) * 1.5 }, then: Person.stand }));
  };

  const toRaft = (turn: Turn, text: string | null) => { mission.stage = 'reach'; mission.place = town; mission.progress = 0; mission.radius = RESCUE.radius; steady = 0; if (text) turn.say(text); };
  const toBank = (turn: Turn, text: string) => {
    const bank: Vec3 | Place = bankNear(setting, turn.heli.pos, RESCUE.bankFar) ?? bankNear(setting, turn.heli.pos, 800) ?? setting.base.pos;
    Object.assign(mission, { stage: 'deliver', target: { x: bank.x, y: world.heightAt(bank.x, bank.z), z: bank.z }, radius: RESCUE.bank, place: placeName(world, bank.x, bank.z), progress: 0 });
    hinted = false;
    turn.say(text);
  };

  /** Over the raft: one after the other they climb the ladder. */
  const lift = (turn: Turn) => {
    const { heli: h } = turn, off = flat(h.pos, raft.pos), up = h.pos.y - raft.pos.y;
    const rush = Math.hypot(h.vel.x - raft.vel.x, h.vel.z - raft.vel.z), flying = !h.grounded && !h.wrecked;
    const once = (key: string, text: string) => { if (!said.has(key)) { said.add(key); turn.say(text); } };
    if (climber) {
      const { who } = climber;
      if (!flying || rush > RESCUE.shake || up > RESCUE.dizzy) {
        sitting.push(who);
        climber = null;
        steady = 0;
        if (flying) turn.emit({ t: 'overboard', at: { ...raft.pos } });
        turn.say(LINES.fell);
      } else {
        climber.up = Math.min(1, climber.up + DT / climb);
        const low = h.pos.y - RESCUE.ladder, high = h.pos.y - 1.6, step = 6 * DT;
        // From the raft to the ladder in one stride, then up.
        who.x += clamp(h.pos.x - who.x, -step, step) + h.vel.x * DT;
        who.z += clamp(h.pos.z - who.z, -step, step) + h.vel.z * DT;
        who.y = Math.max(raft.pos.y + 0.2, low + (high - low) * climber.up);
        who.state = Person.climb;
        if (climber.up >= 1) {
          climber = null;
          steady = 0;
          raft.waiting--;
          aboard.push(who);
          people.splice(people.indexOf(who), 1);
          turn.board(1);
          turn.emit({ t: 'board', at: { x: who.x, y: who.y, z: who.z } });
          if (!sitting.length) return toBank(turn, pick(LINES.aboard));
          if (turn.seats < 1) return toBank(turn, LINES.fullUp);
          turn.say(pick(LINES.next));
        }
      }
    } else if (flying) {
      const over = off <= RESCUE.radius, low = up <= RESCUE.high;
      if (off < 60 && up < 60) once('how', LINES.howTo);
      // Only for somebody who waits up there, not for one on the way down.
      high = over && !low && turn.seats > 0 && h.vel.y > -0.5 ? high + DT : 0;
      if (high > RESCUE.hint) once('high', LINES.high);
      if (over && turn.seats < 1) once('full', LINES.full);
      else if (over && !low) steady = 0;
      else if (over && rush <= RESCUE.still) {
        steady = Math.max(0, steady) + DT;
        if (steady >= RESCUE.grab) {
          // The one nearest to the ladder.
          const who = sitting.reduce((a, b) => (flat(a, h.pos) <= flat(b, h.pos) ? a : b));
          sitting.splice(sitting.indexOf(who), 1);
          climber = { who, up: 0 };
          if (mission.stage === 'reach') {
            mission.stage = 'board';
            if (clock - spoke > RESCUE.chatter) { spoke = clock; turn.say(pick(LINES.climbing)); }
          }
        }
      } else steady = Math.max(0, steady - DT);
      gone = mission.stage === 'board' && !climber && up > RESCUE.high + RESCUE.away ? gone + DT : 0;
      if (mission.stage === 'board' && !climber && (off > RESCUE.radius * 2.5 || gone > RESCUE.awayFor)) {
        gone = 0;
        const quiet = clock - spoke < RESCUE.chatter;
        if (!quiet) spoke = clock;
        return toRaft(turn, quiet ? null : pick(LINES.left));
      }
    } else if (mission.stage === 'board') return toRaft(turn, pick(LINES.left));
    if (mission.stage === 'board') mission.progress = clamp((count - raft.waiting + (climber?.up ?? 0)) / count, 0, 1);
    if (wobble > 0.4 && clock - warned > RESCUE.scold) { warned = clock; warnedFirst = Math.min(warnedFirst, clock); turn.say(LINES.wobble); }
    if (flying && off < 40) {
      const ahead = flowAt(drift, Math.min(drift.path.length, s + RESCUE.lookAhead));
      if (findPrisms(ahead.x, ahead.z, 0).some((p) => p.deck && contains(p, ahead.x, ahead.z))) once(`bridge${Math.floor(s / 90)}`, LINES.bridge);
    }
    if (mission.timeLeft < 40) once('hurry', LINES.hurry);
  };

  /** On the bank: out they get, one after the other. True when all are. */
  const letOut = (turn: Turn): boolean => {
    const { pos, heading } = turn.heli;
    busy += DT;
    const total = aboard.length + walking.size;
    mission.progress = clamp((total - aboard.length + busy / RESCUE.getOut) / Math.max(1, total), 0, 1);
    if (busy < RESCUE.getOut) return false;
    busy = 0;
    const who = aboard.shift()!;
    const beside = (turned: number, far: number) => ({ x: pos.x + Math.cos(heading + turned) * far, z: pos.z + Math.sin(heading + turned) * far });
    const near = findPrisms(pos.x, pos.z, 16), fan = aboard.length * 0.35;
    const side = [0, Math.PI, Math.PI / 2, -Math.PI / 2].map((a) => a + fan).find((a) => { const off = beside(a, MEDEVAC.door + MEDEVAC.walkOff); return canStand(world, near, off.x, off.z); }) ?? fan;
    const out = beside(side, MEDEVAC.door), at = { ...out, y: world.heightAt(out.x, out.z) };
    people.push(Object.assign(who, at, { state: Person.walk }));
    walking.set(who, { to: beside(side, MEDEVAC.door + MEDEVAC.walkOff), then: Person.cheer });
    turn.board(-1);
    turn.emit({ t: 'unboard', at });
    return !aboard.length;
  };

  return {
    mission, people, raft, lowFuel,
    needs: () => raft.waiting,
    opening: pick(LINES.call)(town, count),
    after: () => { float(null); stroll(); calm(people); },
    step: (turn) => {
      const { heli: h, events } = turn, lose = (text: string) => {
        turn.board(-aboard.length);
        aboard.length = 0;
        swim();
        return { result: 'lost', text } as const;
      };
      clock += DT;
      raft.aboard = aboard.length;
      calm(people);
      stroll();
      const hit = events.some((e) => (e.t === 'crash' || e.t === 'splash') && flat(e.at, raft.pos) < RESCUE.waves);
      float(h);
      if (aboard.length && events.some((e) => e.t === 'crash')) return lose(pick(LINES.crashed));
      if (aboard.length && events.some((e) => e.t === 'tow')) return lose(LINES.towed);
      if (raft.waiting && (wobble >= 1 || hit)) { turn.emit({ t: 'overboard', at: { ...raft.pos } }); return lose(pick(LINES.tipped)); }
      if (raft.waiting && turn.water.some((w) => flat(w, raft.pos) < 5) && !said.has('wet')) { said.add('wet'); turn.say(LINES.wet); }

      aloft = h.grounded && !h.wrecked ? 0 : aloft + DT;
      const down = aloft === 0 && Math.hypot(h.vel.x, h.vel.z) < MEDEVAC.still;
      if (mission.stage === 'reach' || mission.stage === 'board') {
        mission.target = { ...raft.pos };
        // Nobody is left behind while somebody is on the ladder.
        if (!climber) mission.timeLeft -= DT;
        lift(turn);
      } else if (mission.stage === 'deliver') {
        // With all of them safe there is no hurry any more.
        if (raft.waiting) mission.timeLeft -= DT;
        if (!down) hinted = false;
        else if (flat(h.pos, mission.target) <= mission.radius && Math.abs(h.pos.y - GROUND.skids - world.heightAt(h.pos.x, h.pos.z)) < 1) {
          mission.stage = 'unload';
          busy = 0;
          turn.say(pick(LINES.unloading));
        } else if (!hinted) { hinted = true; turn.say(LINES.wrongPlace); }
      } else if (aloft > MEDEVAC.leaving) {
        mission.stage = 'deliver';
        mission.progress = 0;
        turn.say(LINES.leftBank);
      } else if (letOut(turn)) {
        if (!raft.waiting) { mission.progress = 1; return { result: 'won', text: pick(LINES.won) }; }
        toRaft(turn, LINES.again);
      }
      if (mission.timeLeft > 0 || !raft.waiting) return null;
      mission.timeLeft = 0;
      return lose(pick(LINES.tooLate));
    },
  };
};
