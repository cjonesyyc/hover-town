import { addPiers } from './piers.ts';
import { createRng } from './rng.ts';
import { deckSpans, tileAt, tileOrigin } from './coords.ts';
import { Surface } from './types.ts';
import type { Building, BuildingKind, PlacedBuilding, RoadClass, RoadGraph, SurfaceType, TileData, World } from './types.ts';

/**
 * A 1 × 1 km test city centred on the origin: a river, one bridge, a hill, a rail line,
 * a road grid and 40 buildings. Always identical, so tests and screenshots can rely on it.
 */
const HALF = 500;
const GROUND = 8;
const WATER_LEVEL = 4;
const HILL = { x: 330, z: -330, height: 60, spread: 90 };
const BRIDGE_X = 125;
const RAIL_Z = -450;
const ROAD_X = [-375, -125, 125, 375];
const ROAD_Z = [-375, -225, -75, 25, 275, 425];

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const riverZ = (x: number) => 150 + 40 * Math.sin(x / 120);
const roadStyle = (major: boolean): { cls: RoadClass; width: number; speed: number } =>
  major ? { cls: 'major', width: 14, speed: 16 } : { cls: 'minor', width: 9, speed: 11 };
const styleX = (x: number) => roadStyle(x === BRIDGE_X);
const styleZ = (z: number) => roadStyle(z === -75);

const heightAt = (px: number, pz: number): number => {
  const x = clamp(px, -HALF, HALF);
  const z = clamp(pz, -HALF, HALF);
  const land = GROUND + HILL.height * Math.exp(-((x - HILL.x) ** 2 + (z - HILL.z) ** 2) / (2 * HILL.spread ** 2));
  const d = Math.abs(z - riverZ(x));
  if (d >= 60) return land;
  const t = clamp((d - 30) / 30, 0, 1);
  return WATER_LEVEL + (land - WATER_LEVEL) * t * t * (3 - 2 * t);
};

/** The bridge runs level from bank to bank. */
const BRIDGE = { north: riverZ(BRIDGE_X) - 60, south: riverZ(BRIDGE_X) + 60, deck: GROUND + 0.5 };

const makeGraph = (): RoadGraph => {
  const nodes: number[] = [];
  const edges: RoadGraph['edges'] = [];
  for (const z of ROAD_Z) for (const x of ROAD_X) nodes.push(x, z);
  const link = (a: number, b: number, style: ReturnType<typeof roadStyle>, oneWay: boolean) =>
    edges.push({
      a, b, cls: style.cls, speed: style.speed, oneWay,
      pts: [nodes[a * 2]!, nodes[a * 2 + 1]!, nodes[b * 2]!, nodes[b * 2 + 1]!],
    });
  ROAD_Z.forEach((z, row) => ROAD_X.forEach((x, col) => {
    const id = row * ROAD_X.length + col;
    if (col + 1 < ROAD_X.length) link(id, id + 1, styleZ(z), z === 425);
    // Only the bridge crosses the river.
    if (row + 1 < ROAD_Z.length && z !== 25) link(id, id + ROAD_X.length, styleX(x), false);
    if (z === 25 && x === BRIDGE_X) {
      const { cls, speed } = styleX(x);
      const { north, south, deck } = BRIDGE;
      edges.push({
        a: id, b: id + ROAD_X.length, cls, speed, oneWay: false,
        pts: [x, z, x, north, x, south, x, 275], deck: [heightAt(x, z), deck, deck, heightAt(x, 275)],
      });
    }
  }));
  return { nodes, edges };
};

const onRoad = (graph: RoadGraph, x: number, z: number, margin: number): boolean =>
  graph.edges.some(({ pts, cls }) => {
    const [endX, endZ] = pts.slice(-2) as [number, number];
    const r = roadStyle(cls === 'major').width / 2 + margin;
    return x >= pts[0]! - r && x <= endX + r && z >= pts[1]! - r && z <= endZ + r;
  });

/** Rectangle clockwise from its NW corner, in tile decimetres. */
const rect = (x0: number, z0: number, x1: number, z1: number, ox: number, oz: number): number[] =>
  [x0, z0, x1, z0, x1, z1, x0, z1].map((v, i) => Math.round((v - (i % 2 ? oz : ox)) * 10));

