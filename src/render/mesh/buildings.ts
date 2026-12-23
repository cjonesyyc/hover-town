import earcut from 'earcut';
import { ringArea2 } from '../../contracts/index.ts';
import type { AreaKind, Building } from '../../contracts/index.ts';
import { hash2, light, type Rgb } from '../look.ts';
import { layerIndex, type LayerName } from './layers.ts';
import { inside, offsetRing, orientedBox } from './rings.ts';
import { gridHeight } from './terrain.ts';
import type { MeshWriter } from './writer.ts';

export interface Style {
  wall: LayerName;
  /** Texture for walls that face mostly east or west, when they differ. */
  sides?: LayerName;
  tints: readonly Rgb[];
  /** Metres covered by one texture repeat, and how many whole window bays or storeys that holds. */
  wide: number;
  bays: number;
  tall: number;
  storeys: number;
  shop?: boolean;
  pitched?: boolean;
  door?: boolean;
  /** Texture runs on around corners instead of fitting whole windows to each wall. */
  flow?: boolean;
  /** Storeys keep one exact height from the ground, so neighbouring parts with different tops line up. */
  level?: boolean;
  /** Roof texture and colour, and the colour of kerbs, when not the usual gravel. */
  roof?: { layer: LayerName; tint: Rgb };
}
type Part = Building['parts'][number];
type Over = (x: number, z: number) => number;
/** What a hand-made building may change about its parts. Points are in the mesh's own metres. */
export interface Shaping {
  styleOf?: (part: Part) => Style;
  /** Height of a sloped roof over a point, for parts that do not end level. Outlines are drawn a little proud; `cap` keeps them under the solid. */
  slopeOf?: (part: Part) => { over: Over; cap: number } | undefined;
  /** Wall texture by the middle of the wall. */
  skin?: (x: number, z: number) => LayerName | undefined;
  /** Changes the brightness of a face by the way it looks, for walls that mirror the sky or stay pale in the shade. */
  shine?: (lit: number, nx: number, ny: number, nz: number) => number;
  /** Metres along the outside, for a flowing texture that must meet something at a known place. */
  along?: (x: number, z: number) => number | undefined;
  /** How far the outer walls stop above the base, in metres, and what to draw under such a raised edge. */
  lift?: (x: number, z: number) => number;
  under?: (ax: number, ay: number, az: number, bx: number, by: number, bz: number) => void;
}
const PALE: Rgb[] = [[255, 255, 255], [255, 246, 230], [236, 240, 244]];
const WHITE: Rgb[] = [[255, 255, 255]];
const grid4 = { wide: 13.6, bays: 4, tall: 14, storeys: 4 };
export const STYLES = {
  glassBlue: { wall: 'glassBlue', tints: PALE, ...grid4, shop: true },
  glassGreen: { wall: 'glassGreen', tints: PALE, ...grid4, shop: true },
  ribbon: { wall: 'ribbon', tints: [[255, 252, 246], [240, 234, 226], [234, 220, 206], [230, 236, 240]], ...grid4, shop: true },
  concrete: { wall: 'concrete', tints: [[255, 252, 246], [238, 226, 208], [220, 222, 224], [226, 204, 184]], ...grid4 },
  brick: { wall: 'brick', tints: [[255, 250, 245], [236, 214, 200], [250, 226, 188]], wide: 12, bays: 4, tall: 13.6, storeys: 4 },
  retail: { wall: 'brick', tints: [[255, 246, 238], [244, 226, 206]], wide: 12, bays: 4, tall: 13.6, storeys: 4, shop: true },
  house: {
    wall: 'siding', wide: 8, bays: 2, tall: 5.8, storeys: 2, pitched: true,
    tints: [[255, 252, 244], [232, 214, 176], [190, 206, 210], [206, 190, 170], [184, 198, 170], [240, 226, 196]],
  },
  garage: { wall: 'garage', tints: [[250, 246, 238], [226, 214, 190]], wide: 6, bays: 1, tall: 3, storeys: 1, pitched: true, door: true },
  industrial: { wall: 'metal', tints: [[255, 255, 255], [240, 226, 198], [196, 214, 226]], wide: 16, bays: 2, tall: 8, storeys: 1 },
  institution: { wall: 'sandstone', tints: [[255, 250, 240], [240, 232, 220]], wide: 13, bays: 4, tall: 15, storeys: 4 },
  diagrid: { wall: 'diagrid', tints: [[255, 255, 255]], wide: 20, bays: 1, tall: 24, storeys: 1, flow: true },
  granite: { wall: 'granite', tints: [[255, 255, 255]], wide: 14, bays: 4, tall: 15.2, storeys: 4 },
  pixels: { wall: 'pixelGlass', sides: 'pixelDark', tints: [[255, 255, 255]], wide: 16, bays: 4, tall: 15, storeys: 4 },
  hexPanels: { wall: 'hexWhite', tints: [[253, 255, 243]], wide: 32, bays: 1, tall: 32, storeys: 1, flow: true, roof: { layer: 'paint', tint: [214, 214, 212] } },
  mirror: { wall: 'mirror', tints: WHITE, wide: 12, bays: 8, tall: 15.6, storeys: 4, roof: { layer: 'roof', tint: [255, 236, 206] } },
  podium: { wall: 'ribbon', tints: [[234, 214, 186]], ...grid4, roof: { layer: 'roof', tint: [255, 232, 200] } },
  bronze: { wall: 'bronze', tints: WHITE, wide: 8, bays: 2, tall: 8, storeys: 2, flow: true, roof: { layer: 'roof', tint: [206, 200, 192] } },
  oldStone: { wall: 'sandstone', tints: [[255, 238, 226]], wide: 12, bays: 4, tall: 15, storeys: 4, roof: { layer: 'roof', tint: [190, 188, 186] } },
  deepGlass: { wall: 'deepGlass', tints: WHITE, wide: 12, bays: 8, tall: 16, storeys: 4, roof: { layer: 'roof', tint: [206, 212, 218] } },
  redStone: { wall: 'redStone', tints: WHITE, wide: 12, bays: 8, tall: 16, storeys: 4, level: true, roof: { layer: 'paint', tint: [104, 68, 62] } },
  fineGlass: { wall: 'fineGlass', tints: WHITE, wide: 12, bays: 8, tall: 16, storeys: 4, level: true, roof: { layer: 'roof', tint: [196, 204, 212] } },
  bowl: { wall: 'plain', tints: [[250, 244, 228]], wide: 8, bays: 1, tall: 8, storeys: 1 },
} satisfies Record<string, Style>;

