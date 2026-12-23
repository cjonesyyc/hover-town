import { Surface, type Bounds, type Vec3, type World } from '../contracts/index.ts';
import { bottomAt, contains, overlap, topAt, type Prism } from './buildings.ts';
import type { FlightState } from './flight.ts';
import { clamp } from './math.ts';
import { BODY, EDGE, GROUND } from './tuning.ts';

/** A touch from below during this step. */
export interface Contact {
  kind: 'ground' | 'water' | 'roof';
  /** m/s into the surface just before the touch took effect. */
  down: number;
  /** m/s along the surface. */
  sideways: number;
  /** Set when it cannot rest here, half off a roof or on a steep slope: unit direction it slips towards. */
  slip: { x: number; z: number } | null;
}
interface Floor { y: number; roof: Prism | null }

/** The body before a step. `down` when its skids were on something, so it may slide up onto a bridge end instead of hitting it. */
export interface Before extends Vec3 { down: boolean }

/** Bridge pieces slope and join up, so a little more height difference still counts as the same surface. */
const stepOf = (p: Prism) => (p.deck ? GROUND.deckStep : GROUND.step);
/** Was it already over this bridge, on a piece level with this one? */
const alreadyOn = (p: Prism, near: readonly Prism[], from: Vec3) => {
  const top = topAt(p, from.x, from.z);
  // Resting against the side touches it without being over it.
  return near.some((q) => q.deck && Math.abs(topAt(q, from.x, from.z) - top) <= GROUND.deckStep
    && (overlap(q, from.x, from.z, BODY.radius)?.depth ?? 0) > GROUND.touch);
};
/** A top the skids were already above is a roof to land on. */
const isRoof = (p: Prism, near: readonly Prism[], from: Before) => {
  const over = from.y - GROUND.skids - topAt(p, from.x, from.z);
  if (over < -stepOf(p)) return false;
  // Flying at the edge of a bridge from outside: just below road level is its side, not a step up.
  return !p.deck || over >= -GROUND.touch || from.down || alreadyOn(p, near, from);
};
/** An underside the rotor was already below is overhead. What is neither roof nor overhead is a wall. */
const isOverhead = (p: Prism, from: Vec3) => from.y + BODY.head <= bottomAt(p, from.x, from.z) + stepOf(p);

/**
 * The next piece of the same bridge: only its end is within reach, and it is level with the piece the centre is on.
 * That piece alone decides the height, so there is no step at the joint.
 */
const continues = (p: Prism, on: readonly Prism[], x: number, z: number): boolean => {
  if (!p.deck || on.includes(p)) return false;
  const top = topAt(p, x, z);
  return on.some((q) => Math.abs(topAt(q, x, z) - top) <= GROUND.deckStep);
};

/** Highest thing under any bit of the body, for a body that was at `from`. */
export const floorUnder = (world: World, near: readonly Prism[], x: number, z: number, from: Before): Floor => {
  const ground = world.heightAt(x, z);
  const floor: Floor = { y: ground, roof: null };
  const under = near.filter((p) => isRoof(p, near, from) && overlap(p, x, z, BODY.radius));
  const on = under.filter((p) => p.deck && contains(p, x, z));
  for (const p of under) {
    const top = topAt(p, x, z);
    if (top <= floor.y || continues(p, on, x, z)) continue;
    // A deck end sunk into the bank takes over only once the centre is on it.
    if (p.deck && !on.includes(p) && top <= ground + GROUND.step) continue;
    floor.y = top;
    floor.roof = p;
  }
  return floor;
};

