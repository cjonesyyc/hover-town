import type { Building, RoadLine } from '../../contracts/index.ts';
import { light, type Rgb } from '../look.ts';
import { addBuilding, addParts, STYLES } from './buildings.ts';
import { layerIndex, type LayerName } from './layers.ts';
import type { MeshWriter } from './writer.ts';

/**
 * Hand-made shapes, each under 1,500 triangles. Collision uses the data's prisms, so these stay close to them.
 * All facts are from public descriptions; the geometry is original.
 */
const RED: Rgb = [214, 42, 44], WHITE: Rgb = [250, 248, 240], CONCRETE: Rgb = [222, 214, 198], GLASS: Rgb = [66, 92, 112], STEEL: Rgb = [170, 176, 180], ROOF_GLASS: Rgb = [150, 186, 200];
type P = readonly [number, number, number];

/** One flat face, corners counter-clockwise from the front. */
const face = (out: MeshWriter, tint: Rgb, layer: number, pts: readonly P[], both = false): void => {
  const [a, b, c] = pts as [P, P, P];
  const nx = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]);
  const ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
  const nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const l = Math.hypot(nx, ny, nz) || 1;
  for (const s of both ? [1, -1] : [1]) {
    const ids = pts.map(([x, y, z]) => out.vert(x, y, z, (x + z) / 12, y / 12, tint, light((s * nx) / l, (s * ny) / l, (s * nz) / l), layer));
    for (let i = 1; i + 1 < ids.length; i++) s > 0 ? out.tri(ids[0]!, ids[i]!, ids[i + 1]!) : out.tri(ids[0]!, ids[i + 1]!, ids[i]!);
  }
};
/** Band of a round tower between two heights. */
const drum = (out: MeshWriter, cx: number, cz: number, y0: number, r0: number, y1: number, r1: number, sides: number, tint: Rgb, layer: number): void => {
  const at = (k: number, y: number, r: number): P => [cx + Math.cos((k / sides) * 2 * Math.PI) * r, y, cz + Math.sin((k / sides) * 2 * Math.PI) * r];
  for (let k = 0; k < sides; k++) {
    const pts = [at(k + 1, y0, r0), at(k, y0, r0), at(k, y1, r1), at(k + 1, y1, r1)];
    face(out, tint, layer, r0 < 0.01 ? pts.slice(1) : r1 < 0.01 ? pts.slice(0, 3) : pts);
  }
};
const cut = (b: Building, keep: (p: Building['parts'][number]) => boolean): Building => ({ ...b, parts: b.parts.filter(keep) });

/** Slim concrete shaft that flares into a red and glass pod, with a toothed red crown and a mast. */
const calgaryTower = (out: MeshWriter, b: Building, dx: number, dz: number, grid?: Float32Array): void => {
  const paint = layerIndex.paint;
  // The street-level buildings around its foot come from the data.
  addParts(out, cut(b, (p) => p.bottom === undefined && p.top - b.base < 300), dx, dz, STYLES.concrete, grid);
  const pod = b.parts.find((p) => p.bottom !== undefined && p.ring.length > 40)!.ring;
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let i = 0; i < pod.length; i += 2) { x0 = Math.min(x0, pod[i]!); x1 = Math.max(x1, pod[i]!); z0 = Math.min(z0, pod[i + 1]!); z1 = Math.max(z1, pod[i + 1]!); }
  const cx = dx + (x0 + x1) / 20, cz = dz + (z0 + z1) / 20;
  const band = (y0: number, r0: number, y1: number, r1: number, sides: number, tint: Rgb) => drum(out, cx, cz, y0, r0, y1, r1, sides, tint, paint);
  band(b.base / 10, 6.4, 141, 5.6, 14, CONCRETE);
  band(141, 5.6, 153, 7.5, 14, CONCRETE);
  band(153, 7.5, 157.4, 12, 14, CONCRETE);
  // The pod's sides and flat roof follow its prisms: 16 m out, top at 169.
  band(157.4, 12, 160, 15.6, 24, RED);
  band(160, 15.6, 161, 16, 24, WHITE);
  band(161, 16, 165, 16, 24, GLASS);
  band(165, 16, 169, 16, 24, RED);
  band(169, 16, 169, 5.6, 24, STEEL);
  // Crown: teeth leaning outwards, low enough to land between.
  for (let k = 0; k < 24; k++) {
    const at = (t: number, y: number, r: number): P => [cx + Math.cos((t / 24) * 2 * Math.PI) * r, y, cz + Math.sin((t / 24) * 2 * Math.PI) * r];
    face(out, RED, paint, [at(k + 1, 168.8, 16), at(k, 168.8, 16), at(k + 0.2, 170.8, 16.5), at(k + 0.8, 170.8, 16.5)], true);
  }
  band(169, 5.6, 173.5, 5.6, 12, CONCRETE);
  band(173.5, 5.6, 174.2, 6, 12, RED);
  band(174.2, 6, 177.8, 4.4, 12, RED);
  band(177.8, 4.4, 182, 1.2, 12, WHITE);
  for (let y = 182, k = 0; y < 205; y += 5.8, k++) band(y, 1 - k * 0.18, Math.min(205.3, y + 5.8), 0.82 - k * 0.18, 6, k % 2 ? WHITE : RED);
};

