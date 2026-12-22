import { LANDING, type GameEvent, type Snapshot, type World } from '../contracts/index.ts';
import { callInWords, CARD, compass, currentCall, drawCard, showDistance } from './call.ts';
import { GLYPH, plain, textWidth } from './font.ts';
import { AMBER, createPen, DIM, EDGE, FACE, GREEN, INK, LCD } from './pen.ts';
import { createPointer, isBehind, type Area, type Bearing } from './pointer.ts';
import { bakeMap, drawRadar } from './radar.ts';
import { createScope, type Box } from './scope.ts';
import { createRadio, wrap } from './radio.ts';

/** Height of the bottom panel in interface pixels, and how many it needs across. */
export const PANEL = 52;
const MIN_WIDTH = 372;
/** In narrow windows fuel and damage move to a row of their own, so the figures can stay large, and radio lines get two rows. */
const COMPACT_PANEL = 78;
const COMPACT_WIDTH = 280;
const SHORT_HINTS = ['W/S FLY  A/D TURN  V LOOK DOWN', 'SPACE/SHIFT UP/DOWN'];
const HINTS = 'W/S FLY  A/D TURN  Q/E STRAFE  SPACE/SHIFT UP/DOWN';

/** Share of the tank and damage points where warnings start. */
const LOW_FUEL = 0.2;
const HEAVY_DAMAGE = 70;
const GAUGE_TOP = 30;
const RADAR_FAR = 16, RADAR_NEAR = 4;

/** Warnings in order of urgency, in words so they never depend on colour. */
export const warnings = ({ fuel, damage, wrecked }: Pick<Snapshot['heli'], 'fuel' | 'damage' | 'wrecked'>): string[] => {
  if (wrecked) return ['CRASHED! BACK TO BASE SOON'];
  const list: string[] = [];
  if (fuel <= 0) list.push('NO FUEL! LAND NOW');
  else if (fuel < LOW_FUEL) list.push('LOW FUEL! REFUEL AT BASE');
  if (damage >= HEAVY_DAMAGE) list.push('HEAVY DAMAGE! REPAIR AT BASE');
  return list;
};
/** How a touchdown at this sink rate would feel. */
export const landingWord = (down: number): string => (down < LANDING.safeDown ? 'GENTLE' : down < LANDING.crashDown ? 'HARD' : 'DANGER');
export const showHeight = (above: number): string => (above < 9.95 ? Math.max(0, above).toFixed(1) : String(Math.round(above)));

