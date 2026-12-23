import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createFakeWorld } from '../contracts/fakeWorld.ts';
import { CAR_KINDS, carLook, carShape, createCars, MAX_CARS } from './cars.ts';
import { createPeople, personShape } from './people.ts';
import { blendSlot } from './slots.ts';

const spot = () => ({ x: 0, y: 0, z: 0, heading: 0 });

describe('slots', () => {
  const blend = (prev: number[], curr: number[]) => { const out = spot(); return blendSlot(new Float32Array(prev), new Float32Array(curr), 0, 0.5, out) ? out : null; };
  it('blends the same car along the shortest arc', () => {
    expect(blend([0, 0, 0, 6.2], [1, 2, 4, 0.1])).toMatchObject({ x: 0.5, y: 1, z: 2 });
    expect(Math.cos(blend([0, 0, 0, 6.2], [1, 2, 4, 0.1])!.heading)).toBeGreaterThan(0.99);
  });
  it('does not blend a different car, a new one or a longer list', () => {
    expect(blend([0, 0, 0, 1], [11, 0, 0, 2])).toMatchObject({ x: 11, heading: 2 });
    expect(blend([NaN, NaN, NaN, NaN], [3, 0, 0, 2])).toMatchObject({ x: 3, heading: 2 });
    expect(blend([], [3, 0, 0, 2])).toMatchObject({ x: 3, heading: 2 });
    expect(blend([1, 0, 0, 0], [NaN, NaN, NaN, NaN])).toBeNull();
  });
});

/** Volume enclosed by outward faces; inward ones make it smaller. */
const volume = (g: THREE.BufferGeometry) => {
  const p = g.getAttribute('position').array;
  let v = 0;
  for (let i = 0; i < p.length; i += 9) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = p.slice(i, i + 9) as unknown as [number, number, number, number, number, number, number, number, number];
    v += (ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)) / 6;
  }
  return v;
};
describe('cars', () => {
  it('are closed little shapes on the road that fit the space traffic leaves', () => {
    for (const kind of CAR_KINDS) {
      const g = carShape(kind);
      g.computeBoundingBox();
      const { min, max } = g.boundingBox!;
      expect(min.y, kind).toBeCloseTo(0);
      expect(max.z - min.z, kind).toBeLessThan(7.7);
      expect(volume(g), kind).toBeGreaterThan(6);
      expect(g.getAttribute('position').count / 3, kind).toBeLessThan(100);
    }
  });
  it('come in every kind and keep their look', () => {
    expect(new Set(Array.from({ length: 300 }, (_, i) => carLook(i).kind)).size).toBe(CAR_KINDS.length);
    expect(carLook(7)).toEqual(carLook(7));
  });
  it('draws the near ones, tilted with the road, and leaves out empty slots and far ones', () => {
    const world = { ...createFakeWorld(), heightAt: (x: number) => x * 0.1 };
    const cars = createCars(world);
    const data = new Float32Array([10, 1, 0, Math.PI / 2, NaN, NaN, NaN, NaN, 900, 90, 0, 0]);
    cars.update(data, data, 1, 0, new THREE.Vector3(), false);
    const meshes = cars.group.children as THREE.Mesh<THREE.InstancedBufferGeometry>[];
    expect(meshes.reduce((n, m) => n + m.geometry.instanceCount, 0)).toBe(1);
    const pose = meshes.find((m) => m.visible)!.geometry.getAttribute('pose');
    expect([pose.getX(0), pose.getY(0), pose.getZ(0)]).toEqual([expect.closeTo(0.1), expect.closeTo(0), 1]);
    // More slots than there is room for must not break anything.
    const many = new Float32Array((MAX_CARS + 50) * 4);
    cars.update(many, many, 1, 0.1, new THREE.Vector3(), false);
    cars.dispose();
  });
  it('gives cars on a bridge the slope they climb at', () => {
    const cars = createCars({ ...createFakeWorld(), heightAt: () => 0 });
    let prev = new Float32Array([0, 20, 0, 0]);
    for (let i = 1; i < 120; i++) {
      const next = new Float32Array([0, 20 + i * 0.01, -i * 0.2, 0]);
      cars.update(prev, next, 1, 1 / 60, new THREE.Vector3(), false);
      prev = next;
    }
    const mesh = (cars.group.children as THREE.Mesh<THREE.InstancedBufferGeometry>[]).find((m) => m.visible)!;
    expect(mesh.geometry.getAttribute('pose').getX(0)).toBeCloseTo(0.05, 2);
  });
});
describe('people', () => {
  it('face the helicopter when standing and their way when walking', () => {
    const people = createPeople({ value: 0 });
    let prev = new Float32Array([0, 0, 0, 0, 50, 0, 0, 1]);
    for (let i = 1; i < 90; i++) {
      const next = new Float32Array([0, 0, 0, 0, 50 - i * 0.023, 0, 0, 1]);
      people.update(prev, next, 1, 1 / 60, new THREE.Vector3(), 0, -100, 0, { spread: () => {} }, false);
      prev = next;
    }
    const place = people.mesh.geometry.getAttribute('place');
    expect(Math.cos(place.getW(0))).toBeCloseTo(1);
    expect(Math.sin(place.getW(1))).toBeCloseTo(-1);
    expect(personShape().getAttribute('position').count / 3).toBeLessThan(200);
    people.dispose();
  });
});