/** Lowest underside over any bit of the body, for a body that was at `from`. */
export const ceilingOver = (near: readonly Prism[], x: number, z: number, from: Vec3): { y: number; part: Prism | null } => {
  const ceiling: { y: number; part: Prism | null } = { y: Infinity, part: null };
  const over = near.filter((p) => p.bottom > -Infinity && isOverhead(p, from) && overlap(p, x, z, BODY.radius));
  const on = over.filter((p) => p.deck && contains(p, x, z));
  for (const p of over) {
    const bottom = bottomAt(p, x, z);
    if (bottom < ceiling.y && !continues(p, on, x, z)) { ceiling.y = bottom; ceiling.part = p; }
  }
  return ceiling;
};

/** Height of the bridge piece at a point, the one closest to `y`, or null when there is none within `reach`. */
export const deckHeight = (near: readonly Prism[], x: number, z: number, y: number, reach: number): number | null => {
  let best: number | null = null;
  for (const p of near) {
    if (!p.deck || !contains(p, x, z)) continue;
    const top = topAt(p, x, z);
    if (Math.abs(top - y) <= reach && (best === null || Math.abs(top - y) < Math.abs(best - y))) best = top;
  }
  return best;
};

/** Steepness of the surface along x or z, as height per metre, measured across the probe. */
const slopeAlong = (heightAt: (x: number, z: number) => number, x: number, z: number, dx: number, dz: number): number =>
  (heightAt(x + dx, z + dz) - heightAt(x - dx, z - dz)) / (2 * GROUND.slopeProbe);

/** A wall or underside touched during this step: the hardest speed into it in m/s, and where. */
export interface WallHit {
  speed: number;
  at: Vec3;
  /** Horizontal unit direction away from the wall; zero for an underside. */
  out: { x: number; z: number };
}

/**
 * Pushes the body out of every wall it moved into and bounces it. Returns null when it touched none.
 * The body is wider than one step at any speed, so its centre can never cross a wall, however thin.
 */
export const hitWalls = (s: FlightState, near: readonly Prism[], from: Before): WallHit | null => {
  const { x: vx, z: vz } = s.vel;
  let hit: WallHit | null = null;
  for (let round = 0; round < BODY.wallRounds; round++) {
    let deepest: ReturnType<typeof overlap> = null;
    for (const p of near) {
      if (isRoof(p, near, from) || isOverhead(p, from)) continue;
      const o = overlap(p, s.pos.x, s.pos.z, BODY.radius);
      if (o && o.depth > (deepest?.depth ?? 1e-6)) deepest = o;
    }
    if (!deepest) return hit;
    s.pos.x += deepest.x * deepest.depth;
    s.pos.z += deepest.z * deepest.depth;
    const closing = -(s.vel.x * deepest.x + s.vel.z * deepest.z);
    if (!hit || closing > hit.speed) {
      hit = {
        speed: Math.max(0, closing),
        at: { x: s.pos.x - deepest.x * BODY.radius, y: s.pos.y, z: s.pos.z - deepest.z * BODY.radius },
        out: { x: deepest.x, z: deepest.z },
      };
    }
    if (closing > 0) {
      s.vel.x += deepest.x * closing * (1 + BODY.bounce);
      s.vel.z += deepest.z * closing * (1 + BODY.bounce);
      // Only the push into the wall is lost, so it can still slide along.
      const sin = Math.sin(s.heading), cos = Math.cos(s.heading);
      const ahead = deepest.x * sin - deepest.z * cos, right = deepest.x * cos + deepest.z * sin;
      const into = Math.min(0, s.push.forward * ahead + s.push.side * right);
      s.push.forward -= into * ahead;
      s.push.side -= into * right;
    }
    s.spot = null;
  }
  // Wedged in a gap too narrow for the body: go back to where it still fitted.
  s.pos.x = from.x;
  s.pos.z = from.z;
  s.vel.x = 0;
  s.vel.z = 0;
  // It stops dead, so all of its speed went into the walls, however slanted they are.
  if (hit) hit.speed = Math.max(hit.speed, Math.hypot(vx, vz));
  return hit;
};

