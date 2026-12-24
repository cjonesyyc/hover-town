import type { Mission, PlacedBuilding, Vec3 } from '../../contracts/index.ts';
import { Surface, type World } from '../../contracts/index.ts';
import { contains, overlap, prismsOf, type Prism } from '../buildings.ts';
import { clamp, mix } from '../math.ts';
import { DT, FIRE, SITE } from '../tuning.ts';
import { allow, flat, harder, picker, type Call, type CallKind, type Fire, type Setting, type Turn } from './call.ts';
import { FIRE_LINES as LINES } from './radio.ts';
import { placeName } from './site.ts';

type Finder = Pick<Setting, 'world' | 'findPrisms'>;
const inBounds = ({ bounds: { minX, maxX, minZ, maxZ } }: World, x: number, z: number) =>
  x > minX + SITE.edge && x < maxX - SITE.edge && z > minZ + SITE.edge && z < maxZ - SITE.edge;

/** Can the helicopter hover low over open water here? */
export const canDip = ({ world, findPrisms }: Finder, x: number, z: number): boolean => {
  if (!inBounds(world, x, z)) return false;
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    if (world.surfaceAt(x + Math.cos(a) * FIRE.water, z + Math.sin(a) * FIRE.water) !== Surface.water) return false;
  }
  return world.surfaceAt(x, z) === Surface.water && !findPrisms(x, z, FIRE.dip).some((p) => overlap(p, x, z, FIRE.dip));
};

const area = (ring: Float64Array) => {
  let sum = 0;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) sum += ring[j]! * ring[i + 1]! - ring[i]! * ring[j + 1]!;
  return Math.abs(sum) / 2;
};
/** The middle of the flames: the point of the widest roof that is furthest from its edges. Null when a helicopter could not hover over it. */
export const roofSpot = ({ world, findPrisms }: Finder, placed: PlacedBuilding): { at: Vec3; radius: number } | null => {
  const { b } = placed;
  if (b.id < 0 || b.landmark || b.kind === 'garage') return null;
  const roof = prismsOf(placed).filter((p) => p.bottom === -Infinity).reduce<Prism | null>((best, p) => (!best || area(p.rings[0]!) > area(best.rings[0]!) ? p : best), null);
  if (!roof || area(roof.rings[0]!) < FIRE.roof) return null;
  const pitch = Math.max(2, (roof.maxX - roof.minX) / 12, (roof.maxZ - roof.minZ) / 12);
  let x = 0, z = 0, room = 0;
  for (let px = roof.minX + pitch / 2; px < roof.maxX; px += pitch) for (let pz = roof.minZ + pitch / 2; pz < roof.maxZ; pz += pitch) {
    if (!contains(roof, px, pz)) continue;
    const inside = overlap(roof, px, pz, 1)!.depth - 1;
    if (inside > room) { room = inside; x = px; z = pz; }
  }
  if (room < 2 || !inBounds(world, x, z) || roof.top - world.heightAt(x, z) > FIRE.tallest) return null;
  // The hospital does not burn while patients are flown to it.
  if (world.places.some((p) => p.kind === 'hospital' && prismsOf(placed).some((q) => contains(q, p.pos.x, p.pos.z)))) return null;
  // Nothing on top of the flames, and nothing beside them that is much higher.
  if (findPrisms(x, z, FIRE.clear).some((p) => p.top > roof.top + 0.5 && (contains(p, x, z) || (p.top > roof.top + FIRE.above && overlap(p, x, z, FIRE.clear))))) return null;
  return { at: { x, y: roof.top, z }, radius: clamp(room * 1.2, FIRE.smallest, FIRE.largest) };
};

