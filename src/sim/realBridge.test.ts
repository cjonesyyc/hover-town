import { describe, expect, it, vi } from 'vitest';
import { DECK_THICKNESS, type DeckSpan } from '../contracts/index.ts';
import { loadWorldFromDisk } from '../world/disk.ts';
import { count, pilot, startingAt } from './testPilot.ts';

// Long flights on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

const world = await loadWorldFromDisk();
const middle = ({ a, b }: DeckSpan) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 });
/** Unit direction across a span, to one side. */
const across = ({ a, b }: DeckSpan) => { const l = Math.hypot(b.x - a.x, b.z - a.z); return { x: -(b.z - a.z) / l, z: (b.x - a.x) / l }; };

/** Metres from a point to the nearest edge of a bridge piece, roughly. */
const gapTo = ({ a, b, width }: DeckSpan, x: number, z: number) => {
  const dx = b.x - a.x, dz = b.z - a.z;
  const t = Math.min(1, Math.max(0, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz)));
  return Math.hypot(a.x + dx * t - x, a.z + dz * t - z) - width / 2;
};

/** Metres from the middle of the bridge at which the approaches start. */
const REACH = 30;

/** Lone bridge pieces over water with room underneath, at most one per 300 m. Chosen by shape, so a rebuilt map still works. */
const crossings: DeckSpan[] = [];
const { minX, maxX, minZ, maxZ } = world.bounds;
for (let x = minX; x < maxX; x += 50) for (let z = minZ; z < maxZ; z += 50) for (const d of world.decksNear(x, z, 25)) {
  const m = middle(d), side = across(d);
  if (d.width < 10 || m.y - world.heightAt(m.x, m.z) < 6 || Math.abs(d.b.y - d.a.y) > 0.8) continue;
  if (crossings.some((c) => Math.hypot(middle(c).x - m.x, middle(c).z - m.z) < 300)) continue;
  const water = world.heightAt(m.x, m.z);
  if (world.surfaceAt(m.x, m.z) !== 1) continue;
  // Water or low bank and open sky along the whole way, with no other bridge beside it, not even a footbridge close by.
  const clear = d.width / 2 + 5;
  const open = Array.from({ length: 17 }, (_, i) => (i / 8 - 1) * REACH).every((s) => {
    const px = m.x + side.x * s, pz = m.z + side.z * s;
    return world.heightAt(px, pz) < water + 1 && (Math.abs(s) < clear || world.decksNear(px, pz, 4).every((o) => gapTo(o, px, pz) > 4));
  });
  if (open) crossings.push(d);
}
const chosen = crossings.slice(0, 4);

describe('real bridges over the river', () => {
  it('there are some to test', () => expect(chosen.length).toBeGreaterThan(0));

  it('can be landed on without a splash, and left again', () => {
    for (const d of chosen) {
      const m = middle(d), p = pilot(startingAt(world, m.x, m.z));
      expect(p.fly(15, { lift: -1 })).toMatchObject({ grounded: true, damage: 0 });
      expect(Math.abs(p.heli.pos.y - 1.5 - m.y)).toBeLessThan(0.6);
      expect(p.events).toEqual([]);
      expect(p.fly(2, { lift: 1 }).pos.y).toBeGreaterThan(m.y + 8);
    }
  });
  it('can be flown under, and hit from the side', () => {
    for (const d of chosen) {
      const m = middle(d), side = across(d), water = world.heightAt(m.x, m.z);
      // Start to one side, facing the bridge.
      const from = startingAt(world, m.x + side.x * REACH, m.z + side.z * REACH, Math.atan2(-side.x, side.z));
      const beyond = (h: { pos: { x: number; z: number } }) => -((h.pos.x - m.x) * side.x + (h.pos.z - m.z) * side.z);
      /** Hovers with the skids at a height, held to a few centimetres so the test is about the bridge. */
      const goTo = (skids: number) => {
        const p = pilot(from);
        const off = () => skids + 1.5 - p.heli.pos.y;
        for (let i = 0; i < 2400 && (Math.abs(off()) > 0.05 || Math.abs(p.heli.vel.y) > 0.05); i++) {
          p.fly(1 / 60, { lift: Math.abs(off()) < 0.02 ? 0 : Math.max(-1, Math.min(1, off() * 0.3)) });
        }
        expect(Math.abs(off())).toBeLessThan(0.1);
        return p;
      };
      const under = goTo(water + 2);
      for (let i = 0; i < 1200 && beyond(under.heli) < 25; i++) under.fly(1 / 60, { pitch: 0.12 });
      expect(beyond(under.heli)).toBeGreaterThan(24);
      expect(under.heli.pos.y + 1.8).toBeLessThan(m.y - DECK_THICKNESS);
      expect(under.events).toEqual([]);

      // Its middle level with the middle of the slab: too low to step onto, too high to duck under.
      const into = goTo(m.y - DECK_THICKNESS / 2 - 1.65);
      for (let i = 0; i < 600 && into.events.length === 0; i++) into.fly(1 / 60, { pitch: 0.15 });
      expect(count(into.events, 'bump')).toBe(1);
      expect(beyond(into.heli)).toBeLessThan(-d.width / 2 - 1.5);
    }
  });
});