const ROOFS: Rgb[] = [[250, 248, 242], [214, 208, 200], [232, 236, 240], [196, 186, 172]];
const SHINGLES: Rgb[] = [[176, 162, 152], [150, 156, 164], [196, 150, 124], [140, 132, 128], [172, 176, 160]];

const chooseStyle = (b: Building, height: number, floorArea: number, land: AreaKind | undefined, r: number): Style => {
  switch (b.kind) {
    case 'tower': return r < 0.34 ? STYLES.glassBlue : r < 0.52 ? STYLES.glassGreen : r < 0.76 ? STYLES.ribbon : STYLES.concrete;
    case 'office': return height > 30 ? (r < 0.5 ? STYLES.glassBlue : STYLES.ribbon) : r < 0.4 ? STYLES.ribbon : r < 0.7 ? STYLES.concrete : STYLES.brick;
    case 'retail': return STYLES.retail;
    case 'house': return height > 13 ? (r < 0.5 ? STYLES.brick : STYLES.concrete) : STYLES.house;
    case 'garage': return STYLES.garage;
    case 'industrial': return STYLES.industrial;
    case 'institution': return STYLES.institution;
    case 'other':
      if (height > 30) return STYLES.concrete;
      if (land === 'industrial') return STYLES.industrial;
      if (land === 'commercial') return r < 0.5 ? STYLES.brick : STYLES.ribbon;
      if (floorArea < 60 && height < 5) return STYLES.garage;
      return height < 10 && floorArea < 260 ? STYLES.house : STYLES.brick;
  }
};
const pick = <T>(list: readonly T[], r: number): T => list[Math.min(list.length - 1, Math.floor(r * list.length))]!;

const FOOT_SHADE = 0.8;
const SHOP_HEIGHT = 4.6;
const OVERHANG = 0.45;
const RAISE = 0.06;

