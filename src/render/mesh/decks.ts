import type { Building, RoadClass, RoadLine } from '../../contracts/index.ts';
import { light, ROAD_PALE, type Rgb } from '../look.ts';
import { layerIndex } from './layers.ts';
import { ROAD_COLOR } from './paint.ts';
import { gridHeight } from './terrain.ts';
import type { MeshWriter } from './writer.ts';

const CONCRETE: Rgb = [236, 230, 216];
/** Lifts the surface clear of the painted ground where the deck meets the bank. Wider kinds of road lie a hair higher, so overlaps do not flicker. */
const LIFT: Record<RoadClass, number> = { path: 0.09, lane: 0.1, minor: 0.11, major: 0.12, highway: 0.13 };
const THICK = 1.1;
/** Parapet: height, and how far in from the edge it reaches. */
const RAIL = 1, INSET = 0.35;
/** Decks this close in height are one surface, metres. */
const LEVEL = 0.9;
/** Gaps up to this wide between two decks side by side are closed. */
const GAP = 2.2;
/** Metres between the places where an edge is looked at. */
const STEP = 2;
/** Metres of the ground's painted road under one repeat of the texture, so both have the same grain. It divides the tile, so tiles match. */
const REPEAT = 31.25;
/** The road's paint on the pale road texture. */
const SURFACE = Object.fromEntries((Object.keys(ROAD_COLOR) as RoadClass[]).map((cls) => {
  const hex = Number.parseInt(ROAD_COLOR[cls].slice(1), 16);
  return [cls, [hex >> 16, (hex >> 8) & 255, hex & 255].map((v) => (v * 255) / ROAD_PALE)];
})) as unknown as Record<RoadClass, Rgb>;

type Deck = RoadLine & { deck: number[] };
const isDeck = (r: RoadLine): r is Deck => !!r.deck && r.deck.length >= 2;
/** One end of a deck: its point, the way out of the deck there, and the point before it. */
interface End { road: Deck; x: number; z: number; y: number; ux: number; uz: number; px: number; pz: number }
const endOf = (road: Deck, last: boolean): End => {
  const { pts, deck } = road, n = deck.length, i = last ? n - 1 : 0;
  let j = last ? n - 2 : 1;
  // Points may repeat.
  while (j > 0 && j < n - 1 && Math.hypot(pts[j * 2]! - pts[i * 2]!, pts[j * 2 + 1]! - pts[i * 2 + 1]!) < 1) j += last ? -1 : 1;
  const x = pts[i * 2]! / 10, z = pts[i * 2 + 1]! / 10, px = pts[j * 2]! / 10, pz = pts[j * 2 + 1]! / 10, l = Math.hypot(x - px, z - pz) || 1;
  return { road, x, z, y: deck[i]! / 10, ux: (x - px) / l, uz: (z - pz) / l, px, pz };
};
/** The deck end that carries on straightest from this one. */
const follow = (end: End, decks: readonly Deck[]): End | null => {
  let best: End | null = null, most = 0.5;
  for (const road of decks) if (road !== end.road && (road.cls === 'path') === (end.road.cls === 'path')) for (const last of [false, true]) {
    const k = last ? road.pts.length - 2 : 0;
    // Pieces can be as short as this gap, so the one that really touches wins.
    const off = Math.hypot(road.pts[k]! / 10 - end.x, road.pts[k + 1]! / 10 - end.z);
    if (off > 0.25) continue;
    const other = endOf(road, last), on = -(other.ux * end.ux + other.uz * end.uz) - 2 * off;
    if (on > most && Math.abs(other.y - end.y) < 0.4) { best = other; most = on; }
  }
  return best;
};
/** The same, but only when both ends pick each other, so both draw the same corner. */
const partner = (end: End, decks: readonly Deck[]): End | null => {
  const other = follow(end, decks);
  return other && follow(other, decks)?.road === end.road ? other : null;
};

