import { Surface, type World } from '../../contracts/index.ts';
import { contains, overlap, type Prism } from '../buildings.ts';
import { along, besideRoad, type RoadSpot } from '../roads.ts';
import { ROAD, SITE, WALKERS } from '../tuning.ts';
import type { Setting } from './call.ts';

export interface Site {
  x: number;
  z: number;
  /** Unit direction along the road, and away from it. */
  ux: number; uz: number;
  outX: number; outZ: number;
}

/** Steepness over a distance r, in radians. */
const slope = (world: World, x: number, z: number, r: number) => Math.atan(Math.hypot(
  world.heightAt(x + r, z) - world.heightAt(x - r, z), world.heightAt(x, z + r) - world.heightAt(x, z - r),
) / (2 * r));
const dry = (world: World, x: number, z: number, r: number): boolean => {
  for (const [dx, dz] of [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]] as const) {
    const s = world.surfaceAt(x + dx, z + dz);
    if (s === Surface.water || s === Surface.rail) return false;
  }
  return true;
};

/** Can the helicopter come straight down here and rest on the ground? */
export const canLand = (world: World, near: readonly Prism[], x: number, z: number): boolean =>
  slope(world, x, z, 3) < SITE.slope && dry(world, x, z, SITE.clear) && !near.some((p) => overlap(p, x, z, SITE.clear));
/** Can a person stand here, clear of walls and with open sky? */
export const canStand = (world: World, near: readonly Prism[], x: number, z: number): boolean =>
  slope(world, x, z, 2) < SITE.slope && dry(world, x, z, 4) && !near.some((p) => overlap(p, x, z, SITE.wall));
/** Can somebody walk straight from a to b, with no building or water between? */
export const canWalk = (world: World, near: readonly Prism[], ax: number, az: number, bx: number, bz: number): boolean => {
  const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az)));
  for (let i = 1; i < steps; i++) {
    const x = ax + ((bx - ax) * i) / steps, z = az + ((bz - az) * i) / steps;
    if (world.surfaceAt(x, z) === Surface.water || near.some((p) => p.top > world.heightAt(x, z) + 0.5 && p.bottom < world.heightAt(x, z) + 2 && contains(p, x, z))) return false;
  }
  return true;
};

/** The ground or the highest roof at a point, of those no higher than a step above `level`. */
export const floorAt = (world: World, near: readonly Prism[], x: number, z: number, level: number): number =>
  near.reduce((y, p) => (p.top > y && p.top <= level + 0.5 && contains(p, x, z) ? p.top : y), world.heightAt(x, z));

/** Landing spots around a point from which its people can be reached. */
export const landingSpots = ({ world, findPrisms }: Pick<Setting, 'world' | 'findPrisms'>, x: number, z: number): { x: number; z: number }[] => {
  const near = findPrisms(x, z, SITE.furthest + SITE.clear);
  const found: { x: number; z: number }[] = [];
  for (let ring = 0; ring < SITE.rings; ring++) {
    const r = SITE.nearest + ((SITE.furthest - SITE.nearest) * ring) / (SITE.rings - 1);
    for (let i = 0; i < SITE.directions; i++) {
      const a = (i / SITE.directions) * 2 * Math.PI, px = x + r * Math.cos(a), pz = z + r * Math.sin(a);
      if (canLand(world, near, px, pz) && canWalk(world, near, x, z, px, pz)) found.push({ x: px, z: pz });
    }
  }
  return found;
};

/** A roadside spot with room to land beside it, at a distance from a point; or null when the place it tried was no good. */
export const roadside = (setting: Setting, from: { x: number; z: number }, nearest: number, furthest: number): Site | null => {
  const { world, roads, rng, findPrisms } = setting;
  const angle = rng() * 2 * Math.PI, r = Math.sqrt(nearest ** 2 + rng() * (furthest ** 2 - nearest ** 2));
  const spots = roads.spots(from.x + Math.cos(angle) * r, from.z + Math.sin(angle) * r);
  const spot: RoadSpot | undefined = spots[Math.floor(rng() * spots.length)];
  if (!spot) return null;
  const edge = world.graph.edges[spot.edge]!;
  if (edge.deck || (edge.cls !== 'major' && edge.cls !== 'minor')) return null;
  const path = besideRoad(edge, rng() < 0.5, ROAD.width[edge.cls] / 2 + WALKERS.verge, 0, 0);
  const { x, z, ux, uz } = along(path, spot.share * path.length);
  const away = Math.hypot(x - from.x, z - from.z);
  const { minX, maxX, minZ, maxZ } = world.bounds;
  if (away < nearest || away > furthest) return null;
  if (x < minX + SITE.edge || x > maxX - SITE.edge || z < minZ + SITE.edge || z > maxZ - SITE.edge) return null;
  const near = findPrisms(x, z, 10);
  // Room for a second person beside the first.
  if (!canStand(world, near, x, z) || !canStand(world, near, x + ux * 2, z + uz * 2)) return null;
  if (landingSpots(setting, x, z).length < SITE.needed) return null;
  return { x, z, ux, uz, outX: -uz, outZ: ux };
};

/** Name of the community around a point, short enough for the radio. */
export const placeName = (world: World, x: number, z: number): string => {
  let best = '', nearest = Infinity;
  for (const p of world.places) {
    if (p.kind !== 'community') continue;
    const d = Math.hypot(p.pos.x - x, p.pos.z - z) / p.radius;
    if (d < nearest) { nearest = d; best = p.name; }
  }
  return best.split('/')[0]! || 'town';
};
