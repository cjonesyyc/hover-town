// Builds public/world/ from City data. Downloads are cached in data/raw/, so a re-run works offline.
//   npm run pipeline
//   node pipeline/run.ts --tiles 10_6,4_3 --out <dir>   (a trial run of a few tiles)
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { ORIGIN, tileAt, tileOrigin, WORLD_BOUNDS } from '../src/contracts/coords.ts';
import { Surface } from '../src/contracts/types.ts';
import { assemble, joinOutlines, loadOutlines, loadPolygons, loadRecords, needPolygon } from './buildings.ts';
import { heightGrid, surfaceGrid, toLittleEndian } from './grids.ts';
import { readBridges } from './decks.ts';
import { polygonIndex, readLand, readTrees } from './land.ts';
import { stats, writeAtomic } from './lib/download.ts';
import { boxOf, inPolygon, insidePoints } from './lib/geo.ts';
import { Grid } from './lib/spatial.ts';
import { writeManifest } from './manifest.ts';
import { WIDTH } from './network.ts';
import { peaceBridge, peaceTube } from './peace.ts';
import { buildPlaces, createSite, worldRings } from './places.ts';
import { corridorRing, corridorsOf, GUESSED_CLEARANCE, HELICOPTER_GAP, laneCorridors, roadInside, type Corridor, type RaiseContext, type Skywalk, type Street } from './raised.ts';
import { addRoads, buildRoads, pavedStrips } from './roads.ts';
import { loadBridgeRows, loadCommunityRows, loadLandUseRows, loadParkRows, loadPlus15Rows, loadRoadRows, loadSourceDates, loadTrackRows, loadTreeRows, nearMap, polygonsOf } from './sources.ts';
import { WORLD_DIR } from './lib/paths.ts';
import { fillGaps, groundGrid, heightSampler, loadDem } from './terrain.ts';
import { addAreas, createTiles, tileIndex, writeTiles } from './tiles.ts';
import { validate } from './validate.ts';
import { loadWater, waterGrid } from './water.ts';

const { values } = parseArgs({ options: { tiles: { type: 'string' }, out: { type: 'string' } } });
const only = values.tiles ? new Set(values.tiles.split(',')) : undefined;
if (only && !values.out) throw new Error('A trial run (--tiles) needs --out, so it cannot replace public/world/');
const out = values.out ? resolve(values.out) : WORLD_DIR;
const began = performance.now();

const [dem, waterPolygons, allRecords, outlines, roadRows, bridgeRows, plus15Rows, landUseRows, parkRows, treeRows, trackRows, communityRows, sources] =
  await Promise.all([
    loadDem(), loadWater(), loadRecords(), loadOutlines(), loadRoadRows(), loadBridgeRows(), loadPlus15Rows(),
    loadLandUseRows(), loadParkRows(), loadTreeRows(), loadTrackRows(), loadCommunityRows(), loadSourceDates(),
  ]);
const print = (lines: readonly string[]) => lines.forEach((line) => console.log(line));

// W1: terrain and water.
const ground = groundGrid(dem);
const gaps = fillGaps(ground);
const water = waterGrid(waterPolygons, dem);
const heights = heightGrid(ground, water);
const heightAt = heightSampler(heights);
const inWater = polygonIndex(waterPolygons);
const tiles = createTiles();
console.log(`terrain: ${gaps} grid points without elevation data (filled from neighbours); ${water.mask.reduce((a, b) => a + b, 0)} water points`);

// W3 first, because the buildings need to know where the streets run under them.
const waterLevel = (x: number, z: number) => (inWater(x, z) ? heightAt(x, z) : undefined);
const network = buildRoads(roadRows, bridgeRows, { heightAt, water: waterLevel });

const lrtBridges = polygonIndex(readBridges(bridgeRows)
  .filter((b) => b.carries.some((c) => /LRT/.test(c))).map((b) => ({ outer: b.ring, holes: [] })));
const { land, report: landReport } = readLand(landUseRows, parkRows, trackRows, (x, z) => !!inWater(x, z) || !!lrtBridges(x, z));
print(landReport);
for (const kind of ['residential', 'commercial', 'industrial', 'park', 'rail'] as const) addAreas(tiles, kind, land[kind]);
addAreas(tiles, 'water', waterPolygons);

