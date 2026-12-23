import * as THREE from 'three';
import { createRng } from '../contracts/index.ts';
import { LAYERS, type LayerName } from './mesh/layers.ts';
import { ROAD_PALE, type Rgb } from './look.ts';

const SIZE = 64;

/** Small pixel canvas. y = 0 is the bottom row, matching texture coordinates. */
class Pixels {
  readonly data = new Uint8Array(SIZE * SIZE * 4);
  private readonly rng: () => number;
  constructor(seed: number) { this.rng = createRng(seed); }
  /** `grain` is the brightness spread, 0…1. */
  rect(x: number, y: number, w: number, h: number, [r, g, b]: Rgb, grain = 0, alpha = 255): this {
    for (let j = Math.max(0, y); j < Math.min(SIZE, y + h); j++) {
      for (let i = Math.max(0, x); i < Math.min(SIZE, x + w); i++) this.dot(i, j, [r, g, b], 1 + (this.rng() - 0.5) * grain, alpha);
    }
    return this;
  }
  dot(x: number, y: number, [r, g, b]: Rgb, k = 1, alpha = 255): void {
    if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) return;
    this.data.set([Math.min(255, r * k), Math.min(255, g * k), Math.min(255, b * k), alpha], (y * SIZE + x) * 4);
  }
  fill(color: Rgb, grain = 0): this { return this.rect(0, 0, SIZE, SIZE, color, grain); }
  pick<T>(list: readonly T[]): T { return list[Math.floor(this.rng() * list.length)]!; }
  random(): number { return this.rng(); }
}
type Paint = (p: Pixels) => void;

const grid = (step: number, each: (x: number, y: number) => void) => {
  for (let y = 0; y < SIZE; y += step) for (let x = 0; x < SIZE; x += step) each(x, y);
};
const curtain = (panes: readonly Rgb[], frame: Rgb, spandrel: Rgb): Paint => (p) => {
  p.fill(frame, 0.05);
  grid(16, (x, y) => {
    p.rect(x + 2, y, 14, 3, spandrel, 0.06);
    for (const dx of [2, 9]) {
      const pane = p.pick(panes);
      p.rect(x + dx, y + 3, dx === 2 ? 6 : 7, 13, pane, 0.05);
      // A diagonal glint on some panes.
      if (p.random() < 0.3) for (let i = 0; i < 6; i++) p.dot(x + dx + i, y + 6 + i, pane, 1.25);
    }
  });
};
const GLASS_DARK: Rgb = [84, 106, 126];
const punched = (wall: Rgb, w: number, h: number, sill: Rgb): Paint => (p) => {
  p.fill(wall, 0.09);
  grid(16, (x, y) => {
    const left = x + ((16 - w) >> 1);
    p.rect(left - 1, y + 3, w + 2, 1, sill, 0.05);
    p.rect(left, y + 4, w, h, p.random() < 0.18 ? [186, 176, 140] : GLASS_DARK, 0.12);
    p.rect(left, y + 4 + h - 2, w, 2, [118, 142, 160], 0.05);
  });
};

/** Windows that shift half a bay every storey, like stacked boxes. `w` of each 16 is glass. */
const stagger = (frame: Rgb, panes: readonly Rgb[], w: number, h: number): Paint => (p) => {
  p.fill(frame, 0.1);
  grid(16, (x, y) => {
    const left = x + ((y / 16) % 2 ? 8 : 0) + ((16 - w) >> 1);
    const pane = p.pick(panes);
    // A window past the right edge carries on at the left, so the pattern repeats without a seam.
    for (const at of [left, left - SIZE]) p.rect(at, y + 3, w, h, pane, 0.05).rect(at, y + 3 + h, w, 1, [198, 206, 210], 0.04).rect(at + (w >> 1), y + 3, 1, h, frame);
  });
};

/**
 * Hexagons, each split into three four-sided panels, 7 by 8 to the picture so it repeats without a seam.
 * Panes come in clusters: a hexagon is likelier to have some next to one that has. `share` is how many hexagons do.
 */
