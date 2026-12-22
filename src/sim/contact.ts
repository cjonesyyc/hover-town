import { Surface, type Bounds, type Vec3, type World } from '../contracts/index.ts';
import { overlap, contains, type Prism } from './buildings.ts';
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

/** A top the skids were already above is a roof to land on. */
const isRoof = (p: Prism, feet: number) => feet >= p.top - GROUND.step;
/** An underside the rotor was already below is overhead. What is neither roof nor overhead is a wall. */
const isOverhead = (p: Prism, head: number) => head <= p.bottom + GROUND.step;

/** Highest thing under any bit of the body, given how high the skids were. */
export const floorUnder = (world: World, near: readonly Prism[], x: number, z: number, feet: number): Floor => {
  const floor: Floor = { y: world.heightAt(x, z), roof: null };
  for (const p of near) {
    if (p.top > floor.y && isRoof(p, feet) && overlap(p, x, z, BODY.radius)) { floor.y = p.top; floor.roof = p; }
  }
  return floor;
};

/** Lowest underside over any bit of the body, given how high the rotor was. */
export const ceilingOver = (near: readonly Prism[], x: number, z: number, head: number): { y: number; part: Prism | null } => {
  const ceiling: { y: number; part: Prism | null } = { y: Infinity, part: null };
  for (const p of near) {
    if (p.bottom < ceiling.y && p.bottom > -Infinity && isOverhead(p, head) && overlap(p, x, z, BODY.radius)) { ceiling.y = p.bottom; ceiling.part = p; }
  }
  return ceiling;
};

/** A wall or underside touched during this step: the hardest speed into it in m/s, and where. */
export interface WallHit { speed: number; at: Vec3 }

/**
 * Pushes the body out of every wall it moved into and bounces it. Returns null when it touched none.
 * The body is wider than one step at any speed, so its centre can never cross a wall, however thin.
 */
