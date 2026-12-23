import { createRng, type Vec3 } from '../contracts/index.ts';
import { overlap, type Prism } from './buildings.ts';
import { clamp, follow, mix } from './math.ts';
import { CHINOOK, WIND } from './tuning.ts';

/** Steady wind plus gusts that are stronger beside tall buildings. Fully decided by the seed and the flight. */
export const createWind = (seed: number, groundAt: (x: number, z: number) => number, findPrisms: (x: number, z: number, r: number) => Prism[]) => {
  const rng = createRng(seed);
  // Mostly from the west, as in Calgary.
  const angle = (rng() * 2 - 1) * WIND.spread;
  const speed = mix(WIND.minSpeed, WIND.maxSpeed, rng());
  const steady = { x: Math.cos(angle) * speed, z: Math.sin(angle) * speed };
  let gust = { x: 0, z: 0 };
  let aim = { x: 0, z: 0 };
  let untilGust = 0, untilLook = 0;
  let rough = 0;

  /** 0…1: how close the nearest tall building is, counting only those that reach this height and do not hang above it. */
  const roughness = (pos: Vec3): number => {
    let nearest = 0;
    const tall = Math.max(pos.y, groundAt(pos.x, pos.z) + WIND.towerHeight);
    for (const p of findPrisms(pos.x, pos.z, WIND.towerReach)) {
      if (p.top < tall || p.bottom > tall) continue;
      const o = overlap(p, pos.x, pos.z, WIND.towerReach);
      if (o) nearest = Math.max(nearest, clamp(o.depth / WIND.towerReach, 0, 1));
    }
    return nearest;
  };

  /** `chinook`: 0…1. `wind` is what blows, `push` what shakes the helicopter: it leans into the Chinook itself, which carries it along instead. */
  return (pos: Vec3, dt: number, chinook: number): { wind: Vec3; push: Vec3 } => {
    untilLook -= dt;
    if (untilLook <= 0) { untilLook = WIND.lookEvery; rough = roughness(pos); }
    untilGust -= dt;
    if (untilGust <= 0) {
      untilGust = mix(WIND.gustShortest, WIND.gustLongest, rng());
      const a = rng() * 2 * Math.PI, size = rng();
      aim = { x: Math.cos(a) * size, z: Math.sin(a) * size };
    }
    const strength = mix(WIND.gustOpen, WIND.gustTower, rough) + chinook * mix(CHINOOK.gustOpen, CHINOOK.gustTower, rough);
    gust = { x: follow(gust.x, aim.x * strength, WIND.gustLag, dt), z: follow(gust.z, aim.z * strength, WIND.gustLag, dt) };
    const push = { x: steady.x + gust.x, y: 0, z: steady.z + gust.z };
    // It takes over from the day's own wind, from the west.
    return { push, wind: { x: push.x + (CHINOOK.speed - steady.x) * chinook, y: 0, z: push.z - steady.z * chinook } };
  };
};