/** The curved glass tower with its giant triangles of steel. */
const theBow = (out: MeshWriter, b: Building, dx: number, dz: number, grid?: Float32Array): void => {
  const tall = (p: Building['parts'][number]) => p.top - b.base > 1500;
  addParts(out, cut(b, (p) => !tall(p)), dx, dz, STYLES.glassBlue, grid);
  addParts(out, cut(b, tall), dx, dz, STYLES.diagrid, grid);
};

const GRANITE: Rgb = [196, 152, 124], SILVER: Rgb = [222, 230, 232], GOLD: Rgb = [255, 218, 92];
/** Twin stone towers with sloping metal crowns: silver on the east tower, gold on the west. */
const bankersHall = (out: MeshWriter, b: Building, ox: number, dx: number, dz: number, grid?: Float32Array): void => {
  const SHOULDER = 1740;
  const bounds = (parts: Building['parts']) => {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const { ring } of parts) for (let i = 0; i < ring.length; i += 2) {
      x0 = Math.min(x0, ring[i]!); x1 = Math.max(x1, ring[i]!); z0 = Math.min(z0, ring[i + 1]!); z1 = Math.max(z1, ring[i + 1]!);
    }
    return { x0: dx + x0 / 10, x1: dx + x1 / 10, z0: dz + z0 / 10, z1: dz + z1 / 10 };
  };
  const worldX = (p: Building['parts'][number]) => ox + p.ring[0]! / 10;
  // The neighbouring bank building shares this record; it stands west of the towers.
  const other = (p: Building['parts'][number]) => p.top - b.base > 800 && p.top - b.base < 1000 && worldX(p) < -395;
  addParts(out, cut(b, other), dx, dz, STYLES.concrete, grid);
  // The data cuts each crown into steps. Level them at the shoulder and put one smooth crown on top.
  const rest = cut(b, (p) => !other(p));
  addParts(out, { ...rest, parts: rest.parts.map((p) => ({ ...p, top: Math.min(p.top, b.base + SHOULDER) })) }, dx, dz, STYLES.granite, grid);

  const base = b.base / 10, seam = layerIndex.seam, paint = layerIndex.paint;
  for (const [metal, here] of [[SILVER, (x: number) => x > -345], [GOLD, (x: number) => x <= -345]] as const) {
    const above = (h: number) => b.parts.filter((p) => p.top - b.base > h && here(worldX(p)));
    if (above(1960).length === 0) continue;
    const foot = bounds(above(1800)), ridge = bounds(above(1960)), body = bounds(above(1700));
    const level = (r: typeof foot, y: number): P[] => [[r.x0, y, r.z0], [r.x1, y, r.z0], [r.x1, y, r.z1], [r.x0, y, r.z1]];
    const rings = [level(foot, base + 173.8), level(foot, base + 181), level(ridge, Math.max(...above(1960).map((p) => p.top)) / 10)];
    for (let k = 0; k < 2; k++) for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      face(out, metal, seam, [rings[k]![j]!, rings[k]![i]!, rings[k + 1]![i]!, rings[k + 1]![j]!]);
    }
    face(out, metal, seam, [...rings[2]!].reverse());
    // A tall arched window up the middle of the east and west sides, vaulted back into the crown.
    const z = (foot.z0 + foot.z1) / 2, spring = base + 179;
    const arch = (x: number, r: number, low: number): P[] => [
      [x, low, z + r], [x, low, z - r],
      ...Array.from({ length: 9 }, (_, i): P => [x, spring + Math.sin((i / 8) * Math.PI) * r, z - Math.cos((i / 8) * Math.PI) * r]),
    ];
    for (const s of [1, -1]) {
      const x = s > 0 ? body.x1 : body.x0, back = (s > 0 ? ridge.x1 : ridge.x0) - x;
      const front = arch(x + s * 0.5, 4.2, base + 138), glass = arch(x + s * 0.65, 2.7, base + 140);
      face(out, GRANITE, paint, s > 0 ? front : [...front].reverse());
      face(out, [128, 168, 200], paint, s > 0 ? glass : [...glass].reverse());
      for (let i = 1; i < front.length; i++) {
        const p = front[i]!, q = front[(i + 1) % front.length]!;
        const y = (v: P): P => [v[0], Math.max(v[1], base + 173.8), v[2]];
        const [a, c] = i === front.length - 1 ? [p, y(q)] : [y(p), q];
        face(out, GRANITE, paint, [a, c, [c[0] + back, c[1], c[2]], [a[0] + back, a[1], a[2]]], true);
      }
    }
  }
};

