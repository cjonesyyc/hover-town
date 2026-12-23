// A bridge's sidewalk, as the City maps it, stands a metre to four off the road's deck, which leaves slots of
// river along the bridge. Drawn here, not in the road graph, it is brought in until its edge meets the road's.
import { WIDTH, type Point } from './network.ts';
import { Grid } from './lib/spatial.ts';
import type { Run } from './roads.ts';
import type { Terrain } from './decks.ts';

/** A path this close beside a road deck, edge to edge (m), and this near its height, is that bridge's sidewalk. */
const GAP = 5;
const LEVEL = 2.5;
/** It has to run alongside for this long (m): a footbridge that only passes by keeps its own line. */
const ALONG = 20;
/** Length over which it swings back to its own line on the banks (m). */
const EASE = 15;
const OVERLAP = 0.05;

interface Deck { a: Point; b: Point; ha: number; hb: number; width: number }
interface Vertex { p: Point; h: number; next: Map<Vertex, number>; move?: { dx: number; dz: number; dh: number } }

const distance = (a: Point, b: Point) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const project = ({ a, b, ha, hb }: Deck, [px, pz]: Point) => {
  const dx = b[0] - a[0], dz = b[1] - a[1], length = Math.hypot(dx, dz) || 1;
  const t = ((px - a[0]) * dx + (pz - a[1]) * dz) / (length * length);
  const c = Math.max(0, Math.min(1, t));
  const at: Point = [a[0] + dx * c, a[1] + dz * c];
  return { t, at, aside: distance(at, [px, pz]), h: ha + (hb - ha) * c, ux: dx / length, uz: dz / length };
};

