import { ringArea2, type Building } from '../../contracts/index.ts';
import { hash2, type Rgb } from '../look.ts';
import { addParts, STYLES, type Style } from './buildings.ts';
import { layerIndex } from './layers.ts';
import { offsetRing } from './rings.ts';
import { drum, faceTo, type P } from './shapes.ts';
import type { MeshWriter } from './writer.ts';

/**
 * The second set of hand-made buildings, found by their number in the City's data. World metres; heights are above
 * the building's base. Roof slopes are the City's own roof faces, which the solids only have as level tops.
 */
export interface Spot { ox: number; oz: number; dx: number; dz: number }
type Part = Building['parts'][number];
type Draw = (out: MeshWriter, b: Building, at: Spot, grid?: Float32Array) => void;

const { paint, seam, fineGlass, plain } = layerIndex;
const RED_ROOF: Rgb = [170, 82, 74], STONE: Rgb = [222, 194, 152], WOOD: Rgb = [186, 126, 78], DARK_GLASS: Rgb = [58, 78, 92], CLOCK: Rgb = [250, 246, 232];

/** Height of a part above the base, and the middle of its outline in the world. */
const high = (b: Building, p: Part) => (p.top - b.base) / 10;
const middle = (p: Part, { ox, oz }: Spot): [number, number] => {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let i = 0; i < p.ring.length; i += 2) { x0 = Math.min(x0, p.ring[i]!); x1 = Math.max(x1, p.ring[i]!); z0 = Math.min(z0, p.ring[i + 1]!); z1 = Math.max(z1, p.ring[i + 1]!); }
  return [ox + (x0 + x1) / 20, oz + (z0 + z1) / 20];
};
type Flat = readonly [number, number];
/** A part from world points, wound the way the data winds its outlines. */
const partOf = (b: Building, { ox, oz }: Spot, pts: readonly (readonly [number, number])[], top: number): Part => {
  const ring = pts.flatMap(([x, z]) => [(x - ox) * 10, (z - oz) * 10]);
  const same = Math.sign(ringArea2(ring)) === Math.sign(ringArea2(b.parts[0]!.ring));
  return { ring: same ? ring : pts.toReversed().flatMap(([x, z]) => [(x - ox) * 10, (z - oz) * 10]), top: b.base + top * 10 };
};

/** Drawn and solid roofs may lie this far apart, measured straight from one to the other (m). */
export const DRIFT = 3.3;
export interface Slope {
  /** Middles of the parts it covers: x, z, x, z. */
  box: readonly [number, number, number, number];
  /** Tops of the parts it covers. */
  tops: readonly [number, number];
  /** Three points of the roof: x, z, height. */
  plane: readonly [P, P, P];
  /** Smooths over level steps instead of following one roof face. */
  steps?: true;
}
/** A roof plane over world x, z, with how steep it is as a cosine. */
export const planeOf = ({ plane: [p, q, r] }: Slope) => {
  const d = (q[0] - p[0]) * (r[1] - p[1]) - (r[0] - p[0]) * (q[1] - p[1]);
  const gx = ((q[2] - p[2]) * (r[1] - p[1]) - (r[2] - p[2]) * (q[1] - p[1])) / d;
  const gz = ((q[0] - p[0]) * (r[2] - p[2]) - (r[0] - p[0]) * (q[2] - p[2])) / d;
  return { gx, gz, over: (x: number, z: number) => p[2] + gx * (x - p[0]) + gz * (z - p[1]), cos: 1 / Math.hypot(gx, 1, gz) };
};
/** Sloped roofs, but only where the solids are close enough: a part too big for its slope stays level until the data cuts it finer. */
const slopes = (b: Building, at: Spot, list: readonly Slope[]) => {
  const planes = list.map((s) => ({ ...s, ...planeOf(s) }));
  return (part: Part) => {
    const top = high(b, part), [x, z] = middle(part, at);
    for (const { box, tops, steps, over, cos } of planes) {
      if (x < box[0] || z < box[1] || x > box[2] || z > box[3] || top < tops[0] || top > tops[1]) continue;
      let most = -Infinity, least = Infinity;
      for (let i = 0; i < part.ring.length; i += 2) {
        const h = over(at.ox + part.ring[i]! / 10, at.oz + part.ring[i + 1]! / 10);
        most = Math.max(most, h); least = Math.min(least, h);
      }
      if ((!steps && Math.abs(most - top) * cos > 1.5) || Math.max(most - top, top - least) * cos > DRIFT) continue;
      return { over: (dx: number, dz: number) => b.base / 10 + over(dx - at.dx + at.ox, dz - at.dz + at.oz), cap: steps ? Infinity : part.top / 10 };
    }
    return undefined;
  };
};
/** Turns world x, height and z into the mesh's metres. */
const placer = (b: Building, at: Spot) => (x: number, h: number, z: number): P => [x - at.ox + at.dx, b.base / 10 + h, z - at.oz + at.dz];

