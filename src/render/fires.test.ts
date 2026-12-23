import { expect, it } from 'vitest';
import { createFakeWorld } from '../contracts/fakeWorld.ts';
import { BUCKET_BELOW } from '../contracts/index.ts';
import { createBucket } from './bucket.ts';
import { createEffects, type EffectState } from './effects.ts';
import { createFires, MAX_FIRES } from './fires.ts';

const calm = { x: 0, y: 0, z: 0 };
const fire = (building: number, heat = 1) => ({ building, at: { x: building * 30, y: 0, z: 0 }, radius: 10, heat });

it('fires shrink with their heat, turn white under water, go out and free their place', () => {
  const fires = createFires(createFakeWorld(), { value: 0 });
  const look = (fires.mesh.material as unknown as { uniforms: { uLook: { value: { x: number; y: number; z: number }[] } } }).uniforms.uLook.value;
  const run = (list: ReturnType<typeof fire>[], seconds: number) => { for (let t = 0; t < seconds; t += 1 / 60) fires.update(list, [], calm, 1 / 60); };
  fires.update([fire(1)], [], calm, 0);
  expect(look[0]).toMatchObject({ x: 1, y: 1 });
  run([fire(1, 0.3), fire(2)], 5);
  expect(look[0]!.y).toBeCloseTo(0.3, 1);
  expect(look[1]!.y).toBeGreaterThan(0.9);
  fires.update([fire(2)], [{ t: 'quench', at: fire(1).at }], calm, 1 / 60);
  run([fire(2)], 3);
  expect(look[0]!.z).toBeGreaterThan(0.9);
  run([fire(2)], 20);
  expect(look[0]!.y).toBe(0);
  // More than there is room for must not break anything, and all places come free again.
  run(Array.from({ length: MAX_FIRES + 4 }, (_, i) => fire(10 + i)), 2);
  run([], 30);
  expect(fires.mesh.visible).toBe(false);
  fires.dispose();
});
it('the bucket hangs where the sim says, swings a little and settles', () => {
  const bucket = createBucket();
  const pail = bucket.group.children[0]!;
  bucket.update(0, 50, 0, 0, 0, true, 0.5, 1, 1 / 60);
  expect(pail.position.y).toBeCloseTo(50 - BUCKET_BELOW, 1);
  let most = 0;
  for (let i = 0; i < 120; i++) { bucket.update(0, 50, 0, Math.min(40, i * 0.3), 0, true, 0.5, 1, 1 / 60); most = Math.max(most, Math.hypot(pail.position.x, pail.position.z)); }
  expect(most).toBeGreaterThan(0.8);
  expect(most).toBeLessThan(2.5);
  for (let i = 0; i < 900; i++) bucket.update(0, 50, 0, 0, 0, true, 0.5, 1, 1 / 60);
  expect(Math.hypot(pail.position.x, pail.position.z)).toBeLessThan(0.1);
  for (let i = 0; i < 60; i++) bucket.update(0, 50, 0, 0, 0, false, 0.5, 1, 1 / 60);
  expect(bucket.group.visible).toBe(false);
  bucket.dispose();
});
it('water falls to the ground, splashes there and is gone', () => {
  const effects = createEffects();
  const s: EffectState = { x: 0, y: 40, z: 0, above: 38, floor: 0, surface: 0, rotor: 0, damage: 0, wrecked: false, wind: calm, vx: 10, vy: 0, vz: 0, bucketX: 0, bucketY: 34, bucketZ: 0, pouring: true, filling: false, land: () => 0 };
  for (let i = 0; i < 180; i++) effects.update(s, [], 1 / 60);
  const place = effects.mesh.geometry.getAttribute('place');
  let low = Infinity, far = 0;
  for (let i = 0; i < place.count; i++) if (place.getW(i) > 0) { low = Math.min(low, place.getY(i)); far = Math.max(far, place.getX(i)); }
  expect(low).toBeGreaterThan(-1.5);
  expect(low).toBeLessThan(2);
  expect(far).toBeGreaterThan(12);
  for (let i = 0; i < 300; i++) effects.update({ ...s, pouring: false }, [], 1 / 60);
  expect(effects.alive).toBe(0);
  effects.dispose();
});
it('somebody falling into the river splashes like the helicopter does, without a shock or a fireball', () => {
  const s: EffectState = { x: 0, y: 10, z: 0, above: 60, floor: 0, surface: 1, rotor: 0, damage: 0, wrecked: false, wind: calm, vx: 0, vy: 0, vz: 0, bucketX: 0, bucketY: 4, bucketZ: 0, pouring: false, filling: false, land: () => 0 };
  const drops = (t: 'splash' | 'overboard' | 'crash') => {
    const effects = createEffects();
    effects.update(s, [{ t, at: calm }], 1 / 60);
    const { alive, shake } = effects;
    effects.dispose();
    return { alive, shake };
  };
  expect(drops('overboard')).toEqual(drops('splash'));
  expect(drops('overboard')).toMatchObject({ shake: 0 });
  expect(drops('overboard').alive).toBeGreaterThan(20);
  expect(drops('crash').shake).toBeGreaterThan(0.5);
});