const makeTiles = (graph: RoadGraph): TileData[] => {
  const rng = createRng(1996);
  const tiles: TileData[] = [];
  const first = tileAt(-HALF, -HALF);
  for (let iz = first.iz; iz < first.iz + 2; iz++) {
    for (let ix = first.ix; ix < first.ix + 2; ix++) tiles.push({ ix, iz, buildings: [], roads: [], areas: [], trees: [] });
  }
  const tileFor = (x: number, z: number) => {
    const { ix, iz } = tileAt(clamp(x, -HALF, HALF - 0.1), clamp(z, -HALF, HALF - 0.1));
    return tiles.find((t) => t.ix === ix && t.iz === iz)!;
  };

  for (const { pts, cls, deck } of graph.edges) {
    if (deck) {
      const tile = tileFor(pts[0]!, pts[1]!);
      const { ox, oz } = tileOrigin(tile.ix, tile.iz);
      tile.roads.push({
        cls, width: roadStyle(cls === 'major').width,
        pts: pts.map((v, i) => Math.round((v - (i % 2 ? oz : ox)) * 10)), deck: deck.map((v) => Math.round(v * 10)),
      });
      continue;
    }
    const [x0, z0, x1, z1] = pts as [number, number, number, number];
    // Cut at the tile borders, which are x = 0 and z = 0.
    const cuts = x0 < 0 && x1 > 0 ? [[x0, z0, 0, z0], [0, z0, x1, z1]]
      : z0 < 0 && z1 > 0 ? [[x0, z0, x0, 0], [x0, 0, x1, z1]] : [[x0, z0, x1, z1]];
    for (const [ax, az, bx, bz] of cuts as [number, number, number, number][]) {
      const tile = tileFor((ax + bx) / 2, (az + bz) / 2);
      const { ox, oz } = tileOrigin(tile.ix, tile.iz);
      tile.roads.push({ cls, width: roadStyle(cls === 'major').width, pts: [ax - ox, az - oz, bx - ox, bz - oz].map((v) => Math.round(v * 10)) });
    }
  }

  for (const tile of tiles) {
    const { ox, oz } = tileOrigin(tile.ix, tile.iz);
    if (oz === 0) {
      const north: number[] = [];
      const south: number[] = [];
      for (let x = ox; x <= ox + 500; x += 25) {
        north.push(Math.round((x - ox) * 10), Math.round((riverZ(x) - 30) * 10));
        south.unshift(Math.round((x - ox) * 10), Math.round((riverZ(x) + 30) * 10));
      }
      tile.areas.push({ kind: 'water', ring: [...north, ...south] });
    } else {
      tile.areas.push({ kind: 'rail', ring: rect(ox, RAIL_Z - 3, ox + 500, RAIL_Z + 3, ox, oz) });
      if (ox === 0) tile.areas.push({ kind: 'park', ring: rect(200, -430, 480, -240, ox, oz) });
    }
  }

  // Candidate plots, clear of roads, river, rail and hill, nearest the centre first.
  const plots: { x: number; z: number; r: number }[] = [];
  for (let x = -460; x <= 460; x += 46) {
    for (let z = -420; z <= 470; z += 46) {
      const free = !onRoad(graph, x, z, 22) && Math.abs(z - riverZ(x)) > 85 && Math.hypot(x - HILL.x, z - HILL.z) > 210;
      if (free) plots.push({ x, z, r: Math.hypot(x, z + 100) });
    }
  }
  plots.sort((a, b) => a.r - b.r || a.x - b.x || a.z - b.z);
  const outer: BuildingKind[] = ['house', 'garage', 'industrial', 'institution', 'other'];
  plots.slice(0, 40).forEach(({ x, z }, i) => {
    const tile = tileFor(x, z);
    const { ox, oz } = tileOrigin(tile.ix, tile.iz);
    const kind: BuildingKind = i < 8 ? 'tower' : i < 14 ? 'office' : i < 20 ? 'retail' : outer[i % outer.length]!;
    const w = 9 + rng() * 7;
    const d = 9 + rng() * 7;
    const height = kind === 'tower' ? 70 + rng() * 120 : kind === 'office' ? 20 + rng() * 25 : 4 + rng() * 6;
    const base = Math.floor(Math.min(...[-1, 1].flatMap((sx) => [-1, 1].map((sz) => heightAt(x + sx * w, z + sz * d)))) * 10);
    const top = base + Math.round(height * 10);
    const outline = rect(x - w, z - d, x + w, z + d, ox, oz);
    const parts: Building['parts'] = kind === 'tower'
      ? [{ ring: outline, top: base + 120 }, { ring: rect(x - w * 0.6, z - d * 0.6, x + w * 0.6, z + d * 0.6, ox, oz), top }]
      : [{ ring: outline, top }];
    // One courtyard building, so holes always get exercised. Holes run the other way round.
    if (i === 8) {
      const [a, b, c, e, f, g, h, k] = rect(x - w / 2, z - d / 2, x + w / 2, z + d / 2, ox, oz) as [number, number, number, number, number, number, number, number];
      parts[0]!.holes = [[a, b, h, k, f, g, c, e]];
    }
    tile.buildings.push({ id: i + 1, kind, base, parts });
  });

  for (let planted = 0; planted < 200;) {
    const x = (rng() * 2 - 1) * (HALF - 5);
    const z = (rng() * 2 - 1) * (HALF - 5);
    const blocked = onRoad(graph, x, z, 3) || Math.abs(z - riverZ(x)) < 40 || Math.abs(z - RAIL_Z) < 6
      || plots.slice(0, 40).some((p) => Math.abs(p.x - x) < 19 && Math.abs(p.z - z) < 19);
    if (blocked) continue;
    const tile = tileFor(x, z);
    const { ox, oz } = tileOrigin(tile.ix, tile.iz);
    tile.trees.push(Math.round((x - ox) * 10), Math.round((z - oz) * 10));
    planted++;
  }
  return tiles;
};