/** Height of the saddle, fitted to the City's roof data: metres from the centre in, world height out. */
const DOME = { x: 856, z: 816, r: 68.5 };
export const saddleHeight = (x: number, z: number): number =>
  29.7 + 0.0006 * x + 0.0111 * z + 0.0018 * x * x - 0.00398 * x * z - 0.00058 * z * z;
/** Round arena under a roof shaped like a saddle: high in the east and west, low in the north and south. */
const saddledome = (out: MeshWriter, b: Building, dx: number, dz: number, ox: number, oz: number, grid?: Float32Array): void => {
  // Entrances and ramps around the bowl come from the data; the roof does not.
  addParts(out, cut(b, (p) => p.top < 170), dx, dz, STYLES.bowl, grid);
  const cx = DOME.x - ox + dx, cz = DOME.z - oz + dz;
  const SIDES = 40;
  const at = (k: number, r: number, drop = 0): P => {
    const x = Math.cos((k / SIDES) * 2 * Math.PI) * r, z = Math.sin((k / SIDES) * 2 * Math.PI) * r;
    return [cx + x, saddleHeight(x, z) - drop, cz + z];
  };
  const level = (k: number, r: number, y: number): P => { const [x, , z] = at(k, r); return [x, y, z]; };
  const paint = layerIndex.paint, plain = layerIndex.plain;
  const { r } = DOME, foot = b.base / 10 - 0.5;
  const rings = [0, 17, 34, 51, r];
  for (let k = 0; k < SIDES; k++) {
    for (let i = 0; i + 1 < rings.length; i++) {
      const a = rings[i]!, c = rings[i + 1]!;
      // Pale roof panels in alternating bands.
      const tint: Rgb = i === 3 ? [226, 224, 216] : (k >> 1) % 2 ? [206, 206, 202] : [214, 214, 210];
      face(out, tint, paint, a === 0 ? [at(k, 0), at(k + 1, c), at(k, c)] : [at(k, a), at(k + 1, a), at(k + 1, c), at(k, c)]);
    }
    face(out, CONCRETE, paint, [at(k + 1, r, 2.6), at(k, r, 2.6), at(k, r), at(k + 1, r)]);
    face(out, STEEL, paint, [at(k, r, 2.6), at(k + 1, r, 2.6), at(k + 1, r - 5, 2.6), at(k, r - 5, 2.6)]);
    // A dark strip of windows under the eave, then the ribbed concrete bowl leaning in towards its foot.
    face(out, GLASS, paint, [at(k + 1, r - 5, 6.5), at(k, r - 5, 6.5), at(k, r - 5, 2.6), at(k + 1, r - 5, 2.6)]);
    face(out, k % 2 ? CONCRETE : [186, 178, 162], plain, [level(k + 1, r - 9, foot), level(k, r - 9, foot), at(k, r - 5, 6.5), at(k + 1, r - 5, 6.5)]);
  }
};

/**
 * Red steel tube of crossing spirals around a footbridge: as wide as its solid deck and 6 m high, no piers.
 * Coordinates are the tile's; the pattern follows world position, so pieces from neighbouring tiles match.
 */