const offer = (setting: Setting, id: number): Call | null => {
  const { world, heli, rng, reputation, burning } = setting;
  const { minX, maxX } = world.bounds;
  // Small worlds have less room, so the distances there shrink with them.
  const furthest = Math.min(harder(FIRE.far, FIRE.farHard, reputation), (maxX - minX) * 0.6), nearest = Math.min(FIRE.near, furthest / 4);
  const around = (from: { x: number; z: number }, near: number, far: number) => {
    const a = rng() * 2 * Math.PI, r = Math.sqrt(near ** 2 + rng() * (far ** 2 - near ** 2));
    return { x: from.x + Math.cos(a) * r, z: from.z + Math.sin(a) * r };
  };
  // Water first: it is rarer than buildings, and this way every fire has some nearby.
  const water = around(heli.pos, nearest, furthest);
  if (!canDip(setting, water.x, water.z)) return null;
  const trip = harder(FIRE.tripFar, FIRE.tripFarHard, reputation);
  for (let tries = 0; tries < 4; tries++) {
    const p = around(water, FIRE.tripNear, trip);
    const near = world.buildingsNear(p.x, p.z, 30).filter(({ b }) => !burning.has(b.id));
    const placed = near[Math.floor(rng() * near.length)];
    const spot = placed && roofSpot(setting, placed);
    if (placed && spot && flat(spot.at, water) >= FIRE.tripNear * 0.7 && flat(spot.at, water) <= trip + 40) return start(setting, id, placed, spot, water);
  }
  return null;
};
export const fire: CallKind = { offer };

interface Blaze extends Fire {
  /** Seconds until the building is lost at full heat. */
  left: number;
  /** Seconds without growing after a hit, at great heat, and since a hit was announced. */
  damp: number;
  hot: number;
  sinceDrench: number;
}