export const createFakeWorld = (): World => {
  const graph = makeGraph();
  const tiles = makeTiles(graph);
  addPiers(tiles, heightAt);
  const placed: PlacedBuilding[] = tiles.flatMap((t) => [...t.buildings, ...t.piers!].map((b) => ({ b, ...tileOrigin(t.ix, t.iz) })));
  const decks = tiles.flatMap(deckSpans);
  const place = (x: number, z: number) => ({ x, y: heightAt(x, z), z });
  return {
    bounds: { minX: -HALF, maxX: HALF, minZ: -HALF, maxZ: HALF },
    graph,
    places: [
      { key: 'base', name: 'Test Base', kind: 'base', pos: place(-250, 350), radius: 15 },
      { key: 'hospital', name: 'Test Hospital', kind: 'hospital', pos: place(250, 350), radius: 12 },
      { key: 'hill', name: 'Test Hill', kind: 'landmark', pos: place(HILL.x, HILL.z), radius: 90 },
    ],
    skyline: placed.filter(({ b }) => b.parts.some((p) => p.top - b.base > 300)),
    tiles: tiles.map(({ ix, iz }) => ({ ix, iz })),
    loadTile: (ix, iz) => {
      const tile = tiles.find((t) => t.ix === ix && t.iz === iz);
      return tile ? Promise.resolve(tile) : Promise.reject(new Error(`No tile ${ix}_${iz}`));
    },
    heightAt,
    surfaceAt: (x, z): SurfaceType => {
      if (Math.abs(z - riverZ(x)) <= 30) return Surface.water;
      if (onRoad(graph, x, z, 0)) return Surface.paved;
      if (Math.abs(z - RAIL_Z) <= 3) return Surface.rail;
      if (x > 200 && x < 480 && z > -430 && z < -240) return Surface.grass;
      return Surface.ground;
    },
    decksNear: () => decks,
    buildingsNear: (x, z, r) => placed.filter(({ b, ox, oz }) => b.parts.some(({ ring }) => {
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (let i = 0; i < ring.length; i += 2) {
        const px = ox + ring[i]! / 10;
        const pz = oz + ring[i + 1]! / 10;
        minX = Math.min(minX, px); maxX = Math.max(maxX, px);
        minZ = Math.min(minZ, pz); maxZ = Math.max(maxZ, pz);
      }
      return Math.hypot(x - clamp(x, minX, maxX), z - clamp(z, minZ, maxZ)) <= r;
    })),
  };
};
