import { createFakeWorld } from '../contracts/fakeWorld.ts';
import type { GameEvent, Heli, Input, PlacedBuilding, Snapshot, World } from '../contracts/index.ts';
import { createSim } from './index.ts';

const idle: Input = { pitch: 0, turn: 0, strafe: 0, lift: 0, tool: false, megaphone: false };

/** Flies the real sim with scripted input. Test helper only. */
export const pilot = (world: World = createFakeWorld(), seed = 1, save?: string) => {
  const sim = createSim(world, seed, save);
  let last: Snapshot = sim.step(idle);
  const events: GameEvent[] = [];
  const api = {
    /** Every event so far. */
    events,
    world,
    save: () => sim.save(),
    get heli(): Heli { return last.heli; },
    get last(): Snapshot { return last; },
    /** Height of the skids above the ground. */
    get clearance() { return last.heli.pos.y - 1.5 - world.heightAt(last.heli.pos.x, last.heli.pos.z); },
    /** Holds the controls for some seconds; `watch` sees every step. */
    fly: (seconds: number, controls: Partial<Input> = {}, watch?: (h: Heli) => void) => {
      const input = { ...idle, ...controls };
      for (let i = 0; i < Math.round(seconds * 60); i++) { last = sim.step(input); events.push(...last.events); watch?.(last.heli); }
      return last.heli;
    },
  };
  return api;
};
export const groundSpeed = (h: Heli) => Math.hypot(h.vel.x, h.vel.z);
export const speedOf = (h: Heli) => Math.hypot(h.vel.x, h.vel.y, h.vel.z);

/** Endless land with the base at the origin, and no roads, so no cars. */
export const landscape = (heightAt: (x: number, z: number) => number, size = 5000): World => ({
  ...createFakeWorld(),
  bounds: { minX: -size, maxX: size, minZ: -size, maxZ: size },
  places: [{ key: 'base', name: 'Base', kind: 'base', pos: { x: 0, y: heightAt(0, 0), z: 0 }, radius: 15 }],
  graph: { nodes: [], edges: [] },
  surfaceAt: () => 0,
  buildingsNear: () => [],
  decksNear: () => [],
  heightAt,
});

/** Rectangle clockwise from its north-west corner, in world metres. */
export const rect = (x0: number, z0: number, x1: number, z1: number) => [x0, z0, x1, z0, x1, z1, x0, z1];
export const holeRect = (x0: number, z0: number, x1: number, z1: number) => [x0, z0, x0, z1, x1, z1, x1, z0];
export interface Block { ring: number[]; holes?: number[][]; top: number; bottom?: number }
/** Flat land with buildings, each a list of parts in metres. Coordinates are stored against a far corner, as in the real tiles. */
export const town = (buildings: Block[][], base: World = landscape(() => 0)): World => {
  const ox = -2000, oz = -1500;
  const pack = (r: number[]) => r.map((v, i) => Math.round((v - (i % 2 ? oz : ox)) * 10));
  const placed: PlacedBuilding[] = buildings.map((parts, i) => ({
    ox, oz, b: { id: i + 1, kind: 'office', base: 0, parts: parts.map((p) => ({ ring: pack(p.ring), top: p.top * 10, ...(p.bottom === undefined ? {} : { bottom: p.bottom * 10 }), ...(p.holes ? { holes: p.holes.map(pack) } : {}) })) },
  }));
  const boxes = buildings.map((parts) => {
    const xs = parts.flatMap((p) => p.ring.filter((_, i) => i % 2 === 0)), zs = parts.flatMap((p) => p.ring.filter((_, i) => i % 2 === 1));
    return [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)] as const;
  });
  return { ...base, buildingsNear: (x, z, r) => placed.filter((_, i) => { const [a, b, c, d] = boxes[i]!; return x > a - r && x < b + r && z > c - r && z < d + r; }) };
};
/** How often an event happened. */
export const count = (events: readonly GameEvent[], t: GameEvent['t']) => events.filter((e) => e.t === t).length;

/** The same world with a bridge through these [x, y, z] points, one solid piece between each two. */
export const withBridge = (world: World, points: [number, number, number][], width = 12): World => {
  const at = ([x, y, z]: [number, number, number]) => ({ x, y, z });
  const spans = points.slice(1).map((p, i) => ({ a: at(points[i]!), b: at(p), width }));
  return { ...world, decksNear: () => spans };
};
/** Moves the start of the game to a point. */
export const startingAt = (world: World, x: number, z: number, heading?: number): World => ({
  ...world, places: [{ key: 'base', name: 'Base', kind: 'base', pos: { x, y: 0, z }, radius: 0, ...(heading === undefined ? {} : { heading }) }],
});

export interface Aim { x: number; z: number; y: number; speed?: number; land?: boolean }
/** Flies the real sim to a point, nose first, with ordinary input. With `land` it goes down there. False when it wrecks or runs out of time. */
export const flyTo = (p: ReturnType<typeof pilot>, { x, z, y, speed = 45, land = false }: Aim, patience = 300): boolean => {
  const limit = (v: number) => Math.max(-1, Math.min(1, v));
  for (let i = 0; i < patience * 60; i++) {
    const h = p.heli, dx = x - h.pos.x, dz = z - h.pos.z, far = Math.hypot(dx, dz), dy = y - h.pos.y;
    if (h.wrecked) return false;
    if (land ? h.grounded : far < 3 && Math.abs(dy) < 2 && groundSpeed(h) < 3) return true;
    const sin = Math.sin(h.heading), cos = Math.cos(h.heading);
    const bearing = Math.atan2(dx, -dz), off = Math.atan2(Math.sin(bearing - h.heading), Math.cos(bearing - h.heading));
    const turn = far > 40 ? limit(off * 2) : 0;
    const go = far > 40 && Math.abs(off) > 0.7 ? 0 : Math.min(speed, far * 0.6) / Math.max(far, 0.05);
    const forward = (dx * sin - dz * cos) * go, right = (dx * cos + dz * sin) * go;
    const down = land && far < 2.5 && groundSpeed(h) < 1.5;
    const lift = down ? -1 : land || Math.abs(dy) < 0.4 ? 0 : limit(dy * (dy > 0 ? 0.4 : 0.25));
    p.fly(1 / 60, { turn, pitch: limit(forward / (forward > 0 ? 60 : 20)), strafe: limit(right / 18), lift });
  }
  return false;
};
