import { createRng, Surface, tileAt, tileOrigin, TILES_X, TILES_Z, WORLD_BOUNDS } from '../../contracts/index.ts';
import type { Building, BuildingKind, PlacedBuilding, RoadLine, TileData, World } from '../../contracts/index.ts';

/** Stand-in for the real map at full size: 216 tiles, 50,000 buildings, 150,000 trees, dense in the middle. For tests and benchmarks only. */
const COLS = 901, ROWS = 601;
const riverZ = (x: number) => -500 + 350 * Math.sin(x / 1100);
const RIVER = 45;

export const createBigWorld = (): World => {
  const { minX, minZ } = WORLD_BOUNDS;
  const heights = new Float32Array(COLS * ROWS);
  for (let j = 0; j < ROWS; j++) for (let i = 0; i < COLS; i++) {
    const x = minX + i * 10, z = minZ + j * 10;
    const away = Math.abs(z - riverZ(x));
    const land = 10 + Math.max(0, away - 300) * 0.03 + 12 * Math.sin(x / 700) * Math.cos(z / 500);
    heights[j * COLS + i] = away < RIVER ? 2 : 2 + (land - 2) * Math.min(1, (away - RIVER) / 150);
  }
  const heightAt = (x: number, z: number) => {
    const gx = Math.min(COLS - 1.001, Math.max(0, (x - minX) / 10)), gz = Math.min(ROWS - 1.001, Math.max(0, (z - minZ) / 10));
    const i = Math.floor(gx), j = Math.floor(gz), u = gx - i, v = gz - j, at = j * COLS + i;
    return (heights[at]! * (1 - u) + heights[at + 1]! * u) * (1 - v) + (heights[at + COLS]! * (1 - u) + heights[at + COLS + 1]! * u) * v;
  };

  const rng = createRng(50_000);
  const tiles = new Map<string, TileData>();
  let id = 1;
  for (let iz = 0; iz < TILES_Z; iz++) for (let ix = 0; ix < TILES_X; ix++) {
    const { ox, oz } = tileOrigin(ix, iz);
    const downtown = Math.hypot(ox + 250, oz + 250) < 1100;
    const wet = (x: number, z: number, r: number) => Math.abs(oz + z - riverZ(ox + x)) < RIVER + r;
    const tile: TileData = { ix, iz, buildings: [], roads: [], areas: [], trees: [] };
    tile.areas.push({ kind: downtown ? 'commercial' : (ix * 7 + iz * 3) % 9 === 0 ? 'industrial' : 'residential', ring: [0, 0, 5000, 0, 5000, 5000, 0, 5000] });
    const north: number[] = [], south: number[] = [];
    for (let x = 0; x <= 500; x += 25) {
      north.push(x * 10, Math.round((riverZ(ox + x) - RIVER - oz) * 10));
      south.unshift(x * 10, Math.round((riverZ(ox + x) + RIVER - oz) * 10));
    }
    const ring = [...north, ...south].map((v) => Math.min(5000, Math.max(0, v)));
    if (ring.some((v, i) => i % 2 && v > 0 && v < 5000)) tile.areas.push({ kind: 'water', ring });
    const road = (pts: number[], cls: RoadLine['cls'], width: number) => {
      const [x0, z0, x1, z1] = pts as [number, number, number, number];
      const bridge = Array.from({ length: 11 }, (_, i) => wet(x0 + ((x1 - x0) * i) / 10, z0 + ((z1 - z0) * i) / 10, 5)).some(Boolean);
      if (bridge && cls !== 'major') return;
      tile.roads.push({ pts: pts.map((v) => Math.round(v * 10)), cls, width, ...(bridge && { deck: [heightAt(ox + x0, oz + z0) * 10 + 60, heightAt(ox + x1, oz + z1) * 10 + 60].map(Math.round) }) });
    };
    for (let k = 0; k < 5; k++) for (let m = 0; m < 5; m++) {
      const at = 50 + k * 100;
      road([m * 100, at, m * 100 + 100, at], k === 2 ? 'major' : 'minor', k === 2 ? 16 : 9);
      road([at, m * 100, at, m * 100 + 100], k === 2 ? 'major' : 'minor', k === 2 ? 16 : 9);
    }
    // Lots along the blocks between streets.
    const step = downtown ? 34 : 24.5;
    for (let z = 12; z < 495; z += step) for (let x = 12; x < 495; x += step) {
      const px = x + rng() * 2, pz = z + rng() * 2;
      const nearRoad = Math.min(...[px, pz].map((v) => Math.abs((((v - 50) % 100) + 100) % 100 - 50))) > 50 - (downtown ? 19 : 12);
      if (nearRoad || wet(px, pz, 25) || tile.buildings.length > 330) continue;
      const kind: BuildingKind = downtown ? (rng() < 0.35 ? 'tower' : rng() < 0.6 ? 'office' : 'retail') : rng() < 0.62 ? 'house' : rng() < 0.7 ? 'garage' : 'other';
      const w = downtown ? 10 + rng() * 4 : kind === 'garage' ? 3 : 4.5 + rng() * 3, d = downtown ? 10 + rng() * 4 : kind === 'garage' ? 3.2 : 5 + rng() * 4;
      const h = kind === 'tower' ? 40 + rng() * 190 : kind === 'office' ? 14 + rng() * 25 : kind === 'garage' ? 3.5 : 5 + rng() * 4;
      const turn = downtown ? 0 : (rng() - 0.5) * 0.3;
      const base = Math.floor(heightAt(ox + px, oz + pz) * 10);
      // L-shaped outlines, as many real houses have.
      const outline = (s: number) => [-w, -d, w, -d, w, d * 0.4, w * 0.3, d * 0.4, w * 0.3, d, -w, d].map((_, i, a) => {
        const lx = a[i - (i % 2)]! * s, lz = a[i - (i % 2) + 1]! * s;
        return Math.round((i % 2 ? pz + lx * Math.sin(turn) + lz * Math.cos(turn) : px + lx * Math.cos(turn) - lz * Math.sin(turn)) * 10);
      });
      const parts: Building['parts'] = [{ ring: outline(1), top: base + Math.round(h * 10) }];
      if (kind === 'tower') { parts[0]!.top = base + 140; parts.push({ ring: outline(0.8), top: base + Math.round(h * 10) }); }
      tile.buildings.push({ id: id++, kind, base, parts });
    }
    for (let n = 0; n < (downtown ? 250 : 720); n++) {
      const x = rng() * 500, z = rng() * 500;
      if (!wet(x, z, 3)) tile.trees.push(Math.round(x * 10), Math.round(z * 10));
    }
    tiles.set(`${ix}_${iz}`, tile);
  }
  const byTile = new Map<string, PlacedBuilding[]>();
  const near = (x: number, z: number, r: number): PlacedBuilding[] => {
    const a = tileAt(x - r, z - r), b = tileAt(x + r, z + r);
    const found: PlacedBuilding[] = [];
    for (let iz = Math.max(0, a.iz); iz <= Math.min(TILES_Z - 1, b.iz); iz++) for (let ix = Math.max(0, a.ix); ix <= Math.min(TILES_X - 1, b.ix); ix++) {
      const key = `${ix}_${iz}`;
      let list = byTile.get(key);
      if (!list) byTile.set(key, list = tiles.get(key)!.buildings.map((b) => ({ b, ...tileOrigin(ix, iz) })));
      for (const p of list) {
        const [px, pz] = [p.ox + p.b.parts[0]!.ring[0]! / 10, p.oz + p.b.parts[0]!.ring[1]! / 10];
        if (Math.abs(px - x) < r && Math.abs(pz - z) < r) found.push(p);
      }
    }
    return found;
  };
  const placed: PlacedBuilding[] = [...tiles.values()].flatMap((t) => t.buildings.map((b) => ({ b, ...tileOrigin(t.ix, t.iz) })));
  return {
    bounds: WORLD_BOUNDS,
    graph: { nodes: [], edges: [] },
    places: [{ key: 'base', name: 'Base', kind: 'base', pos: { x: 0, y: heightAt(0, 400), z: 400 }, radius: 15 }],
    tiles: [...tiles.values()].map(({ ix, iz }) => ({ ix, iz })),
    skyline: placed.filter(({ b }) => b.parts.some((p) => p.top - b.base > 300)),
    loadTile: (ix, iz) => {
      const t = tiles.get(`${ix}_${iz}`);
      return t ? Promise.resolve(t) : Promise.reject(new Error(`No tile ${ix}_${iz}`));
    },
    heightAt,
    surfaceAt: (x, z) => (Math.abs(z - riverZ(x)) < RIVER ? Surface.water : Surface.ground),
    // By tile, with one tile of slack for overhang, as a real world would.
    buildingsNear: (x, z, r) => near(x, z, r + 60),
    decksNear: () => [],
  };
};