// ---------- Central Library ----------

/** An arched opening's height where the outer wall runs at z: `from` and `to` are its feet, `peak` its highest point. */
const arch = (z: number, from: number, peak: number, to: number, height: number): number => {
  const t = z < peak ? (z - from) / (peak - from) : (to - z) / (to - peak);
  return t <= 0 ? 0 : height * Math.sin(Math.min(1, t) * (Math.PI / 2));
};
/** The outer wall north from the south-west corner, x and z, and how far along it a place is. */
const WEST: readonly Flat[] = [[638.2, -12.1], [635.5, -14.8], [629.9, -25.4], [625, -35.5], [622.2, -42.5], [620, -50.3], [617.9, -58.9], [616.3, -66.6]];
const westOf = (z: number): number => {
  let run = 0;
  for (let i = 0; i + 1 < WEST.length; i++) {
    const [ax, az] = WEST[i]!, [bx, bz] = WEST[i + 1]!, l = Math.hypot(bx - ax, bz - az);
    if (z >= bz || i + 2 === WEST.length) return run + (l * (z - az)) / (bz - az);
    run += l;
  }
  return run;
};
/** Point on that wall, `s` metres from the corner and a little in front of it. */
const westAt = (s: number, out: number): Flat => {
  let i = 0, l = 0;
  for (; i + 1 < WEST.length; i++) {
    l = Math.hypot(WEST[i + 1]![0] - WEST[i]![0], WEST[i + 1]![1] - WEST[i]![1]);
    if (s <= l || i + 2 === WEST.length) break;
    s -= l;
  }
  const [ax, az] = WEST[i]!, ux = (WEST[i + 1]![0] - ax) / l, uz = (WEST[i + 1]![1] - az) / l;
  return [ax + ux * s + uz * out, az + uz * s - ux * out];
};
const PANES: readonly Rgb[] = [[134, 156, 172], [104, 132, 152], [158, 178, 186], [76, 94, 108]], PANEL: Rgb = [251, 252, 246];
/** The dense glass by the south-west corner, panel by panel over the hexagons of the wall's texture, so it thins out raggedly. */
const cornerGlass = (out: MeshWriter, put: (x: number, h: number, z: number) => P, lift: (z: number) => number): void => {
  const W = 32 / 7, H = 4, side = (H * H - (W * W) / 4) / (2 * H), tip = ((W * W) / 4 + H * H) / (2 * H);
  const corners: Flat[] = [[W / 2, side], [0, tip], [-W / 2, side], [-W / 2, -side], [0, -tip], [W / 2, -side]];
  for (let j = 0; j < 7; j++) for (let i = 0; i < 7; i++) {
    const s = (i + (j % 2 ? 1 : 0.5)) * W, h = (j + 0.5) * H, share = 1.15 - s / 24 + 0.25 * (hash2(i + 71, j) - 0.5);
    if (s < W / 2 + 0.2 || h + tip > 29.2 || hash2(i, j + 40) > share * 1.4) continue;
    if (Math.max(lift(westAt(s - W / 2, 0)[1]), lift(westAt(s + W / 2, 0)[1])) > h - tip) continue;
    const turn = hash2(i + 9, j + 9) < 0.5 ? 0 : 1;
    for (let k = 0; k < 3; k++) {
      const r = hash2(i * 3 + k, j + 90), glass = r < share, tint = glass ? PANES[Math.floor(hash2(i * 3 + k, j + 130) * PANES.length)]! : PANEL;
      const quad: Flat[] = [[0, 0], ...[0, 1, 2].map((n) => corners[(turn + 2 * k + n) % 6]!)];
      const fill = glass ? 0.93 : 1, mx = quad.reduce((a, q) => a + q[0], 0) / 4, my = quad.reduce((a, q) => a + q[1], 0) / 4;
      // Pulled in a little, so the white wall shows between panes as a joint.
      const pts = quad.map(([x, y]): P => { const [px, pz] = westAt(s + mx + (x - mx) * fill, 0.45); return put(px, h + my + (y - my) * fill, pz); });
      faceTo(out, tint, paint, pts, [-1, 0, 0]);
    }
  }
};
/** White hexagons with scattered panes; the wall lifts off the ground along the west and at the north prow, over wood. */
const library: Draw = (out, b, at, grid) => {
  const worldX = (x: number) => x - at.dx + at.ox, worldZ = (z: number) => z - at.dz + at.oz;
  const base = b.base / 10, prow = -153;
  const lift = (x: number, z: number): number => {
    const wx = worldX(x), wz = worldZ(z);
    if (wz < -118) return 9.5 * Math.min(1, Math.max(0, (-118 - wz) / 26)) ** 0.8;
    return wx < 640 ? arch(wz, -112, -42, -16, 8) : 0;
  };
  // Long walls are cut short so the arches come out round.
  const cutUp = (ring: readonly number[]): number[] => ring.flatMap((v, i) => {
    if (i % 2) return [];
    const z = ring[i + 1]!, j = (i + 2) % ring.length, ex = ring[j]! - v, ez = ring[j + 1]! - z;
    const n = Math.max(1, Math.ceil(Math.hypot(ex, ez) / 60));
    return Array.from({ length: n }, (_, k) => [v + (ex * k) / n, z + (ez * k) / n]).flat();
  });
  const big = (p: Part) => p.ring.length > 40;
  addParts(out, { ...b, parts: b.parts.map((p) => (big(p) || middle(p, at)[1] < -130 ? { ...p, ring: cutUp(p.ring) } : p)) }, at.dx, at.dz, STYLES.hexPanels, grid, {
    skin: (x, z) => {
      const wx = worldX(x), wz = worldZ(z);
      return wz < prow + 22 || (wz > -13 && wx > 660) ? 'hexGlass' : 'hexWhite';
    },
    lift,
    // White stays white in the shade.
    shine: (lit) => 0.5 * lit + 0.5,
    along: (x, z) => (worldX(x) < 640 && worldZ(z) > -60 && worldZ(z) < -11.5 ? -westOf(worldZ(z)) : undefined),
    under: (ax, ay, az, bx, by, bz) => {
      // Wood runs inwards and down to a wall of dark glass; at the prow that wall is concrete with the railway's portal.
      const l = Math.hypot(bx - ax, bz - az) || 1, nx = (bz - az) / l, nz = -(bx - ax) / l;
      const inset = (y: number) => Math.min(2.6, (y - base) * 0.6), drop = (y: number) => Math.max(base - 0.5, y - Math.min(1.1, (y - base) * 0.25));
      const p: P = [ax - nx * inset(ay), drop(ay), az - nz * inset(ay)], q: P = [bx - nx * inset(by), drop(by), bz - nz * inset(by)];
      faceTo(out, WOOD, seam, [[ax, ay, az], [bx, by, bz], q, p], [nx * 0.3, -1, nz * 0.3]);
      const wz = worldZ((az + bz) / 2), wx = worldX((ax + bx) / 2);
      const railway = wz < -126, low = base - 0.8;
      const portal = railway && wx < 635.5 && wz < -134 && wz > -147;
      const wall = (from: number, to: number, tint: Rgb, layer: number) => {
        const y = (v: P, k: number) => Math.min(v[1], base + k);
        faceTo(out, tint, layer, [[p[0], y(p, from), p[2]], [q[0], y(q, from), q[2]], [q[0], y(q, to), q[2]], [p[0], y(p, to), p[2]]], [nx, 0, nz]);
      };
      if (!railway) { wall(low - base, 20, [82, 92, 98], fineGlass); return; }
      wall(low - base, 5.4, portal ? [34, 36, 40] : [206, 204, 200], portal ? paint : plain);
      wall(5.4, 20, portal ? [206, 204, 200] : [86, 104, 114], portal ? plain : fineGlass);
    },
  });
  cornerGlass(out, placer(b, at), (z) => arch(z, -112, -42, -16, 8));
};

