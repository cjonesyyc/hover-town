import { Person, type Mission, type Place, type Vec3 } from '../../contracts/index.ts';
import { clamp } from '../math.ts';
import { DT, FUEL, GROUND, MEDEVAC } from '../tuning.ts';
import type { Actor, Call, CallKind, Setting, Turn } from './call.ts';
import { MEDEVAC_LINES as LINES } from './radio.ts';
import { canStand, canWalk, placeName, roadside } from './site.ts';

const flat = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);

/** Seconds and difficulty for a flight from the helicopter to the patient to the hospital, with a stop at base if the fuel needs it. */
export const allowance = (heli: { pos: Vec3; fuel: number }, base: Vec3, patient: Vec3, hospital: Vec3) => {
  const last = flat(patient, hospital), route = flat(heli.pos, patient) + last;
  const needed = (MEDEVAC.overhead + route / MEDEVAC.pace) / FUEL.lasts;
  const lowFuel = heli.fuel < needed + MEDEVAC.reserve;
  const way = lowFuel ? flat(heli.pos, base) + flat(base, patient) + last : route;
  return {
    seconds: Math.round(MEDEVAC.overhead + way / MEDEVAC.pace + (lowFuel ? MEDEVAC.refuel : 0)),
    difficulty: clamp(route / MEDEVAC.usual, MEDEVAC.easiest, MEDEVAC.hardest),
    lowFuel,
  };
};

const offer = (setting: Setting, id: number): Call | null => {
  const { world, heli, earlier } = setting;
  const hospitals = world.places.filter((p) => p.kind === 'hospital');
  if (!hospitals.length) return null;
  const site = roadside(setting, heli.pos, earlier ? MEDEVAC.near : MEDEVAC.firstNear, earlier ? MEDEVAC.far : MEDEVAC.firstFar);
  if (!site) return null;
  const hospital = hospitals.reduce((a, b) => (flat(a.pos, site) <= flat(b.pos, site) ? a : b));
  // Small worlds have less room, so the distance kept there shrinks with them.
  const size = world.bounds.maxX - world.bounds.minX;
  if (flat(hospital.pos, site) < Math.min(MEDEVAC.hospital, size / 5)) return null;
  return start(setting, id, hospital, site);
};
export const medevac: CallKind = { offer };

