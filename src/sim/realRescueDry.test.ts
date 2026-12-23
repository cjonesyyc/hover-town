import { expect, it, vi } from 'vitest';
import { loadWorldFromDisk } from '../world/disk.ts';
import { pilotWith } from './testCalls.ts';
import { count } from './testPilot.ts';
import { callOf, toRaft } from './testRescue.ts';

vi.setConfig({ testTimeout: 60_000 });
const world = await loadWorldFromDisk();

it('with everybody aboard, Shift held anywhere on the river, at any speed, never sinks the helicopter', () => {
  let wet = 0, furthest = 0;
  for (const seed of [1, 3]) for (const pitch of [0.3, 1]) {
    const { p, m } = pilotWith(world, 'rescue', { reputation: 0 }, seed);
    expect(toRaft(p, m.id)).toBe(true);
    for (let i = 0; i < 60 * 60 && callOf(p, m.id)!.stage !== 'deliver'; i++) p.fly(1 / 60, { lift: -1 });
    const { target } = callOf(p, m.id)!;
    // Along the river: always towards the most open water ahead.
    for (let i = 0; i < 40 * 6 && !p.heli.wrecked; i++) {
      const h = p.heli;
      const room = (turn: number) => { let d = 10; while (d < 250 && world.surfaceAt(h.pos.x + Math.sin(h.heading + turn) * d, h.pos.z - Math.cos(h.heading + turn) * d) === 1) d += 10; return d; };
      const best = [0, 0.3, -0.3, 0.7, -0.7, 1.3, -1.3].reduce((a, b) => (room(b) > room(a) + 5 ? b : a));
      p.fly(1 / 6, { pitch, turn: Math.max(-1, Math.min(1, best * 2)), lift: -1 }, ({ pos }) => {
        if (world.surfaceAt(pos.x, pos.z) !== 1) return;
        wet++;
        furthest = Math.max(furthest, Math.hypot(pos.x - target.x, pos.z - target.z));
      });
    }
    expect(count(p.events, 'splash'), `seed ${seed}, stick ${pitch}`).toBe(0);
  }
  expect(wet / 60).toBeGreaterThan(60);
  expect(furthest).toBeGreaterThan(300);
});
