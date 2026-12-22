// Ground colour areas (land use, parks, LRT) and trees.
import { createHash } from 'node:crypto';
import { boxOf, inPolygon, type Polygon } from './lib/geo.ts';
import { Grid } from './lib/spatial.ts';
import { nearMap, polygonsOf, toRing, type LandUseRow, type ParkRow, type TrackRow, type TreeRow } from './sources.ts';

export const MAX_TREES = 15000;
const RAIL_WIDTH = 5;

export interface Land {
  residential: Polygon[];
  commercial: Polygon[];
  industrial: Polygon[];
  park: Polygon[];
  rail: Polygon[];
}

const zoneOf = (major: string): 'residential' | 'commercial' | 'industrial' | undefined => {
  if (/^Residential/.test(major)) return 'residential';
  if (/^(Commercial|Mixed Use)/.test(major)) return 'commercial';
  if (major === 'Industrial') return 'industrial';
  return undefined;
};

/** A strip `width` metres wide along a line. */
const ribbon = (pts: readonly [number, number][], width: number): Polygon => {
  const left: number[] = [], right: [number, number][] = [];
  pts.forEach((p, i) => {
    const a = pts[Math.max(0, i - 1)]!, b = pts[Math.min(pts.length - 1, i + 1)]!;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const nx = (-(b[1] - a[1]) / length) * (width / 2), nz = ((b[0] - a[0]) / length) * (width / 2);
    left.push(p[0] + nx, p[1] + nz);
    right.push([p[0] - nx, p[1] - nz]);
  });
  return { outer: [...left, ...right.reverse().flat()], holes: [] };
};

/** `elevated` says where the track is on a bridge or a guideway, which the ground must not show. */
export const readLand = (
  landUse: readonly LandUseRow[], parks: readonly ParkRow[], tracks: readonly TrackRow[],
  elevated: (x: number, z: number) => boolean,
) => {
  const land: Land = { residential: [], commercial: [], industrial: [], park: [], rail: [] };
  let unzoned = 0, notParks = 0, covered = 0, raisedPoints = 0;
  for (const row of landUse) {
    const zone = zoneOf(row.major ?? '');
    const polygons = polygonsOf(row.multipolygon).filter(nearMap);
    if (zone) land[zone].push(...polygons);
    else unzoned += polygons.length;
  }
  for (const row of parks) {
    const polygons = polygonsOf(row.the_geom).filter(nearMap);
    if (/NON-PARK|DEPOT/.test(row.planning_category ?? '')) notParks += polygons.length;
    else land.park.push(...polygons);
  }
  for (const row of tracks) {
    if (row.obscured === 'YES') { covered++; continue; }
    const flat = toRing(row.the_geom?.coordinates ?? []);
    let run: [number, number][] = [];
    const flush = () => {
      if (run.length > 1) {
        const strip = ribbon(run, RAIL_WIDTH);
        if (nearMap(strip)) land.rail.push(strip);
      }
      run = [];
    };
    for (let i = 0; i < flat.length; i += 2) {
      if (elevated(flat[i]!, flat[i + 1]!)) { raisedPoints++; flush(); } else run.push([flat[i]!, flat[i + 1]!]);
    }
    flush();
  }
  const report = [
    `land: ${landUse.length} land use records read; near the map: ${land.residential.length} residential, ${land.commercial.length} commercial, `
      + `${land.industrial.length} industrial polygons, ${unzoned} other zones left as plain ground`,
    `land: ${parks.length} park records read; ${land.park.length} park polygons near the map, ${notParks} depots and non-parks skipped`,
    `land: ${tracks.length} LRT track records read; ${land.rail.length} strips on the ground, ${covered} covered (tunnel) records `
      + `and ${raisedPoints} points over water or on LRT bridges left out`,
  ];
  return { land, report };
};

/** Thins the public trees to the budget, evenly: kept or not by a hash of the tree's ID. */
export const readTrees = (rows: readonly TreeRow[], blocked: (x: number, z: number) => string | undefined) => {
  const reasons: Record<string, number> = {};
  const clear: { x: number; z: number; rank: string }[] = [];
  for (const row of rows) {
    if (!row.point) { reasons['no position'] = (reasons['no position'] ?? 0) + 1; continue; }
    const [x, z] = toRing([row.point.coordinates]) as [number, number];
    const reason = blocked(x, z);
    if (reason) reasons[reason] = (reasons[reason] ?? 0) + 1;
    else clear.push({ x, z, rank: createHash('sha1').update(row[':id']).digest('hex') });
  }
  const trees = clear.sort((a, b) => (a.rank < b.rank ? -1 : 1)).slice(0, MAX_TREES);
  trees.sort((a, b) => a.z - b.z || a.x - b.x);
  const report = `trees: ${rows.length} read; not planted: ${Object.entries(reasons).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}; `
    + `${clear.length} left, thinned to ${trees.length}`;
  return { trees, report };
};

/** An index for point-in-polygon tests against many polygons. */
export const polygonIndex = (polygons: readonly Polygon[]) => {
  const grid = new Grid<Polygon>(100);
  for (const p of polygons) grid.add(boxOf(p.outer), p);
  return (x: number, z: number) => grid.near({ minX: x, maxX: x, minZ: z, maxZ: z }).find((p) => inPolygon(p, x, z));
};
