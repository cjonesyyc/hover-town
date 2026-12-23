import * as THREE from 'three';
import { BUCKET_BELOW } from '../contracts/index.ts';
import type { Rgb } from './look.ts';
import { propMaterial } from './materials.ts';
import { Shape, type Point } from './shape.ts';

const SKIN: Rgb = [232, 92, 28], BAND: Rgb = [250, 226, 150], INSIDE: Rgb = [92, 40, 22], ROPE: Rgb = [44, 44, 48], WET: Rgb = [70, 160, 205];
const SIDES = 10;
/** Half widths at the bottom and the rim, and the height, metres. */
const LOW = 0.62, RIM = 0.9, TALL = 1.35;
/** Where the line leaves the helicopter, under its middle. */
const HOOK = 1;
/** Seconds to let the bucket out or pull it in. */
const REEL = 0.7;
/** Swing: pull back to the middle and damping, both a second; furthest swing in metres. */
const PULL = 2.2, DAMP = 0.9, MOST = 2.4;

const ring = (r: number, y: number): Point[] => Array.from({ length: SIDES }, (_, i) => [Math.sin((i / SIDES) * 2 * Math.PI) * r, y, Math.cos((i / SIDES) * 2 * Math.PI) * r]);
/** An open bucket, its floor at 0. */
export const bucketShape = (): THREE.BufferGeometry => {
  const s = new Shape();
  const mid = LOW + (RIM - LOW) * 0.62, top = LOW + (RIM - LOW) * 0.8;
  const rows: [Point[], Point[], Rgb][] = [[ring(LOW, 0), ring(mid, TALL * 0.62), SKIN], [ring(mid, TALL * 0.62), ring(top, TALL * 0.8), BAND], [ring(top, TALL * 0.8), ring(RIM, TALL), SKIN]];
  for (let i = 0; i < SIDES; i++) {
    const j = (i + 1) % SIDES;
    for (const [a, b, tint] of rows) s.face(tint, a[i]!, a[j]!, b[j]!, b[i]!);
    // The inside, seen from above.
    s.face(INSIDE, rows[0]![0][j]!, rows[0]![0][i]!, rows[2]![1][i]!, rows[2]![1][j]!);
  }
  s.face(INSIDE, ...ring(LOW, 0.05));
  s.face(SKIN, ...ring(LOW, 0).reverse());
  // Three short lines from the rim to the hook.
  for (const a of [0, 2.1, 4.2]) s.face(ROPE, [Math.sin(a) * RIM, TALL, Math.cos(a) * RIM], [Math.sin(a + 0.09) * RIM, TALL, Math.cos(a + 0.09) * RIM], [0.05, TALL + 1.1, 0]).face(ROPE, [Math.sin(a + 0.09) * RIM, TALL, Math.cos(a + 0.09) * RIM], [Math.sin(a) * RIM, TALL, Math.cos(a) * RIM], [0.05, TALL + 1.1, 0]);
  return s.build();
};

/** The water bucket on its line. It swings a little; that is for show, the sim keeps it straight below. */
export const createBucket = () => {
  const material = propMaterial();
  const pail = new THREE.Mesh(bucketShape(), material);
  const line = new THREE.Mesh(new Shape().box(0, 0.5, 0, 0.1, 1, 0.1, ROPE).build(), material);
  const disc = new Shape().face(WET, ...ring(1, 0)).build();
  const water = new THREE.Mesh(disc, material);
  pail.add(water);
  const group = new THREE.Group();
  group.add(pail, line);
  group.visible = false;
  let out = 0, sx = 0, sz = 0, vx = 0, vz = 0, wasX = 0, wasZ = 0, started = false;
  const hook = new THREE.Vector3(), hang = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  /** Middle of the rim, where water leaves. */
  const rim = { x: 0, y: 0, z: 0 };
  return {
    group, rim,
    /** 0 = put away, 1 = hanging out. */
    get out(): number { return out; },
    /** Hang still at once, after a jump to another place. */
    cut(): void { started = false; out = sx = sz = vx = vz = 0; },
    /** Speeds in m/s; `size` is larger under the bigger helicopter. */
    update(x: number, y: number, z: number, speedX: number, speedZ: number, on: boolean, fill: number, size: number, dt: number): void {
      if (!started) { wasX = speedX; wasZ = speedZ; if (on) out = 1; started = true; }
      out = Math.min(1, Math.max(0, out + (on ? dt : -dt) / REEL));
      if (dt > 0) {
        // Left behind when the helicopter speeds up, thrown ahead when it brakes, and trailing in the wind of flight.
        vx += (-(speedX - wasX) / dt * 0.55 - PULL * (sx + speedX * 0.022) - DAMP * vx) * dt;
        vz += (-(speedZ - wasZ) / dt * 0.55 - PULL * (sz + speedZ * 0.022) - DAMP * vz) * dt;
        sx += vx * dt; sz += vz * dt;
        const far = Math.hypot(sx, sz);
        if (far > MOST) { sx *= MOST / far; sz *= MOST / far; vx *= 0.5; vz *= 0.5; }
      }
      wasX = speedX; wasZ = speedZ;
      group.visible = out > 0;
      if (out === 0) return;
      const ease = out * out * (3 - 2 * out), long = BUCKET_BELOW - HOOK, side = Math.hypot(sx, sz), drop = Math.sqrt(long * long - side * side);
      hook.set(x, y - HOOK, z);
      hang.set(sx, -drop, sz).multiplyScalar(ease);
      pail.position.copy(hook).add(hang);
      pail.scale.setScalar(size * (0.4 + 0.6 * ease));
      pail.quaternion.setFromUnitVectors(up, hang.normalize().negate());
      rim.x = pail.position.x; rim.y = pail.position.y + TALL * size; rim.z = pail.position.z;
      const knot = (TALL + 1.1) * pail.scale.y;
      line.position.copy(pail.position).addScaledVector(hang, knot);
      line.quaternion.copy(pail.quaternion);
      line.scale.y = Math.max(0.01, long * ease - knot);
      const level = Math.min(1, Math.max(0, fill));
      water.visible = level > 0.02;
      water.position.y = 0.08 + level * (TALL - 0.2);
      const w = (LOW + ((RIM - LOW) * water.position.y) / TALL) * 0.97;
      water.scale.set(w, 1, w);
    },
    dispose(): void { for (const d of [pail.geometry, line.geometry, disc, material]) d.dispose(); },
  };
};