/** Flat polygon seen from the side it faces; `up` decides the winding. Texture runs level along u. */
const face = (out: MeshWriter, pts: readonly (readonly [number, number, number])[], tint: Rgb, layer: number, scale: number): void => {
  const [a, b, c] = pts as [readonly [number, number, number], readonly [number, number, number], readonly [number, number, number]];
  let nx = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]);
  let ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
  let nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const l = Math.hypot(nx, ny, nz);
  if (l < 1e-9) return;
  const flip = ny < 0;
  const s = flip ? -1 / l : 1 / l;
  nx *= s; ny *= s; nz *= s;
  const h = Math.hypot(nx, nz) || 1;
  const hx = nz / h, hz = -nx / h;
  const lit = light(nx, ny, nz);
  const ids = pts.map(([x, y, z]) => out.vert(x, y, z, (x * hx + z * hz) / scale, y / (h * scale), tint, lit, layer));
  for (let i = 1; i + 1 < ids.length; i++) flip ? out.tri(ids[0]!, ids[i + 1]!, ids[i]!) : out.tri(ids[0]!, ids[i]!, ids[i + 1]!);
};

const KERB: Rgb = [214, 208, 198];
/** `footOf` gives the height where each edge's wall starts, or null when nothing of it can be seen. */
const addWalls = (
  out: MeshWriter, ring: readonly number[], base: number, lowest: number, top: number, style: Style, tint: Rgb, door: number, footOf?: (edge: number) => number | null,
  shape: Shaping = {}, slope?: Over,
): void => {
  const shopTop = style.shop ? (top - base < SHOP_HEIGHT * 1.5 ? top : base + SHOP_HEIGHT) : 0;
  const rows = style.level ? (top - base) / style.tall : Math.max(1, Math.round((top - base) / (style.tall / style.storeys))) / style.storeys;
  const wall = (ax: number, az: number, bx: number, bz: number, y0: number, y1: number, u: number, v0: number, v1: number, layer: LayerName, lit: number, paint = tint) => {
    const low = lit * (FOOT_SHADE + (1 - FOOT_SHADE) * Math.min(1, (y0 - lowest) / (top - lowest)));
    const id = layerIndex[layer];
    out.quad(
      out.vert(bx, y0, bz, 0, v0, paint, low, id), out.vert(ax, y0, az, u, v0, paint, low, id),
      out.vert(ax, y1, az, u, v1, paint, lit, id), out.vert(bx, y1, bz, 0, v1, paint, lit, id),
    );
  };
  let run = 0;
  for (let i = 0; i < ring.length; i += 2) {
    const j = (i + 2) % ring.length;
    const ax = ring[i]!, az = ring[i + 1]!, bx = ring[j]!, bz = ring[j + 1]!;
    const l = Math.hypot(bx - ax, bz - az);
    if (l < 0.01) continue;
    run += l;
    const foot = footOf ? footOf(i) : lowest;
    if (foot === null) continue;
    const plainly = light((bz - az) / l, 0, (ax - bx) / l);
    const lit = shape.shine?.(plainly, (bz - az) / l, 0, (ax - bx) / l) ?? plainly;
    const bay = style.wide / style.bays;
    const skin = shape.skin?.((ax + bx) / 2, (az + bz) / 2) ?? (style.sides && Math.abs(bz - az) > Math.abs(bx - ax) ? style.sides : style.wall);
    // Whole window bays only; stubs show blank wall.
    const u = l < bay * 0.6 ? (l / style.wide) * 0.5 : Math.max(1, Math.round(l / bay)) / style.bays;
    if (style.door) {
      const here = i === door && l > 2.2;
      wall(ax, az, bx, bz, foot, top, here ? 1 : l / 8, 0, here ? 1 : (top - foot) / 8, here ? 'garage' : 'plain', lit);
      continue;
    }
    const below = ((foot - base) * rows) / (top - base);
    if (style.flow) {
      const id = layerIndex[skin], v1 = (top - base) / style.tall;
      const ua = shape.along?.(ax, az), ub = shape.along?.(bx, bz), known = ua !== undefined && ub !== undefined;
      const right = (known ? ub : -run) / style.wide, left = (known ? ua : l - run) / style.wide;
      const raised = shape.lift && foot === lowest;
      const fa = raised ? Math.max(foot, base + shape.lift!(ax, az)) : foot, fb = raised ? Math.max(foot, base + shape.lift!(bx, bz)) : foot;
      if (fa > foot || fb > foot) shape.under?.(ax, fa, az, bx, fb, bz);
      out.quad(
        out.vert(bx, fb, bz, right, (fb - base) / style.tall, tint, lit * FOOT_SHADE, id), out.vert(ax, fa, az, left, (fa - base) / style.tall, tint, lit * FOOT_SHADE, id),
        out.vert(ax, top, az, left, v1, tint, lit, id), out.vert(bx, top, bz, right, v1, tint, lit, id),
      );
      continue;
    }
    if (slope) {
      // The window rows stay level; the wall's upper edge follows the roof.
      const ya = Math.max(foot, slope(ax, az)), yb = Math.max(foot, slope(bx, bz)), v = (y: number) => ((y - base) * rows) / (top - base);
      const id = layerIndex[skin], low = lit * (FOOT_SHADE + (1 - FOOT_SHADE) * Math.min(1, (foot - lowest) / (top - lowest)));
      out.quad(
        out.vert(bx, foot, bz, 0, below, tint, low, id), out.vert(ax, foot, az, u, below, tint, low, id),
        out.vert(ax, ya, az, u, v(ya), tint, lit, id), out.vert(bx, yb, bz, 0, v(yb), tint, lit, id),
      );
      continue;
    }
    // Small steps between roofs are kerbs and plant rooms, not storeys.
    if (foot > lowest && top - foot < 3.5) { wall(ax, az, bx, bz, foot, top, l / 8, 0, (top - foot) / 8, 'plain', lit, style.roof ? (style.roof.layer === 'roof' ? tint : style.roof.tint) : KERB); continue; }
    if (!shopTop || foot > lowest) { wall(ax, az, bx, bz, foot, top, u, below, rows, skin, lit); continue; }
    wall(ax, az, bx, bz, foot, shopTop, l < 3 ? 0.03 : Math.max(1, Math.round(l / 6.4)) / 2, 0, 1, 'shopfront', lit);
    if (shopTop < top) wall(ax, az, bx, bz, shopTop, top, u, 0, Math.max(1, Math.round((top - shopTop) / (style.tall / style.storeys))) / style.storeys, skin, lit);
  }
};

