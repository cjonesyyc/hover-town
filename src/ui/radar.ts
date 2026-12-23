import { Surface, type Mission, type Snapshot, type World } from '../contracts/index.ts';
import { isSearch } from './call.ts';
import type { DrawText } from './font.ts';

/** Metres per map pixel. */
export const MAP_CELL = 10;
const GROUND: Record<number, readonly [number, number, number]> = {
  [Surface.ground]: [52, 58, 40], [Surface.water]: [44, 128, 150], [Surface.grass]: [46, 78, 42], [Surface.paved]: [82, 84, 82], [Surface.rail]: [96, 78, 60],
};

/** The whole world as one small picture, north up. Made once while loading. */
export const bakeMap = (world: World): HTMLCanvasElement => {
  const { minX, maxX, minZ, maxZ } = world.bounds;
  const w = Math.ceil((maxX - minX) / MAP_CELL), h = Math.ceil((maxZ - minZ) / MAP_CELL);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const image = ctx.createImageData(w, h);
  for (let j = 0, at = 0; j < h; j++) for (let i = 0; i < w; i++, at += 4) {
    const [r, g, b] = GROUND[world.surfaceAt(minX + (i + 0.5) * MAP_CELL, minZ + (j + 0.5) * MAP_CELL)]!;
    image.data[at] = r; image.data[at + 1] = g; image.data[at + 2] = b; image.data[at + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);
  const reach = Math.hypot(maxX - minX, maxZ - minZ) / 2 + 1;
  for (const { b, ox, oz } of world.buildingsNear((minX + maxX) / 2, (minZ + maxZ) / 2, reach)) for (const { ring, top } of b.parts) {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = 0; i < ring.length; i += 2) {
      x0 = Math.min(x0, ring[i]!); x1 = Math.max(x1, ring[i]!); z0 = Math.min(z0, ring[i + 1]!); z1 = Math.max(z1, ring[i + 1]!);
    }
    // Taller is brighter, and small houses still leave a trace.
    const tall = Math.min(1, (top - b.base) / 1200);
    ctx.fillStyle = `rgb(${120 + 125 * tall}, ${118 + 122 * tall}, ${100 + 110 * tall})`;
    ctx.fillRect((ox + x0 / 10 - minX) / MAP_CELL, (oz + z0 / 10 - minZ) / MAP_CELL, Math.max(0.8, (x1 - x0) / 10 / MAP_CELL), Math.max(0.8, (z1 - z0) / 10 / MAP_CELL));
  }
  return canvas;
};

const MARK = { base: ['B', '#ffd24a'], hospital: ['H', '#ffffff'] } as const;

