import { TILE_SIZE } from '../../contracts/index.ts';
import type { AreaKind, RoadClass, RoadLine, TileData } from '../../contracts/index.ts';
import { hash2 } from '../look.ts';
import { URBAN_CELL, URBAN_SIDE } from './urban.ts';

/** Bare ground: dry prairie outside the built-up area, worn pavement and gravel inside it. */
const PRAIRIE = [156, 151, 98] as const;
const CITY = [158, 154, 143] as const;
const AREA_COLOR: Record<AreaKind, string> = {
  residential: '#93985a', commercial: '#a39e92', industrial: '#a89674', park: '#6c9344', rail: '#7d6c5c', water: '#2b8791',
};
const AREA_ORDER: AreaKind[] = ['residential', 'commercial', 'industrial', 'park', 'rail', 'water'];
/** Highways and major roads share one grey: on bridges they lie across each other at the same height. */
export const ROAD_COLOR: Record<RoadClass, string> = { highway: '#595b60', major: '#595b60', minor: '#67676a', lane: '#8d8674', path: '#c3b898' };
const ROAD_ORDER: RoadClass[] = ['path', 'lane', 'minor', 'major', 'highway'];
/** Metres of sidewalk or shoulder on each side. */
const EDGE: Record<RoadClass, number> = { highway: 1.5, major: 2.5, minor: 2, lane: 0, path: 0 };
const EDGE_COLOR: Record<RoadClass, string> = { highway: '#a39a7c', major: '#b3ad9c', minor: '#aca794', lane: '', path: '' };
const FULL = TILE_SIZE * 10;

type Ctx = OffscreenCanvasRenderingContext2D;

const trace = (ctx: Ctx, pts: readonly number[]) => {
  ctx.moveTo(pts[0]!, pts[1]!);
  for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i]!, pts[i + 1]!);
};

/** No lane markings: the data cuts roads into short pieces, so lines kept stopping and starting. */
const drawRoads = (ctx: Ctx, roads: readonly RoadLine[]) => {
  const flat = roads.filter((r) => !r.deck && r.pts.length >= 4);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const stroke = (r: RoadLine, width: number, color: string) => {
    ctx.beginPath();
    trace(ctx, r.pts);
    ctx.lineWidth = width * 10;
    ctx.strokeStyle = color;
    ctx.stroke();
  };
  for (const cls of ROAD_ORDER) for (const r of flat) if (r.cls === cls && EDGE[cls] > 0) stroke(r, r.width + 2 * EDGE[cls], EDGE_COLOR[cls]);
  for (const cls of ROAD_ORDER) for (const r of flat) if (r.cls === cls) stroke(r, r.width, ROAD_COLOR[cls]);
};

/** Breaks up flat colour: broad dry and lush patches plus fine grain, continuous across tiles. */
const weather = (data: Uint8ClampedArray, size: number, ix: number, iz: number) => {
  const metre = TILE_SIZE / size;
  const PATCH = 20;
  const cells = TILE_SIZE / PATCH;
  const lattice = new Float32Array((cells + 1) * (cells + 1));
  for (let j = 0; j <= cells; j++) for (let i = 0; i <= cells; i++) lattice[j * (cells + 1) + i] = hash2(ix * cells + i, iz * cells + j) - 0.5;
  // Cheap repeatable grain; hashing a million pixels would cost more than the painting.
  let seed = (Math.imul(ix + 1, 7919) ^ Math.imul(iz + 1, 104729)) | 1;
  for (let y = 0, at = 0; y < size; y++) {
    const gz = ((y + 0.5) * metre) / PATCH, j = Math.floor(gz), v = gz - j;
    for (let x = 0; x < size; x++, at += 4) {
      const gx = ((x + 0.5) * metre) / PATCH, i = Math.floor(gx), u = gx - i;
      const k = j * (cells + 1) + i;
      const broad = (lattice[k]! * (1 - u) + lattice[k + 1]! * u) * (1 - v) + (lattice[k + cells + 1]! * (1 - u) + lattice[k + cells + 2]! * u) * v;
      seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
      const grain = ((seed >>> 0) / 4294967296 - 0.5) * 0.13;
      const r = data[at]!, g = data[at + 1]!, b = data[at + 2]!;
      // Plants and soil vary far more than pavement and water, which are bluer.
      const plant = Math.min(1, Math.max(0.15, (g - b) / 50));
      const f = 1 + grain + broad * 0.3 * plant;
      data[at] = r * f * (1 + broad * 0.12 * plant);
      data[at + 1] = g * f;
      data[at + 2] = b * f;
    }
  }
};

export type GroundJob = Pick<TileData, 'ix' | 'iz' | 'areas' | 'roads'> & {
  /** Roads of neighbouring tiles that may reach over the border, in this tile's coordinates. */
  nearby: RoadLine[];
  /** Where bridges lie on or just above the ground: the road and its verge are painted underneath. */
  low: RoadLine[];
  /** How built-up the ground is, 0…255: see urban.ts. */
  urban: Uint8Array;
};
/** One square of ground colours, row 0 = north. */
export const paintGround = (job: GroundJob, size: number): Uint8Array<ArrayBuffer> => {
  const ctx = new OffscreenCanvas(size, size).getContext('2d', { willReadFrequently: true, alpha: false });
  if (!ctx) throw new Error('This browser cannot paint the ground textures (no OffscreenCanvas 2D).');
  ctx.scale(size / FULL, size / FULL);
  // A few cells enlarged smoothly, one cell beyond each edge so neighbouring tiles match.
  const small = new OffscreenCanvas(URBAN_SIDE, URBAN_SIDE);
  const base = small.getContext('2d')!;
  const cells = base.createImageData(URBAN_SIDE, URBAN_SIDE);
  job.urban.forEach((u, i) => {
    for (let c = 0; c < 3; c++) cells.data[i * 4 + c] = PRAIRIE[c]! + ((CITY[c]! - PRAIRIE[c]!) * u) / 255;
    cells.data[i * 4 + 3] = 255;
  });
  base.putImageData(cells, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(small, -URBAN_CELL * 10, -URBAN_CELL * 10, URBAN_SIDE * URBAN_CELL * 10, URBAN_SIDE * URBAN_CELL * 10);
  for (const kind of AREA_ORDER) for (const area of job.areas) {
    if (area.kind !== kind || area.ring.length < 6) continue;
    ctx.beginPath();
    for (const ring of [area.ring, ...(area.holes ?? [])]) { trace(ctx, ring); ctx.closePath(); }
    ctx.fillStyle = AREA_COLOR[kind];
    ctx.fill('evenodd');
  }
  drawRoads(ctx, [...job.roads, ...job.nearby, ...job.low]);
  const { data } = ctx.getImageData(0, 0, size, size);
  weather(data, size, job.ix, job.iz);
  return new Uint8Array(data.buffer as ArrayBuffer, data.byteOffset, data.byteLength);
};
