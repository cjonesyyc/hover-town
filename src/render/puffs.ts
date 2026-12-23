import * as THREE from 'three';
import type { Rgb } from './look.ts';
import { puffMaterial } from './materials.ts';

/** A fixed number of square puffs in one instanced mesh. When all are in use the oldest is reused. Nothing is allocated while flying. */
export const createPuffs = (most: number) => {
  /** x, y, z, size. */
  const place = new Float32Array(most * 4);
  const paint = new Float32Array(most * 4);
  const vel = new Float32Array(most * 3);
  /** Age, lifetime (0 = unused), growth per second, gravity. */
  const life = new Float32Array(most * 4);
  /** Falling water: drawn this much longer than wide, and splashes when its time is up. 0 for the rest. */
  const wet = new Float32Array(most);
  let next = 0, alive = 0;

  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  const placeAttribute = new THREE.InstancedBufferAttribute(place, 4).setUsage(THREE.DynamicDrawUsage);
  const paintAttribute = new THREE.InstancedBufferAttribute(paint, 4).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('place', placeAttribute);
  geometry.setAttribute('paint', paintAttribute);
  const wetAttribute = new THREE.InstancedBufferAttribute(wet, 1).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('drop', wetAttribute);
  geometry.instanceCount = most;
  const material = puffMaterial();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.visible = false;
  mesh.renderOrder = 2;

  return {
    mesh,
    get alive(): number { return alive; },
    clear(): void { place.fill(0); life.fill(0); wet.fill(0); },
    puff(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, grow: number, seconds: number, gravity: number, color: Rgb, solid: number, lands = false): void {
      const i = next;
      next = (next + 1) % most;
      place[i * 4] = x; place[i * 4 + 1] = y; place[i * 4 + 2] = z; place[i * 4 + 3] = size;
      vel[i * 3] = vx; vel[i * 3 + 1] = vy; vel[i * 3 + 2] = vz;
      life[i * 4] = 0; life[i * 4 + 1] = seconds; life[i * 4 + 2] = grow; life[i * 4 + 3] = gravity;
      paint[i * 4] = color[0] / 255; paint[i * 4 + 1] = color[1] / 255; paint[i * 4 + 2] = color[2] / 255; paint[i * 4 + 3] = solid;
      wet[i] = lands ? 1.6 : 0;
    },
    /** Smoke drifts with the wind; what falls does not. `landed` is told where each falling drop ends. */
    update(windX: number, windZ: number, dt: number, landed: (x: number, y: number, z: number) => void): void {
      alive = 0;
      for (let i = 0; i < most; i++) {
        const a = i * 4, v = i * 3;
        if (life[a + 1] === 0) continue;
        life[a]! += dt;
        const left = 1 - life[a]! / life[a + 1]!;
        if (left <= 0) {
          life[a + 1] = 0;
          place[a + 3] = 0;
          if (wet[i]) landed(place[a]!, place[a + 1]!, place[a + 2]!);
          continue;
        }
        alive++;
        vel[v + 1]! += life[a + 3]! * dt;
        const drift = life[a + 3] === 0 ? 1 : 0;
        place[a]! += (vel[v]! + windX * drift) * dt;
        place[a + 1]! += vel[v + 1]! * dt;
        place[a + 2]! += (vel[v + 2]! + windZ * drift) * dt;
        place[a + 3]! += life[a + 2]! * dt;
        // Drops stay whole until they land.
        if (!wet[i]) paint[a + 3] = Math.min(paint[a + 3]!, left * 1.6);
      }
      mesh.visible = alive > 0;
      if (alive > 0) { placeAttribute.needsUpdate = true; wetAttribute.needsUpdate = true; paintAttribute.needsUpdate = true; }
    },
    dispose(): void { geometry.dispose(); material.dispose(); },
  };
};
