import { describe, expect, it } from 'vitest';
import { ringArea2 } from '../src/contracts/coords.ts';
import { joinOutlines, needPolygon, roofParts, type Outline, type Record3D } from './buildings.ts';
import { AREA, lonLatToWorld, toProjected } from './lib/area.ts';
import { mergeFaces, parseFaces } from './lib/faces.ts';
import { area, boxOf, clipRing, simplify, toTileRing } from './lib/geo.ts';
import { rasterize } from './lib/raster.ts';

/** A face as the service writes it: one segment per line string. */
const face = (points: [number, number, number][]) => {
  const p = (i: number) => points[i % points.length]!.join(' ');
  return `MULTILINESTRING Z (${points.map((_, i) => `(${p(i)},${p(i + 1)})`).join(',')})`;
};
/** A level rectangle; 0.0001° is about 7 m east and 11 m south. */
const slab = (x0: number, x1: number, z: number) =>
  face([[x0, 51.05, z], [x1, 51.05, z], [x1, 51.0501, z], [x0, 51.0501, z]]);

const outline = (ring: number[]): Outline => ({ outer: ring, holes: [], code: 6, area: area(ring), box: boxOf(ring) });
const record = (x: number, z: number, over: Partial<Record3D> = {}): Record3D => ({
  struct_id: '1', grd_elev_min_z: '1040', rooftop_elev_z: '1046', height_max: '6', footprint_area: '100',
  rooftop_elev_x: String(x - 4500), rooftop_elev_y: String(5656500 - z), ...over,
});

describe('projection', () => {
  it('matches the test point in data-sources.md', () => {
    const [e, n] = toProjected(-114.224146, 51.156771);
    expect(e).toBeCloseTo(-15679.87, 1);
    expect(n).toBeCloseTo(5668983.4, 1);
    expect(AREA).toEqual({ minE: -10000, maxE: -1000, minN: 5653500, maxN: 5659500 });
  });
});

describe('rings', () => {
  const square = [0, 0, 0, 10, 10, 10, 10, 0]; // counter-clockwise from above

  it('turns outlines clockwise and holes counter-clockwise, in tile decimetres', () => {
    expect(ringArea2(toTileRing(square, 0, 0)!)).toBeGreaterThan(0);
    expect(ringArea2(toTileRing(square, 0, 0, true)!)).toBeLessThan(0);
    expect(toTileRing(square, -5, -5)).toContain(150);
    expect(toTileRing([0, 0, 0.01, 0, 0, 0.01], 0, 0)).toBeNull();
  });

  it('cuts at a box and thins straight runs', () => {
    expect(area(clipRing(square, { minX: 5, maxX: 20, minZ: -5, maxZ: 20 }))).toBe(50);
    expect(simplify([0, 0, 5, 0.01, 10, 0, 10, 10, 0, 10], 0.3)).toEqual([0, 0, 10, 0, 10, 10, 0, 10]);
  });

  it('covers 25 samples per grid point', () => {
    let samples = 0;
    rasterize([{ outer: [-5, -5, 5, -5, 5, 5, -5, 5], holes: [] }], () => samples++);
    expect(samples).toBe(25);
  });
});

describe('join', () => {
  const outlines = [outline([0, 0, 10, 0, 10, 10, 0, 10])];

  it('takes the outline holding the rooftop point, or one within 1.5 m', () => {
    expect(joinOutlines([record(5, 5), record(11.4, 5), record(11.6, 5)], outlines)).toEqual([0, 0, undefined]);
  });

  it('asks for the polygon when tall, unmatched, a different size, or shared', () => {
    const records = [
      record(5, 5, { struct_id: '1', height_max: '31' }), record(50, 50, { struct_id: '2' }),
      record(5, 5, { struct_id: '3', footprint_area: '60' }), record(5, 5, { struct_id: '4' }),
    ];
    expect([...needPolygon(records, outlines, joinOutlines(records, outlines))]).toEqual(
      [['1', 'tall'], ['2', 'no outline'], ['3', 'area differs'], ['4', 'shared outline']]);
  });
});

describe('3D polygons', () => {
  const wall = face([[-114.07, 51.05, 1040], [-114.0699, 51.05, 1040], [-114.0699, 51.05, 1060], [-114.07, 51.05, 1060]]);
  const floor = slab(-114.07, -114.0699, 1040);

  it('keeps roofs and drops walls and floors', () => {
    const { parts, open, mast } = roofParts(`GEOMETRYCOLLECTION Z (${floor},${wall},${slab(-114.07, -114.0699, 1060)})`);
    expect(open).toBe(0);
    expect(mast).toBe(false);
    expect(parts.map((p) => p.top)).toEqual([1060]);
    expect(area(parts[0]!.outer)).toBeGreaterThan(60);
  });

  it('joins level slices of one roof, but not a face listed twice with itself', () => {
    const slices = `${slab(-114.07, -114.0699, 1060)},${slab(-114.0699, -114.0698, 1060)}`;
    expect(roofParts(`GEOMETRYCOLLECTION Z (${floor},${slices})`).parts).toHaveLength(1);
    const twice = parseFaces(`${slab(-114.07, -114.0699, 1060)}${slab(-114.07, -114.0699, 1060)}`);
    expect(mergeFaces(twice, () => 1)).toHaveLength(1);
  });

  it('stands a prism where only fins reach higher', () => {
    const fin = face([[-114.06995, 51.05, 1060], [-114.06995, 51.0501, 1060], [-114.06995, 51.05005, 1080]]);
    const { parts, mast } = roofParts(`GEOMETRYCOLLECTION Z (${floor},${slab(-114.07, -114.0699, 1060)},${fin})`);
    expect(mast).toBe(true);
    expect(parts.at(-1)!.top).toBe(1080);
    expect(lonLatToWorld(-114.07, 51.05)[0]).toBeLessThan(parts.at(-1)!.outer[0]! + 10);
  });
});
