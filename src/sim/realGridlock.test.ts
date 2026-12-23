import { expect, it } from 'vitest';
import { CAR_STRIDE } from '../contracts/index.ts';
import { loadWorldFromDisk } from '../world/disk.ts';
import { roadsOf } from './roads.ts';
import { createTraffic } from './traffic.ts';

const world = await loadWorldFromDisk();

it('a jam left alone for four minutes downtown grows, and is gone soon after it ends', () => {
  const roads = roadsOf(world), pos = { x: -300, y: 60, z: -150 };
  const spot = roads.spots(pos.x, pos.z).find((s) => ['major', 'minor'].includes(world.graph.edges[s.edge]!.cls) && roads.open(s.edge * 4))!;
  const jam = { x: spot.x, y: world.heightAt(spot.x, spot.z), z: spot.z, r: 16, hold: 1 };
  const { step } = createTraffic(world, 1), rest: number[] = [];
  let before: Float32Array = new Float32Array();
  const run = (seconds: number, jams: typeof jam[], first = false) => {
    for (let i = 0; i < seconds * 60; i++) {
      const cars = step({ pos, vel: { x: 0, y: 0, z: 0 }, jumped: first && i === 0 }, [], jams);
      for (let k = 0; k < cars.length; k += CAR_STRIDE) rest[k] = Math.hypot(cars[k]! - before[k]!, cars[k + 2]! - before[k + 2]!) < 0.002 ? (rest[k] ?? 0) + 1 : 0;
      before = cars;
    }
    return rest.filter((r) => r > 15 * 60).length;
  };
  expect(run(20, [], true)).toBeLessThan(5);
  expect(run(240, [jam])).toBeGreaterThan(10);
  expect(run(45, [])).toBeLessThan(12);
}, 60_000);
