import { describe, expect, it } from 'vitest';
import { mixHeading, ringArea2, tileAt, tileOrigin, toWorld } from './coords.ts';
import { createFakeWorld } from './fakeWorld.ts';
import { Surface } from './types.ts';

const world = createFakeWorld();
const tiles = await Promise.all(world.tiles.map(({ ix, iz }) => world.loadTile(ix, iz)));
const boxes = tiles.flatMap((t) => t.buildings.map((b) => {
  const { ox, oz } = tileOrigin(t.ix, t.iz);
  const xs = b.parts.flatMap((p) => p.ring.filter((_, i) => i % 2 === 0)).map((v) => ox + v / 10);
  const zs = b.parts.flatMap((p) => p.ring.filter((_, i) => i % 2 === 1)).map((v) => oz + v / 10);
  return { b, minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) };
}));

describe('coordinates', () => {
  it('puts the Calgary Tower data point near the origin', () => {
    const p = toWorld(-4425.97, 5656449.9, 1050);
    expect(p.x).toBeCloseTo(74.03);
    expect(p.z).toBeCloseTo(50.1);
    expect(p.y).toBe(10);
  });
  it('blends headings the short way across north', () => {
    expect(mixHeading(6.2, 0.1, 0.5)).toBeCloseTo(6.2 + (0.1 + 2 * Math.PI - 6.2) / 2);
    expect(mixHeading(0.1, 6.2, 0.5)).toBeCloseTo(0.1 - (0.1 + 2 * Math.PI - 6.2) / 2);
    expect(mixHeading(1, 2, 0.25)).toBeCloseTo(1.25);
  });
  it('covers the map with 18 by 12 tiles', () => {
    expect(tileAt(-5500, -3000)).toEqual({ ix: 0, iz: 0 });
    expect(tileAt(3499, 2999)).toEqual({ ix: 17, iz: 11 });
    expect(tileOrigin(11, 6)).toEqual({ ox: 0, oz: 0 });
  });
});

describe('fake world', () => {
  it('is identical every time', async () => {
    const again = createFakeWorld();
    expect(await Promise.all(again.tiles.map((t) => again.loadTile(t.ix, t.iz)))).toEqual(tiles);
  });
  it('has 40 separate buildings with the promised outline direction', () => {
    expect(boxes).toHaveLength(40);
    for (const { b } of boxes) {
      for (const p of b.parts) {
        expect(p.top).toBeGreaterThan(b.base);
        expect(p.ring.every(Number.isInteger)).toBe(true);
        expect(ringArea2(p.ring)).toBeGreaterThan(0);
        for (const hole of p.holes ?? []) expect(ringArea2(hole)).toBeLessThan(0);
      }
    }
    expect(boxes.some(({ b }) => b.parts.some((p) => p.holes))).toBe(true);
    boxes.forEach((a, i) => boxes.slice(i + 1).forEach((c) =>
      expect(a.maxX <= c.minX || c.maxX <= a.minX || a.maxZ <= c.minZ || c.maxZ <= a.minZ).toBe(true)));
  });
  it('keeps buildings off roads, water and landing pads', () => {
    for (const { minX, maxX, minZ, maxZ } of boxes) {
      for (const x of [minX, (minX + maxX) / 2, maxX]) for (const z of [minZ, (minZ + maxZ) / 2, maxZ]) {
        expect([Surface.water, Surface.paved, Surface.rail]).not.toContain(world.surfaceAt(x, z));
      }
    }
    for (const p of world.places.filter((q) => q.kind !== 'landmark')) {
      expect(world.buildingsNear(p.pos.x, p.pos.z, p.radius)).toHaveLength(0);
    }
  });
  it('has areas and roads inside their tiles, areas clockwise', () => {
    for (const t of tiles) {
      for (const a of t.areas) expect(ringArea2(a.ring)).toBeGreaterThan(0);
      for (const v of [...t.areas.flatMap((a) => a.ring), ...t.roads.flatMap((r) => r.pts), ...t.trees]) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(5000);
      }
    }
    expect(tiles.reduce((n, t) => n + t.trees.length / 2, 0)).toBe(200);
  });
  it('has a river that only the bridge crosses', () => {
    expect(world.surfaceAt(0, 150)).toBe(Surface.water);
    expect(world.heightAt(0, 150)).toBe(4);
    const z = 150 + 40 * Math.sin(125 / 120);
    expect(world.surfaceAt(125, z)).toBe(Surface.water);
    expect(world.heightAt(125, z)).toBe(4);
    const crossing = world.graph.edges.filter((e) => e.pts[1]! < 100 && e.pts.at(-1)! > 200);
    expect(crossing).toHaveLength(1);
    const { deck, pts } = crossing[0]!;
    expect(deck).toHaveLength(pts.length / 2);
    expect(Math.min(...deck!)).toBeGreaterThan(7.9);
    const lines = tiles.flatMap((t) => t.roads).filter((r) => r.deck);
    expect(lines).toHaveLength(1);
    expect(lines[0]!.deck).toHaveLength(lines[0]!.pts.length / 2);
    const spans = world.decksNear(125, z, 10);
    expect(spans).toHaveLength(3);
    expect(spans.some(({ a, b }) => a.x === 125 && a.z < z && b.z > z && a.y > 7.9)).toBe(true);
  });
  it('lists every building over 30 m in the skyline', () => {
    const tall = boxes.filter(({ b }) => b.parts.some((p) => p.top - b.base > 300)).map(({ b }) => b.id).sort();
    expect(tall.length).toBeGreaterThanOrEqual(8);
    expect(world.skyline.map((p) => p.b.id).sort()).toEqual(tall);
  });
  it('finds a building from nearby and not from far away', () => {
    const { b, minX, minZ } = boxes[0]!;
    expect(world.buildingsNear(minX - 5, minZ, 6).map((p) => p.b.id)).toContain(b.id);
    expect(world.buildingsNear(minX - 50, minZ, 6).map((p) => p.b.id)).not.toContain(b.id);
  });
  it('has a fully connected road network', () => {
    const seen = new Set([0]);
    for (let grew = true; grew;) {
      grew = false;
      for (const { a, b } of world.graph.edges) if (seen.has(a) !== seen.has(b)) { seen.add(a).add(b); grew = true; }
    }
    expect(seen.size).toBe(world.graph.nodes.length / 2);
  });
});