export const addPeaceBridge = (out: MeshWriter, road: RoadLine, ox: number, oz: number): void => {
  const { deck, pts } = road;
  if (!deck || deck.length < 2) return;
  const paint = layerIndex.paint, n = deck.length;
  const line = deck.map((d, i) => ({ x: pts[i * 2]! / 10, y: d / 10, z: pts[i * 2 + 1]! / 10 }));
  // Always measured the same way along the river crossing, whichever end the line starts from.
  let ux = line[n - 1]!.x - line[0]!.x, uz = line[n - 1]!.z - line[0]!.z;
  const l = Math.hypot(ux, uz) || 1;
  ux /= l; uz /= l;
  if (uz > 0 || (uz === 0 && ux < 0)) { ux = -ux; uz = -uz; line.reverse(); }
  const phase = (x: number, z: number) => (ox + x) * ux + (oz + z) * uz;
  const s = line.map((p) => phase(p.x, p.z));
  const [first, last] = [s[0]!, s[n - 1]!];
  const HALF_WIDTH = road.width / 2, HALF_HEIGHT = 2.95, CENTRE = 1.95, PITCH = 24, STEP = PITCH / 6;
  /** Point on the tube at distance t and angle a, moved by `along`. */
  const on = (t: number, a: number, along = 0, grow = 1): P => {
    let i = 0;
    while (i + 2 < n && t > s[i + 1]!) i++;
    const p = line[i]!, q = line[i + 1]!, k = (t - s[i]!) / (s[i + 1]! - s[i]! || 1);
    const side = Math.cos(a) * HALF_WIDTH * grow;
    return [p.x + (q.x - p.x) * k - uz * side + ux * along, p.y + (q.y - p.y) * k + CENTRE + Math.sin(a) * HALF_HEIGHT * grow, p.z + (q.z - p.z) * k + ux * side + uz * along];
  };
  const W = 0.6, STRANDS = 3;
  for (const way of [1, -1]) for (let k = 0; k < STRANDS; k++) {
    const angle = (t: number) => way * ((t / PITCH) * 2 * Math.PI) + (k * 2 * Math.PI) / STRANDS;
    for (let t = first; t < last - 1e-3;) {
      const next = Math.min(last, (Math.floor(t / STEP + 1e-6) + 1) * STEP);
      const corners = [on(t, angle(t), -W), on(t, angle(t), W), on(next, angle(next), W), on(next, angle(next), -W)];
      face(out, RED, paint, way > 0 ? corners : corners.reverse(), true);
      t = next;
    }
  }
  for (let i = 0; i + 1 < n; i++) {
    const a = s[i]!, b = s[i + 1]!;
    if (b - a < 0.01) continue;
    // Glass roof just inside the steel, with an edge beam along each side of it and of the deck.
    const along = (from: number, to: number, tint: Rgb, grow: number) =>
      face(out, tint, paint, [on(a, from, 0, grow), on(a, to, 0, grow), on(b, to, 0, grow), on(b, from, 0, grow)], true);
    for (const angle of [-0.45, Math.PI + 0.45, Math.PI / 2 - 0.62, Math.PI / 2 + 0.62]) along(angle - 0.1, angle + 0.1, RED, 1);
    for (const k of [-1, 0, 1]) along(Math.PI / 2 + k * 0.4 - 0.2, Math.PI / 2 + k * 0.4 + 0.2, ROOF_GLASS, 0.96);
    const strip = (half: number, up: number, tint: Rgb, flip: boolean, layer: LayerName) => {
      const p = line[i]!, q = line[i + 1]!;
      const edge = (o: typeof p, side: number): P => [o.x - uz * side, o.y + up, o.z + ux * side];
      const pts = [edge(p, -half), edge(p, half), edge(q, half), edge(q, -half)];
      face(out, tint, layerIndex[layer], flip ? pts.reverse() : pts);
    };
    strip(HALF_WIDTH - 0.9, 0.1, [236, 232, 222], false, 'plain');
    strip(HALF_WIDTH - 0.9, -0.9, RED, true, 'paint');
  }
};

/** Draws any building, using the hand-made shape where there is one. `ox`, `oz` is its tile's corner in the world; `dx`, `dz` moves it. */
export const placeBuilding = (
  out: MeshWriter, b: Building, ox: number, oz: number, dx: number, dz: number, land: Parameters<typeof addBuilding>[4], grid?: Float32Array,
): void => {
  if (b.landmark === 'calgary-tower' && b.parts.some((p) => p.bottom !== undefined && p.ring.length > 40)) calgaryTower(out, b, dx, dz, grid);
  else if (b.landmark === 'the-bow') theBow(out, b, dx, dz, grid);
  else if (b.landmark === 'saddledome') saddledome(out, b, dx, dz, ox, oz, grid);
  else if (b.landmark === 'bankers-hall') bankersHall(out, b, ox, dx, dz, grid);
  else if (b.landmark === 'telus-sky') addParts(out, b, dx, dz, STYLES.pixels, grid);
  // Its building only makes the tube solid; addPeaceBridge draws it.
  else if (b.landmark !== 'peace-bridge') addBuilding(out, b, dx, dz, land, grid);
};