// ---------- City Hall ----------

/** Stepped floors of mirrored glass with pale blue rails, over a concrete podium. */
const municipal: Draw = (out, b, at, grid) => {
  const glass = (p: Part) => high(b, p) > 23 || (high(b, p) > 17 && middle(p, at)[0] < 475);
  addParts(out, b, at.dx, at.dz, STYLES.podium, grid, { styleOf: (p) => (glass(p) ? STYLES.mirror : STYLES.podium), shine: (lit) => 0.8 * lit + 0.2 });
  for (const p of b.parts) {
    if (!glass(p) || Math.abs(ringArea2(p.ring)) / 200 < 200) continue;
    const ring = offsetRing(p.ring.map((v, i) => v / 10 + (i % 2 ? at.dz : at.dx)), 0.6), y = p.top / 10;
    for (let i = 0; i < ring.length; i += 2) {
      const j = (i + 2) % ring.length, ax = ring[i]!, az = ring[i + 1]!, bx = ring[j]!, bz = ring[j + 1]!;
      if (Math.hypot(bx - ax, bz - az) < 2) continue;
      faceTo(out, [150, 184, 216], paint, [[ax, y - 0.5, az], [bx, y - 0.5, bz], [bx, y + 0.45, bz], [ax, y + 0.45, az]], [bz - az, 0, ax - bx]);
    }
  }
};
const podium: Draw = (out, b, at, grid) => addParts(out, b, at.dx, at.dz, STYLES.podium, grid);