export const hitWalls = (s: FlightState, near: readonly Prism[], from: Vec3): WallHit | null => {
  const feet = from.y - GROUND.skids;
  let hit: WallHit | null = null;
  for (let round = 0; round < BODY.wallRounds; round++) {
    let deepest: ReturnType<typeof overlap> = null;
    for (const p of near) {
      if (isRoof(p, feet) || isOverhead(p, from.y + BODY.head)) continue;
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
  return hit;
};

/** Keeps the rotor below undersides. Call after the walls and before the floor. Returns null when it touched nothing. */
export const hitUnderside = (s: FlightState, world: World, near: readonly Prism[], from: Vec3): WallHit | null => {
  const head = from.y + BODY.head;
  let hit: WallHit | null = null;
  let ceiling = ceilingOver(near, s.pos.x, s.pos.z, head);
  if (!ceiling.part) return null;
  if (ceiling.y - floorUnder(world, near, s.pos.x, s.pos.z, from.y - GROUND.skids).y < GROUND.skids + BODY.head) {
    // The gap ahead is too low to enter: bounce back to where it still fitted.
    const speed = Math.hypot(s.vel.x, s.vel.z);
    const reach = speed > 0 ? BODY.radius / speed : 0;
    s.pos.x = from.x;
    s.pos.z = from.z;
    hit = { speed, at: { x: from.x + s.vel.x * reach, y: s.pos.y, z: from.z + s.vel.z * reach } };
    s.vel.x *= -BODY.bounce;
    s.vel.z *= -BODY.bounce;
    s.push.forward = 0;
    s.push.side = 0;
    s.spot = null;
    ceiling = ceilingOver(near, s.pos.x, s.pos.z, head);
  }
  const { y, part } = ceiling;
  if (!part || s.pos.y + BODY.head <= y) return hit;

  const up = Math.max(0, s.vel.y);
  s.pos.y = y - BODY.head;
  s.vel.y = Math.min(s.vel.y, -up * BODY.bounce);
  s.push.up = Math.min(0, s.push.up);
  s.holdY = null;
  // Caught only by its rim: nudge outwards so it can carry on up.
  const o = overlap(part, s.pos.x, s.pos.z, BODY.radius);
  if (o && !contains(part, s.pos.x, s.pos.z)) slide(s, o);
  return hit && hit.speed >= up ? hit : { speed: up, at: { x: s.pos.x, y, z: s.pos.z } };
};

/** Which way it slips off a roof, or null when enough of the roof is under it. */
const slipOff = (world: World, near: readonly Prism[], roof: Prism, x: number, z: number): Contact['slip'] => {
  const n = BODY.stancePoints;
  const held: boolean[] = [];
  let sx = 0, sz = 0;
  for (let i = 0; i < n; i++) {
    const cx = Math.cos((i / n) * 2 * Math.PI), cz = Math.sin((i / n) * 2 * Math.PI);
    const px = x + cx * BODY.stance, pz = z + cz * BODY.stance;
    const level = (y: number) => Math.abs(y - roof.top) <= GROUND.step;
    held[i] = level(world.heightAt(px, pz)) || near.some((p) => level(p.top) && contains(p, px, pz));
    if (held[i]) { sx -= cx; sz -= cz; }
  }
  // Steady when no half circle is without support, which means the centre is over the roof.
  let gap = 0, widest = 0;
  for (let i = 0; i < n * 2; i++) { gap = held[i % n] ? 0 : gap + 1; widest = Math.max(widest, gap); }
  if (widest < n / 2) return null;
  const length = Math.hypot(sx, sz);
  if (length > 1e-6) return { x: sx / length, z: sz / length };
  const o = overlap(roof, x, z, BODY.radius);
  return o ? { x: o.x, z: o.z } : { x: 1, z: 0 };
};

/** Keeps the skids on or above ground and roofs. Speed into the surface is lost; speed along it is kept. */
export const touchDown = (s: FlightState, world: World, near: readonly Prism[], from: Vec3): Contact | null => {
  const { x, z } = s.pos;
  const { y, roof } = floorUnder(world, near, x, z, from.y - GROUND.skids);
  const floor = y + GROUND.skids;
  // Skids already down stay down while they slide over a dip.
  const reach = s.grounded && s.vel.y <= 0 ? GROUND.sitHeight : GROUND.touch;
  if (s.pos.y > floor + reach) return null;

  const normal = { x: 0, y: 1, z: 0 };
  if (!roof) {
    const r = GROUND.slopeProbe;
    const nx = (world.heightAt(x - r, z) - world.heightAt(x + r, z)) / (2 * r);
    const nz = (world.heightAt(x, z - r) - world.heightAt(x, z + r)) / (2 * r);
    const length = Math.hypot(nx, 1, nz);
    normal.x = nx / length; normal.y = 1 / length; normal.z = nz / length;
  }
  const down = Math.max(0, -(s.vel.x * normal.x + s.vel.y * normal.y + s.vel.z * normal.z));
  s.vel.x += down * normal.x;
  s.vel.y += down * normal.y;
  s.vel.z += down * normal.z;
  if (down > 0) s.push.up = Math.max(0, s.push.up);
  s.pos.y = floor;

  const kind = roof ? 'roof' : world.surfaceAt(x, z) === Surface.water ? 'water' : 'ground';
  let slip: Contact['slip'] = null;
  if (roof) slip = slipOff(world, near, roof, x, z);
  else if (normal.y < Math.cos(GROUND.maxSlope)) {
    const flat = Math.hypot(normal.x, normal.z);
    slip = { x: normal.x / flat, z: normal.z / flat };
  }
  return { kind, down, sideways: Math.hypot(s.vel.x, s.vel.y, s.vel.z), slip };
};

/** Slides towards the open side until it is clear of the edge or on flatter ground. */
export const slide = (s: FlightState, dir: { x: number; z: number }): void => {
  const extra = GROUND.slipSpeed - (s.vel.x * dir.x + s.vel.z * dir.z);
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
