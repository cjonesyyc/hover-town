import { describe, expect, it } from 'vitest';
import { createFakeWorld } from '../contracts/fakeWorld.ts';
import { ringArea2, tileOrigin } from '../contracts/index.ts';
import type { Building, World } from '../contracts/index.ts';
import { createBigWorld } from './bench/bigWorld.ts';
import { createCut } from './cut.ts';
import { buildSkyline, buildTile } from './mesh/build.ts';
import { addBuilding } from './mesh/buildings.ts';
import { addDeck } from './mesh/decks.ts';
import { layerIndex, TALL_FLAG } from './mesh/layers.ts';
import { trimLine } from './mesh/paint.ts';
import { inside, offsetRing, orientedBox } from './mesh/rings.ts';
import { CELL, CELLS, GRID, gridHeight, terrainIndex } from './mesh/terrain.ts';
import { MeshWriter, type MeshData } from './mesh/writer.ts';
import { pixelScale } from './retro.ts';
import { reachingRoads } from './tiles.ts';

const gridOf = (world: World, ix: number, iz: number) => {
  const { ox, oz } = tileOrigin(ix, iz);
  return Float32Array.from({ length: GRID * GRID }, (_, n) => world.heightAt(ox + ((n % GRID) - 1) * CELL, oz + (Math.floor(n / GRID) - 1) * CELL));
};
/** Volume enclosed by outward-facing triangles; wrong winding or holes change it. */
const volume = ({ position: p, index }: MeshData, y0: number) => {
  let v = 0;
  for (let i = 0; i < index.length; i += 3) {
    const [a, b, c] = [index[i]! * 3, index[i + 1]! * 3, index[i + 2]! * 3] as [number, number, number];
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = [p[a]!, p[a + 1]! - y0, p[a + 2]!, p[b]!, p[b + 1]! - y0, p[b + 2]!, p[c]!, p[c + 1]! - y0, p[c + 2]!];
    v += (ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)) / 6;
  }
  return v;
};
const mesh = (b: Partial<Building> & Pick<Building, 'parts'>) => {
  const out = new MeshWriter();
  addBuilding(out, { id: 1, kind: 'industrial', base: 100, ...b }, 0, 0, undefined);
  return out.finish()!;
};
const square = [0, 0, 200, 0, 200, 200, 0, 200];

describe('buildings', () => {
  it('face outwards and are closed, also with a courtyard', () => {
    expect(volume(mesh({ parts: [{ ring: square, top: 200 }] }), 10)).toBeCloseTo(4000, 0);
    const hole = [50, 50, 50, 150, 150, 150, 150, 50];
    expect(volume(mesh({ parts: [{ ring: square, holes: [hole], top: 200 }] }), 10)).toBeCloseTo(3000, 0);
  });
  it('pitched roofs stay within the building height', () => {
    for (let id = 1; id < 20; id++) {
      const m = mesh({ id, kind: 'house', parts: [{ ring: [0, 0, 120, 0, 120, 80, 0, 80], top: 170 }] });
      expect(m.box[4]).toBeCloseTo(17);
      expect([...m.tint].some((v, i) => i % 4 === 3 && v === layerIndex.shingle)).toBe(true);
    }
  });
  it('flags only buildings over 30 m for the skyline', () => {
    const flagged = (top: number) => mesh({ parts: [{ ring: square, top }] }).tint[3]! >= TALL_FLAG;
    expect([flagged(400), flagged(401)]).toEqual([false, true]);
  });
});

describe('rings', () => {
  it('offsets outlines outwards and holes inwards', () => {
    expect(ringArea2(offsetRing([0, 0, 10, 0, 10, 10, 0, 10], 1)) / 2).toBeCloseTo(144);
    expect(ringArea2(offsetRing([0, 0, 0, 10, 10, 10, 10, 0], 1)) / 2).toBeCloseTo(-64);
  });
  it('finds the oriented box and points inside', () => {
    const box = orientedBox([0, 0, 30, 30, 20, 40, -10, 10]);
    expect([box.long, box.short]).toEqual([expect.closeTo(21.21, 1), expect.closeTo(7.07, 1)]);
    expect([inside(square, 100, 100), inside(square, 300, 100)]).toEqual([true, false]);
  });
});