/** Sandstone walls under a steep red roof with gables, a small dome, and the clock tower with its red spire. */
const oldHall: Draw = (out, b, at, grid) => {
  const put = placer(b, at);
  const EAVE = 13.8, DECK = 17.7;
  const walls: Flat[] = [[461, -160.6], [499.3, -158.6], [498.1, -131.4], [459.7, -132.2]];
  const deck: Flat[] = [[464.6, -157], [496, -155.5], [495.2, -134.3], [463.5, -135.6]];
  const tower: Flat[] = [[456.3, -150], [463, -149.7], [462.8, -143.1], [455.9, -143.5]];
  const low = b.parts.filter((p) => high(b, p) < 8.5);
  addParts(out, { ...b, parts: [...low, partOf(b, at, walls, EAVE), partOf(b, at, tower, 24.1)] }, at.dx, at.dz, STYLES.oldStone, grid);
  const mid: Flat = [479.5, -145.7];
  const four = [0, 1, 2, 3] as const;
  const mix = (p: Flat, q: Flat, t: number): Flat => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
  for (const i of four) {
    const j = (i + 1) % 4, a = walls[i]!, c = walls[j]!, d = deck[j]!, e = deck[i]!;
    const nx = (a[0] + c[0]) / 2 - mid[0], nz = (a[1] + c[1]) / 2 - mid[1], l = Math.hypot(nx, nz);
    const on = (p: Flat, h: number, grow = 0) => put(p[0] + (nx / l) * grow, h, p[1] + (nz / l) * grow);
    faceTo(out, RED_ROOF, seam, [on(a, EAVE, 0.4), on(c, EAVE, 0.4), on(d, DECK), on(e, DECK)], [nx / l, 1, nz / l]);
    // Gables: tall ones near the corners and in the middle, small dormers between.
    const long = i % 2 === 0;
    const gables = long ? [[0.1, 5, 19.6], [0.3, 2.4, 16.6], [0.47, 5.4, 19], [0.65, 2.4, 16.6], [0.83, 5, 19.6]] : i === 1 ? [[0.12, 4.6, 19], [0.32, 2.4, 16.6], [0.5, 5, 18.8], [0.7, 2.4, 16.6], [0.88, 4.6, 19]] : [[0.12, 4.6, 19.6], [0.3, 2.2, 16.6], [0.7, 2.2, 16.6], [0.88, 4.6, 19.6]];
    const length = Math.hypot(c[0] - a[0], c[1] - a[1]), ux = (c[0] - a[0]) / length, uz = (c[1] - a[1]) / length;
    for (const [t, w, peak] of gables as [number, number, number][]) {
      const m = mix(a, c, t), depth = w > 3 ? 4.6 : 3;
      const corner = (side: number, h: number, back: number, grow = 1) => put(m[0] + (ux * side * w * grow) / 2 - (nx / l) * back, h, m[1] + (uz * side * w * grow) / 2 - (nz / l) * back);
      const top = corner(0, peak, 0.1), end = corner(0, peak, depth);
      faceTo(out, STONE, paint, [corner(-1, EAVE, -0.1), corner(1, EAVE, -0.1), top], [nx, 0, nz]);
      if (w > 3) faceTo(out, DARK_GLASS, paint, [corner(-0.2, EAVE + 0.3, -0.25), corner(0.2, EAVE + 0.3, -0.25), corner(0.2, EAVE + 2.3, -0.25), corner(-0.2, EAVE + 2.3, -0.25)], [nx, 0, nz]);
      for (const s of [1, -1]) faceTo(out, RED_ROOF, seam, [corner(s, EAVE - 0.1, -0.35, 1.12), corner(s, EAVE - 0.1, depth, 1.12), end, corner(0, peak + 0.1, -0.35)], [ux * s, 1, uz * s]);
      faceTo(out, RED_ROOF, seam, [corner(-1, EAVE, depth, 1.12), corner(1, EAVE, depth, 1.12), end], [-nx, 0, -nz]);
    }
  }
  faceTo(out, [168, 174, 170], layerIndex.roof, deck.map(([x, z]) => put(x, DECK, z)), [0, 1, 0]);
  // The small dome in the middle.
  const [cx, , cz] = put(476.4, 0, -145.9), y = b.base / 10;
  const band = (y0: number, r0: number, y1: number, r1: number, tint: Rgb) => drum(out, cx, cz, y + y0, r0, y + y1, r1, 8, tint, paint);
  band(DECK, 2.9, 20.3, 2.9, STONE);
  band(20.3, 3.1, 22, 2.6, [130, 146, 154]);
  band(22, 2.6, 23.3, 1.2, [130, 146, 154]);
  band(23.3, 1.2, 25, 0, RED_ROOF);
  // Clock tower: a pale cornice, four clocks, a turret at each corner and the spire.
  const centre: Flat = [459.5, -146.6];
  for (const i of four) {
    const a = tower[i]!, c = tower[(i + 1) % 4]!, m = mix(a, c, 0.5);
    const nx = m[0] - centre[0], nz = m[1] - centre[1], l = Math.hypot(nx, nz), ux = (c[0] - a[0]) / Math.hypot(c[0] - a[0], c[1] - a[1]), uz = (c[1] - a[1]) / Math.hypot(c[0] - a[0], c[1] - a[1]);
    const on = (side: number, h: number, grow: number) => put(m[0] + ux * side + (nx / l) * grow, h, m[1] + uz * side + (nz / l) * grow);
    const ahead: P = [nx, 0, nz], disc = (r: number, grow: number) => Array.from({ length: 12 }, (_, k) => on(Math.cos((k / 6) * Math.PI) * r, 20.6 + Math.sin((k / 6) * Math.PI) * r, grow));
    faceTo(out, [240, 220, 184], paint, [on(-3.7, 23.3, 0.55), on(3.7, 23.3, 0.55), on(3.7, 24.4, 0.55), on(-3.7, 24.4, 0.55)], ahead);
    faceTo(out, STONE, paint, [on(-2.6, 17.4, 0.5), on(2.6, 17.4, 0.5), on(2.6, 23.4, 0.5), on(-2.6, 23.4, 0.5)], ahead);
    faceTo(out, [70, 60, 52], paint, disc(2, 0.6), ahead);
    faceTo(out, CLOCK, paint, disc(1.65, 0.7), ahead);
    faceTo(out, [30, 30, 34], paint, [on(-0.16, 20.4, 0.8), on(0.16, 20.4, 0.8), on(0.16, 21.9, 0.8), on(-0.16, 21.9, 0.8)], ahead);
    faceTo(out, [30, 30, 34], paint, [on(0, 20.4, 0.8), on(1, 20.9, 0.8), on(0.9, 21.2, 0.8), on(0, 20.7, 0.8)], ahead);
    faceTo(out, RED_ROOF, seam, [on(-3.2, 24.1, 0), on(3.2, 24.1, 0), put(centre[0], 32.2, centre[1])], [nx, 1, nz]);
    const [tx, , tz] = put(a[0], 0, a[1]);
    drum(out, tx, tz, y + 21.5, 0.9, y + 25, 0.9, 6, STONE, paint);
    drum(out, tx, tz, y + 25, 1, y + 27.4, 0, 6, RED_ROOF, seam);
  }
  faceTo(out, STONE, paint, tower.map(([x, z]) => put(x, 24.1, z)), [0, 1, 0]);
};

