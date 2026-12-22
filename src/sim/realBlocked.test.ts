import { expect, it } from 'vitest';
import { CAR_STRIDE } from '../contracts/index.ts';
import { loadWorldFromDisk } from '../world/disk.ts';
import { roadsOf } from './roads.ts';
import { pilot, startingAt } from './testPilot.ts';

const world = await loadWorldFromDisk();

it('gives the same result on a map that was used before and on a fresh one', () => {
  const run = () => { const p = pilot({ ...world, graph: used ? world.graph : { ...world.graph } }, 7); p.fly(60, { pitch: 0.5, turn: 0.1 }); return JSON.stringify([...p.last.cars, ...p.last.people]); };
  let used = true;
  const first = run(), again = run();
  used = false;
  expect(again).toBe(first);
  expect(run()).toBe(first);
}, 30_000);

it('a helicopter parked on a downtown street makes a jam that clears after it leaves', () => {
  // A big street in the core, away from its ends.
  const roads = roadsOf(world);
  const cells = Array.from({ length: 100 }, (_, i) => roads.spots(-850 + (i % 10) * 100, -650 + Math.floor(i / 10) * 100));
  const spot = cells.flat()
    .find((s) => world.graph.edges[s.edge]!.cls === 'major' && !world.graph.edges[s.edge]!.deck && s.share > 0.3 && s.share < 0.7 && !world.buildingsNear(s.x, s.z, 4).length)!;
  const p = pilot(startingAt(world, spot.x, spot.z));
  p.fly(15, { lift: -1 });
  expect(p.heli.grounded).toBe(true);
  /** Slots of cars within r metres that stay put for a second. */
  const standing = (r: number) => {
    const old = p.last.cars;
    p.fly(1);
    const now = p.last.cars, found: number[] = [];
    for (let i = 0; i < now.length; i += CAR_STRIDE) {
      if (Math.hypot(now[i]! - spot.x, now[i + 2]! - spot.z) < r && Math.hypot(now[i]! - old[i]!, now[i + 2]! - old[i + 2]!) < 0.05) found.push(i);
    }
    return found;
  };
  p.fly(100);
  const jam = standing(80), before = p.last.cars;
  expect(jam.length).toBeGreaterThan(1);
  p.fly(45, { lift: 1 });
  const moved = jam.filter((i) => !(Math.hypot(p.last.cars[i]! - before[i]!, p.last.cars[i + 2]! - before[i + 2]!) < 15));
  expect(moved.length).toBe(jam.length);
}, 30_000);