const start = ({ world, heli, base, rng, findPrisms }: Setting, id: number, hospital: Place, site: { x: number; z: number; ux: number; uz: number }): Call => {
  const pick = <T>(lines: readonly T[]): T => lines[Math.floor(rng() * lines.length)]!;
  const on = (x: number, z: number): Vec3 => ({ x, y: world.heightAt(x, z), z });
  const home = { patient: on(site.x, site.z), friend: on(site.x + site.ux * 2, site.z + site.uz * 2) };
  const patient: Actor = { ...home.patient, state: Person.hurt }, friend: Actor = { ...home.friend, state: Person.wave };
  const town = placeName(world, site.x, site.z);
  const { seconds, difficulty, lowFuel } = allowance(heli, base.pos, home.patient, hospital.pos);

  const mission: Mission = {
    id, type: 'medevac', stage: 'reach', target: { ...home.patient }, radius: MEDEVAC.radius, place: town,
    timeLeft: seconds, timeLimit: seconds, reward: Math.round(MEDEVAC.pay * difficulty), status: 'active', progress: 0,
  };
  const people: Actor[] = [patient, friend];
  let untilFuelHint = lowFuel ? 5 : Infinity;
  /** Seconds off the ground, spent climbing in or out, and since the last complaint. */
  let aloft = 0, busy = 0, sinceOuch = Infinity;
  /** Metres the patient had to walk when boarding began. */
  let distance = 0;
  /** One hint per landing, and none for a landing made before the call. */
  let hinted = heli.grounded;
  let wrongPad = false;
  /** Where the patient goes after being delivered. */
  let wayOff: Vec3 | null = null;

  const go = (stage: Mission['stage'], target: Vec3, radius: number, place: string) => {
    Object.assign(mission, { stage, target: { ...target }, radius, place, progress: 0 });
    busy = 0;
    hinted = false;
  };
  /** Moves a person towards a point. True once there. */
  const walk = (a: Actor, x: number, z: number, speed: number, state: Actor['state']): boolean => {
    const left = Math.hypot(x - a.x, z - a.z), step = speed * DT;
    if (left <= step) return true;
    a.x += ((x - a.x) / left) * step;
    a.z += ((z - a.z) / left) * step;
    a.y = world.heightAt(a.x, a.z);
    a.state = state;
    return false;
  };
  const settleDown = () => {
    if (walk(patient, home.patient.x, home.patient.z, MEDEVAC.back, Person.run)) patient.state = Person.hurt;
    if (walk(friend, home.friend.x, home.friend.z, MEDEVAC.back, Person.run)) friend.state = Person.wave;
  };

  const reach = (turn: Turn, down: boolean) => {
    settleDown();
    const { pos } = turn.heli;
    if (!down) { hinted = false; return; }
    if (hinted) return;
    const away = flat(pos, mission.target);
    const level = Math.abs(pos.y - GROUND.skids - mission.target.y) <= MEDEVAC.level;
    const hint = (text: string) => { hinted = true; turn.say(text); };
    if (away <= mission.radius) {
      if (!level || !canWalk(world, findPrisms(pos.x, pos.z, mission.radius), patient.x, patient.z, pos.x, pos.z)) return hint(LINES.noWay);
      if (turn.seats < 1) return hint(LINES.full);
      go('board', home.patient, MEDEVAC.radius, town);
      distance = Math.max(1, flat(pos, patient) - MEDEVAC.door);
      turn.say(pick(LINES.boarding));
    } else if (away < MEDEVAC.almost) hint(LINES.tooFar);
    else if (!wrongPad && flat(pos, hospital.pos) <= hospital.radius) { wrongPad = true; hint(LINES.empty(town)); }
  };

  const board = (turn: Turn, leaving: boolean) => {
    if (leaving) {
      go('reach', home.patient, MEDEVAC.radius, town);
      turn.say(pick(LINES.left));
      return;
    }
    const { pos } = turn.heli;
    /** The point beside the cabin nearest to somebody, a bit to one side for the friend. */
    const door = (a: Actor, room: number) => {
      const d = Math.max(1e-6, flat(a, pos));
      return { x: pos.x + ((a.x - pos.x) / d) * room, z: pos.z + ((a.z - pos.z) / d) * room };
    };
    const p = door(patient, MEDEVAC.door), f = door(friend, MEDEVAC.door + 1);
    const left = flat(patient, p);
    const there = flat(patient, pos) <= MEDEVAC.door || walk(patient, p.x, p.z, MEDEVAC.limp, Person.walk);
    if (flat(friend, pos) <= MEDEVAC.door + 1 || walk(friend, f.x, f.z, MEDEVAC.limp, Person.walk)) friend.state = Person.stand;
    if (there) { patient.state = Person.stand; busy += DT; }
    mission.progress = clamp(0.7 * (1 - (there ? 0 : left) / distance) + (0.3 * busy) / MEDEVAC.climbIn, mission.progress, 1);
    if (busy < MEDEVAC.climbIn) return;
    turn.board(1);
    turn.emit({ t: 'board', at: { x: patient.x, y: patient.y, z: patient.z } });
    people.splice(people.indexOf(patient), 1);
    friend.state = Person.cheer;
    go('deliver', hospital.pos, hospital.radius, hospital.name);
    turn.say(pick(LINES.aboard)(hospital.name));
  };

  const jolts = (turn: Turn) => {
    sinceOuch += DT;
    if (turn.harm <= 0) return;
    mission.timeLeft -= turn.harm * MEDEVAC.jolt;
    if (sinceOuch > MEDEVAC.complain) { sinceOuch = 0; turn.say(pick(LINES.jolt)); }
  };

  const unload = (turn: Turn, leaving: boolean) => {
    if (leaving) {
      go('deliver', hospital.pos, hospital.radius, hospital.name);
      turn.say(pick(LINES.leftPad));
      return null;
    }
    busy += DT;
    mission.progress = clamp(busy / MEDEVAC.unload, 0, 1);
    if (busy < MEDEVAC.unload) return null;
    const { pos, heading } = turn.heli;
    // Out of the right-hand door, or another side when there is a wall.
    const near = findPrisms(pos.x, pos.z, MEDEVAC.door + MEDEVAC.walkOff + 2);
    const beside = (turned: number, far: number) => on(pos.x + Math.cos(heading + turned) * far, pos.z + Math.sin(heading + turned) * far);
    const side = [0, Math.PI, Math.PI / 2, -Math.PI / 2].find((a) => {
      const off = beside(a, MEDEVAC.door + MEDEVAC.walkOff);
      return canStand(world, near, off.x, off.z) && canWalk(world, near, pos.x, pos.z, off.x, off.z);
    }) ?? 0;
    const at = beside(side, MEDEVAC.door);
    wayOff = beside(side, MEDEVAC.door + MEDEVAC.walkOff);
    people.push(Object.assign(patient, at, { state: Person.walk }));
    turn.board(-1);
    turn.emit({ t: 'unboard', at });
    return { result: 'won', text: pick(LINES.won) } as const;
  };

  return {
    mission, people,
    opening: pick(LINES.call)(town),
    // A few proud steps, then a cheer for the pilot.
    after: () => { if (wayOff && walk(patient, wayOff.x, wayOff.z, MEDEVAC.stroll, Person.walk)) patient.state = Person.cheer; },
    step: (turn) => {
      const { heli: h, events } = turn;
      const carrying = mission.stage === 'deliver' || mission.stage === 'unload';
      const lose = (text: string) => {
        if (carrying) turn.board(-1);
        else patient.state = friend.state = Person.stand;
        return { result: 'lost', text } as const;
      };
      if (carrying && events.some((e) => e.t === 'crash')) return lose(pick(LINES.crashed));
      if (carrying && events.some((e) => e.t === 'tow')) return lose(pick(LINES.towed));
      if ((untilFuelHint -= DT) <= 0) { untilFuelHint = Infinity; turn.say(LINES.lowFuel); }

      // The patient is in good hands on the pad, so the clock stops there.
      if (mission.stage !== 'unload') mission.timeLeft -= DT;
      aloft = h.grounded && !h.wrecked ? 0 : aloft + DT;
      const down = aloft === 0 && Math.hypot(h.vel.x, h.vel.z) < MEDEVAC.still;
      const leaving = h.wrecked || aloft > MEDEVAC.leaving || events.some((e) => e.t === 'respawn');
      if (mission.stage === 'reach') reach(turn, down);
      else if (mission.stage === 'board') board(turn, leaving);
      else {
        jolts(turn);
        if (mission.stage === 'unload') { const end = unload(turn, leaving); if (end) return end; }
        else if (down && flat(h.pos, hospital.pos) <= hospital.radius && Math.abs(h.pos.y - GROUND.skids - hospital.pos.y) <= MEDEVAC.level) {
          go('unload', hospital.pos, hospital.radius, hospital.name);
          turn.say(pick(LINES.unloading));
        }
      }
      if (mission.timeLeft > 0) return null;
      mission.timeLeft = 0;
      return lose(pick(carrying ? LINES.tooLateAboard : LINES.tooLate));
    },
  };
};
