// Checks for the W3 and W4 files: roads, graph, decks, trees, places and manifest.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { tileOrigin, WORLD_BOUNDS } from '../src/contracts/coords.ts';
import { deckSpans } from '../src/contracts/coords.ts';
import { DECK_THICKNESS, Surface, type DeckSpan, type Manifest, type Place, type PlacedBuilding, type RoadGraph, type TileData } from '../src/contracts/types.ts';
import { audit, printAudit } from './audit.ts';
import { area, boxOf, inPolygon, inRing, ringDistance, type Polygon } from './lib/geo.ts';
import { Grid } from './lib/spatial.ts';
import { loadPlus15Rows, nearMap, polygonsOf } from './sources.ts';
import { hashOf, WORLD_FILES } from './manifest.ts';
import { MAX_TREES } from './land.ts';
import { TUBE_HEIGHT } from './peace.ts';
import { BASE_MARGIN, MAX_SLOPE, PAD_CLEAR, VIEW_HEIGHT, VIEW_REACH, viewBlocked, worldRings } from './places.ts';
import { GRID_W, heightSampler } from './terrain.ts';

const MIN_CONNECTED = 0.95;
/**
 * Most faults of each kind the road audit may find (see audit.ts). None for the first group; the rest are
 * what the City data leaves behind, with a little room, so a change that brings faults back fails here.
 */
const ROAD_LIMITS: Record<string, number> = {
  step: 0, sunk: 0, lowWater: 0, wet: 0,
  airEnd: 8, steep: 60, kink: 40, lowRoad: 6, overlap: 150, double: 60, stub: 175, gap: 45, spike: 5, zigzag: 12, building: 32,
};
/** First-load budget, compressed. */
const BUDGET = 15e6;

type Check = (passed: boolean, text: string) => void;

/** A skywalk's street needs this much air (m), or the span's posted clearance if that is lower. */
const STREET_CLEARANCE = 4.5;
/** A deck this close to the ground is the road itself (m). */
const AT_GRADE = 0.7;