// ---------- Studio Bell ----------

const SLOT: Style = { ...STYLES.fineGlass, tints: [[112, 122, 122]], roof: STYLES.bronze.roof };
const HOTEL: Style = { ...STYLES.oldStone, tints: [[240, 226, 222]], tall: 16 };
/** Bronze-brown tile with tall glass slots; the old hotel at its foot stays stone. */
const studioBell: Draw = (out, b, at, grid) => {
  addParts(out, b, at.dx, at.dz, STYLES.bronze, grid, {
    styleOf: (p) => {
      const [x, z] = middle(p, at);
      if (high(b, p) < 17 && z < 10) return HOTEL;
      return x > 803 && x < 810 && (z < 5 || z > 33) ? SLOT : STYLES.bronze;
    },
  });
  if (b.id !== 2333621) return;
  // A low sweep of glass at the street corner, on the north and the south side.
  const put = placer(b, at);
  for (const [z0, z1, s] of [[-0.3, 0.6, -1], [37.4, 38.2, 1]] as const) {
    const on = (x: number, h: number) => put(x, h, z0 + ((z1 - z0) * (x - 785)) / 17 + s * 0.65);
    const sweep = Array.from({ length: 9 }, (_, i) => on(785.2 + 14.5 * Math.sin((i / 16) * Math.PI), 6.6 * Math.cos((i / 16) * Math.PI)));
    faceTo(out, [96, 130, 136], paint, [on(785.2, -0.6), ...sweep], [0, 0, s]);
  }
};
/** The bridge over the street, with a dark pane where it meets each side. */
const bellBridge: Draw = (out, b, at, grid) => {
  addParts(out, b, at.dx, at.dz, STYLES.bronze, grid);
  const put = placer(b, at);
  for (const [x0, z0, x1, z1, tip, s] of [[749.6, 8.2, 755.4, 9.9, 0, -1], [777.4, 10.2, 772.4, 11, 0, -1], [750.6, 19.3, 755.6, 19, 0, 1], [777.6, 21.9, 772.6, 20.2, 0, 1]] as const) {
    faceTo(out, DARK_GLASS, paint, [put(x0, 19.6, z0 + s * 0.6), put(x1, 19.6, z1 + s * 0.6), put(x0 + (x1 - x0) * (0.2 + tip), 29, z0 + (z1 - z0) * 0.2 + s * 0.6)], [0, 0, s]);
  }
};