describe('tiles', () => {
  it('fake world: terrain uses the 10 m grid points and joins its neighbours', async () => {
    const world = createFakeWorld();
    const [a, b] = await Promise.all([world.loadTile(10, 6), world.loadTile(11, 6)]);
    const [ga, gb] = [gridOf(world, 10, 6), gridOf(world, 11, 6)];
    const [ta, tb] = [buildTile(a, ga).terrain, buildTile(b, gb).terrain];
    const side = CELLS + 1;
    for (let j = 0; j < side; j++) {
      const right = (j * side + CELLS) * 3, left = j * side * 3;
      expect(ta.position[right + 1]).toBe(tb.position[left + 1]);
      expect(ta.shade[right / 3]).toBe(tb.shade[left / 3]);
    }
    expect(gridHeight(ga, 120, 330)).toBeCloseTo(world.heightAt(-380, 330));
    expect(Math.max(...terrainIndex())).toBe(side * side - 1);
  });
  it('builds a bridge at deck height', async () => {
    const world = createFakeWorld();
    const tile = await world.loadTile(11, 6);
    const road = tile.roads.find((r) => r.deck)!;
    const out = new MeshWriter();
    addDeck(out, road, gridOf(world, 11, 6));
    const { box } = out.finish()!;
    expect(box[4]).toBeCloseTo(Math.max(...road.deck!) / 10 + 1.12);
    expect(box[3]! - box[0]!).toBeCloseTo(road.width);
  });
  it('trims markings at junctions but not at the tile border', () => {
    expect(trimLine([0, 100, 1000, 100], 90)).toEqual([0, 100, 910, 100]);
    expect(trimLine([200, 100, 300, 100], 90)).toBeNull();
  });
  it('brings in roads that reach over the border', () => {
    const tile = { ix: 0, iz: 0, buildings: [], areas: [], trees: [], roads: [
      { pts: [4980, 0, 4980, 5000], cls: 'minor' as const, width: 9 }, { pts: [4000, 0, 4000, 5000], cls: 'minor' as const, width: 9 },
    ] };
    expect(reachingRoads(tile, -5000, 0).map((r) => r.pts)).toEqual([[-20, 0, -20, 5000]]);
  });
  it('full-size map stays inside the triangle budget', async () => {
    const world = createBigWorld();
    let buildings = 0, triangles = 0, bad = 0;
    for (const { ix, iz } of world.tiles) {
      const tile = await world.loadTile(ix, iz);
      const { solid, trees } = buildTile(tile, gridOf(world, ix, iz));
      buildings += tile.buildings.length;
      triangles += CELLS * CELLS * 2 + (solid?.index.length ?? 0) / 3 + trees.length;
      for (const v of solid?.position ?? []) if (!Number.isFinite(v)) bad++;
    }
    expect(bad).toBe(0);
    expect(buildings).toBeGreaterThan(48_000);
    // Everything at once, before any culling; the camera sees under half of it.
    expect(triangles).toBeLessThan(3_500_000);
    expect(buildSkyline(world.skyline).reduce((n, m) => n + m.index.length / 3, 0)).toBeLessThan(100_000);
  }, 20_000);
});

it('scales by whole pixels', () => {
  expect([1080, 720, 1440, 200].map((h) => pixelScale(h))).toEqual([4, 3, 5, 1]);
});

it('cuts on respawn for as long as that pair of snapshots is shown', () => {
  const cut = createCut();
  const respawn = [{ t: 'respawn' as const, at: { x: 0, y: 0, z: 0 } }];
  expect([cut(5, 0.3, []), cut(6, 0.3, respawn), cut(6, 0.8, []), cut(7, 0.3, [])]).toEqual([0.3, 1, 1, 0.3]);
});
