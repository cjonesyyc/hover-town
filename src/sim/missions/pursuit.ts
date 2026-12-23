import type { Chaser, Mission, Vec3, World } from '../../contracts/index.ts';
import { bottomAt, contains, topAt } from '../buildings.ts';
import { createChase, type Driver, type Pace } from '../chase.ts';
import { clamp } from '../math.ts';
import type { Lane, Turn as Bend } from '../roads.ts';
import type { Obstacle } from '../traffic.ts';
import { CALLS, DT, GROUND, PURSUIT, TRAFFIC } from '../tuning.ts';
import { allow, flat, harder, picker, type Call, type CallKind, type Setting, type Turn } from './call.ts';
import { PURSUIT_LINES as LINES } from './radio.ts';
import { placeName } from './site.ts';

const COLORS = ['red', 'yellow', 'blue', 'green', 'white', 'black'] as const;
const BODIES = ['car', 'van', 'pickup'] as const;

/** Is there nothing between two points: no building, no bridge, no hill? */
export const clearView = ({ world, findPrisms }: Pick<Setting, 'world' | 'findPrisms'>, from: Vec3, to: Vec3): boolean => {
  const long = Math.hypot(to.x - from.x, to.z - from.z), steps = Math.max(1, Math.ceil(long / 2.5));
  const x0 = Math.min(from.x, to.x), x1 = Math.max(from.x, to.x), z0 = Math.min(from.z, to.z), z1 = Math.max(from.z, to.z), low = Math.min(from.y, to.y);
  const between = findPrisms((x0 + x1) / 2, (z0 + z1) / 2, Math.max(x1 - x0, z1 - z0) / 2).filter((p) => p.maxX >= x0 && p.minX <= x1 && p.maxZ >= z0 && p.minZ <= z1 && p.top + 2 > low);
  for (let i = 1; i < steps; i++) {
    const t = i / steps, x = to.x + (from.x - to.x) * t, y = to.y + (from.y - to.y) * t, z = to.z + (from.z - to.z) * t;
    if (y < world.heightAt(x, z) || between.some((p) => y < topAt(p, x, z) && y > bottomAt(p, x, z) && contains(p, x, z))) return false;
  }
  return true;
};

const offer = (setting: Setting, id: number): Call | null => {
  const { world, roads, rng, heli, reputation } = setting;
  const { minX, maxX } = world.bounds, size = maxX - minX;
  // Small worlds have less room, so everything there shrinks with them.
  const circle = Math.min(harder(PURSUIT.circle, PURSUIT.circleHard, reputation), size / 4);
  const nearest = Math.min(PURSUIT.near, size / 2.5), furthest = Math.max(nearest * 1.3, Math.min(harder(PURSUIT.far, PURSUIT.farHard, reputation), size * 0.7));
  const angle = rng() * 2 * Math.PI, r = Math.sqrt(nearest ** 2 + rng() * (furthest ** 2 - nearest ** 2));
  const spots = roads.spots(heli.pos.x + Math.cos(angle) * r, heli.pos.z + Math.sin(angle) * r), spot = spots[Math.floor(rng() * spots.length)];
  if (!spot || flat(spot, heli.pos) < nearest || roads.lanes(spot.edge * 2) === 0) return null;
  const lane = roads.middle(spot.edge * 2 + (rng() < 0.5 ? 1 : 0));
  if (!lane || lane.path.length < 25 || !inTown(world, spot, PURSUIT.border / 2) || world.graph.edges[spot.edge]!.deck) return null;
  // Enough streets around for a chase.
  if (roads.measure(spot.x, spot.z, circle).street < circle * PURSUIT.streets) return null;
  return begin(setting, id, lane, lane.path.length / 2, circle);
};
export const pursuit: CallKind = { offer };

/** Metres inside the edge of the map, as far as the map allows. */
const inTown = ({ bounds: { minX, maxX, minZ, maxZ } }: World, { x, z }: { x: number; z: number }, room: number) => {
  const r = Math.min(room, (maxX - minX) / 8);
  return x > minX + r && x < maxX - r && z > minZ + r && z < maxZ - r;
};