const hexagons = (share: number): Paint => (p) => {
  const NX = 7, NY = 8, w = SIZE / NX, h = SIZE / NY;
  const PANES: Rgb[] = [[134, 156, 172], [104, 132, 152], [158, 178, 186], [134, 156, 172], [104, 132, 152], [76, 94, 108]];
  const wild = Array.from({ length: NX * NY }, () => p.random());
  const cells = wild.map((v, i) => {
    const glassy = (v + wild[(i + 1) % wild.length]!) / 2 < share;
    return { turn: p.random() < 0.5 ? 0 : 1, panels: [0, 1, 2].map((): Rgb => (glassy && p.random() < 0.45 + share * 0.5 ? p.pick(PANES) : [251, 251, 250])) };
  });
  const owner = (x: number, y: number) => {
    let best = Infinity, id = 0, angle = 0;
    const row = Math.floor(y / h);
    for (let j = row - 1; j <= row + 1; j++) for (let i = -1; i <= NX; i++) {
      const cx = (i + (((j % 2) + 2) % 2 ? 1 : 0.5)) * w, cy = (j + 0.5) * h, d = Math.hypot(x - cx, y - cy);
      if (d < best) { best = d; id = (((j % NY) + NY) % NY) * NX + ((i % NX) + NX) % NX; angle = Math.atan2(y - cy, x - cx); }
    }
    const third = Math.floor(((angle + Math.PI / 6 + (cells[id]!.turn * Math.PI) / 3 + 4 * Math.PI) / (2 * Math.PI)) * 3) % 3;
    return { key: id * 3 + third, color: cells[id]!.panels[third]! };
  };
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const here = owner(x + 0.5, y + 0.5), left = owner(x + 1.5, y + 0.5), up = owner(x + 0.5, y + 1.5);
    const pane = here.color[0] < 200;
    // A thin joint, faint between white panels and pale between panes.
    if (here.key !== left.key || here.key !== up.key) p.dot(x, y, pane ? [186, 196, 202] : [239, 241, 241]);
    else p.dot(x, y, here.color, 1 + (p.random() - 0.5) * 0.03);
  }
};
/** Smooth curtain wall: runs of panes, a line at every floor and an upright every 1.5 m. */
const smooth = (panes: readonly Rgb[], floor: Rgb, upright: Rgb, run: number): Paint => (p) => {
  grid(16, (x, y) => { if (x === 0) for (let i = 0; i < SIZE; i += run) p.rect(i, y, run, 16, p.pick(panes), 0.03); });
  for (let y = 0; y < SIZE; y += 16) p.rect(0, y, SIZE, 1, floor, 0.03);
  for (let x = 0; x < SIZE; x += 8) p.rect(x, 0, 1, SIZE, upright, 0.03);
};

/** Landing pad: dark disc, bright ring and a big letter. */
const pad = (mark: Rgb, letter: readonly string[]): Paint => (p) => {
  p.fill([84, 86, 90], 0.12);
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const r = Math.hypot(x - 31.5, y - 31.5);
    if (r > 24 && r < 28) p.dot(x, y, mark, 1);
  }
  letter.forEach((row, j) => [...row].forEach((c, i) => { if (c === '#') p.rect(22 + i * 4, 42 - j * 4, 4, 4, mark, 0.04); }));
};