// W2: buildings.
const skywalks = new Grid<Skywalk>(100);
let guessedClearances = 0;
const skywalkList = plus15Rows.flatMap((row) => polygonsOf(row.polygon).filter(nearMap).map((polygon): Skywalk => {
  const posted = Number.parseFloat(row.posted_clearance ?? '');
  const guessed = !(posted > 0);
  if (guessed) guessedClearances++;
  return { name: row.bridge_name ?? '', polygon, clearance: guessed ? GUESSED_CLEARANCE : posted, guessed };
}));
for (const walk of skywalkList) skywalks.add(boxOf(walk.polygon.outer), walk);
const streets = new Grid<Street>(100);
for (const { cls, pts, h } of network.streets) {
  if (h || cls === 'path') continue;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!, b = pts[i]!;
    streets.add({ minX: Math.min(a[0], b[0]), maxX: Math.max(a[0], b[0]), minZ: Math.min(a[1], b[1]), maxZ: Math.max(a[1], b[1]) }, { a, b, width: WIDTH[cls] });
  }
}
const raise: RaiseContext = { skywalks, roads: streets, elevationAt: (x, z) => heightAt(x, z) + ORIGIN.elevation };
const corridors = new Grid<Corridor>(100);
for (const corridor of corridorsOf(skywalkList, streets)) corridors.add(boxOf(corridorRing(corridor)), corridor);
const lanes = new Grid<Corridor>(100);
for (const corridor of laneCorridors(network.streets)) lanes.add(boxOf(corridorRing(corridor)), corridor);

const records = only
  ? allRecords.filter((r) => {
    const { ix, iz } = tileAt(Number(r.rooftop_elev_x) - ORIGIN.e, ORIGIN.n - Number(r.rooftop_elev_y));
    return only.has(`${ix}_${iz}`);
  })
  : allRecords;
const joined = joinOutlines(records, outlines);
const need = needPolygon(records, outlines, joined, (outline) =>
  roadInside(outline, streets) >= 2 || skywalks.near(outline.box).some((w) => insidePoints(w.polygon).some(([x, z]) => inPolygon(outline, x, z))));
const { polygons, bytes } = await loadPolygons([...need.keys()]);
const { outcomes, repairs, lifted, unsure, high, cut, overhung, trimmed, shapes } = assemble({ records, outlines, joined, need, polygons, heightAt, raise, corridors, lanes });
const count = <T>(items: readonly T[], key: (item: T) => string) => {
  const counts: Record<string, number> = {};
  for (const item of items) counts[key(item)] = (counts[key(item)] ?? 0) + 1;
  return Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(', ');
};
for (const outcome of outcomes) {
  if ('built' in outcome) tiles[tileIndex(outcome.built.ix, outcome.built.iz)]!.buildings.push(outcome.built.building);
}
const built = outcomes.filter((o) => 'built' in o);
const dropped = outcomes.filter((o) => 'dropped' in o);
const claimed = new Set(joined.filter((i) => i !== undefined));
console.log(`buildings: ${records.length} 3D records read; ${joined.filter((i) => i !== undefined).length} joined to an outline`);
console.log(`buildings: ${need.size} needed the full polygon (${count([...need.values()], (r) => r)}), ${(bytes / 1e6).toFixed(1)} MB of polygon text`);
console.log(`buildings: ${built.length} placed (${(100 * built.length / records.length).toFixed(2)}%), from ${count(built, (o) => o.source)}`);
console.log(`buildings: ${dropped.length} discarded (${count(dropped, (o) => o.dropped) || 'none'})`);
console.log(`buildings: repairs ${Object.entries(repairs).map(([k, v]) => `${k} ${v}`).join(', ')}`);
print(shapes);
if (!only) console.log(`buildings: ${outlines.length - claimed.size} 2D outlines have no 3D record and are not used`);

const byHow = count(lifted, (l) => l.how);
const low = lifted.filter((l) => l.how !== 'tower pod' && l.gap < GUESSED_CLEARANCE);
console.log(`raised: ${lifted.length} parts given a bottom (${byHow || 'none'}); ${new Set(lifted.map((l) => l.id)).size} buildings`);
console.log(`raised: ${low.length} of them start less than ${GUESSED_CLEARANCE} m above the highest ground beneath `
  + `(${low.filter((l) => l.gap < HELICOPTER_GAP).length} under the ${HELICOPTER_GAP} m the helicopter needs), in ${new Set(low.map((l) => l.id)).size} buildings: ${count(low, (l) => l.how) || 'none'}`);
console.log(`raised: ${skywalkList.length} Plus 15 bridges near the map (${guessedClearances} without a posted clearance, given ${GUESSED_CLEARANCE} m); `
  + `${unsure} parts over a street were left solid (not narrow or low enough to call a skywalk)`);
console.log(`raised: ${overhung.size} buildings stand over the traffic lanes of a named street: that strip starts ${GUESSED_CLEARANCE} m up `
  + `(${trimmed} pieces too low for that were cut away)`);
