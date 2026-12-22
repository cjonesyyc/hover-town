import { Surface, type World } from '../contracts/index.ts';
import { light, type Rgb } from './look.ts';
import { layerIndex } from './mesh/layers.ts';
import { inside } from './mesh/rings.ts';
import type { MeshWriter } from './mesh/writer.ts';

const REACH = 200;
/** Metres: one parking space, and two facing rows with the driving lane between them. */
const SPACE = 2.8, DEEP = 5, LANE = 7, STRIPE = 0.35;
/** Shorter rows look like scraps. */
const SHORTEST = 5;
const ROW = 2 * DEEP + LANE + 3;
const VERGE = 3;
const TAR: Rgb = [104, 105, 108], LINE: Rgb = [186, 185, 176], GRASS: Rgb = [104, 146, 70], CURB: Rgb = [206, 202, 190];

/** Parking rows and grass on the open ground round the base, lined up with the nearest street. Only looks; nothing here is solid. */
export const addLot = (out: MeshWriter, world: World): void => {
  const base = world.places.find((p) => p.kind === 'base');
  if (!base) return;
  const { x: cx, z: cz } = base.pos;
  let near = Infinity, ux = 1, uz = 0;
  for (const { pts, cls, deck } of world.graph.edges) {
    if (deck || cls === 'path') continue;
    for (let i = 0; i + 3 < pts.length; i += 2) {
      const dx = pts[i + 2]! - pts[i]!, dz = pts[i + 3]! - pts[i + 1]!, l = Math.hypot(dx, dz);
      const d = Math.hypot((pts[i]! + pts[i + 2]!) / 2 - cx, (pts[i + 1]! + pts[i + 3]!) / 2 - cz);
      if (l > 20 && d < near) { near = d; ux = dx / l; uz = dz / l; }
    }
  }
  const outlines = world.buildingsNear(cx, cz, REACH + 10).flatMap(({ b, ox, oz }) => b.parts.map((p) => {
    const ring = p.ring.map((v, i) => (i % 2 ? oz : ox) + v / 10);
    const xs = ring.filter((_, i) => i % 2 === 0), zs = ring.filter((_, i) => i % 2 === 1);
    return { ring, x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
  }));
  const at = (u: number, v: number) => ({ x: cx + ux * u - uz * v, z: cz + uz * u + ux * v });
  const open = (u: number, v: number): boolean => {
    const { x, z } = at(u, v), r = Math.hypot(u, v);
    return r < REACH && r > base.radius + 3 && world.surfaceAt(x, z) === Surface.ground
      && !outlines.some((o) => x > o.x0 && x < o.x1 && z > o.z0 && z < o.z1 && inside(o.ring, x, z));
  };
  /** Clear ground with a little room round it. */
  const clear = (u0: number, v0: number, u1: number, v1: number, room: number) =>
    [u0 - room, (u0 + u1) / 2, u1 + room].every((u) => [v0 - room, (v0 + v1) / 2, v1 + room].every((v) => open(u, v)));
  const lit = light(0, 1, 0);
  const patch = (u0: number, v0: number, u1: number, v1: number, tint: Rgb) => {
    const vert = (u: number, v: number) => { const { x, z } = at(u, v); return out.vert(x, world.heightAt(x, z) + 0.06, z, u / 8, v / 8, tint, lit, layerIndex.paint); };
    out.quad(vert(u0, v0), vert(u0, v1), vert(u1, v1), vert(u1, v0));
  };

  const taken: [number, number, number, number][] = [];
  const half = Math.floor(REACH / SPACE);
  for (let v = -Math.floor(REACH / ROW) * ROW + 4; v < REACH; v += ROW) {
    let start: number | null = null;
    for (let k = -half; k <= half + 1; k++) {
      const u = k * SPACE;
      const free = k <= half && clear(u, v, u + SPACE, v + 2 * DEEP + LANE, 2.5);
      if (free) { start ??= k; continue; }
      if (start !== null && k - start >= SHORTEST) {
        const [a, b] = [start * SPACE, u];
        for (let i = start; i < k; i++) {
          const s = i * SPACE;
          for (const side of [v, v + DEEP + LANE]) { patch(s, side, s + STRIPE, side + DEEP, LINE); patch(s + STRIPE, side, s + SPACE, side + DEEP, TAR); }
          patch(s, v + DEEP, s + SPACE, v + DEEP + LANE, TAR);
        }
        // Planted ends, with a curb against the tar.
        for (const [e, d] of [[a, -1], [b, 1]] as const) for (const side of [v, v + DEEP + LANE]) {
          const [c, g] = [e + d * 0.4, e + d * 2.4];
          patch(Math.min(e, c), side, Math.max(e, c), side + DEEP, CURB);
          patch(Math.min(c, g), side, Math.max(c, g), side + DEEP, GRASS);
        }
        taken.push([a - 2.5, v, b + 2.5, v + 2 * DEEP + LANE]);
      }
      start = null;
    }
  }

  // Grass between the sidewalks and the lots.
  const cells = Math.floor(REACH / VERGE);
  const street = (u: number, v: number) => { const { x, z } = at(u, v); return world.surfaceAt(x, z) === Surface.paved; };
  for (let j = -cells; j < cells; j++) for (let i = -cells; i < cells; i++) {
    const u = i * VERGE, v = j * VERGE, mu = u + VERGE / 2, mv = v + VERGE / 2;
    if (![[7, 0], [-7, 0], [0, 7], [0, -7]].some(([du, dv]) => street(mu + du!, mv + dv!)) || !clear(u, v, u + VERGE, v + VERGE, 2)) continue;
    if (taken.some(([a, b, c, d]) => u < c && u + VERGE > a && v < d && v + VERGE > b)) continue;
    patch(u, v, u + VERGE, v + VERGE, GRASS);
  }
};
