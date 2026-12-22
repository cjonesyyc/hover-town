// Checks for the W3 and W4 files: roads, graph, decks, trees, places, skyline and manifest.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { tileOrigin, WORLD_BOUNDS } from '../src/contracts/coords.ts';
import { Surface, type Manifest, type Place, type PlacedBuilding, type RoadGraph, type TileData } from '../src/contracts/types.ts';
import { area, boxOf, inRing, ringDistance } from './lib/geo.ts';
import { hashOf, skylineOf, WORLD_FILES } from './manifest.ts';
import { MAX_TREES } from './land.ts';
import { BASE_MARGIN, MAX_SLOPE, PAD_MARGIN, worldRings } from './places.ts';
import { GRID_W, heightSampler } from './terrain.ts';

const MIN_CONNECTED = 0.95;
/** First-load budget, compressed. */
const BUDGET = 15e6;

type Check = (passed: boolean, text: string) => void;

export const checkRoadsAndPlaces = async (
  dir: string, tiles: readonly TileData[], heights: Uint16Array, surface: Uint8Array, check: Check,
) => {
  const read = async <T>(name: string) => JSON.parse(await readFile(join(dir, name), 'utf8')) as T;
  const [graph, places, skyline, manifest] = await Promise.all(
    [read<RoadGraph>('graph.json'), read<Place[]>('places.json'), read<PlacedBuilding[]>('skyline.json'), read<Manifest>('manifest.json')]);
  const heightAt = heightSampler(heights);
  const surfaceAt = (x: number, z: number) =>
    surface[Math.round((z - WORLD_BOUNDS.minZ) / 10) * GRID_W + Math.round((x - WORLD_BOUNDS.minX) / 10)];
  const inside = (x: number, z: number) =>
    x >= WORLD_BOUNDS.minX && x <= WORLD_BOUNDS.maxX && z >= WORLD_BOUNDS.minZ && z <= WORLD_BOUNDS.maxZ;

  // Tile roads, areas and trees.
  const bad = { points: 0, decks: 0, outside: 0 };
  let roads = 0, decked = 0, trees = 0, areas = 0;
  for (const tile of tiles) {
    for (const { pts, deck, width } of tile.roads) {
      roads++;
      if (pts.length < 4 || pts.length % 2 || !(width > 0) || !pts.every(Number.isInteger)) bad.points++;
      if (deck) { decked++; if (deck.length !== pts.length / 2 || !deck.every(Number.isInteger)) bad.decks++; }
      if (pts.some((v) => v < 0 || v > 5000)) bad.outside++;
    }
    areas += tile.areas.length;
    trees += tile.trees.length / 2;
    if (tile.trees.length % 2 || tile.trees.some((v) => v < 0 || v > 5000)) bad.outside++;
  }
  check(Object.values(bad).every((n) => n === 0),
    `tile roads and trees (${roads} road lines, ${decked} with decks, ${areas} areas; ${Object.entries(bad).map(([k, v]) => `${k} ${v}`).join(', ')})`);
  check(trees > 0 && trees <= MAX_TREES, `${trees} trees (at most ${MAX_TREES})`);

  // Graph.
  const nodes = graph.nodes.length / 2;
  const wrong = { nodes: 0, ends: 0, decks: 0, outside: 0 };
  const parent = Array.from({ length: nodes }, (_, i) => i);
  const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i]!)));
  const lengths: [number, number][] = [];
  for (const { a, b, pts, deck } of graph.edges) {
    if (![a, b].every((n) => Number.isInteger(n) && n >= 0 && n < nodes)) { wrong.nodes++; continue; }
    if (pts[0] !== graph.nodes[a * 2] || pts[1] !== graph.nodes[a * 2 + 1]
      || pts.at(-2) !== graph.nodes[b * 2] || pts.at(-1) !== graph.nodes[b * 2 + 1]) wrong.ends++;
    if (deck && deck.length !== pts.length / 2) wrong.decks++;
    let length = 0;
    for (let i = 0; i < pts.length; i += 2) {
      if (!inside(pts[i]!, pts[i + 1]!)) wrong.outside++;
      if (i) length += Math.hypot(pts[i]! - pts[i - 2]!, pts[i + 1]! - pts[i - 1]!);
    }
    parent[root(a)] = root(b);
    lengths.push([a, length]);
  }
  check(Object.values(wrong).every((n) => n === 0),
    `graph: ${nodes} nodes, ${graph.edges.length} edges (${Object.entries(wrong).map(([k, v]) => `${k} ${v}`).join(', ')})`);
  const size = new Map<number, number>();
  for (const [a, length] of lengths) size.set(root(a), (size.get(root(a)) ?? 0) + length);
  const total = lengths.reduce((sum, [, length]) => sum + length, 0);
  // Measured against every drivable road drawn in the tiles, including what graph.json leaves out.
  let drawn = 0;
  for (const tile of tiles) {
    for (const { pts, cls } of tile.roads) {
      if (cls === 'path') continue;
      for (let i = 2; i < pts.length; i += 2) drawn += Math.hypot(pts[i]! - pts[i - 2]!, pts[i + 1]! - pts[i - 1]!) / 10;
    }
  }
  const share = Math.max(...size.values()) / Math.max(drawn, total);
  check(share >= MIN_CONNECTED, `${(100 * share).toFixed(2)}% of ${(drawn / 1000).toFixed(0)} km of drivable road is in one graph network (need ${100 * MIN_CONNECTED}%)`);

  // Water under bridges.
  let wet = 0, dry = 0;
  for (const { pts, deck } of graph.edges) {
    if (!deck) continue;
    for (let i = 0; i < deck.length; i++) {
      const x = pts[i * 2]!, z = pts[i * 2 + 1]!;
      if (surfaceAt(x, z) !== Surface.water) continue;
      if (deck[i]! - heightAt(x, z) >= 1) wet++;
      else dry++;
    }
  }
  check(wet > 100 && dry <= 0.02 * (wet + dry), `bridges over water: ${wet} deck points at least 1 m up with water below, ${dry} lower`);

  // Places.
  const buildings = tiles.flatMap((t) => t.buildings.map((b) => ({ b, ...tileOrigin(t.ix, t.iz) })));
  const rings = buildings.flatMap((p) => worldRings(p)).map((ring) => ({ ring, box: boxOf(ring) }));
  const outside = places.filter((p) => !inside(p.pos.x, p.pos.z) || Math.abs(p.pos.y - heightAt(p.pos.x, p.pos.z)) > 0.1);
  const keys = new Set(places.map((p) => p.key));
  check(outside.length === 0 && keys.size === places.length && ['calgary-tower', 'the-bow', 'saddledome', 'base'].every((k) => keys.has(k))
    && places.some((p) => p.kind === 'hospital'),
  `${places.length} places, unique keys, on the ground inside the bounds (${outside.length} are not)`);
  for (const { name, kind, pos, radius } of places.filter((p) => p.kind === 'base' || p.kind === 'hospital')) {
    const margin = kind === 'base' ? BASE_MARGIN : PAD_MARGIN;
    const reach = radius + margin;
    const near = rings.filter(({ box }) => box.maxX >= pos.x - reach && box.minX <= pos.x + reach && box.maxZ >= pos.z - reach && box.minZ <= pos.z + reach);
    const blocked = near.some(({ ring }) => inRing(ring, pos.x, pos.z) || ringDistance(ring, pos.x, pos.z) < reach - 0.2);
    let low = Infinity, high = -Infinity, wetPoints = 0;
    for (let dx = -radius; dx <= radius; dx += 2.5) {
      for (let dz = -radius; dz <= radius; dz += 2.5) {
        if (Math.hypot(dx, dz) > radius) continue;
        const h = heightAt(pos.x + dx, pos.z + dz);
        low = Math.min(low, h);
        high = Math.max(high, h);
        if (surfaceAt(pos.x + dx, pos.z + dz) === Surface.water) wetPoints++;
      }
    }
    const overhead = graph.edges.some((e) => e.deck && e.deck.some((y, i) =>
      y - pos.y > 1 && Math.hypot(e.pts[i * 2]! - pos.x, e.pts[i * 2 + 1]! - pos.z) < radius));
    const wooded = tiles.some((t) => {
      const { ox, oz } = tileOrigin(t.ix, t.iz);
      return t.trees.some((v, i) => i % 2 === 0 && Math.hypot(ox + v / 10 - pos.x, oz + t.trees[i + 1]! / 10 - pos.z) < radius);
    });
    check(!blocked && !overhead && !wooded && !wetPoints && high - low <= MAX_SLOPE,
      `${kind} "${name}" at x ${pos.x}, z ${pos.z}: radius ${radius} m, slope ${(high - low).toFixed(1)} m, no building within ${reach} m, no trees, water or deck`);
  }

  // Skyline and manifest.
  check(JSON.stringify(skyline) === JSON.stringify(skylineOf(tiles)), `skyline.json holds the ${skyline.length} buildings over 30 m`);
  let stale = 0, bytes = 0;
  const names = [...tiles.map((t) => `tiles/${t.ix}_${t.iz}.json`), ...WORLD_FILES, 'manifest.json'];
  const hashes = new Map(manifest.tiles.map((t) => [`tiles/${t.ix}_${t.iz}.json`, t.hash]));
  for (const [file, hash] of Object.entries(manifest.files)) hashes.set(file, hash);
  for (const name of names) {
    bytes += gzipSync(await readFile(join(dir, name)), { level: 6 }).length;
    if (name !== 'manifest.json' && hashes.get(name) !== await hashOf(join(dir, name))) stale++;
  }
  check(stale === 0 && manifest.version === 1 && manifest.tiles.length === tiles.length,
    `manifest lists ${manifest.tiles.length} tiles and ${Object.keys(manifest.files).length} files (${stale} hashes wrong)`);
  check(bytes <= BUDGET, `whole world is ${(bytes / 1e6).toFixed(2)} MB gzipped (budget ${BUDGET / 1e6} MB)`);
  console.log(`      largest building part: ${Math.round(Math.max(...rings.map((r) => area(r.ring))))} m²`);
};