const PAINT: Record<LayerName, Paint> = {
  glassBlue: curtain([[104, 156, 194], [114, 168, 204], [96, 146, 186], [130, 182, 212]], [204, 216, 222], [84, 124, 156]),
  glassGreen: curtain([[104, 160, 160], [114, 172, 168], [96, 150, 152], [130, 184, 176]], [196, 212, 204], [80, 126, 126]),
  ribbon: (p) => {
    p.fill([232, 226, 210], 0.07);
    grid(16, (x, y) => {
      p.rect(x, y + 6, 16, 7, [98, 126, 150], 0.1).rect(x, y + 11, 16, 2, [134, 164, 186], 0.05).rect(x, y + 5, 16, 1, [190, 182, 166]);
      p.rect(x + 15, y + 6, 1, 7, [150, 156, 158]);
    });
  },
  concrete: punched([222, 214, 198], 8, 9, [184, 176, 160]),
  brick: (p) => {
    p.fill([164, 96, 72], 0.14);
    for (let y = 0; y < SIZE; y += 4) {
      p.rect(0, y, SIZE, 1, [150, 112, 92], 0.1);
      for (let x = (y / 4) % 2 ? 4 : 0; x < SIZE; x += 8) p.rect(x, y, 1, 4, [148, 108, 88]);
    }
    grid(16, (x, y) => {
      p.rect(x + 4, y + 3, 8, 1, [206, 190, 160]).rect(x + 4, y + 4, 8, 9, GLASS_DARK, 0.1);
      p.rect(x + 7, y + 4, 1, 9, [214, 204, 184]).rect(x + 4, y + 13, 8, 1, [196, 170, 140]);
    });
  },
  shopfront: (p) => {
    p.fill([198, 186, 162], 0.06);
    const signs: Rgb[] = [[60, 110, 120], [196, 150, 60], [84, 104, 70], [120, 88, 110]];
    for (let x = 0; x < SIZE; x += 32) {
      p.rect(x + 2, 4, 28, 34, [74, 100, 116], 0.1).rect(x + 2, 34, 28, 4, [118, 150, 164], 0.05);
      p.rect(x + 15, 4, 2, 34, [206, 200, 184]).rect(x + 18, 2, 9, 28, [52, 64, 74], 0.1);
      const sign = p.pick(signs);
      p.rect(x, 42, 32, 12, sign, 0.06);
      for (let i = 5; i < 27; i += 1 + Math.ceil(p.random() * 2)) p.rect(x + i, 46, 1, 4, [238, 230, 208]);
    }
    p.rect(0, 0, SIZE, 2, [130, 124, 112], 0.1);
  },
  siding: (p) => {
    p.fill([226, 218, 200], 0.04);
    for (let y = 0; y < SIZE; y += 4) p.rect(0, y, SIZE, 1, [196, 188, 170], 0.03);
    grid(32, (x, y) => {
      p.rect(x + 9, y + 9, 14, 14, [246, 244, 236]).rect(x + 11, y + 11, 10, 10, [66, 84, 100], 0.12).rect(x + 15, y + 11, 1, 10, [246, 244, 236]);
    });
  },
  garage: (p) => {
    p.fill([206, 198, 182], 0.05);
    p.rect(10, 0, 44, 44, [232, 230, 222], 0.03);
    for (let y = 0; y < 44; y += 9) p.rect(10, y, 44, 1, [168, 166, 160]);
  },
  metal: (p) => {
    p.fill([172, 180, 184], 0.05);
    for (let x = 0; x < SIZE; x += 4) p.rect(x, 0, 1, SIZE, [136, 146, 152], 0.05);
    for (const x of [6, 38]) p.rect(x, 44, 20, 8, [82, 98, 110], 0.1);
  },
  sandstone: (p) => {
    punched([206, 178, 132], 7, 10, [226, 206, 168])(p);
    for (let y = 0; y < SIZE; y += 16) p.rect(0, y, SIZE, 1, [176, 148, 106], 0.08);
  },
  roof: (p) => {
    p.fill([158, 154, 146], 0.12);
    for (let i = 0; i < 14; i++) p.rect(p.random() * 60 | 0, p.random() * 60 | 0, 6, 4, [146, 142, 134], 0.12);
    p.rect(8, 10, 12, 9, [112, 114, 114], 0.08).rect(9, 12, 10, 7, [188, 190, 188], 0.06).rect(42, 40, 8, 8, [176, 180, 180], 0.06).rect(43, 41, 6, 6, [96, 100, 104]);
  },
  shingle: (p) => {
    p.fill([150, 142, 136], 0.16);
    for (let y = 0; y < SIZE; y += 4) {
      p.rect(0, y, SIZE, 1, [104, 98, 96], 0.12);
      for (let x = (y / 4) % 2 ? 5 : 0; x < SIZE; x += 9) p.rect(x, y, 1, 4, [122, 114, 110]);
    }
  },
  // Bare on purpose: no lane or edge lines anywhere.
  asphalt: (p) => {
    p.fill([ROAD_PALE, ROAD_PALE, ROAD_PALE], 0.13);
  },
  plain: (p) => { p.fill([182, 176, 162], 0.1).rect(0, 0, SIZE, 1, [150, 144, 132]).rect(0, 0, 1, SIZE, [150, 144, 132]); },
  // Quarter sections and suburbs beyond the map, 10 m to a pixel.
  field: (p) => {
    const crops: Rgb[] = [[147, 152, 90], [164, 152, 98], [130, 144, 82], [180, 162, 106], [152, 148, 104]];
    grid(16, (x, y) => { p.rect(x, y, 16, 16, p.pick(crops), 0.12).rect(x, y, 16, 1, [136, 132, 114], 0.1).rect(x, y, 1, 16, [136, 132, 114], 0.1); });
  },
  paint: (p) => { p.fill([246, 246, 246], 0.05); },
  diagrid: (p) => {
    const panes: Rgb[] = [[78, 122, 158], [86, 132, 168], [72, 114, 150], [96, 144, 178]];
    // Six storeys of glass, then the steel triangles across all of them.
    for (let f = 0; f < 6; f++) {
      const y = Math.round((f * SIZE) / 6);
      for (let x = 0; x < SIZE; x += 4) p.rect(x, y, 4, 11, p.pick(panes), 0.05);
      p.rect(0, y, SIZE, 1, [72, 108, 136]);
    }
    for (let y = 0; y < SIZE; y++) for (const x of [y, SIZE - 1 - y]) for (let w = -3; w <= 3; w++) p.dot((x + w + SIZE) % SIZE, y, [222, 230, 234], 1);
    p.rect(0, 0, SIZE, 3, [204, 212, 216]);
  },
  // Brown stone with square blue windows.
  granite: (p) => {
    p.fill([206, 166, 136], 0.08);
    grid(16, (x, y) => {
      p.rect(x, y, 16, 1, [160, 122, 100], 0.05);
      p.rect(x + 3, y + 4, 10, 9, p.pick([[74, 98, 126], [82, 108, 138], [66, 88, 114]]), 0.08).rect(x + 7, y + 4, 1, 9, [150, 118, 98]);
    });
  },
  // Sheet-metal roof with upright seams, tinted gold or silver.
  seam: (p) => { p.fill([236, 236, 236], 0.05); for (let x = 0; x < SIZE; x += 8) p.rect(x, 0, 2, SIZE, [188, 188, 188], 0.04); },
  pixelGlass: stagger([50, 56, 66], [[126, 164, 196], [142, 178, 206], [112, 150, 184], [156, 190, 214]], 14, 10),
  pixelDark: stagger([58, 60, 68], [[164, 182, 200], [146, 168, 190], [120, 142, 166]], 7, 8),
  hexWhite: hexagons(0.34),
  hexGlass: hexagons(0.78),
  // Mirrored blue glass between pale blue rails.
  mirror: (p) => {
    smooth([[84, 114, 146], [94, 126, 160], [106, 140, 174], [78, 106, 138]], [172, 198, 220], [88, 116, 148], 16)(p);
    for (let y = 0; y < SIZE; y += 16) p.rect(0, y + 1, SIZE, 2, [158, 186, 212], 0.03).rect(0, y + 9, SIZE, 1, [116, 146, 176], 0.03);
  },
  // Glazed tiles, half a metre by one, no two quite the same.
  bronze: (p) => {
    for (let y = 0; y < SIZE; y += 8) for (let x = 0; x < SIZE; x += 4) p.rect(x, y, 4, 8, p.pick([[142, 122, 102], [134, 115, 97], [148, 128, 106], [128, 111, 95], [158, 136, 112]]), 0.04);
    for (let y = 0; y < SIZE; y += 8) p.rect(0, y, SIZE, 1, [106, 91, 77], 0.05);
  },
  deepGlass: smooth([[56, 80, 108], [62, 88, 118], [52, 74, 100]], [84, 110, 138], [66, 92, 120], 16),
  // Bands of polished red-brown stone and dark windows.
  redStone: (p) => {
    p.fill([158, 108, 94], 0.05);
    grid(16, (x, y) => {
      p.rect(x, y + 7, 16, 8, [82, 66, 68], 0.05).rect(x, y + 12, 16, 3, [96, 80, 82], 0.04).rect(x + 7, y + 7, 1, 8, [108, 82, 78]).rect(x + 15, y + 7, 1, 8, [108, 82, 78]);
    });
  },
  // Silvery glass, all of one tone, with a broad pale upright every 3 m that lasts into the distance.
  fineGlass: (p) => {
    p.fill([120, 144, 164], 0.03);
    for (let y = 0; y < SIZE; y += 16) p.rect(0, y, SIZE, 1, [107, 130, 150], 0.02);
    for (let x = 0; x < SIZE; x += 16) p.rect(x, 0, 3, SIZE, [164, 182, 195], 0.02);
  },
  padBase: pad([232, 184, 64], ['####.', '#...#', '#...#', '####.', '#...#', '#...#', '####.']),
  padHospital: pad([246, 246, 240], ['#...#', '#...#', '#...#', '#####', '#...#', '#...#', '#...#']),
};

