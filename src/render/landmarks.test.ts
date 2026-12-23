import { describe, expect, it } from 'vitest';
import { createFakeWorld } from '../contracts/fakeWorld.ts';
import { tileOrigin } from '../contracts/index.ts';
import type { Building, DeckSpan, RoadLine, World } from '../contracts/index.ts';
import { loadWorldFromDisk } from '../world/disk.ts';
import { downtown, EIGHTH, SUNCOR } from './mesh/downtown.ts';
import { addPeaceBridge, placeBuilding, saddleHeight } from './mesh/landmarks.ts';
import { CELLS, FULL_INDEX, terrainIndex } from './mesh/terrain.ts';
import { createUrbanMap } from './mesh/urban.ts';
import { MeshWriter } from './mesh/writer.ts';
import { createObstacles } from './obstacles.ts';

const circle = (cx: number, cz: number, r: number, n: number) =>
  Array.from({ length: n }, (_, k) => [cx + r * Math.cos((k / n) * 2 * Math.PI), cz + r * Math.sin((k / n) * 2 * Math.PI)]).flat();
const bridge = (points: number, landmark?: string): RoadLine => ({
  cls: 'path', width: 6, ...(landmark && { landmark }),
  pts: Array.from({ length: points }, (_, i) => [2000, 1000 + (i * 1260) / (points - 1)]).flat(), deck: Array.from({ length: points }, () => 90),
});

describe('landmarks', () => {
  it('stay under 1,500 triangles each', () => {
    const count = (b: Partial<Building> & Pick<Building, 'parts'>) => {
      const out = new MeshWriter();
      placeBuilding(out, { id: 1, kind: 'tower', base: 78, ...b }, 0, 0, 0, 0, undefined);
      return out.finish()!.index.length / 3;
    };
    expect(count({ landmark: 'calgary-tower', parts: [{ ring: circle(0, 0, 160, 32), bottom: 1574, top: 1690 }] })).toBeLessThan(1500);
    expect(count({ landmark: 'saddledome', parts: [{ ring: circle(8560, 8160, 600, 32), top: 300 }] })).toBeLessThan(1500);
    const out = new MeshWriter();
    addPeaceBridge(out, bridge(19, 'peace-bridge'), 0, 0);
    expect(out.finish()!.index.length / 3).toBeLessThan(1500);
  });
  it('Bankers Hall and Telus Sky are tagged and draw no higher than they are solid', async () => {
    const world = await loadWorldFromDisk();
    for (const name of ['bankers-hall', 'telus-sky']) {
      const found = [...world.tileData.values()].flatMap((t) => t.buildings.filter((b) => b.landmark === name).map((b) => ({ b, ...tileOrigin(t.ix, t.iz) })));
      expect(found).toHaveLength(1);
      const { b, ox, oz } = found[0]!;
      const out = new MeshWriter();
      placeBuilding(out, b, ox, oz, 0, 0, undefined);
      const { box, index } = out.finish()!;
      const solid = Math.max(...b.parts.map((p) => p.top)) / 10;
      expect(box[4]).toBeLessThanOrEqual(solid + 0.1);
      expect(box[4]).toBeGreaterThan(solid - 1.5);
      expect(index.length / 3).toBeLessThan(6000);
    }
  });
  it('the second set is found by number, small, and draws no higher than it is solid', async () => {
    const world = await loadWorldFromDisk();
    for (const id of Object.keys(downtown).map(Number)) {
      const { b, ox, oz } = world.buildings.find((p) => p.b.id === id)!;
      const draw = (shape: Building) => { const out = new MeshWriter(); placeBuilding(out, shape, ox, oz, 0, 0, undefined); return out.finish()!; };
      const { box, index, position } = draw(b);
      expect(position.every(Number.isFinite)).toBe(true);
      // Eighth Avenue Place is two towers whose solids come in many strips.
      expect(index.length / 3).toBeLessThan(id === 2482127 ? 1800 : 1500);
      const solid = Math.max(...b.parts.map((p) => p.top)) / 10;
      expect(Math.abs(box[4]! - solid)).toBeLessThan(0.6);
      // The solids are cut into strips (pipeline/shapes.ts), so the big roof comes down to where the City measured its low edge.
      const slope = id === 1557082 ? SUNCOR[0]! : id === 2482127 ? EIGHTH[6]! : undefined;
      if (!slope) continue;
      const [x, z, h] = slope.plane[2];
      expect(position.some((_, i) => i % 3 === 0 && Math.hypot(position[i]! + ox - x, position[i + 1]! - b.base / 10 - h, position[i + 2]! + oz - z) < 1.5)).toBe(true);
    }
  });
  it('the arena roof is a saddle: high east and west, low north and south', () => {
    expect(Math.min(saddleHeight(-60, 30), saddleHeight(60, -30))).toBeGreaterThan(saddleHeight(0, 0) + 8);
    expect(Math.max(saddleHeight(-30, -60), saddleHeight(30, 60))).toBeLessThan(saddleHeight(0, 0) - 3);
  });
  it('the Peace Bridge looks the same whichever end its line starts from', () => {
    const heights = (road: RoadLine) => { const out = new MeshWriter(); addPeaceBridge(out, road, 0, 0); return out.finish()!.box.map((v) => Math.round(v * 100)); };
    const road = bridge(7);
    const back = { ...road, pts: road.pts.map((_, i) => road.pts[road.pts.length - 2 - (i - (i % 2)) + (i % 2)]!) };
    expect(heights(back)).toEqual(heights(road));
  });
});

