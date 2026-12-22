import type { World } from '../contracts/index.ts';

interface Prism { rings: Float64Array[]; bottom: number; top: number; minX: number; maxX: number; minZ: number; maxZ: number }

const GATHER = 70;
const REGATHER = 20;

/** What stands around the helicopter, for the camera, the shadow and the height display. Drawing only; the sim decides contact. */
export const createObstacles = (world: World) => {
  const list: Prism[] = [];
  let atX = Infinity, atZ = Infinity;

  const contains = (p: Prism, x: number, z: number): boolean => {
    if (x < p.minX || x > p.maxX || z < p.minZ || z > p.maxZ) return false;
    let hit = false;
    for (const ring of p.rings) for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
      const az = ring[i + 1]!, bz = ring[j + 1]!;
      if (az > z !== bz > z && x < ring[i]! + ((z - az) / (bz - az)) * (ring[j]! - ring[i]!)) hit = !hit;
    }
    return hit;
  };
  /** Inside the outline, or closer to it than r. */
  const touches = (p: Prism, x: number, z: number, r: number): boolean => {
    if (x < p.minX - r || x > p.maxX + r || z < p.minZ - r || z > p.maxZ + r) return false;
    if (contains(p, x, z)) return true;
    for (const ring of p.rings) for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
      const ax = ring[j]!, az = ring[j + 1]!, dx = ring[i]! - ax, dz = ring[i + 1]! - az;
      const l2 = dx * dx + dz * dz;
      const t = l2 === 0 ? 0 : Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / l2));
      if ((ax + dx * t - x) ** 2 + (az + dz * t - z) ** 2 < r * r) return true;
    }
    return false;
  };

  return {
    /** Call with the helicopter's position before the queries below, which reach about 50 m. */
    gather(x: number, z: number): void {
      if (Math.abs(x - atX) + Math.abs(z - atZ) < REGATHER) return;
      atX = x;
      atZ = z;
      list.length = 0;
      for (const { b, ox, oz } of world.buildingsNear(x, z, GATHER)) for (const { ring, holes = [], top, bottom } of b.parts) {
        const rings = [ring, ...holes].map((r) => Float64Array.from(r, (v, i) => (i % 2 ? oz : ox) + v / 10));
        const p: Prism = { rings, bottom: bottom === undefined ? -Infinity : bottom / 10, top: top / 10, minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
        const o = rings[0]!;
        for (let i = 0; i < o.length; i += 2) {
          p.minX = Math.min(p.minX, o[i]!); p.maxX = Math.max(p.maxX, o[i]!);
          p.minZ = Math.min(p.minZ, o[i + 1]!); p.maxZ = Math.max(p.maxZ, o[i + 1]!);
        }
        list.push(p);
      }
    },
    /** Highest ground or roof at this point that is not above `feet`; whatever hangs overhead is ignored. With r, roofs within r metres count too. */
    floor(x: number, z: number, feet: number, r = 0): number {
      let y = world.heightAt(x, z);
      for (const p of list) if (p.top > y && p.top <= feet + 0.35 && (r > 0 ? touches(p, x, z, r) : contains(p, x, z))) y = p.top;
      return y;
    },
    /** Is this point inside a building or closer to one than r? The space under raised parts is open. */
    blocked(x: number, y: number, z: number, r: number): boolean {
      for (const p of list) if (y < p.top + r && y > p.bottom - r && touches(p, x, z, r)) return true;
      return false;
    },
  };
};
export type Obstacles = ReturnType<typeof createObstacles>;
