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
}
const PALE: Rgb[] = [[255, 255, 255], [255, 246, 230], [236, 240, 244]];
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
): void => {
  const shopTop = style.shop ? (top - base < SHOP_HEIGHT * 1.5 ? top : base + SHOP_HEIGHT) : 0;
  const rows = Math.max(1, Math.round((top - base) / (style.tall / style.storeys))) / style.storeys;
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
    const lit = light((bz - az) / l, 0, (ax - bx) / l);
    const bay = style.wide / style.bays;
    const skin = style.sides && Math.abs(bz - az) > Math.abs(bx - ax) ? style.sides : style.wall;
    // Whole window bays only; stubs show blank wall.
    const u = l < bay * 0.6 ? (l / style.wide) * 0.5 : Math.max(1, Math.round(l / bay)) / style.bays;
    if (style.door) {
      const here = i === door && l > 2.2;
      wall(ax, az, bx, bz, foot, top, here ? 1 : l / 8, 0, here ? 1 : (top - foot) / 8, here ? 'garage' : 'plain', lit);
      continue;
    }
    const below = ((foot - base) * rows) / (top - base);
    if (style.flow) {
      const id = layerIndex[style.wall], v0 = (foot - base) / style.tall, v1 = (top - base) / style.tall;
      out.quad(
        out.vert(bx, foot, bz, -run / style.wide, v0, tint, lit * FOOT_SHADE, id), out.vert(ax, foot, az, (l - run) / style.wide, v0, tint, lit * FOOT_SHADE, id),
        out.vert(ax, top, az, (l - run) / style.wide, v1, tint, lit, id), out.vert(bx, top, bz, -run / style.wide, v1, tint, lit, id),
      );
      continue;
    }
    // Small steps between roofs are kerbs and plant rooms, not storeys.
    if (foot > lowest && top - foot < 3.5) { wall(ax, az, bx, bz, foot, top, l / 8, 0, (top - foot) / 8, 'plain', lit, KERB); continue; }
    if (!shopTop || foot > lowest) { wall(ax, az, bx, bz, foot, top, u, below, rows, skin, lit); continue; }
    wall(ax, az, bx, bz, foot, shopTop, l < 3 ? 0.03 : Math.max(1, Math.round(l / 6.4)) / 2, 0, 1, 'shopfront', lit);
    if (shopTop < top) wall(ax, az, bx, bz, shopTop, top, u, 0, Math.max(1, Math.round((top - shopTop) / (style.tall / style.storeys))) / style.storeys, skin, lit);
  }
};

