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

it('two lanes that merge side by side never wait for each other for ever', () => {
  // Ramps in the northwest, where the foremost cars stand next to each other.
  const pos = { x: -3600, y: world.heightAt(-3600, -2000) + 60, z: -2000 }, { step } = createTraffic(world, 1), rest: number[] = [];
  let before: Float32Array = new Float32Array(), longest = 0, where = '';
  for (let i = 0; i < 4 * 3600; i++) {
    const cars = step({ pos, vel: { x: 0, y: 0, z: 0 }, jumped: i === 0 }, []);
    for (let k = 0; k < cars.length; k += CAR_STRIDE) {
      rest[k] = Math.hypot(cars[k]! - before[k]!, cars[k + 2]! - before[k + 2]!) < 0.002 ? (rest[k] ?? 0) + 1 : 0;
      if (rest[k]! > longest) { longest = rest[k]!; where = `${cars[k]!.toFixed(0)}, ${cars[k + 2]!.toFixed(0)}`; }
    }
    before = cars;
  }
  expect(longest / 60, `a car stood at ${where}`).toBeLessThan(90);
}, 60_000);