/** Streets under Plus 15 spans are open, and no bridge deck hangs low across a street. */
const checkStreets = async (tiles: readonly TileData[], heightAt: (x: number, z: number) => number, check: Check) => {
  const walks = new Grid<{ polygon: Polygon; need: number; name: string }>(100);
  for (const row of await loadPlus15Rows()) {
    const posted = Number.parseFloat(row.posted_clearance ?? '');
    for (const polygon of polygonsOf(row.polygon).filter(nearMap)) {
      walks.add(boxOf(polygon.outer), { polygon, need: Math.min(STREET_CLEARANCE, posted > 0 ? posted : STREET_CLEARANCE), name: row.bridge_name ?? '' });
    }
  }
  const buildings = new Grid<{ polygon: Polygon; bottom: number; top: number; id: number }>(50);
  const decks = new Grid<DeckSpan>(50);
  for (const tile of tiles) {
    const { ox, oz } = tileOrigin(tile.ix, tile.iz);
    const place = (r: number[]) => r.map((v, i) => v / 10 + (i % 2 ? oz : ox));
    for (const b of tile.buildings) {
      for (const p of b.parts) {
        const polygon = { outer: place(p.ring), holes: (p.holes ?? []).map(place) };
        buildings.add(boxOf(polygon.outer), { polygon, bottom: p.bottom === undefined ? -Infinity : p.bottom / 10, top: p.top / 10, id: b.id });
      }
    }
    for (const span of deckSpans(tile)) {
      const { a, b } = span;
      decks.add({ minX: Math.min(a.x, b.x), maxX: Math.max(a.x, b.x), minZ: Math.min(a.z, b.z), maxZ: Math.max(a.z, b.z) }, span);
    }
  }
  const blocked = new Map<string, number>();
  const low = new Set<string>();
  const covered = new Map<number, number>();
  let checked = 0;
  for (const tile of tiles) {
    const { ox, oz } = tileOrigin(tile.ix, tile.iz);
    for (const { pts, deck, cls, width } of tile.roads) {
      if (deck || cls === 'path') continue;
      for (let i = 2; i < pts.length; i += 2) {
        const ax = ox + pts[i - 2]! / 10, az = oz + pts[i - 1]! / 10, bx = ox + pts[i]! / 10, bz = oz + pts[i + 1]! / 10;
        const length = Math.hypot(bx - ax, bz - az);
        if (!length) continue;
        const ux = (bx - ax) / length, uz = (bz - az) / length;
        for (let d = 0.25; d < length; d += 0.5) {
          const x = ax + ux * d, z = az + uz * d, ground = heightAt(x, z);
          const here = { minX: x, maxX: x, minZ: z, maxZ: z };
          // What stands on the centreline at all, for the list of streets that run through buildings.
          for (const b of buildings.near(here)) {
            if (b.bottom - ground < 3.3 && b.top - ground > 0.5 && inPolygon(b.polygon, x, z)) covered.set(b.id, (covered.get(b.id) ?? 0) + 0.5);
          }
          for (const walk of walks.near(here)) {
            if (!inPolygon(walk.polygon, x, z)) continue;
            checked++;
            for (let off = -width / 2 + 0.25; off <= width / 2 - 0.25; off += 0.5) {
              const px = x - uz * off, pz = z + ux * off, floor = heightAt(px, pz);
              for (const b of buildings.near({ minX: px, maxX: px, minZ: pz, maxZ: pz })) {
                if (b.bottom - floor < walk.need - 0.15 && b.top - floor > 0.3 && inPolygon(b.polygon, px, pz)) {
                  blocked.set(`${b.id} under ${walk.name} at ${x.toFixed(0)},${z.toFixed(0)}`, b.bottom - floor);
                }
              }
            }
          }
        }
        // Decks crossing this piece of street.
        const box = { minX: Math.min(ax, bx), maxX: Math.max(ax, bx), minZ: Math.min(az, bz), maxZ: Math.max(az, bz) };
        for (const { a, b } of decks.near(box)) {
          const sx = b.x - a.x, sz = b.z - a.z, cross = (bx - ax) * sz - (bz - az) * sx;
          if (!cross) continue;
          const t = ((a.x - ax) * sz - (a.z - az) * sx) / cross;
          const u = ((a.x - ax) * (bz - az) - (a.z - az) * (bx - ax)) / cross;
          if (t < -0.001 || t > 1.001 || u < -0.001 || u > 1.001) continue;
          const x = ax + (bx - ax) * t, z = az + (bz - az) * t;
          const above = a.y + (b.y - a.y) * u - heightAt(x, z);
          if (above > AT_GRADE && above - DECK_THICKNESS < STREET_CLEARANCE - 0.15) low.add(`${x.toFixed(0)},${z.toFixed(0)} deck ${above.toFixed(1)} m up`);
        }
      }
    }
  }
  check(checked > 100 && blocked.size === 0,
    `streets under Plus 15 spans are open: ${(checked / 2).toFixed(0)} m of centreline checked, ${blocked.size} obstructions`);
  for (const [line, bottom] of [...blocked].slice(0, 15)) console.log(`      ${line} (bottom ${bottom === -Infinity ? 'ground' : bottom.toFixed(1)})`);
  check(low.size === 0, `no bridge deck crosses a street with less than ${STREET_CLEARANCE} m of air (${low.size})`);
  for (const line of [...low].slice(0, 15)) console.log(`      ${line}`);
  const through = [...covered].filter(([, m]) => m >= 5).sort((a, b) => b[1] - a[1]);
  console.log(`      streets still running into or through buildings: ${Math.round([...covered.values()].reduce((a, b) => a + b, 0))} m `
    + `in ${covered.size} buildings; 5 m or more: ${through.map(([id, m]) => `${id} ${Math.round(m)} m`).join(', ')}`);
};

/** The tower as src/render/mesh/landmarks.ts draws it: world y to radius (m), for what is slim. */
const SHAFT_RADIUS = 7.5;
const POD_FROM = 150;

