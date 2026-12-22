import { CAR_STRIDE, createRng, PERSON_STRIDE, type RoadGraph, type World } from '../../contracts/index.ts';

/** Cars that only follow roads near a point, for pictures and timings without the real traffic. */
export const madeUpCars = (world: World, near: { x: number; z: number }, count: number, reach: number) => {
  const { nodes, edges } = world.graph;
  const rng = createRng(5);
  type Edge = RoadGraph['edges'][number];
  const out = new Map<number, { e: Edge; from: number }[]>();
  const local: Edge[] = [];
  for (const e of edges) {
    if (e.cls === 'path' || e.cls === 'lane') continue;
    for (const from of e.oneWay ? [e.a] : [e.a, e.b]) out.set(from, [...(out.get(from) ?? []), { e, from }]);
    if (Math.hypot(nodes[e.a * 2]! - near.x, nodes[e.a * 2 + 1]! - near.z) < reach) local.push(e);
  }
  const length = (e: Edge) => { let l = 0; for (let i = 2; i < e.pts.length; i += 2) l += Math.hypot(e.pts[i]! - e.pts[i - 2]!, e.pts[i + 1]! - e.pts[i - 1]!); return l; };
  const cars = Array.from({ length: count }, () => { const e = local[Math.floor(rng() * local.length)]!; return { e, back: !e.oneWay && rng() < 0.5, s: rng() * length(e), l: length(e), heading: NaN }; });
  return (dt: number): Float32Array => {
    const data = new Float32Array(count * CAR_STRIDE);
    cars.forEach((c, i) => {
      c.s += c.e.speed * 0.8 * dt;
      if (c.s >= c.l) {
        const node = c.back ? c.e.a : c.e.b, ways = out.get(node)?.filter((w) => w.e !== c.e) ?? [];
        const next = ways[Math.floor(rng() * ways.length)];
        if (next) { c.s -= c.l; c.e = next.e; c.back = next.from !== next.e.a; c.l = length(c.e); } else { c.back = !c.back; c.s = 0; }
      }
      const { pts, deck } = c.e;
      let left = Math.min(c.l - 0.001, Math.max(0, c.back ? c.l - c.s : c.s)), k = 0;
      for (; k + 4 < pts.length; k += 2) { const l = Math.hypot(pts[k + 2]! - pts[k]!, pts[k + 3]! - pts[k + 1]!); if (left <= l) break; left -= l; }
      const dx = pts[k + 2]! - pts[k]!, dz = pts[k + 3]! - pts[k + 1]!, l = Math.hypot(dx, dz) || 1, side = c.back ? -1 : 1;
      const ux = (dx / l) * side, uz = (dz / l) * side;
      const x = pts[k]! + (dx / l) * left - uz * 2.4, z = pts[k + 1]! + (dz / l) * left + ux * 2.4;
      const want = Math.atan2(ux, -uz);
      c.heading = Number.isNaN(c.heading) ? want : c.heading + Math.atan2(Math.sin(want - c.heading), Math.cos(want - c.heading)) * Math.min(1, dt * 5);
      const y = deck ? deck[k / 2]! + ((deck[k / 2 + 1]! - deck[k / 2]!) * left) / l : world.heightAt(x, z);
      data.set([x, y, z, (c.heading + 4 * Math.PI) % (2 * Math.PI)], i * CAR_STRIDE);
    });
    return data;
  };
};

/** [x offset, z offset, state] round a point. */
export type Crowd = readonly (readonly [number, number, number])[];
export const madeUpPeople = (world: World, at: { x: number; z: number }, crowd: Crowd) => (t: number): Float32Array => {
  const data = new Float32Array(crowd.length * PERSON_STRIDE);
  crowd.forEach(([dx, dz, state], i) => {
    // Walkers and runners go round in circles.
    const speed = state === 1 ? 1.4 : state === 2 ? 4 : 0, a = (speed * t) / 6 + i;
    const x = at.x + dx + (speed ? Math.cos(a) * 6 : 0), z = at.z + dz + (speed ? Math.sin(a) * 6 : 0);
    data.set([x, world.heightAt(x, z), z, state], i * PERSON_STRIDE);
  });
  return data;
};
