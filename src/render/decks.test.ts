import { describe, expect, it } from 'vitest';
import type { RoadLine } from '../contracts/index.ts';
import { addDeck } from './mesh/decks.ts';
import { layerIndex } from './mesh/layers.ts';
import { GRID } from './mesh/terrain.ts';
import { MeshWriter } from './mesh/writer.ts';
import { lowDecks } from './tiles.ts';

const flat = new Float32Array(GRID * GRID);
/** A deck running east, its middle line at this z (metres), at this height. */
const deck = (z: number, y = 10, more: Partial<RoadLine> = {}): RoadLine => ({ cls: 'major', width: 8, pts: [1000, z * 10, 1600, z * 10], deck: [y * 10, y * 10], ...more });
/** Corners higher than the surface: parapets. */
const tops = (road: RoadLine, others: RoadLine[] = [], above = 10.5) => {
  const out = new MeshWriter();
  addDeck(out, road, flat, [road, ...others]);
  const { position, tint, box } = out.finish()!;
  const spots: { x: number; y: number; z: number; layer: number }[] = [];
  for (let i = 0; i < position.length; i += 3) spots.push({ x: position[i]!, y: position[i + 1]!, z: position[i + 2]!, layer: tint[(i / 3) * 4 + 3]! });
  return { rails: spots.filter((s) => s.y > above), spots, box };
};
const sides = (rails: { z: number }[], z: number) => [rails.some((r) => r.z < z), rails.some((r) => r.z > z)];

describe('bridge decks', () => {
  it('have a parapet on both sides when alone', () => expect(sides(tops(deck(100)).rails, 100)).toEqual([true, true]));
  it('side by side become one bridge: parapets outside only, and the gap is closed', () => {
    const [a, b] = [deck(100), deck(109.5)];
    expect(sides(tops(a, [b]).rails, 100)).toEqual([true, false]);
    expect(sides(tops(b, [a]).rails, 109.5)).toEqual([false, true]);
    expect(tops(a, [b]).box[5]).toBeGreaterThanOrEqual(104.75);
    expect(tops(b, [a]).box[2]).toBeLessThanOrEqual(104.75);
  });
  it('stay two bridges when far apart or at other heights', () => {
    expect(sides(tops(deck(100), [deck(112)]).rails, 100)).toEqual([true, true]);
    expect(sides(tops(deck(100), [deck(106, 14)]).rails, 100)).toEqual([true, true]);
  });
  it('cut into short pieces keep their parapets and share the corner at a bend', () => {
    const one = deck(100), two = deck(0, 10, { pts: [1600, 1000, 1602, 1000] }), three = deck(0, 10, { pts: [1602, 1000, 2000, 1300] });
    expect(sides(tops(one, [two, three]).rails, 100)).toEqual([true, true]);
    const at = (r: RoadLine, o: RoadLine[]) => new Set(tops(r, o).spots.filter((s) => s.layer === layerIndex.asphalt && Math.abs(s.x - 160.2) < 4).map((s) => `${s.x.toFixed(2)},${s.z.toFixed(2)}`));
    const ends = at(two, [one, three]);
    for (const corner of at(three, [one, two])) expect(ends).toContain(corner);
  });
  it('rise out of the ground without a parapet step, and are closed where they stop in the air', () => {
    const ramp = tops(deck(100, 0, { deck: [0, 60] }), [], -99).spots;
    expect(Math.max(...ramp.filter((s) => s.x < 100.1).map((s) => s.y))).toBeLessThan(0.2);
    expect(ramp.some((s) => s.x > 159.9 && s.y > 6.9)).toBe(true);
    const end = tops(deck(100), [], -99).spots.filter((s) => s.x > 159.9 && Math.abs(s.y - 9.02) < 0.05);
    expect(end.length).toBeGreaterThan(4);
  });
  it('hide a path where it lies on a road deck at the same height, not on one far above', () => {
    const path = (y: number): RoadLine => ({ cls: 'path', width: 3, pts: [1300, 900, 1300, 1100], deck: [y * 10, y * 10] });
    const middle = (y: number) => tops(path(y), [deck(100)], -99).spots.filter((s) => s.layer === layerIndex.asphalt);
    const inside = (spots: { z: number }[]) => spots.some((s) => s.z > 98 && s.z < 102);
    expect(inside(middle(10))).toBe(false);
    expect(middle(10).length).toBeGreaterThan(0);
    const over = middle(15);
    expect(Math.min(...over.map((s) => s.z))).toBeCloseTo(90);
    expect(over.length).toBeLessThan(middle(10).length);
  });
  it('are painted on the ground only where they lie on it', () => {
    const [low, ...rest] = lowDecks([deck(100, 0, { deck: [0, 60] }), deck(200)], () => 0);
    expect(rest).toHaveLength(0);
    expect(low!.deck).toBeUndefined();
    expect(Math.max(...low!.pts.filter((_, i) => i % 2 === 0))).toBeLessThan(1160);
  });
});