/** 64 × 64 facades and roofs as one array texture, so a whole tile draws in one call. */
export const createFacades = (): THREE.DataArrayTexture => {
  const layer = SIZE * SIZE * 4;
  const data = new Uint8Array(layer * LAYERS.length);
  LAYERS.forEach((name, i) => {
    const p = new Pixels(1996 + i);
    PAINT[name](p);
    data.set(p.data, i * layer);
  });
  const texture = new THREE.DataArrayTexture(data, SIZE, SIZE, LAYERS.length);
  return finish(texture);
};

const LEAVES: { dark: Rgb; bright: Rgb; shape: (x: number, y: number) => boolean; trunk: number }[] = [
  // Broad elm.
  { dark: [50, 82, 38], bright: [108, 142, 62], trunk: 18, shape: (x, y) => ((x - 32) / 27) ** 2 + ((y - 38) / 24) ** 2 < 1 },
  // Slim poplar.
  { dark: [62, 92, 42], bright: [134, 158, 74], trunk: 12, shape: (x, y) => ((x - 32) / 15) ** 2 + ((y - 35) / 27) ** 2 < 1 },
  // Spruce, in tiers.
  { dark: [30, 60, 48], bright: [66, 102, 72], trunk: 8, shape: (x, y) => y > 6 && Math.abs(x - 32) < (63 - y) * 0.36 + (7 - (y % 9)) * 0.7 },
  // Prairie shrub, low and yellow-green.
  { dark: [92, 98, 46], bright: [160, 156, 82], trunk: 4, shape: (x, y) => ((x - 32) / 29) ** 2 + ((y - 13) / 15) ** 2 < 1 },
];
export const createTreeSprites = (): THREE.DataArrayTexture => {
  const layer = SIZE * SIZE * 4;
  const data = new Uint8Array(layer * LEAVES.length);
  LEAVES.forEach(({ dark, bright, shape, trunk }, i) => {
    const p = new Pixels(7 + i);
    // Transparent texels keep a leaf colour so mipmaps do not darken the edge.
    p.rect(0, 0, SIZE, SIZE, dark, 0, 0).rect(30, 0, 4, trunk + 4, [92, 72, 52], 0.2);
    for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
      // Ragged edge: test a jittered point.
      if (!shape(x + (p.random() - 0.5) * 7, y + (p.random() - 0.5) * 7)) continue;
      const lit = (y / SIZE) * 0.6 + (1 - x / SIZE) * 0.35 + (p.random() - 0.5) * 0.7;
      p.dot(x, y, lit > 0.5 ? bright : dark, 0.9 + p.random() * 0.2);
    }
    data.set(p.data, i * layer);
  });
  const texture = finish(new THREE.DataArrayTexture(data, SIZE, SIZE, LEAVES.length));
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  return texture;
};