/** Keeps the rotor below undersides. Call after the walls and before the floor. Returns null when it touched nothing. */
export const hitUnderside = (s: FlightState, world: World, near: readonly Prism[], from: Before, steering: boolean): WallHit | null => {
  let hit: WallHit | null = null;
  let ceiling = ceilingOver(near, s.pos.x, s.pos.z, from);
  if (!ceiling.part) return null;
  if (ceiling.y - floorUnder(world, near, s.pos.x, s.pos.z, from).y < GROUND.skids + BODY.head) {
    // The gap ahead is too low to enter: bounce back to where it still fitted.
    const speed = Math.hypot(s.vel.x, s.vel.z);
    const reach = speed > 0 ? BODY.radius / speed : 0;
    s.pos.x = from.x;
    s.pos.z = from.z;
    hit = { speed, at: { x: from.x + s.vel.x * reach, y: s.pos.y, z: from.z + s.vel.z * reach }, out: { x: -s.vel.x * reach / BODY.radius, z: -s.vel.z * reach / BODY.radius } };
    s.vel.x *= -BODY.bounce;
    s.vel.z *= -BODY.bounce;
    s.push.forward = 0;
    s.push.side = 0;
    s.spot = null;
    ceiling = ceilingOver(near, s.pos.x, s.pos.z, from);
  }
  const { y, part } = ceiling;
  if (!part || s.pos.y + BODY.head <= y) return hit;

  // Under a sloping deck the underside itself comes down as it moves along.
  const { deck } = part;
  const sinking = deck && contains(part, s.pos.x, s.pos.z) ? deck.rise * (s.vel.x * deck.ux + s.vel.z * deck.uz) : 0;
  const up = Math.max(0, s.vel.y - sinking);
  s.pos.y = y - BODY.head;
  s.vel.y = Math.min(s.vel.y, sinking - up * BODY.bounce);
  s.push.up = Math.min(0, s.push.up);
  s.holdY = null;
  // Caught only by its rim, hands off: nudge outwards so it can carry on up. A pilot flying under it just ducks.
  const o = overlap(part, s.pos.x, s.pos.z, BODY.radius);
  if (o && !steering && !contains(part, s.pos.x, s.pos.z)) slide(s, o);
  return hit && hit.speed >= up ? hit : { speed: up, at: { x: s.pos.x, y, z: s.pos.z }, out: { x: 0, z: 0 } };
};

/** Which way it slips off a roof, or null when enough of the roof is under it. */
const slipOff = (world: World, near: readonly Prism[], roof: Prism, y: number, x: number, z: number): Contact['slip'] => {
  const n = BODY.stancePoints;
  const level = (h: number) => Math.abs(h - y) <= stepOf(roof);
  let sx = 0, sz = 0;
  // The wide ring lets it rest across a gap, the narrow one on a roof smaller than itself.
  for (const radius of [BODY.footing, BODY.stance]) {
    const held: boolean[] = [];
    sx = 0;
    sz = 0;
    for (let i = 0; i < n; i++) {
      const cx = Math.cos((i / n) * 2 * Math.PI), cz = Math.sin((i / n) * 2 * Math.PI);
      const px = x + cx * radius, pz = z + cz * radius;
      held[i] = level(world.heightAt(px, pz)) || near.some((p) => level(topAt(p, px, pz)) && contains(p, px, pz));
      if (held[i]) { sx -= cx; sz -= cz; }
    }
    // Steady when no half circle is without support, which means the centre is held up.
    let gap = 0, widest = 0;
    for (let i = 0; i < n * 2; i++) { gap = held[i % n] ? 0 : gap + 1; widest = Math.max(widest, gap); }
    if (widest < n / 2) return null;
  }
  const length = Math.hypot(sx, sz);
  if (length > 1e-6) return { x: sx / length, z: sz / length };
  const o = overlap(roof, x, z, BODY.radius);
  return o ? { x: o.x, z: o.z } : { x: 1, z: 0 };
};