// ---------- Towers ----------

/** The four corners rounded off. */
const rounded = (corners: readonly Flat[], r: number, steps: number): Flat[] => corners.flatMap((c, i) => {
  const p = corners[(i + corners.length - 1) % corners.length]!, q = corners[(i + 1) % corners.length]!;
  const toward = (o: Flat): Flat => { const l = Math.hypot(o[0] - c[0], o[1] - c[1]); return [((o[0] - c[0]) / l) * r, ((o[1] - c[1]) / l) * r]; };
  const u = toward(p), v = toward(q);
  return Array.from({ length: steps + 1 }, (_, k): Flat => {
    const t = (k / steps) * (Math.PI / 2), a = 1 - Math.sin(t), d = 1 - Math.cos(t);
    return [c[0] + u[0] * a + v[0] * d, c[1] + u[1] * a + v[1] * d];
  });
});
/** Tall, plain and dark: smooth glass with rounded corners and a level top. */
const brookfield: Draw = (out, b, at, grid) => {
  const shell = rounded([[-158.3, -292.7], [-94, -289.8], [-95.7, -247.6], [-160.4, -250.8]], 4.2, 4);
  const crown = rounded([[-155.3, -289.9], [-99.2, -287.2], [-101.4, -251.3], [-156.9, -253.9]], 3.4, 3);
  const plant = b.parts.filter((p) => high(b, p) > 239);
  addParts(out, { ...b, parts: [partOf(b, at, shell, 227.7), partOf(b, at, crown, 236.4), ...plant] }, at.dx, at.dz, STYLES.deepGlass, grid);
};

