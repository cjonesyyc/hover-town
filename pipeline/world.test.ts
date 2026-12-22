import { describe, expect, it } from 'vitest';
import { Surface } from '../src/contracts/types.ts';
import { readBridges, separateGrades } from './decks.ts';
import { surfaceGrid } from './grids.ts';
import { lonLatToWorld } from './lib/area.ts';
import { area } from './lib/geo.ts';
import { Grid } from './lib/spatial.ts';
import { buildNetwork, snapEnds, type Line, type Point } from './network.ts';
import { GUESSED_CLEARANCE, raiseSkywalks, splitByRectangle, type Part, type RaiseContext } from './raised.ts';
import { addRoads } from './roads.ts';
import { GRID_H, GRID_W } from './terrain.ts';
import { createTiles, tileIndex } from './tiles.ts';

const road = (name: string, ...pts: Point[]): Line => ({ cls: 'minor', oneWay: false, name, pts });
const rect = (x0: number, z0: number, x1: number, z1: number) => [x0, z0, x1, z0, x1, z1, x0, z1];

describe('road network', () => {
  it('joins a road that stops just short of another', () => {
    const lines = [road('A', [0, 0], [100, 0]), road('B', [50, 3], [50, 60])];
    expect(snapEnds(lines)).toBe(1);
    expect(buildNetwork(lines).pieces).toHaveLength(3);
  });

  it('separates two roads at a vertex where a City bridge carries one over the other', () => {
    const lon = -114.07, lat = 51.05;
    const [x, z] = lonLatToWorld(lon, lat);
    const wkt = `MULTIPOLYGON (((${lon - 0.001} ${lat - 0.0001}, ${lon + 0.001} ${lat - 0.0001}, `
      + `${lon + 0.001} ${lat + 0.0001}, ${lon - 0.001} ${lat + 0.0001}, ${lon - 0.001} ${lat - 0.0001})))`;
    const lines = [road('16 AV NW', [x - 50, z], [x, z], [x + 50, z]), road('CROWCHILD TR NW', [x, z - 50], [x, z], [x, z + 50])];
    expect(buildNetwork(lines).pieces).toHaveLength(4);
    const { separated, nodes } = separateGrades(lines, readBridges([{ location: '16 Ave/Crowchild Tr NW', multipolygon: wkt }]));
    expect(nodes).toBe(1);
    expect(buildNetwork(lines, separated).pieces).toHaveLength(2);
  });

  it('cuts road lines at tile borders, keeping deck heights in step', () => {
    const tiles = createTiles();
    addRoads(tiles, [{ cls: 'minor', name: '', pts: [[-100, 100], [100, 100]], h: [10, 20] }]);
    const west = tiles[tileIndex(10, 6)]!.roads[0]!, east = tiles[tileIndex(11, 6)]!.roads[0]!;
    expect(west).toMatchObject({ pts: [4000, 1000, 5000, 1000], deck: [100, 150] });
    expect(east).toMatchObject({ pts: [0, 1000, 1000, 1000], deck: [150, 200] });
  });
});

describe('raised parts', () => {
  const context = (): RaiseContext => {
    const roads = new Grid<[Point, Point]>(100);
    roads.add({ minX: 10, maxX: 10, minZ: -50, maxZ: 50 }, [[10, -50], [10, 50]]);
    // Ground rising 1 m in 20 m towards the east.
    return { skywalks: new Grid(100), roads, elevationAt: (x) => 1040 + x / 20 };
  };
  const part = (ring: number[], top: number): Part => ({ outer: ring, holes: [], top });

  it('lifts a narrow low span over a street at least 4.5 m above the ground under it', () => {
    const { parts, raised } = raiseSkywalks([part(rect(0, 0, 20, 4), 1052)], 1040, context());
    expect(parts[0]!.bottom).toBeCloseTo(1041 + GUESSED_CLEARANCE);
    expect(raised[0]!.gap).toBeCloseTo(GUESSED_CLEARANCE);
  });

  it('leaves wide, tall or off-street parts solid', () => {
    const parts = [part(rect(0, 0, 20, 20), 1052), part(rect(0, 0, 20, 4), 1090), part(rect(20, 0, 40, 4), 1052)];
    expect(raiseSkywalks(parts, 1040, context()).parts.every((p) => p.bottom === undefined)).toBe(true);
  });

  it('keeps high walls solid unless something shows open air', () => {
    const high = { ...part(rect(20, 0, 40, 20), 1080), bottom: 1070 };
    expect(raiseSkywalks([high], 1040, context()).parts[0]!.bottom).toBeUndefined();
    expect(raiseSkywalks([high], 1040, context(), true).parts[0]!.bottom).toBe(1070);
  });

  it('cuts a skywalk out of a larger roof', () => {
    const { inside, outside } = splitByRectangle(part(rect(0, 0, 30, 10), 1050), { outer: rect(10, 3, 45, 7), holes: [] });
    expect(inside.reduce((s, p) => s + area(p.outer), 0)).toBeCloseTo(80);
    expect(outside.reduce((s, p) => s + area(p.outer), 0)).toBeCloseTo(220);
  });
});

describe('surface', () => {
  it('keeps water under anything painted over it', () => {
    const mask = new Uint8Array(GRID_W * GRID_H);
    mask[0] = 1;
    const water = { mask, level: new Float32Array(mask.length) };
    const square = { outer: rect(-5510, -3010, -5480, -2990), holes: [] };
    const out = surfaceGrid(water, [{ surface: Surface.paved, polygons: [square], share: 0.4 }]);
    expect([out[0], out[1]]).toEqual([Surface.water, Surface.paved]);
  });
});
