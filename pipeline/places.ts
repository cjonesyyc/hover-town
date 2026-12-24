// Landmarks, the hospital pad, the base and the communities.
import { tileOrigin, WORLD_BOUNDS } from '../src/contracts/coords.ts';
import type { Place, PlacedBuilding, TileData } from '../src/contracts/types.ts';
import { area, boxOf, centroid, inRing, insidePoints, ringDistance } from './lib/geo.ts';
import { lonLatToWorld } from './lib/area.ts';
import { Grid } from './lib/spatial.ts';
import type { Run } from './roads.ts';
import { polygonsOf, type CommunityRow } from './sources.ts';

export const BASE_RADIUS = 20;
/** The hospital's pad is a raised platform on a roof; this much of it is painted (m). */
export const PAD_RADIUS = 10;
/** No building may come this close to the edge of the base (m). */
export const BASE_MARGIN = 15;
/** Nothing within this far of the middle of a roof pad may stand higher than the pad (m). */
export const PAD_CLEAR = 20;
/** Largest height difference across a landing area (m). */
export const MAX_SLOPE = 0.8;
/** Foothills hospital's helipad on the roof of McCaig Tower (CMT3), as published by ourairports.com: longitude, latitude. */
const FOOTHILLS_PAD = [-114.135064, 51.065323] as const;
/** Where the base is looked for, and roughly the way it should face (radians; 285°). */
const BASE_NEAR: [number, number] = [279, 100];
const BASE_HEADING = (285 * Math.PI) / 180;
/** The base faces the Calgary Tower, with no building this far ahead reaching near the height it starts at (m). */
export const VIEW_REACH = 130;
export const VIEW_HEIGHT = 26;
export const VIEW_HALF_ANGLE = (15 * Math.PI) / 180;

export interface Site {
  heightAt(x: number, z: number): number;
  /** What would be hit or stood on within `radius` of the point, or nothing if it is clear and flat. */
  obstruction(x: number, z: number, radius: number, margin: number): string | undefined;
}

export interface Obstacles {
  heightAt(x: number, z: number): number;
  buildings: readonly PlacedBuilding[];
  /** Points that must stay off a landing area: trees, road and rail samples, water. */
  taken: (x: number, z: number) => boolean;
  /** Road decks, as points. */
  decks: readonly (readonly [number, number])[];
  trees: readonly { x: number; z: number }[];
}

export const worldRings = ({ b, ox, oz }: PlacedBuilding) => b.parts.map((p) => p.ring.map((v, i) => v / 10 + (i % 2 ? oz : ox)));

export const createSite = ({ heightAt, buildings, taken, decks, trees }: Obstacles): Site => {
  const rings = new Grid<number[]>(50);
  for (const building of buildings) for (const ring of worldRings(building)) rings.add(boxOf(ring), ring);
  const points = new Grid<readonly [number, number]>(50);
  for (const p of [...decks, ...trees.map((t) => [t.x, t.z] as const)]) points.add({ minX: p[0], maxX: p[0], minZ: p[1], maxZ: p[1] }, p);
  return {
    heightAt,
    obstruction: (x, z, radius, margin) => {
      const reach = radius + margin;
      const box = { minX: x - reach, maxX: x + reach, minZ: z - reach, maxZ: z + reach };
      if (rings.near(box).some((r) => inRing(r, x, z) || ringDistance(r, x, z) < reach)) return 'building';
      if (points.near(box).some((p) => Math.hypot(p[0] - x, p[1] - z) < radius + 2)) return 'tree or bridge';
      let low = Infinity, high = -Infinity;
      for (let dx = -radius; dx <= radius; dx += 2.5) {
        for (let dz = -radius; dz <= radius; dz += 2.5) {
          if (Math.hypot(dx, dz) > radius) continue;
          if (taken(x + dx, z + dz)) return 'water, road or rail';
          const h = heightAt(x + dx, z + dz);
          low = Math.min(low, h);
          high = Math.max(high, h);
        }
      }
      return high - low > MAX_SLOPE ? 'slope' : undefined;
    },
  };
};