export const createHud = (root: HTMLElement, world: World) => {
  Object.assign(root.style, { left: '0', bottom: '0', padding: '0', background: 'none', pointerEvents: 'none', lineHeight: '0' });
  const canvas = document.createElement('canvas');
  Object.assign(canvas.style, { display: 'block', imageRendering: 'pixelated' });
  canvas.setAttribute('role', 'img');
  root.replaceChildren(canvas);
  const ctx = canvas.getContext('2d')!;
  const pen = createPen(ctx), { text, rect, bevel, centred } = pen;
  // The maps move all the time, so they have their own finer pixels and are drawn every frame.
  const radarScope = createScope(root), mapScope = createScope(root);
  const pointer = createPointer(root);
  const radio = createRadio();
  let map: HTMLCanvasElement | null = null;
  let W = 0, H = 0, panel = PANEL, compact = false, rows = 1;
  /** Room for the pointer, and the distance it shows. */
  const area: Area = { left: 4, top: 4, right: 0, bottom: 0 };
  let far = '', side = '', metres = -1;
  /** Metres per radar pixel. It zooms in near the target, where the picture may not show the landing circle. */
  let zoom = RADAR_FAR;
  let mapOpen = false, looking = false;
  /** Screen pixels per panel pixel. */
  let dot = 1;
  /** Where the big map is, while it shows. */
  let sheet: { box: Box; cell: number } | null = null;
  let drawn = -Infinity, spoken = -Infinity;

  /** A labelled read-out with big figures. */
  const dial = (label: string, value: string, x: number, w: number, small = '') => {
    const y = H - panel + 17 + rows * 10;
    centred(label, x + w / 2, y - 9, INK);
    bevel(x, y, w, 20, false, LCD);
    const right = x + w - 4 - (small ? textWidth(small) + 3 : 0);
    text(value, right - textWidth(value, 2), y + 3, GREEN, 2);
    if (small) text(small, x + w - 4 - textWidth(small), y + 10, GREEN);
  };
  const bar = (label: string, share: number, bad: boolean, x: number, y: number, w: number) => {
    text(label, x, y + 3, INK);
    const bx = x + 38, bw = w - 38 - 28, cells = Math.floor((bw - 3) / 4);
    bevel(bx, y, bw, 13, false, LCD);
    const on = share <= 0 ? 0 : Math.max(1, Math.round(share * cells));
    for (let i = 0; i < cells; i++) rect(bx + 2 + i * 4, y + 3, 3, 7, i < on ? (bad ? AMBER : GREEN) : DIM);
    const figure = `${Math.round(share * 100)}%`;
    text(figure, x + w - textWidth(figure), y + 3, INK);
  };
  const box = (lines: string[], cx: number, y: number, blink: boolean) => {
    const w = Math.max(...lines.map((l) => textWidth(l))) + 34, h = lines.length * 10 + 7;
    const x = Math.round(cx - w / 2);
    rect(x, y, w, h, EDGE);
    rect(x + 1, y + 1, w - 2, h - 2, AMBER);
    rect(x + 3, y + 3, w - 6, h - 6, EDGE);
    lines.forEach((l, i) => {
      centred(l, cx, y + 5 + i * 10, AMBER);
      if (blink) for (const sx of [x + 6, x + w - 11]) text('!', sx, y + 5 + i * 10, '#ffffff');
    });
  };

  const landingGauge = (above: number, down: number, grounded: boolean) => {
    const x = W - 54, y = H - panel - 104, w = 50, h = 98;
    bevel(x, y, w, h, true, FACE);
    centred('SKIDS', x + w / 2, y + 4, INK);
    bevel(x + 4, y + 13, w - 8, 61, false, LCD);
    // Square-root scale: the last metres get the most room.
    const at = (m: number) => y + 69 - Math.round(Math.sqrt(Math.min(1, Math.max(0, m) / GAUGE_TOP)) * 51);
    for (const m of [0, 2, 5, 10, 20, 30]) {
      rect(x + 24, at(m), m === 0 ? 20 : 5, 1, GREEN);
      const n = String(m);
      if (m !== 2) text(n, x + 21 - textWidth(n), at(m) - 3, GREEN);
    }
    const py = at(above);
    for (let i = 0; i < 5; i++) rect(x + 31 + i, py - i, 1, i * 2 + 1, AMBER);
    rect(x + 36, py - 1, 8, 3, AMBER);
    const word = grounded ? 'LANDED' : landingWord(down);
    centred(grounded ? '0.0' : `${down < 0 ? '↑' : '↓'}${Math.abs(down).toFixed(1)}`, x + w / 2, y + 78, INK);
    if (word === 'GENTLE' || word === 'LANDED') centred(word, x + w / 2, y + 88, INK);
    else { rect(x + 3, y + 86, w - 6, 10, EDGE); centred(word, x + w / 2, y + 88, AMBER); }
  };

  const draw = (snap: Snapshot, above: number) => {
    const { heli, missions } = snap;
    const blink = Math.floor(snap.tick / 20) % 2 === 0;
    ctx.clearRect(0, 0, W, H);
    ctx.imageSmoothingEnabled = false;
    const top = H - panel;
    bevel(0, top, W, panel, true, FACE);
    bevel(3, top + 3, 48, 46, false, LCD);
    const goal = missions.find((m) => m.status === 'active');
    const reach = goal ? Math.hypot(goal.target.x - heli.pos.x, goal.target.z - heli.pos.z) : Infinity;
    zoom = reach < (zoom === RADAR_FAR ? 75 : 95) ? RADAR_NEAR : RADAR_FAR;

    // Message line.
    const left = 54, wide = W - left - 4;
    const call = currentCall(missions), line = radio.at(snap.tick);
    // New lines start inverted, to catch the eye.
    const flash = !!line?.dispatcher && snap.tick - line.shown < 24;
    bevel(left, top + 3, wide, 2 + rows * 10, false, flash ? GREEN : LCD);
    const cols = Math.floor((wide - 7) / (GLYPH + 1));
    // The wide panel has one row, so its two sets of hints take turns.
    const keys = `${call ? '' : 'NO CALLS NOW.  '}V LOOK DOWN  TAB MAP  C CAMERA`;
    const shown = line ? line.lines : snap.tick < 900 && compact ? SHORT_HINTS : wrap(snap.tick < 900 && snap.tick % 600 < 360 ? HINTS : keys, cols).slice(0, rows);
    shown.forEach((s, i) => text(s, left + 4, top + 6 + i * 10, flash ? INK : GREEN));

    const spare = Math.max(0, W - (compact ? COMPACT_WIDTH : MIN_WIDTH)), gap = 4 + Math.floor(spare / (compact ? 6 : 12));
    let x = left;
    const speed = Math.round(Math.hypot(heli.vel.x, heli.vel.z) * 3.6);
    dial('KM/H', String(speed), x, 46); x += 46 + gap;
    dial('HEIGHT M', showHeight(above), x, 50); x += 50 + gap;
    const degrees = Math.round((heli.heading * 180) / Math.PI) % 360;
    dial('HEADING', String(degrees).padStart(3, '0'), x, 58, compass(heli.heading)); x += 58 + gap;
    const money = plain(`$${Math.round(snap.money).toLocaleString('en-CA')}`);
    const purse = Math.max(48, textWidth(money) + 8);
    const half = Math.floor((W - left - 14) / 2);
    const [fuel, harm, bars] = compact ? [[left, top + 61], [left + half + 10, top + 61], half] as const : [[x, top + 18], [x, top + 34], W - 4 - purse - gap - x] as const;
    bar('FUEL', heli.fuel, heli.fuel < LOW_FUEL, ...fuel, bars);
    bar('DAMAGE', heli.damage / 100, heli.damage >= HEAVY_DAMAGE, ...harm, bars);
    x = W - 4 - purse;
    const low = top + rows * 10;
    centred('MONEY', x + purse / 2, low + 8, INK);
    bevel(x, low + 17, purse, 20, false, LCD);
    text(money, x + purse - 4 - textWidth(money), low + 24, GREEN);

    const showMap = mapOpen && !looking;
    const gauge = !showMap && (above < GAUGE_TOP || looking) && !heli.wrecked;
    if (gauge) landingGauge(above, -heli.vel.y, heli.grounded);
    const card = call ? CARD + 6 : 0;
    const alarms = warnings(heli);
    sheet = null;
    area.top = card + 4; area.bottom = top - 4; area.right = gauge ? W - 58 : W - 4;
    if (showMap && map) {
      // The whole city, in a window of its shape.
      const { minX, maxX, minZ, maxZ } = world.bounds;
      // Below the call and any warnings.
      const head = card + (alarms.length ? 8 + alarms.length * 11 : 0);
      const cell = Math.max((maxX - minX) / Math.min(W - 32, 420), (maxZ - minZ) / Math.min(H - panel - 34 - head, 280));
      const legend = 'N ↑  B BASE  H HOSPITAL  ! CALL';
      const iw = Math.max(textWidth(legend) + 2, Math.round((maxX - minX) / cell)), ih = Math.round((maxZ - minZ) / cell);
      const mx = Math.floor((W - iw - 8) / 2), my = head + Math.floor((H - panel - head - ih - 18) / 2);
      bevel(mx, my, iw + 8, ih + 18, true, FACE);
      centred(legend, mx + 4 + iw / 2, my + 4, INK);
      bevel(mx + 3, my + 13, iw + 2, ih + 2, false, LCD);
      sheet = { box: { x: mx + 4, y: my + 14, w: iw, h: ih }, cell };
    }
    if (call) drawCard(pen, call, heli.pos, W, blink);
    if (alarms.length) box(alarms, W / 2, card + 6, blink);
    return { speed, degrees, alarms, words: [...(call ? [callInWords(call, heli.pos)] : []), shown.join(' ')] };
  };

  const drawMaps = (snap: Snapshot) => {
    if (!map) return;
    const picture = map, { heli } = snap, blink = Math.floor(snap.tick / 20) % 2 === 0;
    const small = { x: 4, y: H - panel + 4, w: 46, h: 44 };
    radarScope.draw(small, dot, (c, t) => drawRadar(c, t, picture, world, snap, blink, small, heli.pos, heli.heading, zoom, dot));
    if (!sheet) { mapScope.hide(); return; }
    const { box, cell } = sheet, { minX, maxX, minZ, maxZ } = world.bounds;
    mapScope.draw(box, dot, (c, t) => drawRadar(c, t, picture, world, snap, blink, box, { x: (minX + maxX) / 2, z: (minZ + maxZ) / 2 }, 0, cell, dot));
  };

  return {
    /** Builds the map picture. Slow enough to belong in loading. */
    prepare(): void { map ??= bakeMap(world); },
    /** Returns the panel's height in screen pixels. */
    resize(width: number, height: number, scale: number): number {
      const fits = (across: number) => Math.max(1, Math.min(scale, Math.floor(width / across)));
      compact = fits(COMPACT_WIDTH) > fits(MIN_WIDTH) || width < MIN_WIDTH;
      panel = compact ? COMPACT_PANEL : PANEL;
      const least = compact ? COMPACT_WIDTH : MIN_WIDTH, s = fits(least);
      W = Math.max(least, Math.ceil(width / s));
      H = Math.ceil(height / s);
      canvas.width = W;
      canvas.height = H;
      canvas.style.width = `${W * s}px`;
      canvas.style.height = `${H * s}px`;
      canvas.style.position = 'relative';
      rows = compact ? 2 : 1;
      dot = s;
      pointer.resize(s);
      drawn = -Infinity;
      return panel * s;
    },
    toggleMap(): void { mapOpen = !mapOpen; drawn = -Infinity; },
    /** `above` is the height of the skids over whatever is below; `bearing` is where the camera sees the current target. */
    update(snap: Snapshot, above: number, events: readonly GameEvent[], bearing: Bearing, lookDown = false): void {
      // The map would hide the very thing the pilot wants to see.
      if (lookDown !== looking) { looking = lookDown; drawn = -Infinity; }
      if (events.length) {
        radio.hear(events, snap.tick, Math.floor((W - 54 - 4 - 7) / (GLYPH + 1)), rows);
        drawn = -Infinity;
      }
      // Mostly behind, so turning round beats turning a little.
      const m = Math.round(bearing.distance / 5), way = bearing.drop > bearing.distance ? 'BELOW ' : isBehind(bearing) ? 'BEHIND ' : '';
      if (m !== metres || way !== side) { metres = m; side = way; far = side + showDistance(bearing.distance); }
      // Its place depends on the panel's height, since the view is centred above that.
      pointer.update(bearing, far, W, H, W / 2, (H - panel) / 2, area, mapOpen && !looking);
      // Twenty times a second is plenty for figures.
      if (Math.abs(snap.tick - drawn) < 3) { drawMaps(snap); return; }
      drawn = snap.tick;
      const { speed, degrees, alarms, words } = draw(snap, above);
      drawMaps(snap);
      // The same in words for screen readers and tests.
      if (Math.abs(snap.tick - spoken) < 30) return;
      spoken = snap.tick;
      const { fuel, damage } = snap.heli;
      canvas.setAttribute('aria-label', `${speed} km/h, ${showHeight(above)} m high, heading ${degrees}, fuel ${Math.round(fuel * 100)}%, damage ${Math.round(damage)}%, $${snap.money}. ${[...alarms, ...words].join('. ')}`);
    },
    dispose(): void { root.replaceChildren(); },
  };
};