export const SUNCOR: readonly Slope[] = [
  { box: [-50, -388, 5, -328], tops: [202, 217], plane: [[2.2, -331.3, 216.7], [-43.9, -382.1, 216.7], [-15.8, -333.8, 205.2]] },
  { box: [-45, -394, 5, -345], tops: [194, 208], plane: [[0.5, -362.7, 197], [-23.5, -389.2, 197], [-0.6, -350.5, 205.9]] },
  { box: [20, -392, 75, -338], tops: [123, 139], plane: [[69.6, -341.6, 138.8], [27.1, -388.3, 138.8], [26.1, -372.1, 127.2]] },
  { box: [30, -397, 80, -345], tops: [117, 132], plane: [[77.5, -358, 123.8], [45.1, -393.6, 123.8], [41.3, -388.6, 129.9]] },
];
/** Two towers of red-brown stone in bands, notched at the corners, each under one large sloped roof. */
const suncor: Draw = (out, b, at, grid) => {
  const low: Style = { ...STYLES.redStone, roof: { layer: 'roof', tint: [240, 212, 196] } };
  addParts(out, b, at.dx, at.dz, STYLES.redStone, grid, { styleOf: (p) => (high(b, p) < 24 ? low : STYLES.redStone), slopeOf: slopes(b, at, SUNCOR) });
};

