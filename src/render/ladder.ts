import * as THREE from 'three';
import { LADDER_BELOW } from '../contracts/index.ts';
import type { Rgb } from './look.ts';
import { propMaterial } from './materials.ts';
import { Shape } from './shape.ts';

const ROPE: Rgb = [250, 244, 226], RUNG: Rgb = [255, 150, 40], END: Rgb = [255, 96, 24];
/** Where it hangs from, under the helicopter's middle, and seconds to roll it out or in. */
const TOP = 1, ROLL = 0.8;
const LONG = LADDER_BELOW - TOP;

/** Rope ladder hanging down from 0. */
export const ladderShape = (): THREE.BufferGeometry => {
  const s = new Shape();
  for (const x of [-0.3, 0.3]) s.box(x, -LONG / 2, 0, 0.09, LONG, 0.09, ROPE);
  for (let y = -0.4; y > -LONG + 0.2; y -= 0.45) s.box(0, y, 0, 0.62, 0.1, 0.12, RUNG);
  // A weight, which also shows where it ends.
  return s.box(0, -LONG + 0.08, 0, 0.9, 0.2, 0.26, END).build();
};

/** The rescue ladder. It trails a little in the wind of flight, but hangs straight in a hover, where people climb it. */
export const createLadder = () => {
  const material = propMaterial(), geometry = ladderShape(), mesh = new THREE.Mesh(geometry, material);
  mesh.rotation.order = 'YXZ';
  mesh.visible = false;
  let out = 0;
  return {
    mesh,
    /** 0 = put away, 1 = hanging out. */
    get out(): number { return out; },
    cut(): void { out = 0; },
    /** `ahead` = speed the way the nose points, m/s. */
    update(x: number, y: number, z: number, heading: number, ahead: number, on: boolean, dt: number): void {
      out = Math.min(1, Math.max(0, out + (on ? dt : -dt) / ROLL));
      mesh.visible = out > 0;
      if (out === 0) return;
      mesh.position.set(x, y - TOP, z);
      mesh.rotation.set(-Math.max(-0.5, Math.min(0.5, ahead * 0.02)), -heading, 0);
      mesh.scale.y = Math.max(0.02, out * out * (3 - 2 * out));
    },
    dispose(): void { geometry.dispose(); material.dispose(); },
  };
};
