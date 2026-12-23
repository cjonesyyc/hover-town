// Footbridges over roads. The City maps each as a knot of stairs, parallel ramps and stubs, which the deck
// solver cannot make into anything. Each is rebuilt as what a pilot sees: a level span across the road, with a
// straight ramp down where the path goes on far enough, and a plain end where it does not.
import { Grid } from './lib/spatial.ts';
import { WIDTH, type Network, type Piece, type Point } from './network.ts';

/** The deck surface above the road: the slab is 1 m and a street needs 4.5 m of air (m). */
const RISE = 6;
const GRADE = 0.12;
/** How far a path is followed from a crossing to find room for a ramp (m). */
const REACH = 120;
/** A road higher than this above the ground is itself a bridge, and paths pass beneath it (m). */
const ON_GROUND = 0.7;

export interface Span { pts: Point[]; h: number[]; from: number; to: number }
export interface Footbridges { spans: Span[]; hidden: Set<Piece>; crosswalks: number }

/** Ramps the City maps as a switchback, which the straight walk cannot follow: carried on from the plain end. */
const RAMPS: { end: Point; via: Point[]; why: string }[] = [
  { end: [369, 2100], via: [[373, 2101], [376, 2132]], why: 'Macleod Tr footbridge at 31 Ave (381.134): its east ramp turns south between '
    + 'the two roadways; without it the deck stops in the air at the edge of the northbound lanes' },
];

const comeDown = (span: Span, groundAt: (p: Point) => number) => {
  const ramp = RAMPS.find((r) => Math.hypot(span.pts.at(-1)![0] - r.end[0], span.pts.at(-1)![1] - r.end[1]) < 3);
  if (!ramp) return;
  const from = span.pts.at(-1)!, top = span.h.at(-1)!, low = groundAt(ramp.via.at(-1)!);
  const length = (a: Point, b: Point) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  const total = ramp.via.reduce((sum, p, i) => sum + length(i ? ramp.via[i - 1]! : from, p), 0);
  let along = 0, previous = from;
  for (const p of ramp.via) {
    along += length(previous, p);
    previous = p;
    span.pts.push(p);
    span.h.push(top + (low - top) * (along / total));
  }
};