/** Only the slim shaft and the podium may reach the ground under the Calgary Tower's pod. */
const checkCalgaryTower = (buildings: readonly PlacedBuilding[], places: readonly Place[], check: Check) => {
  const found = buildings.find((p) => p.b.landmark === 'calgary-tower')!;
  const { pos } = places.find((p) => p.key === 'calgary-tower')!;
  const base = found.b.base / 10;
  let wide = 0, shaft = 0;
  for (const [i, ring] of worldRings(found).entries()) {
    const { top, bottom } = found.b.parts[i]!;
    const low = bottom === undefined ? base : bottom / 10;
    // The podium's roofs stay under 30 m; above that only the shaft stands until the pod flares out.
    if (top / 10 - base < 30 || low >= POD_FROM) continue;
    let radius = 0;
    for (let k = 0; k < ring.length; k += 2) radius = Math.max(radius, Math.hypot(ring[k]! - pos.x, ring[k + 1]! - pos.z));
    if (radius > SHAFT_RADIUS) wide++;
    else if (top / 10 >= POD_FROM) shaft++;
  }
  check(wide === 0 && shaft > 0,
    `Calgary Tower: below ${POD_FROM} m only the shaft (radius ${SHAFT_RADIUS} m) and podium are solid (${wide} wider parts), and it reaches the pod`);
};

/** The tube is solid from the deck surface to its roof, along the whole deck and across its width. */
const checkPeaceTube = (tiles: readonly TileData[], check: Check) => {
  const tube: { ring: number[]; top: number; bottom: number }[] = [];
  const deck: { a: [number, number, number]; b: [number, number, number]; width: number }[] = [];
  for (const tile of tiles) {
    const { ox, oz } = tileOrigin(tile.ix, tile.iz);
    const place = (r: number[]) => r.map((v, i) => v / 10 + (i % 2 ? oz : ox));
    for (const b of tile.buildings) {
      if (b.landmark !== 'peace-bridge') continue;
      for (const p of b.parts) tube.push({ ring: place(p.ring), top: p.top / 10, bottom: (p.bottom ?? -1e6) / 10 });
    }
    for (const r of tile.roads) {
      if (r.landmark !== 'peace-bridge') continue;
      const at = (i: number): [number, number, number] => [ox + r.pts[i * 2]! / 10, r.deck![i]! / 10, oz + r.pts[i * 2 + 1]! / 10];
      for (let i = 1; i < r.deck!.length; i++) deck.push({ a: at(i - 1), b: at(i), width: r.width });
    }
  }
  let samples = 0, holes = 0;
  for (const { a, b, width } of deck) {
    const length = Math.hypot(b[0] - a[0], b[2] - a[2]);
    for (let d = 0.1; d < length; d += 0.25) {
      for (const off of [-width / 2 + 0.2, 0, width / 2 - 0.2]) {
        const x = a[0] + ((b[0] - a[0]) * d) / length - ((b[2] - a[2]) / length) * off;
        const z = a[2] + ((b[2] - a[2]) * d) / length + ((b[0] - a[0]) / length) * off;
        const surface = a[1] + ((b[1] - a[1]) * d) / length;
        samples++;
        // At the very ends the deck line and the tube may differ by the rounding of one decimetre.
        if (!tube.some((p) => inRing(p.ring, x, z) && p.bottom <= surface + 0.15 && p.bottom > surface - 0.6
          && Math.abs(p.top - surface - TUBE_HEIGHT) < 0.5)) holes++;
      }
    }
  }
  check(samples > 1000 && holes <= samples * 0.002,
    `Peace Bridge: ${tube.length} solid pieces from the deck to ${TUBE_HEIGHT} m above it (${holes} of ${samples} samples uncovered)`);
};

