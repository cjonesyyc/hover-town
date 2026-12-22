import { describe, expect, it } from 'vitest';
import { ringArea2 } from './coords.ts';
import { addPiers } from './piers.ts';
import type { RoadLine, TileData } from './types.ts';

/** A bridge 9 m up, running south for 126 m through the middle of a tile, in this many points. */
const bridge = (points: number): RoadLine => ({
  cls: 'minor', width: 6, pts: Array.from({ length: points }, (_, i) => [2000, Math.round(1000 + (i * 1260) / (points - 1))]).flat(), deck: Array.from({ length: points }, () => 90),
});
const piers = (roads: RoadLine[], more: Partial<TileData> = {}, ground = 0) => {
  const tile: TileData = { ix: 11, iz: 6, buildings: [], areas: [], trees: [], roads, ...more };
  addPiers([tile], () => ground);
  return tile.piers!;
};

describe('bridge piers', () => {
  it('are spaced along the whole bridge, however short its pieces are', () => {
    expect(piers([bridge(2)]).length).toBeGreaterThan(3);
    expect(piers([bridge(30)])).toHaveLength(piers([bridge(2)]).length);
  });
  it('are proper solid shapes that end inside the slab', () => {
    for (const { id, base, parts: [part] } of piers([bridge(5)])) {
      expect(id).toBeLessThan(0);
      expect(ringArea2(part!.ring)).toBeGreaterThan(0);
      expect(part!.top).toBe(80);
      expect(base).toBeLessThan(0);
    }
  });
  it('keep off roads and rails below, and out of low bridges', () => {
    const wide: RoadLine = { cls: 'highway', width: 200, pts: [0, 1600, 5000, 1600] };
    expect(piers([bridge(30), wide])).toHaveLength(0);
    // The low bridge has piers of its own; the high one must not stand on it.
    expect(piers([bridge(30), { ...wide, deck: [40, 40] }]).filter((p) => p.parts[0]!.top === 80)).toHaveLength(0);
    expect(piers([bridge(30), { ...wide, width: 9, pts: [0, 4000, 5000, 4000] }]).length).toBeGreaterThan(3);
    expect(piers([bridge(30)], { areas: [{ kind: 'rail', ring: [0, 0, 5000, 0, 5000, 5000, 0, 5000] }] })).toHaveLength(0);
    expect(piers([bridge(30)], {}, 7)).toHaveLength(0);
  });
});