/** Roof, or with `down` the underside of a raised part. */
const addFlat = (
  out: MeshWriter, ring: readonly number[], holes: readonly number[][], level: number, tint: Rgb, down = false, skin: LayerName = 'roof', slope?: Over, over?: Over, shine?: Shaping['shine'],
): void => {
  const flat = ring.concat(...holes);
  const starts: number[] = [];
  let at = ring.length / 2;
  for (const hole of holes) { starts.push(at); at += hole.length / 2; }
  const y = slope ?? (() => level);
  const gx = over ? over(1, 0) - over(0, 0) : 0, gz = over ? over(0, 1) - over(0, 0) : 0, l = Math.hypot(gx, 1, gz);
  const plainly = down ? 0.5 : light(-gx / l, 1 / l, -gz / l), lit = over && shine ? shine(plainly, -gx / l, 1 / l, -gz / l) : plainly;
  const layer = layerIndex[down ? 'plain' : skin];
  // Textures run up a slope, not along the compass.
  const g = Math.hypot(gx, gz) || 1, ux = over ? -gz / g : 1, uz = over ? gx / g : 0, stretch = Math.hypot(1, over ? g : 0) / 18;
  const vert = (i: number) => {
    const x = flat[i]!, z = flat[i + 1]!;
    return out.vert(x, y(x, z), z, (x * ux + z * uz) / 18, (z * ux - x * uz) * stretch, tint, lit, layer);
  };
  const first = vert(0);
  for (let i = 2; i < flat.length; i += 2) vert(i);
  const tris = earcut(flat, starts);
  for (let i = 0; i < tris.length; i += 3) {
    const a = tris[i]!, b = tris[i + 1]!, c = tris[i + 2]!;
    const up = (flat[b * 2 + 1]! - flat[a * 2 + 1]!) * (flat[c * 2]! - flat[a * 2]!) - (flat[b * 2]! - flat[a * 2]!) * (flat[c * 2 + 1]! - flat[a * 2 + 1]!);
    up > 0 !== down ? out.tri(first + a, first + b, first + c) : out.tri(first + a, first + c, first + b);
  }
};