console.log(`raised: ${cut} pieces lower than the clearance were cut out of streets under Plus 15 spans`);
console.log(`raised: ${high} parts whose walls stop high up, with no street or skywalk to show open air, were left solid`);

// The Peace Bridge is added by hand from its outline: a road line to draw, and a building that makes its tube solid.
const peace = peaceBridge(bridgeRows, heightAt, (x, z) => !!inWater(x, z));
const tube = peaceTube(peace);
if (!only || only.has(`${tube.ix}_${tube.iz}`)) tiles[tileIndex(tube.ix, tube.iz)]!.buildings.push(tube.building);
console.log(`buildings: 1 added by hand (Peace Bridge tube, ${tube.building.parts.length} pieces, ID ${tube.building.id}), not counted as a City record`);

// Roads, now that the buildings are known.
const placedBuildings = tiles.flatMap((t) => t.buildings.map((b) => ({ b, ...tileOrigin(t.ix, t.iz) })));
const solid = polygonIndex(placedBuildings.flatMap(({ b, ox, oz }) => b.parts.filter((p) => p.bottom === undefined)
  .map((p) => ({ outer: p.ring.map((v, i) => v / 10 + (i % 2 ? oz : ox)), holes: (p.holes ?? []).map((h) => h.map((v, i) => v / 10 + (i % 2 ? oz : ox))) }))));
const roads = network.finish((x, z) => !!solid(x, z));
print(roads.report);
console.log(`roads: Peace Bridge from x ${peace.pts[0]!.map((v) => v.toFixed(1)).join(', z ')} to x ${peace.pts.at(-1)!.map((v) => v.toFixed(1)).join(', z ')}`);
const runs = [...roads.runs, peace];
addRoads(tiles, runs);
const paved = pavedStrips(runs);
const surface = surfaceGrid(water, [
  { surface: Surface.grass, polygons: land.park, share: 0.5 },
  { surface: Surface.rail, polygons: land.rail, share: 0.4 },
  { surface: Surface.paved, polygons: paved, share: 0.4 },
]);

// Trees, clear of buildings, water, roads and track.
const footprints = polygonIndex(placedBuildings.flatMap((p) => worldRings(p).map((outer) => ({ outer, holes: [] }))));
const onRoad = polygonIndex(paved);
const onRail = polygonIndex(land.rail);
const { trees, report: treeReport } = readTrees(treeRows, (x, z) => {
  if (x <= WORLD_BOUNDS.minX || x >= WORLD_BOUNDS.maxX || z <= WORLD_BOUNDS.minZ || z >= WORLD_BOUNDS.maxZ) return 'outside the map';
  if (inWater(x, z)) return 'in water';
  if (footprints(x, z)) return 'inside a building';
  if (onRoad(x, z)) return 'on a road';
  if (onRail(x, z)) return 'on track';
  return undefined;
});
console.log(treeReport);
for (const { x, z } of trees) {
  const { ix, iz } = tileAt(x, z);
  const { ox, oz } = tileOrigin(ix, iz);
  tiles[tileIndex(ix, iz)]!.trees.push(Math.round((x - ox) * 10), Math.round((z - oz) * 10));
}

await mkdir(out, { recursive: true });
await Promise.all([
  writeAtomic(join(out, 'height.bin'), toLittleEndian(heights)),
  writeAtomic(join(out, 'surface.bin'), Buffer.from(surface)),
  writeTiles(out, only ? tiles.filter((t) => only.has(`${t.ix}_${t.iz}`)) : tiles),
]);

// W4: places and manifest (a trial run stops before these).
if (!only) {
  const decks = runs.filter((r) => r.h).flatMap((r) => r.pts);
  const site = createSite({
    heightAt, buildings: placedBuildings, decks, trees,
    taken: (x, z) => !!(inWater(x, z) || onRoad(x, z) || onRail(x, z)),
  });
  const names = new Map(records.map((r) => [Number(r.struct_id), r.place_name ?? '']));
  const places = buildPlaces({ site, tiles, names, peace, communities: communityRows });
  await Promise.all([
    writeAtomic(join(out, 'graph.json'), JSON.stringify(roads.graph)),
    writeAtomic(join(out, 'places.json'), JSON.stringify(places)),
  ]);
  await writeManifest(out, tiles, sources);
  console.log(`places: ${count(places, (p) => p.kind)}; graph: ${roads.graph.nodes.length / 2} nodes, ${roads.graph.edges.length} edges`);
}

console.log(`wrote ${out} in ${((performance.now() - began) / 1000).toFixed(1)} s `
  + `(${stats.requests} requests, ${(stats.bytes / 1e6).toFixed(1)} MB downloaded, ${stats.cacheHits} cache hits)`);
if (!only) process.exitCode = (await validate(out)) ? 0 : 1;
