import * as THREE from 'three';
import { JUMP, mixHeading, type Raft } from '../contracts/index.ts';
import type { Rgb } from './look.ts';
import { BOB, propMaterial, RAFT_GROW } from './materials.ts';
import { Shape, type Point } from './shape.ts';
import type { Spot } from './slots.ts';

export const MAX_RAFTS = 4;
/** People this close to the middle of a raft are on it, metres. */
const ABOARD = 4;
const TUBE: Rgb = [255, 214, 24], ENDS: Rgb = [255, 236, 140], FLOOR: Rgb = [64, 72, 92], SEAT: Rgb = [40, 46, 60], FOAM: Rgb = [226, 244, 246];
const SIDES = 14;

/** Rounded outline of a boat `wide` × `long`, half sizes, at height y. */
const outline = (wide: number, long: number, y: number): Point[] => Array.from({ length: SIDES }, (_, i) => {
  const a = ((i + 0.5) / SIDES) * 2 * Math.PI, sin = Math.sin(a), cos = Math.cos(a);
  return [Math.sign(sin) * Math.abs(sin) ** 0.7 * wide, y, Math.sign(cos) * Math.abs(cos) ** 0.7 * long];
});
/** An inflatable boat with a fat yellow tube round it and a thin line of foam where it meets the water. The water is at 0. */
export const raftShape = (): THREE.BufferGeometry => {
  const s = new Shape();
  const rows = [outline(1.4, 2.35, -0.15), outline(1.62, 2.6, 0.24), outline(1.36, 2.3, 0.58), outline(1.05, 1.95, 0.5), outline(0.98, 1.86, 0.16)];
  for (let i = 0; i < SIDES; i++) {
    const j = (i + 1) % SIDES, tint = Math.abs(rows[1]![i]![2] + rows[1]![j]![2]) > 3.6 ? ENDS : TUBE;
    for (let r = 0; r + 1 < rows.length; r++) s.face(tint, rows[r]![i]!, rows[r]![j]!, rows[r + 1]![j]!, rows[r + 1]![i]!);
  }
  s.face(FLOOR, ...outline(0.98, 1.86, 0.17));
  s.box(0, 0.3, 0.1, 1.9, 0.26, 0.36, SEAT);
  const inner = outline(1.5, 2.45, 0.05), outer = outline(1.9, 2.95, 0.05);
  for (let i = 0; i < SIDES; i++) { const j = (i + 1) % SIDES; s.face(FOAM, outer[i]!, outer[j]!, inner[j]!, inner[i]!); }
  return s.build();
};

/** Rafts bobbing on the river. Drawn larger from afar, so they can be found. */
export const createRafts = () => {
  const geometry = raftShape(), material = propMaterial();
  const group = new THREE.Group();
  const boats = Array.from({ length: MAX_RAFTS }, () => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.rotation.order = 'YXZ';
    mesh.visible = false;
    group.add(mesh);
    return mesh;
  });
  return {
    group,
    update(prev: readonly Raft[], curr: readonly Raft[], alpha: number, now: number, eye: THREE.Vector3): void {
      for (let i = 0; i < MAX_RAFTS; i++) {
        const mesh = boats[i]!, raft = curr[i];
        mesh.visible = !!raft;
        if (!raft) continue;
        let { x, y, z } = raft.pos, turn = raft.heading;
        for (const p of prev) if (p.id === raft.id && Math.hypot(x - p.pos.x, y - p.pos.y, z - p.pos.z) <= JUMP) {
          x = p.pos.x + (x - p.pos.x) * alpha; y = p.pos.y + (y - p.pos.y) * alpha; z = p.pos.z + (z - p.pos.z) * alpha;
          turn = mixHeading(p.heading, turn, alpha);
        }
        const far = Math.min(1, Math.max(0, (Math.hypot(x - eye.x, y - eye.y, z - eye.z) - 25) / 105));
        mesh.scale.setScalar(1 + (RAFT_GROW - 1) * far * far * (3 - 2 * far));
        mesh.position.set(x, y + BOB[0] * Math.sin(now * BOB[1]), z);
        mesh.rotation.set(0.05 * Math.sin(now * 1.3 + 1), -turn, 0.06 * Math.sin(now * 1.7));
      }
    },
    /** Moves somebody on a raft outwards as much as the raft is enlarged. */
    spread(spot: Spot): void {
      for (const { visible, position, scale } of boats) {
        if (!visible || Math.hypot(spot.x - position.x, spot.z - position.z) > ABOARD) continue;
        spot.x = position.x + (spot.x - position.x) * scale.x;
        spot.z = position.z + (spot.z - position.z) * scale.x;
        return;
      }
    },
    dispose(): void { geometry.dispose(); material.dispose(); },
  };
};
export type Rafts = ReturnType<typeof createRafts>;