/** Returns the eave height, or null when the outline does not suit a simple pitched roof. */
const addPitchedRoof = (out: MeshWriter, ring: readonly number[], base: number, top: number, wallTint: Rgb, roofTint: Rgb, hip: boolean): number | null => {
  const box = orientedBox(ring);
  const area = Math.abs(ringArea2(ring)) / 2;
  if (box.short < 1 || box.short > 11) return null;
  const rise = Math.min(box.short * 0.65, (top - base) * 0.42, 3.4);
  const eave = top - rise;
  const { cx, cz, ux, uz } = box;
  if (area > box.long * box.short * 4 * 0.84) {
    const at = (a: number, b: number, y: number) => [cx + ux * a - uz * b, y, cz + uz * a + ux * b] as const;
    const l = box.long + OVERHANG, s = box.short + OVERHANG;
    const ridge = hip ? Math.max(0, l - s) : l;
    for (const side of [1, -1]) {
      face(out, [at(-l, s * side, eave), at(l, s * side, eave), at(ridge, 0, top), at(-ridge, 0, top)], roofTint, layerIndex.shingle, 7);
      if (hip) {
        face(out, [at(l * side, -s, eave), at(l * side, s, eave), at(ridge * side, 0, top)], roofTint, layerIndex.shingle, 7);
      } else {
        const lit = light(ux * side, 0, uz * side);
        const [p, q, r] = [at(box.long * side, s * side, eave), at(box.long * side, -s * side, eave), at(box.long * side, 0, top)]
          .map(([x, y, z]) => out.vert(x, y, z, x / 8, y / 8, wallTint, lit, layerIndex.plain)) as [number, number, number];
        out.tri(p, q, r);
      }
    }
    return eave;
  }
  // Other shapes: slopes meet at one point, if that point sees every wall.
  let mx = 0, mz = 0;
  for (let i = 0; i < ring.length; i += 2) { mx += ring[i]!; mz += ring[i + 1]!; }
  mx /= ring.length / 2; mz /= ring.length / 2;
  for (let i = 0; i < ring.length; i += 2) {
    const j = (i + 2) % ring.length;
    if ((ring[j]! - ring[i]!) * (mz - ring[i + 1]!) - (ring[j + 1]! - ring[i + 1]!) * (mx - ring[i]!) < 0.5) return null;
  }
  const edge = offsetRing(ring, OVERHANG);
  for (let i = 0; i < edge.length; i += 2) {
    const j = (i + 2) % edge.length;
    face(out, [[edge[i]!, eave, edge[i + 1]!], [edge[j]!, eave, edge[j + 1]!], [mx, top, mz]], roofTint, layerIndex.shingle, 7);
  }
  return eave;
};

/** Walls and roofs of one building in the style that suits it. `dx`, `dz` move it, in metres. */
export const addBuilding = (out: MeshWriter, b: Building, dx: number, dz: number, land: AreaKind | undefined, grid?: Float32Array): void => {
  const height = b.parts.reduce((h, p) => Math.max(h, p.top - b.base), 0) / 10;
  const floorArea = b.parts.reduce((a, p) => Math.max(a, Math.abs(ringArea2(p.ring)) / 200), 0);
  addParts(out, b, dx, dz, chooseStyle(b, height, floorArea, land, hash2(b.id, 1)), grid);
};

interface Solid { part: Part; over?: Over | undefined; slope?: Over | undefined; ring: number[]; holes: number[][]; from: number; top: number; x0: number; x1: number; z0: number; z1: number }
const within = (s: Solid, x: number, z: number) =>
  x > s.x0 && x < s.x1 && z > s.z0 && z < s.z1 && inside(s.ring, x, z) && !s.holes.some((h) => inside(h, x, z));

/** Top of the solid mass standing at this point from `foot` upwards, or `foot` when there is none. */
const covered = (solids: readonly Solid[], self: Solid, x: number, z: number, foot: number): number => {
  let top = foot;
  for (const s of solids) {
    if (s === self || s.from > foot + 0.05 || (!s.slope && s.top <= top) || !within(s, x, z)) continue;
    top = Math.max(top, s.slope ? s.slope(x, z) : s.top);
  }
  return top;
};