const begin = (setting: Setting, id: number, lane: Lane, s: number, circle: number): Call => {
  const { world, roads, rng, reputation, findPrisms } = setting;
  const pick = picker(rng), chase = createChase(world, roads);
  const any = <T>(list: readonly T[]): T => list[Math.floor(rng() * list.length)]!;
  const look: Pick<Chaser, 'body' | 'color'> = { body: any(BODIES), color: any(COLORS) }, clue = `${look.color} ${look.body}`;
  const car = chase.create({ id: id * 10, kind: 'getaway', ...look }, lane, s, 6);
  let police: Driver[] = [];
  let hunted: readonly Driver[] = [car];
  // The circle lies around it, but not with the car in the middle.
  const off = rng() * 2 * Math.PI, far = circle * (0.2 + rng() * 0.4);
  let centre = { x: car.x + Math.cos(off) * far, z: car.z + Math.sin(off) * far }, radius = circle;
  const { seconds, lowFuel, route } = allow(setting, centre, 0, PURSUIT.overhead);
  const need = harder(PURSUIT.follow, PURSUIT.followHard, reputation), grace = harder(PURSUIT.grace, PURSUIT.graceHard, reputation);
  const target = (p: { x: number; z: number }) => ({ x: p.x, y: world.heightAt(p.x, p.z), z: p.z });
  const mission: Mission = {
    id, type: 'pursuit', stage: 'reach', target: target(centre), radius, clue, place: placeName(world, centre.x, centre.z), timeLeft: seconds, timeLimit: seconds,
    reward: Math.round(PURSUIT.pay * clamp(route / PURSUIT.usual, PURSUIT.easiest, PURSUIT.hardest)), status: 'active', progress: 0,
  };
  /** The search clock, which stands still while the car is in sight, and seconds left to find it again. */
  let search = seconds, again = 0;
  /** Seconds seen in all, out of sight, inside the circle without a sight of it, and until the next look. */
  let seen = 0, hidden = Infinity, looking = 0, untilLook = 0, visible = false, glimpse = 0, everSeen = false, told = false;
  let phase: 'hide' | 'flee' | 'slow' | 'stop' = 'hide', since = 0, over: 'won' | 'lost' | null = null, asked = 0;
  const said = new Set<string>();
  const last = { x: car.x, z: car.z };
  /** Roads it has used lately. */
  let used: number[] = [];

  const FLEE: Pace = { rush: harder(PURSUIT.rush, PURSUIT.rushHard, reputation), top: harder(PURSUIT.top, PURSUIT.topHard, reputation), corner: PURSUIT.corner };
  const CALM: Pace = { rush: 0.9, top: 14, corner: 1.1 }, LIMP: Pace = { rush: 1, top: PURSUIT.limp, corner: 1.1 }, HALT: Pace = { rush: 0, top: 0, corner: 1 };
  const SIREN: Pace = { rush: PURSUIT.siren, top: PURSUIT.sirenTop, corner: PURSUIT.sirenCorner };

  /** Picks one of the ways on; `leash` keeps it near a place. */
  const wander = (d: Driver, leash: { x: number; z: number; r: number } | null) => (exits: readonly Bend[]): Bend | null => {
    const weights = exits.map((t) => {
      const { path, way } = t.lane, end = { x: path.x.at(-1)!, z: path.z.at(-1)! }, cls = roads.classOf(way);
      let w = cls === 'minor' ? 0.5 : 1;
      if (t.angle < 0.5) w *= 1.8;
      if (used.includes(way >> 1)) w *= 0.12;
      if (!inTown(world, end, PURSUIT.border)) w *= 0.01;
      if (leash && flat(end, leash) > leash.r) w *= 0.02;
      // Nobody flees towards a police car.
      if (d === car && police.some((p) => (p.lane.way ^ 1) === way || flat(p, end) < 60)) w *= 0.01;
      // Short pieces are over before the next bend can be seen.
      if (path.length < 25) w *= 0.6;
      return w;
    });
    let n = rng() * weights.reduce((a, b) => a + b, 0);
    const turn = exits.find((_, i) => (n -= weights[i]!) < 0) ?? exits.at(-1) ?? null;
    if (d === car && turn) used = [...used, turn.lane.way >> 1].slice(-14);
    return turn;
  };

  /** What the pilot can see: near enough, nothing in between, and to be found at first only ahead or right below. */
  const inSight = (h: Turn['heli']): boolean => {
    const dx = car.x - h.pos.x, dz = car.z - h.pos.z, away = Math.hypot(dx, dz, car.y - h.pos.y);
    if (h.wrecked || away > (visible ? PURSUIT.keep : PURSUIT.sightDown)) return false;
    const flatly = Math.hypot(dx, dz), ahead = (dx * Math.sin(h.heading) - dz * Math.cos(h.heading)) / Math.max(1, flatly);
    // Found only where it is in the picture. Close by, the camera turns down to it by itself.
    if (!visible && flatly > (ahead > 0.5 ? PURSUIT.under : PURSUIT.beside) && (away > PURSUIT.sight || ahead < Math.cos(PURSUIT.cone)
      || Math.atan2(h.pos.y + PURSUIT.cameraUp - car.y, flatly * ahead + PURSUIT.camera) > PURSUIT.below)) return false;
    return clearView({ world, findPrisms }, { x: h.pos.x, y: h.pos.y + 2, z: h.pos.z }, { x: car.x, y: car.y + 1.6, z: car.z });
  };

  /** A police car on some road out of the player's sight, with a short way to the car. */
  const callPolice = (h: Turn['heli']) => {
    let best: { lane: Lane; s: number; first: Bend; far: number } | null = null;
    for (let i = 0; i < PURSUIT.tries; i++) {
      const a = rng() * 2 * Math.PI, r = TRAFFIC.appearNear + 15 + rng() * 200, spots = roads.spots(h.pos.x + Math.cos(a) * r, h.pos.z + Math.sin(a) * r), spot = spots[Math.floor(rng() * spots.length)];
      if (!spot || flat(spot, h.pos) < TRAFFIC.appearNear) continue;
      const from = roads.middle(spot.edge * 2 + (rng() < 0.5 ? 1 : 0));
      if (!from || from.path.length < 20 || police.some((p) => flat(p, spot) < 30)) continue;
      const first = chase.routeTo(from, car.lane), far = flat(spot, car);
      if (first && (!best || far < best.far)) best = { lane: from, s: from.path.length / 2, first, far };
    }
    if (!best) return false;
    police.push(chase.create({ id: id * 10 + 1 + police.length, kind: 'police', body: 'car', color: 'white' }, best.lane, best.s, 10));
    hunted = [car, ...police];
    return true;
  };

  const drive = ({ heli, street, people }: Pick<Turn, 'heli' | 'street' | 'people'>) => {
    const blocks: Obstacle[] = people.map((p) => ({ x: p.x, y: p.y, z: p.z, r: 0.6, low: 1.5 }));
    if (!heli.wrecked) blocks.push({ ...heli.pos, y: heli.pos.y - GROUND.skids, r: PURSUIT.block, low: PURSUIT.blockLow });
    const leash = phase === 'hide' && !over ? { ...centre, r: radius * 0.75 } : null;
    const mine = over === 'won' ? (since > PURSUIT.scene ? CALM : HALT) : over === 'lost' ? FLEE : phase === 'flee' ? FLEE : phase === 'slow' ? LIMP : phase === 'stop' && car.s > 5 && car.s < car.lane.path.length - 8 ? HALT : phase === 'stop' ? LIMP : CALM;
    chase.drive(car, mine, wander(car, leash), street, hunted, blocks);
    for (const p of police) {
      const near = flat(p, car), tail = near < 60 && Math.cos(p.heading - car.heading) > 0;
      const pace: Pace = over === 'won' ? (since > PURSUIT.scene + 1 ? CALM : HALT) : over || phase === 'hide' ? CALM
        // Behind it they keep their distance until it gives up.
        : phase === 'stop' ? { ...SIREN, top: clamp(near * 0.6, 5, SIREN.top) } : tail ? { ...SIREN, top: clamp(car.v + (near - PURSUIT.tail) * 0.5, 0, SIREN.top) } : SIREN;
      chase.drive(p, pace, (exits) => (over ? null : chase.routeTo(p.lane, car.lane)) ?? wander(p, null)(exits), street, hunted, blocks);
    }
  };

  const eyes = (turn: Turn) => {
    if ((untilLook -= DT) <= 0) { untilLook = PURSUIT.look; glimpse = inSight(turn.heli) ? glimpse + PURSUIT.look : 0; }
    hidden = glimpse > 0 ? 0 : hidden + DT;
    if (!visible && glimpse >= PURSUIT.notice) {
      visible = true;
      turn.emit({ t: 'spotted', at: { x: car.x, y: car.y, z: car.z } });
      turn.say(everSeen ? pick(LINES.again) : pick(LINES.spotted));
      everSeen = true;
      // The clock never runs out right after a find.
      search = Math.max(search, grace);
      if (phase === 'hide') phase = seen >= need ? 'slow' : 'flee';
      Object.assign(mission, { stage: 'work', radius: PURSUIT.keep });
    } else if (visible && hidden > PURSUIT.blink) {
      visible = false;
      glimpse = 0;
      again = grace;
      told = false;
      looking = 0;
      centre = { ...last };
      radius = PURSUIT.lost;
      if (phase !== 'stop') phase = 'hide';
      turn.emit({ t: 'lostSight', at: { x: last.x, y: world.heightAt(last.x, last.z), z: last.z } });
      if (!turn.heli.wrecked) turn.say(pick(LINES.lostSight));
      Object.assign(mission, { stage: 'reach', radius, target: target(centre), place: placeName(world, centre.x, centre.z) });
    }
    if (hidden === 0 || visible) { last.x = car.x; last.z = car.z; }
  };

  return {
    mission, people: [], lowFuel,
    opening: pick(LINES.call)(mission.place, clue),
    get chasers() { return hunted; },
    ways: () => hunted.map((d) => ({ x: d.x, y: d.y, z: d.z, heading: d.heading, v: d.v, way: chase.wayOf(d) })),
    after: (turn) => {
      since += DT;
      drive(turn);
      const gone = (d: Driver) => {
        const away = flat(d, turn.heli.pos);
        return away > TRAFFIC.appearNear || (since > 12 && away > 120 && d.id % 5 === Math.floor(since * 2) % 5 && !clearView({ world, findPrisms }, { ...turn.heli.pos, y: turn.heli.pos.y + 4 }, { x: d.x, y: d.y + 1.5, z: d.z }));
      };
      if (since > 3) { const stay = hunted.filter((d) => !gone(d)); if (stay.length !== hunted.length) { hunted = stay; police = stay.filter((d) => d !== car); } }
    },
    step: (turn) => {
      const { heli: h } = turn, once = (key: string, text: string) => { if (!said.has(key)) { said.add(key); turn.say(text); } };
      drive(turn);
      eyes(turn);
      if (visible) {
        seen += DT;
        if (seen > need * PURSUIT.policeAt[0] && asked < 1 && callPolice(h)) { asked = 1; once('police', LINES.police); }
        if (seen > need * PURSUIT.policeAt[1] && asked === 1 && callPolice(h)) asked = 2;
        Object.assign(mission, { target: { x: car.x, y: car.y, z: car.z }, place: placeName(world, car.x, car.z), timeLeft: Math.min(search, mission.timeLimit) });
      } else {
        // A crash is not the end of it: the clock waits, and there is time to fly back.
        if (turn.events.some((e) => e.t === 'respawn')) {
          const back = grace + flat(h.pos, centre) / CALLS.pace;
          search = Math.max(search, back);
          if (everSeen) again = Math.max(again, back);
          told = false;
          mission.timeLimit = Math.max(mission.timeLimit, Math.ceil(everSeen ? Math.min(search, again) : search));
          said.delete('hurrytrue');
          said.delete('hurryfalse');
          turn.say(LINES.back);
        } else if (!h.wrecked) { search -= DT; again -= DT; }
        if (everSeen) { mission.timeLeft = Math.max(0, Math.min(search, again)); } else mission.timeLeft = Math.max(0, search);
        if (flat(h.pos, centre) < radius && !h.wrecked) {
          looking += DT;
          if (!everSeen) once('how', LINES.howTo);
          // Somebody saw it: the circle gets smaller, so that nobody searches for ever. After losing it that happens once.
          if (everSeen ? !told && again < grace * PURSUIT.tip : looking > PURSUIT.hint) {
            looking = 0;
            told = true;
            radius = Math.max(PURSUIT.smallest, radius * 0.6);
            const a = rng() * 2 * Math.PI, r = rng() * radius * 0.4;
            centre = { x: car.x + Math.cos(a) * r, z: car.z + Math.sin(a) * r };
            Object.assign(mission, { target: target(centre), radius, place: placeName(world, centre.x, centre.z) });
            turn.say(pick(LINES.hint));
          }
        }
        if (mission.timeLeft < 12) once(`hurry${everSeen}`, LINES.hurry);
      }

      const nearest = Math.min(Infinity, ...police.map((p) => flat(p, car)));
      if (seen >= need && phase === 'flee') { phase = 'slow'; since = 0; turn.say(pick(LINES.slowing)); }
      if (phase === 'slow' && visible) { since += DT; if (nearest < PURSUIT.close || since > PURSUIT.runsDry) { phase = 'stop'; since = 0; } }
      if (phase === 'stop' && car.v < 0.3) since += DT;
      const share = clamp(seen / need, 0, 1);
      mission.progress = clamp(share * 0.85 + (seen >= need ? 0.15 * clamp(1 - nearest / 400, 0, 1) : 0), mission.progress, 0.99);
      if (phase === 'stop' && car.v < 0.3 && ((nearest < PURSUIT.caught && police.some((p) => flat(p, car) < PURSUIT.caught && p.v < 2)) || since > PURSUIT.waits)) {
        over = 'won';
        since = 0;
        mission.progress = 1;
        turn.emit({ t: 'caught', at: { x: car.x, y: car.y, z: car.z } });
        return { result: 'won', text: pick(LINES.won) };
      }
      if (mission.timeLeft > 0 || visible) return null;
      over = 'lost';
      since = 0;
      return { result: 'lost', text: pick(LINES.lost) };
    },
  };
};