/** Whether anything tall stands in the opening view from a point facing `heading`. */
export const viewBlocked = (
  buildings: Grid<PlacedBuilding>, x: number, z: number, floor: number, heading: number,
) => {
  const ux = Math.sin(heading), uz = -Math.cos(heading);
  const reach = { minX: x - VIEW_REACH, maxX: x + VIEW_REACH, minZ: z - VIEW_REACH, maxZ: z + VIEW_REACH };
  return buildings.near(reach).some(({ b, ox, oz }) => b.parts.some((p) => {
    if (p.top / 10 < floor + VIEW_HEIGHT) return false;
    const ring = p.ring.map((v, i) => v / 10 + (i % 2 ? oz : ox));
    // Probe the sector: behind for the chase camera, and ahead for the view.
    for (let d = -30; d <= VIEW_REACH; d += 3) {
      const half = 10 + Math.max(0, d) * Math.tan(VIEW_HALF_ANGLE);
      for (let across = -half; across <= half; across += 3) {
        if (inRing(ring, x + ux * d - uz * across, z + uz * d + ux * across)) return true;
      }
    }
    return false;
  }));
};

/** The nearest clear, flat circle to a target, searched ring by ring on a 5 m grid. */
const findSite = (
  site: Site, x: number, z: number, radius: number, margin: number, also: (x: number, z: number) => boolean = () => true,
): [number, number] => {
  const offsets: [number, number][] = [];
  for (let dx = -1500; dx <= 1500; dx += 5) for (let dz = -1500; dz <= 1500; dz += 5) offsets.push([dx, dz]);
  offsets.sort((a, b) => a[0] ** 2 + a[1] ** 2 - b[0] ** 2 - b[1] ** 2 || a[0] - b[0] || a[1] - b[1]);
  for (const [dx, dz] of offsets) if (!site.obstruction(x + dx, z + dz, radius, margin) && also(x + dx, z + dz)) return [x + dx, z + dz];
  throw new Error(`No clear landing site near ${x}, ${z}`);
};

/** The middle of the highest roof at a point: where a circle has the most room. */
const roofPad = (all: readonly PlacedBuilding[], x: number, z: number): { x: number; z: number; top: number } => {
  const roof = all.flatMap((p) => worldRings(p).map((ring, i) => ({ ring, top: p.b.parts[i]!.top / 10 })))
    .filter((r) => inRing(r.ring, x, z)).sort((a, b) => b.top - a.top)[0];
  if (!roof) throw new Error(`No roof under the helipad at ${x}, ${z}`);
  const box = boxOf(roof.ring);
  let best = { x, z, top: roof.top }, room = 0;
  for (let px = box.minX; px <= box.maxX; px += 0.1) for (let pz = box.minZ; pz <= box.maxZ; pz += 0.1) {
    const r = inRing(roof.ring, px, pz) ? ringDistance(roof.ring, px, pz) : 0;
    if (r > room) { room = r; best = { x: px, z: pz, top: roof.top }; }
  }
  if (room < PAD_RADIUS) throw new Error(`The helipad's roof only has room for ${room.toFixed(1)} m`);
  return best;
};