/** What lies beside a spot on a deck's edge. */
interface Beside {
  /** 0…1 m parapet. */
  rail: number;
  /** Metres to add outwards, up to the middle of the gap to the next deck, and its height there. */
  fill: number;
  high: number;
  /** Another deck covers the spot, or closes up to it. */
  joined: boolean;
}
/**
 * Bridge: road surface, solid sides with a low parapet and an underside. `others` are all roads near it: decks at the
 * same height become one bridge with it, with parapets only on the outside.
 */
export const addDeck = (out: MeshWriter, road: RoadLine, grid: Float32Array, others: readonly RoadLine[] = []): void => {
  if (!isDeck(road)) return;
  const { deck, pts } = road, n = deck.length, half = road.width / 2, lift = LIFT[road.cls];
  const px: number[] = [], pz: number[] = [], nx: number[] = [], nz: number[] = [];
  for (let i = 0; i < n; i++) { px.push(pts[i * 2]! / 10); pz.push(pts[i * 2 + 1]! / 10); }
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let i = 0; i < n; i++) { x0 = Math.min(x0, px[i]!); x1 = Math.max(x1, px[i]!); z0 = Math.min(z0, pz[i]!); z1 = Math.max(z1, pz[i]!); }
  const around = others.filter((o) => {
    if (o === road) return false;
    const reach = half + o.width / 2 + GAP + 1;
    let a = Infinity, b = -Infinity, c = Infinity, d = -Infinity;
    for (let i = 0; i < o.pts.length; i += 2) { a = Math.min(a, o.pts[i]!); b = Math.max(b, o.pts[i]!); c = Math.min(c, o.pts[i + 1]!); d = Math.max(d, o.pts[i + 1]!); }
    return a / 10 < x1 + reach && b / 10 > x0 - reach && c / 10 < z1 + reach && d / 10 > z0 - reach;
  });
  const decks = around.filter(isDeck);
  const start = partner(endOf(road, false), [road, ...decks]), finish = partner(endOf(road, true), [road, ...decks]);

  /** The next pieces of this same deck, which are ahead of it and not beside it. */
  const same = new Set<RoadLine>([road]);
  for (let from of [start, finish]) for (let gone = 0; from && gone < 8 && !same.has(from.road);) {
    same.add(from.road);
    const { deck: d, pts: q } = from.road, last = Math.abs(q[0]! / 10 - from.x) + Math.abs(q[1]! / 10 - from.z) < 0.01;
    for (let i = 1; i < d.length; i++) gone += Math.hypot(q[i * 2]! - q[i * 2 - 2]!, q[i * 2 + 1]! - q[i * 2 - 1]!) / 10;
    from = partner(endOf(from.road, last), [road, ...decks]);
  }

  // Edge normals with mitred corners. A piece that goes on in another shares its corner with that one.
  const way = (ax: number, az: number, bx: number, bz: number) => { const l = Math.hypot(bx - ax, bz - az); return l < 0.05 ? null : [-(bz - az) / l, (bx - ax) / l] as const; };
  for (let i = 0; i < n; i++) {
    const before = i > 0 ? way(px[i - 1]!, pz[i - 1]!, px[i]!, pz[i]!) : start && way(start.px, start.pz, px[0]!, pz[0]!);
    const after = i + 1 < n ? way(px[i]!, pz[i]!, px[i + 1]!, pz[i + 1]!) : finish && way(px[i]!, pz[i]!, finish.px, finish.pz);
    const a = before ?? after ?? [1, 0], b = after ?? a, sx = a[0] + b[0], sz = a[1] + b[1], k = 2 / Math.max(1, sx * sx + sz * sz);
    const next = i === 0 ? start : i === n - 1 ? finish : null;
    const wide = next ? (half + next.road.width / 2) / 2 : half;
    nx.push(sx * k * wide); nz.push(sz * k * wide);
  }
  const y = deck.map((d) => d / 10 + lift);
  const mix = (v: readonly number[], i: number, t: number) => v[i]! + (v[i + 1]! - v[i]!) * t;

  // A slip road that lies in a main road's deck has its grey, or the two show as patches.
  const main = road.cls === 'path' ? undefined : decks.find((o) => (o.cls === 'major' || o.cls === 'highway') && px.some((x, i) => {
    for (let k = 0; k + 1 < o.deck.length; k++) {
      const ax = o.pts[k * 2]! / 10, az = o.pts[k * 2 + 1]! / 10, dx = o.pts[k * 2 + 2]! / 10 - ax, dz = o.pts[k * 2 + 3]! / 10 - az;
      const t = Math.min(1, Math.max(0, ((x - ax) * dx + (pz[i]! - az) * dz) / (dx * dx + dz * dz || 1)));
      const high = (o.deck[k]! + (o.deck[k + 1]! - o.deck[k]!) * t) / 10;
      if (Math.hypot(ax + dx * t - x, az + dz * t - pz[i]!) < half + o.width / 2 - 0.5 && Math.abs(high - deck[i]! / 10) < LEVEL) return true;
    }
    return false;
  }));
  const { asphalt, plain } = layerIndex, surface = SURFACE[main?.cls ?? road.cls];
  type P = readonly [number, number, number];
  /** Bottom left, bottom right, top right, top left, seen from the front. */
  const face = (a: P, b: P, c: P, d: P, tint: Rgb, layer: number, lit: number, u0 = 0, u1 = 0) => {
    const flat = layer === asphalt, v = ([x, h, z]: P, u: number, w: number) => (flat ? out.vert(x, h, z, x / REPEAT, z / REPEAT, tint, lit, layer) : out.vert(x, h, z, u / 8, w, tint, lit, layer));
    out.quad(v(a, u0, 0), v(b, u1, 0), v(c, u1, 0.14), v(d, u0, 0.14));
  };
  const top = light(0, 1, 0);

  /** Looks at one spot of the edge; (wx, wz) is the way outwards. */
  const look = ([x, h, z]: P, wx: number, wz: number): Beside => {
    const ground = gridHeight(grid, x, z);
    let gap = Infinity, high = h, joined = false, under = false;
    for (const o of around) {
      if (same.has(o)) continue;
      for (let i = 0; i + 3 < o.pts.length; i += 2) {
        const ax = o.pts[i]! / 10, az = o.pts[i + 1]! / 10, dx = o.pts[i + 2]! / 10 - ax, dz = o.pts[i + 3]! / 10 - az;
        const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
        const qx = ax + dx * t - x, qz = az + dz * t - z, far = Math.hypot(qx, qz), beyond = far - o.width / 2;
        if (beyond > (o.deck ? GAP : -0.4)) continue;
        // Not under this spot, so it only counts when it lies to that side.
        if (beyond > -0.4 && qx * wx + qz * wz < far * 0.5) continue;
        const at = o.deck ? (o.deck[i / 2]! + (o.deck[i / 2 + 1]! - o.deck[i / 2]!) * t) / 10 + LIFT[o.cls] : ground;
        // A parapet here would come through the deck above.
        if (beyond <= 0 && at - h > LEVEL && at - h < RAIL + THICK) under = true;
        if (Math.abs(at - h) > LEVEL) continue;
        joined = true;
        if (o.deck && beyond < gap) { gap = beyond; high = at; }
      }
    }
    if (joined) return { rail: 0, fill: gap < Infinity ? Math.max(0, gap) / 2 + (gap > 0 ? 0.05 : 0) : 0, high: gap > 0 ? (h + high) / 2 : high, joined };
    if (under) return { rail: 0, fill: 0, high: h, joined };
    // It comes up out of the ground instead of starting with a step.
    return { rail: RAIL * Math.min(1, Math.max(0, (h - ground - 0.3) / 0.7)), fill: 0, high: h, joined };
  };
  /** Is there road surface at this spot at the same height, on a bridge or on the ground, or the closed gap between two? */
  const covered = ([x, h, z]: P) => {
    const near: { x: number; z: number }[] = [];
    for (const o of around) {
      if (o.cls === 'path') continue;
      for (let i = 0; i + 3 < o.pts.length; i += 2) {
        const ax = o.pts[i]! / 10, az = o.pts[i + 1]! / 10, dx = o.pts[i + 2]! / 10 - ax, dz = o.pts[i + 3]! / 10 - az;
        const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
        const ox = ax + dx * t - x, oz = az + dz * t - z, beyond = Math.hypot(ox, oz) - o.width / 2;
        if (beyond > GAP) continue;
        const over = (o.deck ? (o.deck[i / 2]! + (o.deck[i / 2 + 1]! - o.deck[i / 2]!) * t) / 10 + LIFT[o.cls] : gridHeight(grid, x, z)) - h;
        if (over <= -0.4 || over >= LEVEL) continue;
        if (beyond <= 0) return true;
        near.push({ x: ox, z: oz });
      }
    }
    return near.some((p) => near.some((q) => p.x * q.x + p.z * q.z < 0));
  };

  for (let i = 0; i + 1 < n; i++) {
    const l = Math.hypot(px[i + 1]! - px[i]!, pz[i + 1]! - pz[i]!);
    if (l < 0.05) continue;
    const steps = Math.max(1, Math.ceil(l / STEP));
    const rx = -(pz[i + 1]! - pz[i]!) / l, rz = (px[i + 1]! - px[i]!) / l;
    /** `side` −1…1 across the deck, `add` metres further out, at height `up` over the surface. */
    const spot = (k: number, side: number, up: number, add = 0): P => {
      const t = k / steps;
      return [mix(px, i, t) + mix(nx, i, t) * side + rx * add, mix(y, i, t) + up, mix(pz, i, t) + mix(nz, i, t) * side + rz * add];
    };
    /** Calls `draw` for the longest runs of steps that look the same. */
    const runs = (same: (a: number, b: number) => boolean, draw: (from: number, to: number) => void) => {
      for (let k = 0; k < steps;) {
        let end = k + 1;
        while (end < steps && same(k, end)) end++;
        draw(k, end);
        k = end;
      }
    };
    if (road.cls !== 'path') face(spot(0, -1, 0), spot(0, 1, 0), spot(steps, 1, 0), spot(steps, -1, 0), surface, asphalt, top);
    // Where a path runs onto a road there is only road, so it is drawn in three strips that end there.
    else for (const from of [-1, -1 / 3, 1 / 3]) {
      const to = from + 2 / 3, hidden = Array.from({ length: steps }, (_, k) => covered(spot(k + 0.5, from + 1 / 3, 0)));
      runs((a, b) => hidden[a] === hidden[b], (a, b) => { if (!hidden[a]) face(spot(a, from, 0), spot(a, to, 0), spot(b, to, 0), spot(b, from, 0), surface, asphalt, top); });
    }
    face(spot(0, 1, -THICK), spot(0, -1, -THICK), spot(steps, -1, -THICK), spot(steps, 1, -THICK), CONCRETE, plain, 0.4, 0, l);
    for (const side of [1, -1]) {
      const outer = light(rx * side, 0, rz * side), inward = light(-rx * side, 0, -rz * side);
      const seen = Array.from({ length: steps + 1 }, (_, k) => look(spot(k, side, 0), rx * side, rz * side));
      /** The right side runs forwards, the left one backwards, so both are seen from their front. */
      const wall = (from: number, to: number, a: P, b: P, c: P, d: P, lit: number, tint = CONCRETE, layer: number = plain) => (side < 0 ? face(a, b, c, d, tint, layer, lit, (from / steps) * l, (to / steps) * l) : face(b, a, d, c, tint, layer, lit, (to / steps) * l, (from / steps) * l));
      const kind = (k: number) => { const a = seen[k]!, b = seen[k + 1]!; return !a.joined && !b.joined && a.rail === b.rail ? a.rail : a.joined && b.joined && !a.fill && !b.fill && Math.min(a.high - spot(k, side, 0)[1], b.high - spot(k + 1, side, 0)[1]) > -0.12 ? -1 : -2 - k; };
      runs((a, b) => kind(a) === kind(b), (from, to) => {
        const a = seen[from]!, b = seen[to]!;
        if (kind(from) === -1) return;
        if (a.fill || b.fill) {
          const near = [spot(from, side, 0), spot(to, side, 0)] as const;
          const far = [a, b].map((s, k) => { const p = spot(k ? to : from, side, 0, side * s.fill); return [p[0], s.fill ? s.high : p[1], p[2]] as P; }) as [P, P];
          const down = ([x, h, z]: P): P => [x, h - THICK, z];
          wall(from, to, far[1], far[0], near[0], near[1], top);
          wall(from, to, down(far[0]), down(far[1]), down(near[1]), down(near[0]), 0.4);
        }
        if (a.joined && b.joined) {
          // The step down to a lower deck beside it is a slope of road, not a dark line across it.
          if (a.fill || b.fill || Math.min(a.high - spot(from, side, 0)[1], b.high - spot(to, side, 0)[1]) > -0.12) return;
          wall(from, to, spot(to, side, -LEVEL), spot(from, side, -LEVEL), spot(from, side, 0), spot(to, side, 0), top, surface, asphalt);
          return;
        }
        wall(from, to, spot(to, side, -THICK), spot(from, side, -THICK), spot(from, side, a.rail), spot(to, side, b.rail), outer);
        if (a.rail + b.rail < 0.05) return;
        const inset = -side * INSET;
        wall(from, to, spot(from, side, a.rail, inset), spot(to, side, b.rail, inset), spot(to, side, b.rail), spot(from, side, a.rail), top);
        wall(from, to, spot(from, side, 0, inset), spot(to, side, 0, inset), spot(to, side, b.rail, inset), spot(from, side, a.rail, inset), inward);
      });
    }
    // Ends that nothing carries on are closed. Where one stops on another road it is a low step in the road's own colour.
    const onRoad = (k: number) => [-0.6, 0, 0.6].some((side) => { const p = spot(k, side, 0); return road.cls !== 'path' && covered([p[0], p[1] - LEVEL / 2, p[2]]); });
    const cap = (k: number, a: P, b: P, c: P, d: P, lit: number) => (onRoad(k) ? face(a, b, c, d, surface, asphalt, top) : face(a, b, c, d, CONCRETE, plain, lit, 0, road.width));
    if (i === 0 && !start) cap(0, spot(0, -1, -THICK), spot(0, 1, -THICK), spot(0, 1, 0), spot(0, -1, 0), light(-rz, 0, rx));
    if (i + 2 === n && !finish) cap(steps, spot(steps, 1, -THICK), spot(steps, -1, -THICK), spot(steps, -1, 0), spot(steps, 1, 0), light(rz, 0, -rx));
  }
};

/** The upright sides of bridge piers; their tops are inside the deck. */
export const addPiersMesh = (out: MeshWriter, piers: readonly Building[]): void => {
  for (const { base, parts } of piers) for (const { ring, top } of parts) for (let i = 0; i < ring.length; i += 2) {
    const j = (i + 2) % ring.length;
    const ax = ring[i]! / 10, az = ring[i + 1]! / 10, bx = ring[j]! / 10, bz = ring[j + 1]! / 10;
    const w = Math.hypot(bx - ax, bz - az), low = base / 10, high = top / 10;
    const lit = light((bz - az) / w, 0, (ax - bx) / w);
    const v = (x: number, y: number, z: number, u: number, shade: number) => out.vert(x, y, z, u, y / 8, CONCRETE, lit * shade, layerIndex.plain);
    out.quad(v(bx, low, bz, 0, 0.7), v(ax, low, az, w / 8, 0.7), v(ax, high, az, w / 8, 0.85), v(bx, high, bz, 0, 0.85));
  }
};