export const addParts = (out: MeshWriter, b: Building, dx: number, dz: number, common: Style, grid?: Float32Array, shape: Shaping = {}): void => {
  const base = b.base / 10;
  const metres = (ring: readonly number[]) => ring.map((v, i) => v / 10 + (i % 2 ? dz : dx));
  const solids: Solid[] = [];
  for (const part of b.parts.length > 1 ? [...b.parts].sort((p, q) => p.top - q.top) : b.parts) {
    const from = part.bottom === undefined ? base : part.bottom / 10;
    if (part.ring.length < 6 || part.top / 10 <= from) continue;
    const roof = shape.slopeOf?.(part);
    const s: Solid = { part, over: roof?.over, slope: roof && ((x, z) => Math.min(roof.cap, roof.over(x, z))), ring: metres(part.ring), holes: (part.holes ?? []).filter((h) => h.length >= 6).map(metres), from, top: part.top / 10, x0: Infinity, x1: -Infinity, z0: Infinity, z1: -Infinity };
    for (let i = 0; i < s.ring.length; i += 2) {
      s.x0 = Math.min(s.x0, s.ring[i]!); s.x1 = Math.max(s.x1, s.ring[i]!); s.z0 = Math.min(s.z0, s.ring[i + 1]!); s.z1 = Math.max(s.z1, s.ring[i + 1]!);
    }
    solids.push(s);
  }
  const several = solids.length > 1;
  solids.forEach((s, k) => {
    const { holes, from, slope } = s;
    const style = shape.styleOf?.(s.part) ?? common;
    const tint = pick(style.tints, hash2(b.id, 2));
    const roofTint = style.roof?.tint ?? pick(style.pitched ? SHINGLES : ROOFS, hash2(b.id, 3));
    const raised = from > base;
    // Stacked parts often share a wall line; taller ones sit a few centimetres proud so they do not flicker.
    const ring = k > 0 ? offsetRing(s.ring, Math.min(k, 8) * RAISE) : s.ring;
    let top = s.top;
    if (slope) { top = -Infinity; for (let i = 0; i < ring.length; i += 2) top = Math.max(top, slope(ring[i]!, ring[i + 1]!)); }
    let foot = from;
    if (grid && !raised) for (let i = 0; i < ring.length; i += 2) foot = Math.min(foot, gridHeight(grid, ring[i]! - dx, ring[i + 1]! - dz) - 0.3);
    const eave = style.pitched && !raised && holes.length === 0 ? addPitchedRoof(out, ring, base, top, tint, roofTint, hash2(b.id, 4) < 0.4) : null;
    if (eave === null && !(several && roofHidden(solids, s))) addFlat(out, ring, holes, top, style.pitched ? [214, 208, 200] : roofTint, false, style.roof?.layer, slope, s.over, shape.shine);
    if (raised) addFlat(out, ring, holes, from, tint, true);
    const door = style.door && !raised ? (Math.floor(hash2(b.id, 5) * (ring.length / 2)) * 2) : -1;
    [s.ring, ...holes].forEach((outline, n) => {
      // Walls shared with a neighbouring part are inside the building: draw only what rises above it.
      const footOf = (i: number): number | null => {
        const j = (i + 2) % outline.length;
        const ax = outline[i]!, az = outline[i + 1]!, ex = outline[j]! - ax, ez = outline[j + 1]! - az;
        const l = Math.hypot(ex, ez) || 1, ox = (ez / l) * 0.12, oz = (-ex / l) * 0.12;
        let start = Infinity, hidden = true;
        for (const t of [0.04, 0.35, 0.65, 0.96]) {
          const x = ax + ex * t, z = az + ez * t, there = covered(solids, s, x + ox, z + oz, from);
          start = Math.min(start, there);
          if (start <= from) return foot;
          // Neighbours on one slope differ a little across the gap between the samples.
          if (there < (slope ? slope(x, z) - 0.25 : top - 0.02)) hidden = false;
        }
        return hidden ? null : start - 0.02;
      };
      addWalls(out, n === 0 ? ring : outline, from, foot, eave ?? top, raised ? { ...style, shop: false } : style, tint, door, several && eave === null ? footOf : undefined, shape, slope);
    });
  });
};

/** True when a taller part stands over the whole roof. Checks the corners and the middle of each edge. */
const roofHidden = (solids: readonly Solid[], s: Solid): boolean => {
  const { ring } = s;
  if (s.slope) return false;
  let cx = 0, cz = 0;
  for (let i = 0; i < ring.length; i += 2) { cx += ring[i]!; cz += ring[i + 1]!; }
  cx /= ring.length / 2; cz /= ring.length / 2;
  return solids.some((o) => {
    if (o === s || o.slope || o.top <= s.top || o.from > s.top || o.holes.length > 0 || o.x0 > s.x0 + 0.1 || o.x1 < s.x1 - 0.1 || o.z0 > s.z0 + 0.1 || o.z1 < s.z1 - 0.1) return false;
    for (let i = 0; i < ring.length; i += 2) {
      const j = (i + 2) % ring.length;
      for (const [x, z] of [[ring[i]!, ring[i + 1]!], [(ring[i]! + ring[j]!) / 2, (ring[i + 1]! + ring[j + 1]!) / 2]] as const) {
        const l = Math.hypot(cx - x, cz - z) || 1;
        if (!within(o, x + ((cx - x) / l) * 0.1, z + ((cz - z) / l) * 0.1)) return false;
      }
    }
    return true;
  });
};
