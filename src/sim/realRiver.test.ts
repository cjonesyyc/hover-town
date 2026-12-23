import { expect, it, vi } from 'vitest';
import { Surface } from '../contracts/index.ts';
import { loadWorldFromDisk } from '../world/disk.ts';
import { bottomAt, contains, createDeckFinder, createPrismFinder, topAt } from './buildings.ts';
import { flowAt, riverOf } from './river.ts';
import { count, pilot, type pilot as Pilot } from './testPilot.ts';

vi.setConfig({ testTimeout: 60_000 });
const world = await loadWorldFromDisk();
const river = riverOf(world), places = river.spots.length / 2;
const spot = (i: number) => ({ x: river.spots[i * 2]!, z: river.spots[i * 2 + 1]! });
const parts = createPrismFinder(world), decks = createDeckFinder(world);

it('every way down the river keeps the raft on open water, clear of piers and islands, inside the map, and downhill', () => {
  let ways = 0;
  const { minX, maxX, minZ, maxZ } = world.bounds;
  for (let i = 0; i < places; i += 60) {
    if (river.left(i) < 900) continue;
    const drift = river.drift(i, 700);
    if (!drift) continue;
    ways++;
    let lowest = Infinity;
    for (let s = 0; s <= 700; s += 4) for (const side of [-1, 0, 1]) {
      const p = flowAt(drift, s), here = world.heightAt(p.x, p.z), off = side * drift.spare(s), x = p.x - p.uz * off, z = p.z + p.ux * off, at = `${x.toFixed(0)}, ${z.toFixed(0)}`;
      const fail = (what: string) => { throw new Error(`${what} at ${at}`); };
      // On the way too: up one channel and down the next ends lower than it starts.
      lowest = Math.min(lowest, here);
      if (here > lowest + 0.5) fail('uphill');
      if (x <= minX || x >= maxX || z <= minZ || z >= maxZ) fail('off the map');
      // All round a raft of 2 m.
      for (let a = 0; a < 8; a++) if (world.surfaceAt(x + Math.cos((a * Math.PI) / 4) * 2, z + Math.sin((a * Math.PI) / 4) * 2) !== Surface.water) fail('land');
      const level = world.heightAt(x, z);
      if (parts(x, z, 1).some((q) => contains(q, x, z) && q.bottom < level + 2 && q.top > level)) fail('pier');
      if (decks(x, z, 1).some((q) => contains(q, x, z) && topAt(q, x, z) > level && bottomAt(q, x, z) < level + 2)) fail('low bridge');
    }
  }
  expect(ways).toBeGreaterThan(200);
});

it('drifting into a sloping bank with Shift held while dipping is no crash', () => {
  let tried = 0;
  for (let k = 0; k < 24; k++) {
    const at = spot(Math.floor(((k + 0.5) * places) / 24));
    let heading: number | null = null;
    for (let d = 5; d < 60 && heading === null; d += 5) for (let a = 0; a < 24; a++) {
      const h = (a * Math.PI) / 12;
      if (world.surfaceAt(at.x + Math.sin(h) * d, at.z - Math.cos(h) * d) !== Surface.water) { heading = h; break; }
    }
    if (heading === null || world.decksNear(at.x, at.z, 60).length) continue;
    tried++;
    const p: ReturnType<typeof Pilot> = pilot({ ...world, places: [{ key: 'base', name: 'Base', kind: 'base', pos: { ...at, y: world.heightAt(at.x, at.z) }, radius: 0, heading }] });
    p.fly(1.2, { lift: 1, tool: true });
    p.fly(8, { lift: -1, tool: true });
    p.fly(12, { pitch: 0.05, lift: -1, tool: true });
    expect(count(p.events, 'crash') + count(p.events, 'splash'), `${at.x}, ${at.z}`).toBe(0);
  }
  expect(tried).toBeGreaterThan(12);
});
