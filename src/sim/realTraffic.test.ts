import { expect, it } from 'vitest';
import { CAR_STRIDE } from '../contracts/index.ts';
import { loadWorldFromDisk } from '../world/disk.ts';
import { contains, createDeckFinder, createPrismFinder, topAt } from './buildings.ts';
import { pilot, startingAt } from './testPilot.ts';

const world = await loadWorldFromDisk();
/** Middle of the Downtown Commercial Core. */
const CORE = { x: -400, z: -200 };

it('300 cars downtown stay inside the step budget and never lock up', () => {
  const p = pilot(startingAt(world, CORE.x, CORE.z));
  const resting = new Map<number, number>();
  let old = p.last.cars, onDeck = 0, fewest = Infinity;
  const began = performance.now();
  const MINUTES = 5;
  const stuck: number[] = [];
  p.fly(MINUTES * 60, {}, () => {
    const { cars, tick } = p.last;
    if (tick % 60) return;
    let here = 0, longest = 0, still = 0;
    for (let i = 0; i < cars.length; i += CAR_STRIDE) {
      if (Number.isNaN(cars[i]!)) { resting.delete(i); continue; }
      here++;
      const rest = Math.hypot(cars[i]! - old[i]!, cars[i + 2]! - old[i + 2]!) < 0.05 ? (resting.get(i) ?? 0) + 1 : 0;
      resting.set(i, rest);
      if (rest > 5) still++;
      longest = Math.max(longest, rest);
      if (cars[i + 1]! > world.heightAt(cars[i]!, cars[i + 2]!) + 3) onDeck++;
    }
    fewest = Math.min(fewest, here);
    stuck.push(still);
    if (longest > 90) throw new Error(`a car stood still for ${longest} s at ${tick / 60} s`);
    old = cars;
  });
  expect((performance.now() - began) / (MINUTES * 3600)).toBeLessThan(2);
  expect(fewest).toBeGreaterThan(295);
  // Few wait at any moment, and it is no worse at the end.
  expect(Math.max(...stuck.slice(-30))).toBeLessThan(45);
  expect(onDeck).toBeGreaterThan(0);
}, 60_000);

it('cars never slide, reverse, touch a building or sink into a bridge', () => {
  const findParts = createPrismFinder(world), findDecks = createDeckFinder(world);
  let overlaps = 0;
  // 9 Avenue, where buildings stand on the map's road, and the foot of the Centre Street bridge.
  for (const [x, z] of [[521, -177], [110, -815]] as const) {
    const p = pilot(startingAt(world, x, z));
    let old = p.last.cars;
    const met = new Set<number>();
    p.fly(60, {}, () => {
      const { cars, tick } = p.last;
      for (let i = 0; i < cars.length; i += CAR_STRIDE) {
        const [cx, cy, cz, heading] = [cars[i]!, cars[i + 1]!, cars[i + 2]!, cars[i + 3]!];
        const dx = cx - old[i]!, dz = cz - old[i + 2]!, moved = Math.hypot(dx, dz);
        if (moved > 0.02 && moved < 5 && dx * Math.sin(heading) - dz * Math.cos(heading) < moved * 0.9) throw new Error(`slides at ${cx},${cz}`);
        if (tick % 30 || Number.isNaN(cx)) continue;
        if (findParts(cx, cz, 0).some((b) => b.bottom < cy + 1.5 && b.top > cy + 0.8 && contains(b, cx, cz))) throw new Error(`inside a building at ${cx},${cz}`);
        if (findDecks(cx, cz, 0).some((b) => { const top = topAt(b, cx, cz); return top > cy + 0.5 && top - 1 < cy + 1.4 && contains(b, cx, cz); })) throw new Error(`inside a bridge at ${cx},${cz}`);
        for (let j = i + CAR_STRIDE; j < cars.length; j += CAR_STRIDE) {
          if (Math.hypot(cars[j]! - cx, cars[j + 2]! - cz) < 1.6 && Math.abs(cars[j + 1]! - cy) < 1.5) met.add(i * 10000 + j);
        }
      }
      old = cars;
    });
    overlaps += met.size;
  }
  expect(overlaps).toBeLessThan(4);
}, 60_000);
