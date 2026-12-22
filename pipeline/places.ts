// Landmarks, the hospital pad, the base and the communities.
import { tileOrigin, WORLD_BOUNDS } from '../src/contracts/coords.ts';
import type { Place, PlacedBuilding, TileData } from '../src/contracts/types.ts';
import { area, boxOf, centroid, inRing, insidePoints, ringDistance, type Polygon } from './lib/geo.ts';
import { Grid } from './lib/spatial.ts';
import { polygonsOf, type BridgeRow, type CommunityRow, wktPolygons } from './sources.ts';

export const BASE_RADIUS = 20;
export const PAD_RADIUS = 15;
/** No building may come this close to the edge of the base or a pad (m). */
export const BASE_MARGIN = 15;
export const PAD_MARGIN = 8;
/** Largest height difference across a landing area (m). */
export const MAX_SLOPE = 0.8;
/** struct_id of the main Foothills Medical Centre building is found by name. */
const FOOTHILLS = /FOOTHILLS (HOSPITAL|MEDICAL)/;
/** The City's Peace Bridge record. */
const PEACE_BRIDGE = '381.626';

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

/** The nearest clear, flat circle to a target, searched ring by ring on a 5 m grid. */
const findSite = (site: Site, x: number, z: number, radius: number, margin: number): [number, number] => {
  const offsets: [number, number][] = [];
  for (let dx = -1500; dx <= 1500; dx += 5) for (let dz = -1500; dz <= 1500; dz += 5) offsets.push([dx, dz]);
  offsets.sort((a, b) => a[0] ** 2 + a[1] ** 2 - b[0] ** 2 - b[1] ** 2 || a[0] - b[0] || a[1] - b[1]);
  for (const [dx, dz] of offsets) if (!site.obstruction(x + dx, z + dz, radius, margin)) return [x + dx, z + dz];
  throw new Error(`No clear landing site near ${x}, ${z}`);
};

const title = (text: string) => text.toLowerCase().replace(/(^|[\s/\-(])([a-z])/g, (_, a: string, b: string) => a + b.toUpperCase())
  .replace(/\bMc([a-z])/g, (_, a: string) => `Mc${a.toUpperCase()}`).replace(/\bCfb\b/g, 'CFB');

export interface PlaceInput {
  site: Site;
  tiles: readonly TileData[];
  /** `place_name` of each placed building, by ID. */
  names: ReadonlyMap<number, string>;
  bridges: readonly BridgeRow[];
  communities: readonly CommunityRow[];
}

export const buildPlaces = ({ site, tiles, names, bridges, communities }: PlaceInput): Place[] => {
  const places: Place[] = [];
  const at = (x: number, z: number) => ({ x: round(x), y: round(site.heightAt(x, z)), z: round(z) });
  const add = (key: string, name: string, kind: Place['kind'], x: number, z: number, radius: number) =>
    places.push({ key, name, kind, pos: at(x, z), radius: Math.round(radius) });

  const all = tiles.flatMap((t) => t.buildings.map((b) => ({ b, ...tileOrigin(t.ix, t.iz) })));
  const footprint = (building: PlacedBuilding): Polygon =>
    ({ outer: worldRings(building).reduce((a, b) => (area(b) > area(a) ? b : a)), holes: [] });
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
  const peace = bridges.find((r) => r.bridge_no === PEACE_BRIDGE);
  if (!peace?.multipolygon) throw new Error('The Peace Bridge is missing from the bridge data');
  const [span] = wktPolygons(peace.multipolygon);
  const spanBox = boxOf(span!.outer);
  add('peace-bridge', 'Peace Bridge', 'landmark', ...centroid(span!.outer),
    Math.max(spanBox.maxX - spanBox.minX, spanBox.maxZ - spanBox.minZ) / 2);

  const hospital = all.filter((p) => FOOTHILLS.test(names.get(p.b.id) ?? ''))
    .map((p) => footprint(p)).sort((a, b) => area(b.outer) - area(a.outer))[0];
  if (!hospital) throw new Error('No Foothills hospital building found');
  const [hx, hz] = insidePoints(hospital, 1)[0]!;
  add('hospital-foothills', 'Foothills', 'hospital', ...findSite(site, hx, hz, PAD_RADIUS, PAD_MARGIN), PAD_RADIUS);

  const tower = places.find((p) => p.key === 'calgary-tower')!;
  add('base', 'Base', 'base', ...findSite(site, tower.pos.x, tower.pos.z, BASE_RADIUS, BASE_MARGIN), BASE_RADIUS);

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
