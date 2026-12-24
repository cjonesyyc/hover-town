import { Surface, type World } from '../contracts/index.ts';
import { light, type Rgb } from './look.ts';
import { addLot } from './lot.ts';
import { layerIndex } from './mesh/layers.ts';
import { CELL } from './mesh/terrain.ts';
import { MeshWriter, type MeshData } from './mesh/writer.ts';

/** Metres out from the border. The last one is far beyond the fog. */
const OUT = [0, 150, 450, 900, 1500, 2300, 3300, 9000];
const WIDE = 50;
/** Sideways bend of everything beyond the border, so rivers wander off instead of running straight. */
const bend = (d: number) => 230 * (1 - Math.cos(Math.min(d, 3300) / 640));
const WATER: Rgb = [60, 196, 228];
const LAND: Rgb = [255, 255, 250];

/** Country beyond the map, one mesh per side. Border heights carry on outwards, as World.heightAt does. */
export const createSurroundings = (world: World): MeshData[] => {
  const { minX, maxX, minZ, maxZ } = world.bounds;
  const lit = light(0, 1, 0);
  // Clockwise round the map: start corner, direction along the border, direction outwards.
  const sides = [
    { x: minX, z: minZ, ax: 1, az: 0, ox: 0, oz: -1, length: maxX - minX }, { x: maxX, z: minZ, ax: 0, az: 1, ox: 1, oz: 0, length: maxZ - minZ },
    { x: maxX, z: maxZ, ax: -1, az: 0, ox: 0, oz: 1, length: maxX - minX }, { x: minX, z: maxZ, ax: 0, az: -1, ox: -1, oz: 0, length: maxZ - minZ },
  ];
  return sides.map((side, n) => {
    const out = new MeshWriter();
    const wetAt = (s: typeof side, u: number) => world.surfaceAt(s.x + s.ax * u - s.ox, s.z + s.az * u - s.oz) === Surface.water;
    type Spot = readonly [number, number, number];
    const height = (t: number) => world.heightAt(side.x + side.ax * t, side.z + side.az * t);
    const point = (s: typeof side, t: number, d: number, y: number): Spot =>
      [s.x + s.ax * (t + bend(d)) + s.ox * d, y, s.z + s.az * (t + bend(d)) + s.oz * d];
    const quad = (a: Spot, b: Spot, c: Spot, d: Spot, wet: boolean) => {
      const [p, q, r, s] = [a, b, c, d].map(([x, y, z]) => out.vert(x, y, z, x / 640, z / 640, wet ? WATER : LAND, wet ? 0.95 : lit, wet ? layerIndex.plain : layerIndex.field)) as [number, number, number, number];
      out.quad(p, q, r, s);
    };
    for (let t = 0; t < side.length; t += WIDE) {
      const [y0, y1] = [height(t), height(t + WIDE)];
      const wet = Array.from({ length: WIDE / CELL }, (_, k) => {
        const u = t + (k + 0.5) * CELL;
        // A lone wet spot is a shore, not a river, and would trail off as a dotted line.
        return wetAt(side, u) && (wetAt(side, u - CELL) || wetAt(side, u + CELL));
      });
      for (let i = 0; i + 1 < OUT.length; i++) {
        // The border itself has a point every 10 m; further out only a river needs them.
        const steps = i === 0 || wet.includes(true) ? WIDE / CELL : 1;
        for (let k = 0; k < steps; k++) {
          const a = (k / steps) * WIDE, b = ((k + 1) / steps) * WIDE;
          const y = (u: number, d: number) => (d === 0 ? height(t + u) : y0 + ((y1 - y0) * u) / WIDE);
          const [near, far] = [OUT[i]!, OUT[i + 1]!];
          quad(point(side, t + a, near, y(a, near)), point(side, t + b, near, y(b, near)), point(side, t + b, far, y(b, far)), point(side, t + a, far, y(a, far)), steps > 1 && wet[k]!);
        }
      }
    }
    // The corner between this side's end and the next side's start.
    const next = sides[(n + 1) % 4]!, y = height(side.length);
    for (let i = 0; i + 1 < OUT.length; i++) {
      quad(point(side, side.length, OUT[i]!, y), point(next, 0, OUT[i]!, y), point(next, 0, OUT[i + 1]!, y), point(side, side.length, OUT[i + 1]!, y), false);
    }
    return out.finish()!;
  });
};

/** Painted landing pads at the base and hospitals and the lot round the base, following the ground, or flat on a roof. */
export const createPads = (world: World): MeshData | null => {
  const out = new MeshWriter();
  addLot(out, world);
  const SIDES = 36, RINGS = [0, 0.2, 0.4, 0.6, 0.8, 1];
  for (const { kind, pos, radius, heading = 0 } of world.places) {
    if (kind !== 'base' && kind !== 'hospital') continue;
    const roof = pos.y > world.heightAt(pos.x, pos.z) + 1;
    const layer = kind === 'base' ? layerIndex.padBase : layerIndex.padHospital;
    const vert = (k: number, share: number) => {
      const a = (k / SIDES) * 2 * Math.PI, dx = Math.cos(a) * radius * share, dz = Math.sin(a) * radius * share;
      // The letter reads upright for a helicopter facing the pad's heading.
      const right = dx * Math.cos(heading) + dz * Math.sin(heading), ahead = dx * Math.sin(heading) - dz * Math.cos(heading);
      return out.vert(pos.x + dx, (roof ? pos.y : world.heightAt(pos.x + dx, pos.z + dz)) + 0.08, pos.z + dz, 0.5 + (right / radius) * 0.47, 0.5 + (ahead / radius) * 0.47, [255, 255, 255], light(0, 1, 0), layer);
    };
    for (let r = 0; r + 1 < RINGS.length; r++) for (let k = 0; k < SIDES; k++) {
      const [a, b, c, d] = [vert(k, RINGS[r]!), vert(k + 1, RINGS[r]!), vert(k + 1, RINGS[r + 1]!), vert(k, RINGS[r + 1]!)] as const;
      if (r > 0) out.quad(a, b, c, d); else out.tri(a, c, d);
    }
  }
  return out.finish();
};