export const EIGHTH: readonly Slope[] = [
  // East tower: the facets leaning in round the crown, then the long slopes down to the north.
  { box: [-562, -36, -555, -24], tops: [213, 217], plane: [[-556.3, -38, 195.7], [-560.6, -24.5, 191.6], [-562.7, -27.7, 214.3]] },
  { box: [-595, -42, -588, -24], tops: [213.9, 215], plane: [[-594, -39.6, 192.7], [-591.2, -26.1, 192.1], [-588.7, -29, 214.3]] },
  { box: [-575, -29.5, -559, -24], tops: [214, 215], plane: [[-560.6, -24.5, 191.6], [-573.9, -25.3, 192.8], [-573.8, -28.3, 214.3]] },
  { box: [-592, -29.5, -577, -24], tops: [214, 215], plane: [[-577.6, -25.4, 192.7], [-591.2, -26.1, 192.1], [-588.7, -29, 214.3]] },
  { box: [-595, -65, -590, -38], tops: [191, 213.6], plane: [[-594, -39.6, 191.1], [-593, -63.7, 193.8], [-591, -39.8, 213.2]] },
  { box: [-560, -62, -554, -37], tops: [192, 213.2], plane: [[-559.1, -38.4, 212.6], [-556.7, -54.4, 202], [-556.1, -45.3, 193.9]] },
  { box: [-593, -58, -556, -37], tops: [202, 213.4], plane: [[-559.1, -38.4, 212.6], [-591, -39.8, 213.2], [-592.1, -56.9, 202]] },
  { box: [-594, -66, -554, -53], tops: [197.6, 202.2], plane: [[-556.7, -54.4, 202], [-592.1, -56.9, 202], [-592.5, -63.7, 197.6]] },
  { box: [-590, -83, -554, -66], tops: [176, 193.2], plane: [[-589.5, -69.3, 193], [-555.1, -67.9, 193], [-586.2, -80.5, 177.6]] },
  { box: [-593, -80, -587, -72], tops: [162, 179], plane: [[-591.5, -73.3, 178.2], [-588.5, -73, 178.6], [-590.3, -77.5, 161.7]] },
  // West tower: down to the south from its ridge.
  { box: [-665, -92, -626, -70], tops: [161, 174], plane: [[-628.5, -71.8, 161.9], [-663, -73.2, 161.7], [-659.6, -88.6, 171.9]] },
  { box: [-666, -74, -626, -64], tops: [157, 158], steps: true, plane: [[-626.9, -71.8, 160], [-664.4, -73.2, 160], [-664.8, -66.7, 155.2]] },
  { box: [-666, -67, -626, -62], tops: [152.5, 153.5], steps: true, plane: [[-627.1, -65.5, 155.2], [-664.8, -66.7, 155.2], [-664.3, -64.4, 151]] },
  { box: [-665, -65, -626, -59], tops: [148.5, 149.3], steps: true, plane: [[-627.7, -62.6, 151], [-664.3, -64.4, 151], [-660, -60.8, 147]] },
  { box: [-665, -61.5, -626, -54], tops: [144, 146], steps: true, plane: [[-628.6, -59.8, 147], [-660, -60.8, 147], [-659.4, -57.2, 138]] },
  { box: [-665, -58, -626, -51], tops: [128, 130], steps: true, plane: [[-630.2, -55.4, 138], [-659.4, -57.2, 138], [-658.9, -53.7, 127]] },
];
/** Two blue-grey glass towers with fine uprights, slanted corners and sloped tops, on a pale podium. */
const eighthAvenue: Draw = (out, b, at, grid) => {
  const slopeOf = slopes(b, at, EIGHTH);
  const glassTop: Style = { ...STYLES.fineGlass, roof: { layer: 'fineGlass', tint: [255, 255, 255] } };
  addParts(out, b, at.dx, at.dz, STYLES.fineGlass, grid, {
    styleOf: (p) => (high(b, p) > 26 ? (slopeOf(p) ? glassTop : STYLES.fineGlass) : high(b, p) > 17.5 && middle(p, at)[0] < -600 ? glassTop : STYLES.podium),
    slopeOf,
    // Each side mirrors another part of the sky, so even walls that differ by a few degrees differ in brightness.
    shine: (_, nx, ny, nz) => (ny > 0.3 ? 1.12 : 0.84 - 0.12 * nx + 0.17 * Math.sin(5 * Math.atan2(nz, nx)) + 0.12 * ny),
  });
  // The dark slot up the middle of the tall tower's south side and the low one's north side.
  const put = placer(b, at);
  for (const [x0, x1, z, from, to, s] of [[-577.5, -573.9, -25.95, 14, 203, 1], [-645.6, -642.2, -109.1, 15.5, 165, -1]] as const) {
    faceTo(out, [96, 104, 116], layerIndex.mirror, [put(x0, from, z), put(x1, from, z), put(x1, to, z), put(x0, to, z)], [0, 0, s]);
  }
};

/** By the City's number for the building (struct_id). */
export const downtown: Readonly<Record<number, Draw>> = {
  2371932: library,
  1375573: oldHall,
  1562164: municipal, 2482077: podium,
  2333621: studioBell, 1004799: studioBell, 2675911: bellBridge,
  2300928: brookfield,
  1557082: suncor,
  2482127: eighthAvenue,
};
