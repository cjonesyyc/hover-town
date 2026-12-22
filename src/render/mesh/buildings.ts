import earcut from 'earcut';
import { ringArea2 } from '../../contracts/index.ts';
import type { AreaKind, Building, TileData } from '../../contracts/index.ts';
import { hash2, light, TALL, type Rgb } from '../look.ts';
import { layerIndex, TALL_FLAG, type LayerName } from './layers.ts';
import { inside, offsetRing, orientedBox } from './rings.ts';
import { gridHeight } from './terrain.ts';
import type { MeshWriter } from './writer.ts';

interface Style {
  wall: LayerName;
  tints: readonly Rgb[];
  /** Metres covered by one texture repeat, and how many whole window bays or storeys that holds. */
  wide: number;
  bays: number;
  tall: number;
  storeys: number;
  shop?: boolean;
  pitched?: boolean;
  door?: boolean;
}
const PALE: Rgb[] = [[255, 255, 255], [255, 246, 230], [236, 240, 244]];
const grid4 = { wide: 13.6, bays: 4, tall: 14, storeys: 4 };
const STYLES = {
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

const addWalls = (out: MeshWriter, ring: readonly number[], base: number, foot: number, top: number, style: Style, tint: Rgb, flag: number, door: number): void => {
  const shopTop = style.shop ? (top - base < SHOP_HEIGHT * 1.5 ? top : base + SHOP_HEIGHT) : 0;
  const rows = Math.max(1, Math.round((top - base) / (style.tall / style.storeys))) / style.storeys;
  const wall = (ax: number, az: number, bx: number, bz: number, y0: number, y1: number, u: number, v0: number, v1: number, layer: LayerName, lit: number) => {
    const low = lit * (y0 === foot ? FOOT_SHADE : FOOT_SHADE + (1 - FOOT_SHADE) * Math.min(1, (y0 - foot) / (top - foot)));
    const id = layerIndex[layer] + flag;
    out.quad(
      out.vert(bx, y0, bz, 0, v0, tint, low, id), out.vert(ax, y0, az, u, v0, tint, low, id),
      out.vert(ax, y1, az, u, v1, tint, lit, id), out.vert(bx, y1, bz, 0, v1, tint, lit, id),
    );
  };
  for (let i = 0; i < ring.length; i += 2) {
    const j = (i + 2) % ring.length;
    const ax = ring[i]!, az = ring[i + 1]!, bx = ring[j]!, bz = ring[j + 1]!;
    const l = Math.hypot(bx - ax, bz - az);
    if (l < 0.01) continue;
    const lit = light((bz - az) / l, 0, (ax - bx) / l);
    const bay = style.wide / style.bays;
    // Whole window bays only; stubs show blank wall.
    const u = l < bay * 0.6 ? (l / style.wide) * 0.5 : Math.max(1, Math.round(l / bay)) / style.bays;
    if (style.door) {
      const here = i === door && l > 2.2;
      wall(ax, az, bx, bz, foot, top, here ? 1 : l / 8, 0, here ? 1 : (top - foot) / 8, here ? 'garage' : 'plain', lit);
      continue;
    }
    const below = ((foot - base) * rows) / (top - base);
    if (!shopTop) { wall(ax, az, bx, bz, foot, top, u, below, rows, style.wall, lit); continue; }
    wall(ax, az, bx, bz, foot, shopTop, l < 3 ? 0.03 : Math.max(1, Math.round(l / 6.4)) / 2, 0, 1, 'shopfront', lit);
    if (shopTop < top) wall(ax, az, bx, bz, shopTop, top, u, 0, Math.max(1, Math.round((top - shopTop) / (style.tall / style.storeys))) / style.storeys, style.wall, lit);
  }
};

/** Roof, or with `down` the underside of a raised part. */
const addFlat = (out: MeshWriter, ring: readonly number[], holes: readonly number[][], y: number, tint: Rgb, flag: number, down = false): void => {
  const flat = ring.concat(...holes);
  const starts: number[] = [];
  let at = ring.length / 2;
  for (const hole of holes) { starts.push(at); at += hole.length / 2; }
  const lit = down ? 0.5 : light(0, 1, 0);
  const layer = (down ? layerIndex.plain : layerIndex.roof) + flag;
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

/** Walls and roofs of one building. `dx`, `dz` move it, in metres. */
export const addBuilding = (out: MeshWriter, b: Building, dx: number, dz: number, land: AreaKind | undefined, grid?: Float32Array): void => {
  const height = b.parts.reduce((h, p) => Math.max(h, p.top - b.base), 0) / 10;
  const floorArea = b.parts.reduce((a, p) => Math.max(a, Math.abs(ringArea2(p.ring)) / 200), 0);
  const style: Style = chooseStyle(b, height, floorArea, land, hash2(b.id, 1));
  const tint = pick(style.tints, hash2(b.id, 2));
  const roofTint = pick(style.pitched ? SHINGLES : ROOFS, hash2(b.id, 3));
  const flag = height > TALL ? TALL_FLAG : 0;
  const base = b.base / 10;
  const metres = (ring: readonly number[]) => ring.map((v, i) => v / 10 + (i % 2 ? dz : dx));
  const parts = b.parts.length > 1 ? [...b.parts].sort((p, q) => p.top - q.top) : b.parts;
  parts.forEach((part, k) => {
    const raised = part.bottom !== undefined;
    const from = raised ? part.bottom! / 10 : base;
    if (part.ring.length < 6 || part.top / 10 <= from) return;
    let ring = metres(part.ring);
    // Stacked parts often share a wall line; taller ones sit a few centimetres proud so they do not flicker.
    if (k > 0) ring = offsetRing(ring, Math.min(k, 8) * RAISE);
    const holes = (part.holes ?? []).filter((h) => h.length >= 6).map(metres);
    const top = part.top / 10;
    let foot = from;
    if (grid && !raised) for (let i = 0; i < ring.length; i += 2) foot = Math.min(foot, gridHeight(grid, ring[i]! - dx, ring[i + 1]! - dz) - 0.3);
    const eave = style.pitched && !raised && holes.length === 0 ? addPitchedRoof(out, ring, base, top, tint, roofTint, hash2(b.id, 4) < 0.4) : null;
    if (eave === null) addFlat(out, ring, holes, top, style.pitched ? [214, 208, 200] : roofTint, flag);
    if (raised) addFlat(out, ring, holes, from, tint, flag, true);
    const door = style.door && !raised ? (Math.floor(hash2(b.id, 5) * (ring.length / 2)) * 2) : -1;
    for (const outline of [ring, ...holes]) addWalls(out, outline, from, foot, eave ?? top, raised ? { ...style, shop: false } : style, tint, flag, door);
  });
};

export const addBuildings = (out: MeshWriter, tile: TileData, grid: Float32Array): void => {
  const land = tile.areas.filter((a) => a.kind === 'commercial' || a.kind === 'industrial' || a.kind === 'residential');
  for (const b of tile.buildings) {
    const ring = b.parts[0]?.ring;
    if (!ring) continue;
    const zone = b.kind === 'other' ? land.find((a) => inside(a.ring, ring[0]!, ring[1]!))?.kind : undefined;
    addBuilding(out, b, 0, 0, zone, grid);
  }
};