/** Draws the map around `centre` (world metres) into a box. `turn` is the heading shown upwards; `cell` is metres per pixel, `fine` how many steps each pixel is split into. `chosen` is the id of the call the panel shows: only that one blinks. `water` is where to fill the bucket; it blinks instead. */
export const drawRadar = (
  ctx: CanvasRenderingContext2D, text: DrawText, map: HTMLCanvasElement, world: World, snap: Snapshot, blink: boolean,
  box: { x: number; y: number; w: number; h: number }, centre: { x: number; z: number }, turn: number, cell: number, fine = 1, chosen = NaN, water: { x: number; z: number } | null = null,
): void => {
  const snapTo = (v: number) => Math.round(v * fine) / fine;
  const { x, y, w, h } = box;
  const { pos, heading } = snap.heli;
  const cx = x + Math.floor(w / 2), cy = y + Math.floor(h / 2);
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.fillStyle = '#20241c';
  ctx.fillRect(x, y, w, h);
  ctx.translate(cx, cy);
  ctx.rotate(-turn);
  const s = MAP_CELL / cell;
  // Shrinking blends; enlarging keeps hard pixels.
  ctx.imageSmoothingEnabled = cell > MAP_CELL * 2;
  ctx.drawImage(map, ((world.bounds.minX - centre.x) / cell), ((world.bounds.minZ - centre.z) / cell), map.width * s, map.height * s);
  ctx.restore();

  const sin = Math.sin(turn), cos = Math.cos(turn);
  const mark = (px: number, pz: number, letter: string, color: string, solid = false) => {
    const dx = (px - centre.x) / cell, dz = (pz - centre.z) / cell;
    let mx = dx * cos + dz * sin, my = -dx * sin + dz * cos;
    // Out of range: a smaller box on the rim shows the direction.
    const k = Math.max(Math.abs(mx) / (w / 2 - 5), Math.abs(my) / (h / 2 - 6), 1);
    mx /= k; my /= k;
    const bx = snapTo(cx + mx) - 4, by = snapTo(cy + my) - 5;
    ctx.fillStyle = color;
    ctx.fillRect(bx, by, 9, 11);
    ctx.fillStyle = '#14181c';
    const hollow = k === 1 && !solid;
    if (hollow) ctx.fillRect(bx + 1, by + 1, 7, 9);
    text(letter, bx + 2, by + 2, hollow ? color : '#14181c');
  };
  /** Zoomed in, the landing circle is drawn to scale instead of a letter on top of it. */
  const close = cell < 8;
  const beyond = (m: Mission) => { const dx = m.target.x - centre.x, dz = m.target.z - centre.z; return Math.max(Math.abs(dx * cos + dz * sin) / w, Math.abs(dz * cos - dx * sin) / h) * 2 > cell + m.radius / w; };
  const target = (m: Mission, radius = m.radius, search = false) => {
    const dx = (m.target.x - centre.x) / cell, dz = (m.target.z - centre.z) / cell;
    const mx = snapTo(cx + dx * cos + dz * sin), my = snapTo(cy - dx * sin + dz * cos);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.strokeStyle = m.id === chosen ? '#ff9a3c' : '#c9b48a';
    ctx.beginPath();
    ctx.arc(mx + 0.5, my + 0.5, radius / cell, 0, 2 * Math.PI);
    if (search) { ctx.fillStyle = 'rgba(255,154,60,0.22)'; ctx.fill(); }
    if (radius > 0) ctx.stroke();
    ctx.fillStyle = blink && m.id === chosen ? '#ff9a3c' : '#ffffff';
    if (search) text('?', mx - 2, my - 3, '#ffe2c0');
    else ctx.fillRect(mx - 1, my - 1, 3, 3);
    ctx.restore();
  };
  const onTarget = (px: number, pz: number) => close && snap.missions.some((m) => m.status === 'active' && Math.hypot(m.target.x - px, m.target.z - pz) < 40);
  for (const p of world.places) if ((p.kind === 'base' || p.kind === 'hospital') && !onTarget(p.pos.x, p.pos.z)) mark(p.pos.x, p.pos.z, MARK[p.kind][0], MARK[p.kind][1]);
  // On the rim the water and the fire may share a spot, so they take turns on top.
  const pool = () => { if (water) mark(water.x, water.z, 'W', blink ? '#74c8ee' : '#dff4ff', blink); };
  if (!blink) pool();
  // An area to search is drawn to scale at any zoom, under the letters; its middle is only the middle.
  const plainly = (m: Mission) => m.status === 'active' && !isSearch(m);
  for (const m of snap.missions) if (m.status === 'active' && isSearch(m)) { if (beyond(m)) mark(m.target.x, m.target.z, '?', m.id === chosen ? '#ff9a3c' : '#c9b48a'); else target(m, m.radius, true); }
  // Zoomed in on something else, a call out of reach still shows on the rim.
  if (close) for (const m of snap.missions) if (plainly(m) && beyond(m)) mark(m.target.x, m.target.z, '!', m.id === chosen ? '#ff9a3c' : '#c9b48a');
  // The target blinks between two looks, so it never vanishes.
  if (!close) {
    for (const m of snap.missions) if (plainly(m) && m.id !== chosen) mark(m.target.x, m.target.z, '!', '#c9b48a');
    for (const m of snap.missions) if (plainly(m) && m.id === chosen) mark(m.target.x, m.target.z, '!', blink || water ? '#ff9a3c' : '#fff2d0', blink && !water);
  }

  if (blink) pool();
  // Only while the car is in sight: a police car could give away where it hides.
  if (snap.missions.some((m) => m.status === 'active' && m.type === 'pursuit' && m.stage === 'work')) for (const c of snap.chasers) if (c.kind === 'police') {
    const dx = (c.pos.x - centre.x) / cell, dz = (c.pos.z - centre.z) / cell, px = snapTo(cx + dx * cos + dz * sin), py = snapTo(cy - dx * sin + dz * cos);
    if (px < x + 2 || px > x + w - 3 || py < y + 2 || py > y + h - 3) continue;
    ctx.fillStyle = '#14181c';
    ctx.fillRect(px - 2, py - 2, 5, 5);
    ctx.fillStyle = blink ? '#ff4a3c' : '#5c8cff';
    ctx.fillRect(px - 1, py - 1, 3, 3);
  }

  // Helicopter arrow, then the target over it when they are this close.
  const ax = (pos.x - centre.x) / cell, az = (pos.z - centre.z) / cell;
  ctx.save();
  ctx.translate(cx + ax * cos + az * sin + 0.5, cy - ax * sin + az * cos + 0.5);
  ctx.rotate(heading - turn);
  ctx.fillStyle = '#14181c';
  ctx.beginPath(); ctx.moveTo(0, -6); ctx.lineTo(5, 5); ctx.lineTo(-5, 5); ctx.fill();
  ctx.fillStyle = '#9ff0a8';
  ctx.beginPath(); ctx.moveTo(0, -4); ctx.lineTo(3, 4); ctx.lineTo(-3, 4); ctx.fill();
  ctx.restore();
  if (close) for (const m of snap.missions) if (plainly(m)) target(m, m.type === 'pursuit' ? 0 : m.radius);
};