it('coarse terrain covers the same tile and keeps every border point', () => {
  const index = terrainIndex().subarray(FULL_INDEX), side = CELLS + 1;
  let area = 0;
  for (let i = 0; i < index.length; i += 3) {
    const [a, b, c] = [index[i]!, index[i + 1]!, index[i + 2]!];
    const twice = (c % side - a % side) * (Math.floor(b / side) - Math.floor(a / side)) - (b % side - a % side) * (Math.floor(c / side) - Math.floor(a / side));
    expect(twice).toBeGreaterThan(0);
    area += twice / 2;
  }
  expect(area).toBe(CELLS * CELLS);
  const used = new Set(index);
  for (let i = 0; i < side; i++) for (const p of [i, i * side, i * side + CELLS, CELLS * side + i]) expect(used.has(p)).toBe(true);
  expect(index.length).toBeLessThan(FULL_INDEX * 0.35);
});

it('paints city where big buildings stand and prairie elsewhere', () => {
  const tile = (ix: number, buildings: Building[]) => ({ ix, iz: 0, buildings, areas: [], roads: [], trees: [] });
  const shops = Array.from({ length: 36 }, (_, i) => {
    const x = (i % 9) * 500, z = Math.floor(i / 9) * 1200;
    return { id: i, kind: 'retail' as const, base: 0, parts: [{ ring: [x, z, x + 400, z, x + 400, z + 400, x, z + 400], top: 100 }] };
  });
  expect(Math.max(...createUrbanMap([tile(0, shops)])(0, 0))).toBeGreaterThan(200);
  expect(Math.max(...createUrbanMap([tile(0, shops.map((b) => ({ ...b, kind: 'house' as const })))])(0, 0))).toBe(0);
});

it('bridges count as floor from above and as open air from below', () => {
  const span: DeckSpan = { a: { x: 0, y: 10, z: 0 }, b: { x: 40, y: 14, z: 0 }, width: 8 };
  const world: World = { ...createFakeWorld(), heightAt: () => 0, buildingsNear: () => [], decksNear: () => [span] };
  const o = createObstacles(world);
  o.gather(20, 0);
  expect([o.floor(20, 0, 30), o.floor(20, 0, 5), o.floor(20, 6, 30)]).toEqual([12, 0, 0]);
  expect([o.blocked(20, 11.5, 0, 0.2), o.blocked(20, 5, 0, 1), o.blocked(20, 14, 0, 1)]).toEqual([true, false, false]);

});