export const joinSidewalks = (runs: readonly Run[], terrain: Terrain) => {
  const decks = new Grid<Deck>(30);
  for (const { cls, pts, h, width = WIDTH[cls] } of runs) {
    if (!h || cls === 'path') continue;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1]!, b = pts[i]!;
      decks.add({ minX: Math.min(a[0], b[0]), maxX: Math.max(a[0], b[0]), minZ: Math.min(a[1], b[1]), maxZ: Math.max(a[1], b[1]) },
        { a, b, ha: h[i - 1]!, hb: h[i]!, width });
    }
  }
  const around = ([x, z]: Point, r: number) => decks.near({ minX: x - r, maxX: x + r, minZ: z - r, maxZ: z + r });

  // Every path as one set of points, none more than 4 m apart, joined where paths share an end.
  const vertices = new Map<string, Vertex>();
  const vertex = (p: Point, h: number) => {
    const key = `${p[0].toFixed(1)},${p[1].toFixed(1)}`;
    let v = vertices.get(key);
    if (!v) vertices.set(key, (v = { p, h, next: new Map() }));
    return v;
  };
  const paths = runs.filter((r) => r.cls === 'path').map((run) => {
    const list: Vertex[] = [];
    run.pts.forEach((p, i) => {
      const height = run.h?.[i] ?? terrain.heightAt(...p);
      if (i) {
        const q = run.pts[i - 1]!, before = list.at(-1)!.h;
        const steps = Math.ceil(distance(q, p) / 4);
        for (let s = 1; s < steps; s++) {
          const at: Point = [q[0] + ((p[0] - q[0]) * s) / steps, q[1] + ((p[1] - q[1]) * s) / steps];
          list.push(vertex(at, run.h ? before + ((height - before) * s) / steps : terrain.heightAt(...at)));
        }
      }
      list.push(vertex(p, height));
    });
    return { run, list };
  });

  const join = (list: readonly (typeof paths)[number][]) => {
    for (const v of vertices.values()) v.next.clear();
    for (const { list: points } of list) {
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1]!, b = points[i]!;
        if (a === b) continue;
        const length = distance(a.p, b.p);
        a.next.set(b, length);
        b.next.set(a, length);
      }
    }
  };
  join(paths);

  // Where each point would go to meet the road beside it.
  const all = [...vertices.values()];
  for (const v of all) {
    let best: { aside: number; dx: number; dz: number; dh: number } | undefined;
    for (const [other] of v.next) {
      const length = distance(v.p, other.p) || 1;
      const ux = (other.p[0] - v.p[0]) / length, uz = (other.p[1] - v.p[1]) / length;
      for (const d of around(v.p, 16)) {
        const q = project(d, v.p), reach = (d.width + WIDTH.path) / 2;
        if (q.t < -0.05 || q.t > 1.05 || Math.abs(q.ux * ux + q.uz * uz) < 0.92) continue;
        if (q.aside < 1.5 || q.aside - reach >= GAP || Math.abs(q.h - v.h) >= LEVEL || q.h <= terrain.heightAt(...q.at) + 0.3) continue;
        if (best && best.aside <= q.aside) continue;
        const k = (reach - OVERLAP) / q.aside;
        best = { aside: q.aside, dx: q.at[0] + (v.p[0] - q.at[0]) * k - v.p[0], dz: q.at[1] + (v.p[1] - q.at[1]) * k - v.p[1], dh: q.h - v.h };
      }
    }
    if (best) v.move = { dx: best.dx, dz: best.dz, dh: best.dh };
  }
  const seen = new Set<Vertex>();
  for (const start of all) {
    if (!start.move || seen.has(start)) continue;
    const group = [start];
    seen.add(start);
    let length = 0;
    for (let at = 0; at < group.length; at++) {
      for (const [to, l] of group[at]!.next) if (to.move && !seen.has(to)) { seen.add(to); group.push(to); length += l; }
    }
    if (length < ALONG) for (const v of group) delete v.move;
  }
  // Short links from one sidewalk to the other, across the road or between two branches, only make humps.
  let links = 0;
  const kept = paths.filter(({ list }) => {
    const a = list[0]!, b = list.at(-1)!;
    const length = list.reduce((sum, v, i) => (i ? sum + distance(list[i - 1]!.p, v.p) : 0), 0);
    // Both ends must be on a sidewalk: a path that carries on somewhere else is not such a link.
    if (length >= 25 || !a.move || !b.move) return true;
    const ux = (b.p[0] - a.p[0]) / (distance(a.p, b.p) || 1), uz = (b.p[1] - a.p[1]) / (distance(a.p, b.p) || 1);
    const across = around(a.p, 15).some((d) => {
      const q = project(d, a.p);
      return q.aside < 15 && Math.abs(q.h - a.h) < LEVEL && q.h > terrain.heightAt(...q.at) + 0.3 && Math.abs(q.ux * ux + q.uz * uz) < 0.75;
    });
    if (across) links++;
    return !across;
  });
  join(kept);

  // Ease back to its own line beyond the road.
  const sources = all.filter((v) => v.move);
  const reached = new Map<Vertex, { d: number; from: Vertex }>(sources.map((v) => [v, { d: 0, from: v }]));
  const queue = [...sources];
  for (let at = 0; at < queue.length; at++) {
    const v = queue[at]!, here = reached.get(v)!;
    for (const [to, length] of v.next) {
      const d = here.d + length;
      if (!to.move && d < EASE && d < (reached.get(to)?.d ?? Infinity)) { reached.set(to, { d, from: here.from }); queue.push(to); }
    }
  }
  let moved = 0;
  const placed = new Map<Vertex, { p: Point; h: number }>();
  for (const v of all) {
    const near = reached.get(v);
    const share = near ? 1 - near.d / EASE : 0, m = near?.from.move;
    const p: Point = m ? [v.p[0] + m.dx * share, v.p[1] + m.dz * share] : v.p;
    placed.set(v, { p, h: m ? Math.max(terrain.heightAt(...p), v.h + m.dh * share) : v.h });
    if (v.move) moved += 1;
  }

  // Back into runs, each all on a deck or all on the ground; a stretch drawn twice is drawn once.
  const out: Run[] = runs.filter((r) => r.cls !== 'path');
  const drawn = new Set<string>();
  const key = ({ p, h }: { p: Point; h: number }) => `${Math.round(p[0])},${Math.round(p[1])},${Math.round(h)}`;
  for (const { run, list } of kept) {
    const points = list.map((v) => placed.get(v)!);
    const raised = points.map(({ p, h }) => h > terrain.heightAt(...p) + 0.3 || (run.h !== undefined && terrain.water(...p) !== undefined));
    const fresh = points.map((q, i) => {
      if (!i) return false;
      const id = [key(points[i - 1]!), key(q)].sort().join('|');
      const unseen = !drawn.has(id) && key(points[i - 1]!) !== key(q);
      drawn.add(id);
      return unseen;
    });
    for (let start = 1; start < points.length;) {
      if (!fresh[start]) { start++; continue; }
      const up = raised[start - 1]! || raised[start]!;
      let end = start;
      while (end + 1 < points.length && fresh[end + 1] && (raised[end]! || raised[end + 1]!) === up) end++;
      const part = points.slice(start - 1, end + 1);
      out.push({ ...run, pts: part.map((q) => q.p), ...(up ? { h: part.map((q) => q.h) } : { h: undefined }) });
      start = end + 1;
    }
  }
  return { runs: out, moved, links };
};
