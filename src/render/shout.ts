import * as THREE from 'three';
import { shoutMaterial } from './materials.ts';

const RINGS = 5;
/** Metres the rings travel at most, so high up they fade before the ground. */
const REACH = 42;

/** Yellow rings running down from the helicopter while the megaphone is on. */
export const createShout = (time: THREE.IUniform<number>) => {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, 0, -1, -1, 0, 1, 1, 0, 1, 1, 0, -1]), 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  geometry.setAttribute('rank', new THREE.InstancedBufferAttribute(Float32Array.from({ length: RINGS }, (_, i) => i / RINGS), 1));
  geometry.instanceCount = RINGS;
  const material = shoutMaterial(time);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.visible = false;
  mesh.renderOrder = 2;
  let strength = 0;
  return {
    mesh,
    update(x: number, y: number, z: number, above: number, on: boolean, dt: number): void {
      strength = Math.min(1, Math.max(0, strength + (on ? dt : -dt) / 0.15));
      mesh.visible = strength > 0;
      mesh.position.set(x, y, z);
      material.uniforms.uStrength!.value = strength * 0.85;
      material.uniforms.uReach!.value = Math.min(REACH, Math.max(3, above));
    },
    dispose(): void { geometry.dispose(); material.dispose(); },
  };
};