/** Tileable smooth noise for clouds. */
export const createCloudNoise = (): THREE.DataTexture => {
  const rng = createRng(403);
  const n = 128;
  const sum = new Float32Array(n * n);
  for (const [cells, weight] of [[4, 0.5], [8, 0.27], [16, 0.15], [32, 0.08]] as const) {
    const lattice = Array.from({ length: cells * cells }, rng);
    const step = n / cells;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const x0 = Math.floor(x / step), y0 = Math.floor(y / step);
      const s = (t: number) => t * t * (3 - 2 * t);
      const u = s(x / step - x0), v = s(y / step - y0);
      const at = (i: number, j: number) => lattice[((y0 + j) % cells) * cells + ((x0 + i) % cells)]!;
      sum[y * n + x]! += weight * ((at(0, 0) * (1 - u) + at(1, 0) * u) * (1 - v) + (at(0, 1) * (1 - u) + at(1, 1) * u) * v);
    }
  }
  const texture = new THREE.DataTexture(Uint8Array.from(sum, (v) => v * 255), n, n, THREE.RedFormat);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
};

const finish = (texture: THREE.DataArrayTexture): THREE.DataArrayTexture => {
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.NearestFilter;
  // Hard texels up close, smooth when small: picking single texels there makes window grids shimmer.
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.anisotropy = 8;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
};