const start = (setting: Setting, id: number, placed: PlacedBuilding, spot: { at: Vec3; radius: number }, water: { x: number; z: number }): Call => {
  const { world, rng, reputation, burning } = setting;
  const pick = picker(rng);
  const size = harder(FIRE.size, FIRE.sizeHard, reputation), trip = flat(water, spot.at);
  // Heat 1 needs this many Magpie buckets.
  const buckets = size / FIRE.bucket + FIRE.spare;
  const { seconds, lowFuel, route } = allow(setting, water, trip * (2 * buckets - 1), FIRE.overhead + buckets * FIRE.perBucket);
  const limit = Math.min(FIRE.longest, seconds);
  const town = placeName(world, spot.at.x, spot.at.z);
  const blaze = (building: number, { at, radius }: typeof spot, heat: number, left: number): Blaze => ({ building, at, radius, heat, left, damp: 0, hot: 0, sinceDrench: Infinity });
  const fires: Blaze[] = [blaze(placed.b.id, spot, FIRE.start, limit)];
  const mission: Mission = {
    id, type: 'fire', stage: 'reach', target: { ...spot.at }, radius: spot.radius + FIRE.splash, place: town,
    timeLeft: limit, timeLimit: limit, reward: Math.round(FIRE.pay * clamp((route / FIRE.usual) * Math.sqrt(size), FIRE.easiest, FIRE.hardest)), status: 'active', progress: 0,
  };
  let announced = false, over = false, jumped = 0;
  /** The most heat there was, for the progress bar. */
  let peak: number = FIRE.start;
  const said = new Set<string>();
  /** What became of the water of the current drop. */
  let drop = { hit: 0, high: 0, near: 0, quiet: 0 };

  const douse = (turn: Turn) => {
    for (const w of turn.water) {
      drop.quiet = 0;
      let nearest = Infinity;
      for (const f of fires) {
        const off = flat(f.at, w), fall = w.from - f.at.y;
        nearest = Math.min(nearest, off);
        if (off > f.radius + FIRE.splash || fall < -2) continue;
        const share = mix(1, FIRE.mist, clamp((fall - FIRE.fall) / (FIRE.fallLong - FIRE.fall), 0, 1));
        f.heat = Math.max(0, f.heat - (w.amount * share * FIRE.bucket) / size);
        f.damp = FIRE.damp;
        f.hot = 0;
        if (share < 0.6) drop.high++;
        drop.hit++;
        if (f.sinceDrench > FIRE.drench) { f.sinceDrench = 0; turn.emit({ t: 'drench', at: { ...f.at } }); }
      }
      if (nearest < FIRE.almost) drop.near++;
    }
    // One remark per drop, once all of it is down.
    if ((drop.quiet += DT) < 0.5 || !drop.near) return;
    if (drop.high > drop.hit / 2) turn.say(LINES.high);
    else if (drop.hit > drop.near / 3) { if (fires.some((f) => f.heat > 0.02)) turn.say(pick(LINES.hit)); }
    else turn.say(pick(LINES.missed));
    drop = { hit: 0, high: 0, near: 0, quiet: 0 };
  };

  const jump = (from: Blaze, turn: Turn) => {
    const taken = new Set([...burning, ...fires.map((f) => f.building)]);
    let best: { placed: PlacedBuilding; spot: typeof spot } | null = null, nearest = from.radius + FIRE.jump + FIRE.largest;
    for (const next of world.buildingsNear(from.at.x, from.at.z, from.radius + FIRE.jump)) {
      if (taken.has(next.b.id)) continue;
      const to = roofSpot(setting, next);
      if (to && flat(to.at, from.at) < nearest) { nearest = flat(to.at, from.at); best = { placed: next, spot: to }; }
    }
    if (!best) return;
    jumped++;
    fires.push(blaze(best.placed.b.id, best.spot, FIRE.jumpStart, limit * FIRE.jumpTime));
    turn.emit({ t: 'ignite', at: { ...best.spot.at } });
    turn.say(LINES.spread);
  };

  return {
    mission, people: [], fires, lowFuel,
    opening: pick(LINES.call)(town),
    // Nobody fights a lost fire, but it does not burn for ever.
    after: () => {
      if (!over) return;
      for (const f of fires) f.heat -= DT / FIRE.burnOut;
      for (let i = fires.length - 1; i >= 0; i--) if (fires[i]!.heat <= 0) fires.splice(i, 1);
    },
    step: (turn) => {
      const { heli } = turn;
      if (!announced) { announced = true; turn.emit({ t: 'ignite', at: { ...spot.at } }); }
      const once = (key: string, text: string) => { if (!said.has(key)) { said.add(key); turn.say(text); } };
      if (mission.stage === 'reach' && (heli.water > 0 || flat(heli.pos, mission.target) < FIRE.arrive)) {
        mission.stage = 'work';
        if (heli.water < 0.5) once('how', LINES.howTo);
      }
      if (heli.water >= 1) once('full', LINES.full);
      douse(turn);
      for (const f of [...fires]) {
        f.left -= DT * mix(FIRE.slowest, 1, f.heat);
        f.sinceDrench += DT;
        f.damp -= DT;
        if (f.damp <= 0) f.heat = Math.min(1, f.heat * (1 + FIRE.grow * DT));
        f.hot = f.heat >= FIRE.jumpHeat ? f.hot + DT : 0;
        if (f.hot > FIRE.jumpAfter && jumped < FIRE.most - 1) { f.hot = -Infinity; jump(f, turn); }
        if (f.heat > 0.02) continue;
        fires.splice(fires.indexOf(f), 1);
        turn.emit({ t: 'quench', at: { ...f.at } });
        if (fires.length) turn.say(LINES.oneOut);
      }
      if (!fires.length) { mission.progress = 1; return { result: 'won', text: pick(LINES.won) }; }
      const worst = fires.reduce((a, b) => (a.left <= b.left ? a : b)), heat = fires.reduce((sum, f) => sum + f.heat, 0);
      peak = Math.max(peak, heat);
      Object.assign(mission, { target: { ...worst.at }, radius: worst.radius + FIRE.splash, timeLeft: Math.max(0, worst.left), progress: mission.stage === 'work' ? clamp(1 - heat / peak, 0, 1) : 0 });
      if (worst.left < 45) once('hurry', LINES.hurry);
      if (worst.left > 0) return null;
      over = true;
      turn.emit({ t: 'burnt', at: { ...worst.at } });
      return { result: 'lost', text: pick(LINES.lost) };
    },
  };
};