/** Open water, not the foot of the bank: that counts as water on the map but stands out of it. */
const isWet = (world: World, x: number, z: number, y: number): boolean => {
  if (world.surfaceAt(x, z) !== Surface.water) return false;
  const r = GROUND.bankProbe;
  for (let i = 0; i < 8; i++) if (world.heightAt(x + Math.cos((i * Math.PI) / 4) * r, z + Math.sin((i * Math.PI) / 4) * r) < y - GROUND.bankRise) return false;
  return true;
};

/** Keeps the skids on or above ground and roofs. Speed into the surface is lost; speed along it is kept. */
export const touchDown = (s: FlightState, world: World, near: readonly Prism[], from: Before): Contact | null => {
  const { x, z } = s.pos;
  const { y, roof } = floorUnder(world, near, x, z, from);
  const floor = y + GROUND.skids;
  // Skids already down stay down while they slide over a dip.
  const reach = s.grounded && s.vel.y <= 0 ? GROUND.sitHeight : GROUND.touch;
  if (s.pos.y > floor + reach) return null;

  const normal = { x: 0, y: 1, z: 0 };
  if (!roof || roof.deck) {
    // On a bridge: the deck around it, joints included, but not a separate deck beside it at another height.
    // Past its side or end, as level as where it stands.
    const deck = roof?.deck;
    const surface = deck ? (px: number, pz: number) =>
      deckHeight(near, px, pz, y + deck.rise * ((px - x) * deck.ux + (pz - z) * deck.uz), GROUND.deckStep) ?? y : world.heightAt;
    const nx = -slopeAlong(surface, x, z, GROUND.slopeProbe, 0);
    const nz = -slopeAlong(surface, x, z, 0, GROUND.slopeProbe);
    const length = Math.hypot(nx, 1, nz);
    normal.x = nx / length; normal.y = 1 / length; normal.z = nz / length;
  }
  const down = Math.max(0, -(s.vel.x * normal.x + s.vel.y * normal.y + s.vel.z * normal.z));
  s.vel.x += down * normal.x;
  s.vel.y += down * normal.y;
  s.vel.z += down * normal.z;
  if (down > 0) s.push.up = Math.max(0, s.push.up);
  s.pos.y = floor;

  const kind = roof ? 'roof' : isWet(world, x, z, y) ? 'water' : 'ground';
  let slip: Contact['slip'] = null;
  if (roof) slip = slipOff(world, near, roof, y, x, z);
  if (!slip && normal.y < Math.cos(GROUND.maxSlope)) {
    const flat = Math.hypot(normal.x, normal.z);
    slip = { x: normal.x / flat, z: normal.z / flat };
  }
  return { kind, down, sideways: Math.hypot(s.vel.x, s.vel.y, s.vel.z), slip };
};

/** Slides towards the open side until it is clear of the edge or on flatter ground. Real speed the other way carries it on instead. */
export const slide = (s: FlightState, dir: { x: number; z: number }): void => {
  const along = s.vel.x * dir.x + s.vel.z * dir.z;
  if (along < -GROUND.slipSpeed) return;
  const extra = GROUND.slipSpeed - along;
  if (extra > 0) { s.vel.x += dir.x * extra; s.vel.z += dir.z * extra; }
  s.spot = null;
};

/** Slows the helicopter to a stop at the edge of the world instead of hitting a wall. Call after moving. */
export const easeAtEdge = (s: FlightState, b: Bounds): void => {
  s.pos.x = clamp(s.pos.x, b.minX, b.maxX);
  s.pos.z = clamp(s.pos.z, b.minZ, b.maxZ);
  s.vel.x = clamp(s.vel.x, (b.minX - s.pos.x) * EDGE.ease, (b.maxX - s.pos.x) * EDGE.ease);
  s.vel.z = clamp(s.vel.z, (b.minZ - s.pos.z) * EDGE.ease, (b.maxZ - s.pos.z) * EDGE.ease);
};