export const checkRoadsAndPlaces = async (
  dir: string, tiles: readonly TileData[], heights: Uint16Array, surface: Uint8Array, check: Check,
) => {
  const read = async <T>(name: string) => JSON.parse(await readFile(join(dir, name), 'utf8')) as T;
  const [graph, places, manifest] = await Promise.all(
    [read<RoadGraph>('graph.json'), read<Place[]>('places.json'), read<Manifest>('manifest.json')]);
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

  await checkStreets(tiles, heightAt, check);

  const faults = await audit(dir);
  printAudit(faults);
  const over = Object.entries(ROAD_LIMITS).filter(([kind, limit]) => faults[kind]!.length > limit);
  check(over.length === 0, `road audit within its limits${over.map(([kind, limit]) => `; ${kind} ${faults[kind]!.length} > ${limit}`).join('')}`);

  // Places.
  const buildings = tiles.flatMap((t) => t.buildings.map((b) => ({ b, ...tileOrigin(t.ix, t.iz) })));
  const rings = buildings.flatMap((p) => worldRings(p)).map((ring) => ({ ring, box: boxOf(ring) }));
  const outside = places.filter((p) => !inside(p.pos.x, p.pos.z) || p.kind !== 'hospital' && Math.abs(p.pos.y - heightAt(p.pos.x, p.pos.z)) > 0.1);
  const keys = new Set(places.map((p) => p.key));
  check(outside.length === 0 && keys.size === places.length && ['calgary-tower', 'the-bow', 'saddledome', 'base'].every((k) => keys.has(k))
    && places.some((p) => p.kind === 'hospital'),
  `${places.length} places, unique keys, on the ground inside the bounds (${outside.length} are not)`);
  // The hospital's pad lies on a roof that is level under all of it, with nothing higher around.
  const topAt = (x: number, z: number) => buildings.reduce((top, p) => worldRings(p).reduce((t, ring, i) => (p.b.parts[i]!.top / 10 > t && inRing(ring, x, z) ? p.b.parts[i]!.top / 10 : t), top), -Infinity);
  for (const { name, pos, radius } of places.filter((p) => p.kind === 'hospital')) {
    let uneven = 0, higher = 0;
    for (let r = 0; r <= PAD_CLEAR; r += 2.5) for (let a = 0; a < 2 * Math.PI; a += Math.PI / 8) {
      const off = topAt(pos.x + Math.cos(a) * r, pos.z + Math.sin(a) * r) - pos.y;
      if (r <= radius && Math.abs(off) > 0.1) uneven++;
      if (off > 0.1) higher++;
    }
    check(!uneven && !higher, `hospital "${name}" at x ${pos.x}, z ${pos.z}: a level roof over radius ${radius} m, nothing higher within ${PAD_CLEAR} m`);
  }
  for (const { name, kind, pos, radius } of places.filter((p) => p.kind === 'base')) {
    const reach = radius + BASE_MARGIN;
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

  const base = places.find((p) => p.kind === 'base')!;
  const byPlace = new Grid<PlacedBuilding>(100);
  for (const building of buildings) byPlace.add(boxOf(worldRings(building).flat()), building);
  check(base.heading !== undefined && !viewBlocked(byPlace, base.pos.x, base.pos.z, base.pos.y, base.heading),
    `opening view from the base, heading ${((base.heading ?? 0) * 180 / Math.PI).toFixed(0)}°, is clear for ${VIEW_REACH} m at ${VIEW_HEIGHT} m up`);
  const peace = tiles.flatMap((t) => t.roads.filter((r) => r.landmark === 'peace-bridge').map((r) => ({ r, ...tileOrigin(t.ix, t.iz) })));
  const span = peace.reduce((sum, { r }) => sum + r.pts.reduce((s, _, i) => (i < 2 || i % 2 ? s : s + Math.hypot(r.pts[i]! - r.pts[i - 2]!, r.pts[i + 1]! - r.pts[i - 1]!) / 10), 0), 0);
  check(span > 115 && span < 160 && peace.every(({ r }) => r.cls === 'path' && r.deck?.length === r.pts.length / 2),
    `the Peace Bridge is a ${span.toFixed(0)} m path deck`);

  checkCalgaryTower(buildings, places, check);
  checkPeaceTube(tiles, check);

  // Manifest.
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