const title = (text: string) => text.toLowerCase().replace(/(^|[\s/\-(])([a-z])/g, (_, a: string, b: string) => a + b.toUpperCase())
  .replace(/\bMc([a-z])/g, (_, a: string) => `Mc${a.toUpperCase()}`).replace(/\bCfb\b/g, 'CFB');

export interface PlaceInput {
  site: Site;
  tiles: readonly TileData[];
  peace: Run;
  communities: readonly CommunityRow[];
}

export const buildPlaces = ({ site, tiles, peace, communities }: PlaceInput): Place[] => {
  const places: Place[] = [];
  const at = (x: number, z: number) => ({ x: round(x), y: round(site.heightAt(x, z)), z: round(z) });
  const add = (key: string, name: string, kind: Place['kind'], x: number, z: number, radius: number) =>
    places.push({ key, name, kind, pos: at(x, z), radius: Math.round(radius) });

  const all = tiles.flatMap((t) => t.buildings.map((b) => ({ b, ...tileOrigin(t.ix, t.iz) })));
  const LANDMARK_NAMES: Record<string, string> = { 'calgary-tower': 'Calgary Tower', 'the-bow': 'The Bow', saddledome: 'Saddledome' };
  for (const [key, name] of Object.entries(LANDMARK_NAMES)) {
    const found = all.find((p) => p.b.landmark === key);
    if (!found) throw new Error(`Landmark building ${key} is missing`);
    const rings = worldRings(found);
    if (key === 'calgary-tower') {
      // The tower stands to one side of its podium: take the mast for the place and the pod for the size.
      const tallest = found.b.parts.reduce((a, p, i) => (p.top > found.b.parts[a]!.top ? i : a), 0);
      const pod = boxOf(rings.filter((_, i) => found.b.parts[i]!.bottom !== undefined).flat());
      add(key, name, 'landmark', ...centroid(rings[tallest]!), Math.max(pod.maxX - pod.minX, pod.maxZ - pod.minZ) / 2);
    } else {
      const box = boxOf(rings.flat());
      add(key, name, 'landmark', (box.minX + box.maxX) / 2, (box.minZ + box.maxZ) / 2,
        Math.max(box.maxX - box.minX, box.maxZ - box.minZ) / 2);
    }
  }
  const [from, to] = [peace.pts[0]!, peace.pts.at(-1)!];
  add('peace-bridge', 'Peace Bridge', 'landmark', (from[0] + to[0]) / 2, (from[1] + to[1]) / 2, Math.hypot(to[0] - from[0], to[1] - from[1]) / 2);

  const pad = roofPad(all, ...lonLatToWorld(...FOOTHILLS_PAD));
  places.push({ key: 'hospital-foothills', name: 'Foothills', kind: 'hospital', pos: { x: round(pad.x), y: pad.top, z: round(pad.z) }, radius: PAD_RADIUS });

  const tower = places.find((p) => p.key === 'calgary-tower')!;
  const byPlace = new Grid<PlacedBuilding>(100);
  for (const building of all) byPlace.add(boxOf(worldRings(building).flat()), building);
  const facing = (x: number, z: number) => Math.atan2(tower.pos.x - x, -(tower.pos.z - z));
  const turn = 2 * Math.PI;
  // Searched outwards from a lot east of the tower, so the opening view looks west-north-west into downtown.
  const [bx, bz] = findSite(site, ...BASE_NEAR, BASE_RADIUS, BASE_MARGIN, (x, z) => {
    const heading = (facing(x, z) + turn) % turn;
    return Math.abs(heading - BASE_HEADING) < VIEW_HALF_ANGLE
      // Far enough off that the tower is a view, not a wall.
      && Math.hypot(tower.pos.x - x, tower.pos.z - z) > 150 && !viewBlocked(byPlace, x, z, site.heightAt(x, z), heading);
  });
  add('base', 'Base', 'base', bx, bz, BASE_RADIUS);
  places.at(-1)!.heading = Math.round(((facing(bx, bz) + turn) % turn) * 1000) / 1000;

  const rows = [...communities].sort((a, b) => ((a.comm_code ?? '') < (b.comm_code ?? '') ? -1 : 1));
  for (const row of rows) {
    if (row.class === 'Residual Sub Area' || !row.name || /^\d/.test(row.name)) continue;
    const largest = polygonsOf(row.multipolygon).sort((a, b) => area(b.outer) - area(a.outer))[0];
    if (!largest) continue;
    let [x, z] = centroid(largest.outer);
    if (!inRing(largest.outer, x, z)) [x, z] = insidePoints(largest, 1)[0]!;
    if (x < WORLD_BOUNDS.minX || x > WORLD_BOUNDS.maxX || z < WORLD_BOUNDS.minZ || z > WORLD_BOUNDS.maxZ) continue;
    add(`community-${row.comm_code!.toLowerCase()}`, title(row.name), 'community', x, z, Math.sqrt(area(largest.outer) / Math.PI));
  }
  return places;
};

const round = (v: number) => Math.round(v * 10) / 10 || 0;