export const footbridges = (
  { x, z, pieces }: Network, h: Float64Array, ground: Float64Array,
  waterLevel: ReadonlyMap<number, number>, beside: ReadonlyMap<number, number>,
): Footbridges => {
  const links = new Map<number, number[]>();
  const link = (a: number, b: number) => { (links.get(a) ?? links.set(a, []).get(a)!).push(b); };
  interface Road { a: number; b: number; half: number }
  const roads = new Grid<Road>(30);
  for (const { ids, cls } of pieces) {
    for (let k = 1; k < ids.length; k++) {
      const a = ids[k - 1]!, b = ids[k]!;
      if (cls === 'path') { link(a, b); link(b, a); } else {
        roads.add({ minX: Math.min(x[a]!, x[b]!), maxX: Math.max(x[a]!, x[b]!), minZ: Math.min(z[a]!, z[b]!), maxZ: Math.max(z[a]!, z[b]!) }, { a, b, half: WIDTH[cls] / 2 });
      }
    }
  }
  /** Roads this stretch of path crosses, with how far along it (0…1) and how much room the road takes. */
  const crossed = (a: number, b: number) => {
    const rx = x[b]! - x[a]!, rz = z[b]! - z[a]!;
    return roads.near({ minX: Math.min(x[a]!, x[b]!), maxX: Math.max(x[a]!, x[b]!), minZ: Math.min(z[a]!, z[b]!), maxZ: Math.max(z[a]!, z[b]!) })
      .flatMap(({ a: c, b: d, half }) => {
        const sx = x[d]! - x[c]!, sz = z[d]! - z[c]!;
        const cross = rx * sz - rz * sx;
        const sin = Math.abs(cross) / (Math.hypot(rx, rz) * Math.hypot(sx, sz) || 1);
        if (sin < 0.5) return [];
        const t = ((x[c]! - x[a]!) * sz - (z[c]! - z[a]!) * sx) / cross;
        const u = ((x[c]! - x[a]!) * rz - (z[c]! - z[a]!) * rx) / cross;
        if (t < 0 || t > 1 || u < 0 || u > 1) return [];
        const height = h[c]! + (h[d]! - h[c]!) * u, air = height - (ground[c]! + (ground[d]! - ground[c]!) * u);
        return [{ t, half: half / sin, height, low: air <= ON_GROUND }];
      });
  };

  // Connected sets of paths. One that carries a bridge's sidewalk or crosses water stays as the solver made it.
  const group = new Map<number, number>();
  const groups: number[][] = [];
  for (const start of [...links.keys()].sort((a, b) => a - b)) {
    if (group.has(start)) continue;
    const members = [start];
    group.set(start, groups.length);
    for (let at = 0; at < members.length; at++) {
      for (const to of links.get(members[at]!)!) if (!group.has(to)) { group.set(to, groups.length); members.push(to); }
    }
    groups.push(members);
  }
  const length = (a: number, b: number) => Math.hypot(x[b]! - x[a]!, z[b]! - z[a]!);
  const cos = (a: number, b: number, c: number) => ((x[b]! - x[a]!) * (x[c]! - x[b]!) + (z[b]! - z[a]!) * (z[c]! - z[b]!))
    / (length(a, b) * length(b, c) || 1);
  /** Carries on from `a` → `b` along the straightest path, never turning back. */
  const walk = (a: number, b: number) => {
    const out: number[] = [];
    let total = 0, previous = a, next = b;
    while (total < REACH) {
      const onward = links.get(next)!.filter((to) => to !== previous && !out.includes(to))
        .sort((p, q) => cos(previous, next, q) - cos(previous, next, p))[0];
      if (onward === undefined || cos(previous, next, onward) < 0.2) break;
      total += length(next, onward);
      out.push(onward);
      previous = next;
      next = onward;
    }
    return out;
  };

  const nearest = (members: readonly number[], [px, pz]: Point) =>
    members.reduce((a, b) => (Math.hypot(x[b]! - px, z[b]! - pz) < Math.hypot(x[a]! - px, z[a]! - pz) ? b : a));

  const spans: Span[] = [];
  const done = new Set<string>();
  const replaced = new Set<number>();
  groups.forEach((members, g) => {
    if (members.some((i) => waterLevel.has(i) || beside.has(i))) return;
    for (const a of members) {
      for (const b of links.get(a)!) {
        if (a > b || done.has(`${a},${b}`) || !crossed(a, b).some((c) => c.low)) continue;
        const chain = [...walk(b, a).reverse(), a, b, ...walk(a, b)];
        const s = [0];
        for (let i = 1; i < chain.length; i++) s.push(s[i - 1]! + length(chain[i - 1]!, chain[i]!));
        const over: { s: number; half: number; height: number }[] = [];
        for (let i = 1; i < chain.length; i++) {
          const p = chain[i - 1]!, q = chain[i]!;
          done.add(p < q ? `${p},${q}` : `${q},${p}`);
          for (const c of crossed(p, q)) if (c.low) over.push({ s: s[i - 1]! + (s[i]! - s[i - 1]!) * c.t, half: c.half, height: c.height });
        }
        const total = s.at(-1)!;
        // The path has to get to the far side of the road, or it is no bridge.
        const whole = over.filter((c) => c.s > c.half - 1 && total - c.s > c.half - 1);
        if (!whole.length) continue;
        const top = Math.max(...whole.map((c) => c.height)) + RISE;
        const first = Math.min(...whole.map((c) => c.s)), last = Math.max(...whole.map((c) => c.s));
        let from = Math.max(0, Math.min(...whole.map((c) => c.s - c.half - 2.5)));
        let to = Math.min(total, Math.max(...whole.map((c) => c.s + c.half + 2.5)));
        const at = (v: number) => {
          let i = 1;
          while (i < chain.length - 1 && s[i]! < v) i++;
          const p = chain[i - 1]!, q = chain[i]!, t = Math.max(0, Math.min(1, (v - s[i - 1]!) / (s[i]! - s[i - 1]! || 1)));
          return { p: [x[p]! + (x[q]! - x[p]!) * t, z[p]! + (z[q]! - z[p]!) * t] as Point, g: ground[p]! + (ground[q]! - ground[p]!) * t };
        };
        const surface = (v: number) => top - GRADE * Math.max(0, from - v, v - to);
        /** Where a ramp going `step` from `v` meets the ground, if the path goes on that far. */
        const foot = (v: number, step: number) => {
          for (let w = v; w >= 0 && w <= total; w += step) if (top - GRADE * Math.abs(w - v) <= at(w).g + 0.2) return w;
          return undefined;
        };
        const start = foot(from, -1) ?? from, end = foot(to, 1) ?? to;
        const stops = [...new Set([start, from, ...s.filter((v) => v > start && v < end), to, end])].sort((p, q) => p - q)
          .filter((v, i, all) => !i || v - all[i - 1]! > 0.05);
        const pts: Point[] = [], heights: number[] = [];
        for (const v of stops) {
          const { p, g: low } = at(v);
          pts.push(p);
          heights.push(Math.max(low, surface(v)));
        }
        const index = (v: number) => stops.findIndex((w) => w >= v - 0.05);
        const span = { pts, h: heights, from: index(first), to: index(last) };
        comeDown(span, (p) => ground[nearest(members, p)]!);
        spans.push(span);
        replaced.add(g);
      }
    }
  });

  const hidden = new Set<Piece>();
  let crosswalks = 0;
  for (const piece of pieces) {
    if (piece.cls !== 'path') continue;
    if (replaced.has(group.get(piece.ids[0]!)!)) { hidden.add(piece); continue; }
    // A crossing from one sidewalk of a bridge to the other is paint on the road, not a second deck.
    const { ids } = piece;
    if (beside.has(ids[0]!) && beside.has(ids.at(-1)!) && ids.some((i, k) => k > 0 && crossed(ids[k - 1]!, i).some((c) => !c.low))) {
      hidden.add(piece);
      crosswalks++;
    }
  }
  return { spans, hidden, crosswalks };
};