/** Roof, or with `down` the underside of a raised part. */
const addFlat = (out: MeshWriter, ring: readonly number[], holes: readonly number[][], y: number, tint: Rgb, down = false): void => {
  const flat = ring.concat(...holes);
  const starts: number[] = [];
  let at = ring.length / 2;
  for (const hole of holes) { starts.push(at); at += hole.length / 2; }
  const lit = down ? 0.5 : light(0, 1, 0);
  const layer = down ? layerIndex.plain : layerIndex.roof;
  const first = out.vert(flat[0]!, y, flat[1]!, flat[0]! / 18, flat[1]! / 18, tint, lit, layer);
  for (let i = 2; i < flat.length; i += 2) out.vert(flat[i]!, y, flat[i + 1]!, flat[i]! / 18, flat[i + 1]! / 18, tint, lit, layer);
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

interface Solid { ring: number[]; holes: number[][]; from: number; top: number; x0: number; x1: number; z0: number; z1: number }
const within = (s: Solid, x: number, z: number) =>
  x > s.x0 && x < s.x1 && z > s.z0 && z < s.z1 && inside(s.ring, x, z) && !s.holes.some((h) => inside(h, x, z));

/** Top of the solid mass standing at this point from `foot` upwards, or `foot` when there is none. */
const covered = (solids: readonly Solid[], self: Solid, x: number, z: number, foot: number): number => {
  let top = foot;
  for (const s of solids) if (s !== self && s.top > top && s.from <= foot + 0.05 && within(s, x, z)) top = s.top;
  return top;
};

export const addParts = (out: MeshWriter, b: Building, dx: number, dz: number, style: Style, grid?: Float32Array): void => {
  const tint = pick(style.tints, hash2(b.id, 2));
  const roofTint = pick(style.pitched ? SHINGLES : ROOFS, hash2(b.id, 3));
  const base = b.base / 10;
  const metres = (ring: readonly number[]) => ring.map((v, i) => v / 10 + (i % 2 ? dz : dx));
  const solids: Solid[] = [];
  for (const part of b.parts.length > 1 ? [...b.parts].sort((p, q) => p.top - q.top) : b.parts) {
    const from = part.bottom === undefined ? base : part.bottom / 10;
    if (part.ring.length < 6 || part.top / 10 <= from) continue;
    const s: Solid = { ring: metres(part.ring), holes: (part.holes ?? []).filter((h) => h.length >= 6).map(metres), from, top: part.top / 10, x0: Infinity, x1: -Infinity, z0: Infinity, z1: -Infinity };
    for (let i = 0; i < s.ring.length; i += 2) {
      s.x0 = Math.min(s.x0, s.ring[i]!); s.x1 = Math.max(s.x1, s.ring[i]!); s.z0 = Math.min(s.z0, s.ring[i + 1]!); s.z1 = Math.max(s.z1, s.ring[i + 1]!);
    }
    solids.push(s);
  }
  const several = solids.length > 1;
  solids.forEach((s, k) => {
    const { holes, from, top } = s;
    const raised = from > base;
    // Stacked parts often share a wall line; taller ones sit a few centimetres proud so they do not flicker.
    const ring = k > 0 ? offsetRing(s.ring, Math.min(k, 8) * RAISE) : s.ring;
    let foot = from;
    if (grid && !raised) for (let i = 0; i < ring.length; i += 2) foot = Math.min(foot, gridHeight(grid, ring[i]! - dx, ring[i + 1]! - dz) - 0.3);
    const eave = style.pitched && !raised && holes.length === 0 ? addPitchedRoof(out, ring, base, top, tint, roofTint, hash2(b.id, 4) < 0.4) : null;
    if (eave === null && !(several && roofHidden(solids, s))) addFlat(out, ring, holes, top, style.pitched ? [214, 208, 200] : roofTint);
    if (raised) addFlat(out, ring, holes, from, tint, true);
    const door = style.door && !raised ? (Math.floor(hash2(b.id, 5) * (ring.length / 2)) * 2) : -1;
    [s.ring, ...holes].forEach((outline, n) => {
      // Walls shared with a neighbouring part are inside the building: draw only what rises above it.
      const footOf = (i: number): number | null => {
        const j = (i + 2) % outline.length;
        const ax = outline[i]!, az = outline[i + 1]!, ex = outline[j]! - ax, ez = outline[j + 1]! - az;
        const l = Math.hypot(ex, ez) || 1, ox = (ez / l) * 0.12, oz = (-ex / l) * 0.12;
        let start = Infinity;
        for (const t of [0.04, 0.35, 0.65, 0.96]) {
          start = Math.min(start, covered(solids, s, ax + ex * t + ox, az + ez * t + oz, from));
          if (start <= from) return foot;
        }
        return start >= top - 0.02 ? null : start - 0.02;
      };
      addWalls(out, n === 0 ? ring : outline, from, foot, eave ?? top, raised ? { ...style, shop: false } : style, tint, door, several && eave === null ? footOf : undefined);
    });
  });
};

/** True when a taller part stands over the whole roof. Checks the corners and the middle of each edge. */
const roofHidden = (solids: readonly Solid[], s: Solid): boolean => {
  const { ring } = s;
  let cx = 0, cz = 0;
  for (let i = 0; i < ring.length; i += 2) { cx += ring[i]!; cz += ring[i + 1]!; }
  cx /= ring.length / 2; cz /= ring.length / 2;
  return solids.some((o) => {
    if (o === s || o.top <= s.top || o.from > s.top || o.holes.length > 0 || o.x0 > s.x0 + 0.1 || o.x1 < s.x1 - 0.1 || o.z0 > s.z0 + 0.1 || o.z1 < s.z1 - 0.1) return false;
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
