import { BUCKET_BELOW, LADDER_BELOW, LANDING, Person, PERSON_STRIDE, type GameEvent, type Mission, type Snapshot, type Vec3, type World } from '../contracts/index.ts';
import { callInWords, compass, drawCard, isSearch, showDistance, underBridge, WATER, waterFirst, whichCall, type Situation } from './call.ts';
import { fit, GLYPH, plain, textWidth } from './font.ts';
import { AMBER, createPen, DIM, EDGE, FACE, GREEN, INK, LCD, PALE, SOFT, STAR, WHITE } from './pen.ts';
import { createChange, createRiver } from './river.ts';
import { COLUMN, drawShop, shopHeight, shopInWords, type Answer } from './shop.ts';
import { createNote } from './note.ts';
import { createPointer, isBehind, type Area, type Bearing } from './pointer.ts';
import { bakeMap, drawRadar } from './radar.ts';
import { createScope, type Box } from './scope.ts';
import { createRadio, wrap } from './radio.ts';

/** Smallest screen across, in interface pixels: narrower windows get smaller letters. */
const MIN_WIDTH = 270;
/** Window height in pixels per step of letter size, once the smallest readable size is reached. */
const STEP = 520;
/** The radar in the bottom left corner, and the space kept from the edges. */
const RADAR_W = 46, RADAR_H = 44, EDGES = 4;
/** Width of the figures beside the radar. */
const FIGURES = 118;
/**
 * The badge that the free plan of the site's host puts in the bottom right corner, in screen pixels: it stays in
 * full view and the figures stand above it. 0 without one. A taller frame is an opened one, which may cover them.
 */
const badgeHeight = (): number => Math.min(64, document.getElementById('nl-badge-frame')?.offsetHeight ?? 0);
/** Ticks a change of money or reputation stays on show, and the answer to an order. */
const NEWS = 270;
/** Most rows of a message shown at once. */
const ROWS = 2;
const HINTS = ['W/S FLY  A/D TURN  Q/E STRAFE', 'SPACE UP  SHIFT DOWN  V LOOK DOWN'], KEYS = ['TAB MAP  C CAMERA'];
/** Ticks the controls stay on show after the start. */
const LEARNING = 1200;

/** Share of the tank and damage points where warnings start. */
const LOW_FUEL = 0.2;
const HEAVY_DAMAGE = 70;
const GAUGE_TOP = 30;
/** km/h over the water above which the gauge asks for less: nobody fills a bucket at that speed. */
const FAST = 70;
const RADAR_FAR = 16, RADAR_NEAR = 4, RADAR_CAR = 8;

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

const signed = (n: number, unit = ''): string => `${n < 0 ? '-' : '+'}${unit}${Math.abs(Math.round(n)).toLocaleString('en-CA')}`;

export const createHud = (root: HTMLElement, world: World) => {
  Object.assign(root.style, { left: '0', bottom: '0', padding: '0', background: 'none', pointerEvents: 'none', lineHeight: '0' });
  const canvas = document.createElement('canvas');
  Object.assign(canvas.style, { display: 'block', imageRendering: 'pixelated' });
  canvas.setAttribute('role', 'img');
  root.replaceChildren(canvas);
  const ctx = canvas.getContext('2d')!;
  const pen = createPen(ctx), { text, rect, bevel, centred, glass } = pen;
  // The maps move all the time, so they have their own finer pixels and are drawn every frame.
  const radarScope = createScope(root), mapScope = createScope(root);
  const pointer = createPointer(root);
  const radio = createRadio(), note = createNote();
  /** The note in the last drawn picture. */
  let noted = '';
  let calls: Snapshot['missions'] = [];
  /** With several calls, whose place a radio line needs. */
  const about = (id: number) => (calls.length > 1 ? calls.find((m) => m.id === id)?.place ?? '' : '');
  let map: HTMLCanvasElement | null = null;
  let W = 0, H = 0;
  /** Room for the message line, and how far its bottom is from the screen's. */
  let lineWide = 0, lineUp = 0;
  /** Panel pixels kept free under the right corner's figures. */
  let under = 0;
  const makeRoom = () => {
    under = Math.ceil(badgeHeight() / dot);
    // Between the corners where they leave room, else above them.
    const between = W - 2 * (EDGES + RADAR_W + 8 + FIGURES);
    lineWide = between >= 230 ? between : W - 124;
    lineUp = between >= 230 ? EDGES : EDGES + Math.max(RADAR_H + 8, under + 28);
  };
  const cols = () => Math.floor((lineWide - 8) / (GLYPH + 1));
  /** Top of what stands in the bottom corners. */
  const low = () => H - EDGES - RADAR_H - 2;
  /** The same, and above the message line where that stands over the corners. */
  const foot = () => (lineUp > EDGES ? H - lineUp - ROWS * 10 - 5 : low());
  /** Room for the pointer, and the distance it shows. */
  const area: Area = { left: 4, top: 4, right: 0, bottom: 0 };
  let far = '', side = '', metres = -1, wet = false;
  /** Metres per radar pixel. It zooms in near the target, where the picture may not show the landing circle. */
  let zoom = RADAR_FAR;
  let mapOpen = false, looking = false;
  /** Screen pixels per panel pixel. */
  let dot = 1;
  /** Where the big map is, while it shows. */
  let sheet: { box: Box; cell: number } | null = null;
  const earned = createChange(NEWS), famed = createChange(NEWS);
  const river = createRiver(world);
  let answer: Answer | null = null, answered = -Infinity;
  const situation: Situation = { pos: { x: 0, y: 0, z: 0 }, water: 0, pouring: false, shouting: false, filling: false, overWater: false, blind: false, river: null, heading: 0, aboard: 0, waiting: 0, gap: 0, climbing: false, covered: false, lost: false };
  /** Metres from a raft's middle within which people belong to it, the ladder above included. */
  const ON_RAFT = 12;
  /** Tick at which somebody was last on the ladder, and how long that counts: until the next one has a hand on it. */
  let climbed = -Infinity;
  const NEXT_UP = 60;
  const countRaft = (snap: Snapshot, call: Mission) => {
    let there = 0;
    const { people } = snap, { x, z } = call.target;
    for (let i = 0; i < people.length; i += PERSON_STRIDE) if ((people[i + 3] === Person.sit || people[i + 3] === Person.climb) && Math.hypot(people[i]! - x, people[i + 2]! - z) < ON_RAFT) {
      there++;
      if (people[i + 3] === Person.climb) climbed = snap.tick;
    }
    situation.climbing = Math.abs(snap.tick - climbed) < NEXT_UP;
    situation.covered = underBridge(world.decksNear(x, z, 1), call.target, snap.heli.pos);
    situation.waiting = there;
    situation.aboard = snap.heli.passengers;
    situation.gap = snap.heli.pos.y - LADDER_BELOW - call.target.y;
  };
  /** Where to fill the bucket, while it is empty: shown on the maps, and the marker points there. The same object as long as the place is the same. */
  let dip: Vec3 | null = null;
  const spot: Vec3 = { x: 0, y: 0, z: 0 };
  let water = 0, risen = -Infinity;
  /** Panel pixels the shop takes at the left edge. */
  let shopWide = 0;
  let drawn = -Infinity, spoken = -Infinity;

  const bar = (label: string, share: number, color: string, y: number, figure = `${Math.round(share * 100)}%`, lit = false) => {
    const x = EDGES + RADAR_W + 6, bx = x + 38, bw = FIGURES - 38 - 32;
    text(label, x, y, lit || color === AMBER ? AMBER : SOFT);
    rect(bx, y + 1, bw, 5, 'rgba(160,190,165,0.25)');
    if (share > 0) rect(bx, y + 1, Math.max(1, Math.round(bw * Math.min(1, share))), 5, color);
    text(figure, x + FIGURES - 6 - textWidth(figure), y, PALE);
  };
  /** One of five stars; `share` of it is filled from the left. */
  const star = (x: number, y: number, share: number, color: string) => {
    const filled = Math.round(Math.min(1, Math.max(0, share)) * 7);
    STAR.forEach((bits, j) => { for (let i = 0; i < 7; i++) if (bits & (64 >> i)) rect(x + i, y + j, 1, 1, i < filled ? color : '#76857a'); });
  };
  /** Money above the stars in the bottom right corner. A change shows for a while in place of the sum. `named` = say what the stars are. */
  const purse = (sum: string, cash: number, reputation: number, fame: number, named: boolean) => {
    const news = fame ? `${fame > 0 && Math.floor(reputation / 20) > Math.floor((reputation - fame) / 20) ? 'NEW STAR! ' : ''}REPUTATION ${signed(fame)}` : named ? 'REPUTATION' : '';
    const starry = fame ? 0 : 43 + (named ? 5 : 0), w = Math.max(textWidth(sum), (news ? textWidth(news) : 0) + starry) + 8, x = W - EDGES - w, y = H - EDGES - under - 24;
    glass(x, y, w, 24);
    text(sum, x + w - 4 - textWidth(sum), y + 3, cash < 0 ? AMBER : GREEN);
    if (news) text(news, x + 4, y + 14, fame < 0 ? AMBER : fame > 0 ? GREEN : SOFT);
    if (!fame) for (let i = 0; i < 5; i++) star(x + w - 4 - 43 + i * 9, y + 14, reputation / 20 - i, '#ffd24a');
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

  /** Square-root scale: the last metres get the most room. */
  const gaugeRow = (m: number, zero: number, tall: number) => zero - Math.round(Math.sqrt(Math.min(1, Math.max(0, m) / GAUGE_TOP)) * tall);
  /** Height over what is below, beside the picture: metres on the left, `word` underneath. Returns the row of 0 m. */
  const gauge = (value: string, word: string, alarm: boolean, tall: number) => {
    const w = 44, x = W - EDGES - w, h = 74, y = H - EDGES - under - 24 - 4 - h, zero = y + 4 + tall;
    glass(x, y, w, h);
    for (const m of [0, 2, 5, 10, 20, 30]) {
      const at = gaugeRow(m, zero, tall);
      rect(x + 18, at, m === 0 ? 22 : 4, 1, m === 0 ? WHITE : SOFT);
      if (m === 0 || m === 10 || m === 30) text(String(m), x + 15 - textWidth(String(m)), at - 3, SOFT);
    }
    centred(value, x + w / 2, y + 54, PALE);
    if (alarm) rect(x, y + 63, w, 10, AMBER);
    centred(word, x + w / 2, y + 65, alarm ? EDGE : GREEN);
    return { x, zero };
  };
  /** Shown instead of the landing gauge over water: how far the bucket is from it. `gap` = metres from its bottom to the surface. */
  const dipGauge = (gap: number, share: number, filling: boolean, fast: boolean) => {
    const word = fast ? 'SLOWER' : share > 0.995 ? 'FULL' : filling || gap <= 0 ? 'FILLING' : 'LOWER', tall = 36;
    const { x, zero } = gauge(gap > 0 ? `${gap.toFixed(1)} M` : `${Math.round(share * 100)}%`, word, fast, tall);
    rect(x + 18, zero, 22, 9, '#2f7f9a');
    // The bucket itself, sinking below the line as it goes under.
    const bottom = gap > 0 ? gaugeRow(gap, zero, tall) : zero + Math.min(8, Math.round(3 - gap * 3));
    for (let i = 0; i < 7; i++) rect(x + 27 + Math.floor(i / 3), bottom - 7 + i, 9 - 2 * Math.floor(i / 3), 1, AMBER);
  };
  /** Over a raft: how far the end of the ladder is from it. */
  const ladderGauge = (gap: number, above: number, off: boolean, climbing: boolean) => {
    const low = above < 1.5, word = low ? 'TOO LOW' : climbing ? 'HOLD' : off ? 'GO OVER' : gap > 0 ? 'LOWER' : 'HOLD', tall = 36;
    const { x, zero } = gauge(`${Math.max(0, gap).toFixed(1)} M`, word, low, tall);
    rect(x + 18, zero, 22, 9, '#2f7f9a');
    rect(x + 24, zero - 2, 14, 4, '#ffd618');
    const end = gap > 0 ? gaugeRow(gap, zero, tall) - 2 : zero - 2;
    for (const at of [27, 33]) rect(x + at, y0(zero, tall), 1, Math.max(2, end - y0(zero, tall)), WHITE);
    for (let y = y0(zero, tall) + 2; y < end; y += 4) rect(x + 27, y, 7, 1, AMBER);
  };
  const y0 = (zero: number, tall: number) => zero - tall;
  const landingGauge = (above: number, down: number, grounded: boolean) => {
    const word = grounded ? 'LANDED' : landingWord(down), tall = 44;
    const { x, zero } = gauge(grounded ? '0.0' : `${down < 0 ? '↑' : '↓'}${Math.abs(down).toFixed(1)}`, word, word === 'HARD' || word === 'DANGER', tall);
    const py = gaugeRow(above, zero, tall);
    for (let i = 0; i < 5; i++) rect(x + 25 + i, py - i, 1, i * 2 + 1, AMBER);
    rect(x + 30, py - 1, 8, 3, AMBER);
  };

  const draw = (snap: Snapshot, above: number, call: Mission | null) => {
    const { heli, missions, shop } = snap;
    const blink = Math.floor(snap.tick / 20) % 2 === 0;
    ctx.clearRect(0, 0, W, H);
    ctx.imageSmoothingEnabled = false;
    // The radar draws itself on its own canvas; this is its thin frame.
    rect(EDGES, H - EDGES - RADAR_H - 2, RADAR_W + 2, RADAR_H + 2, EDGE);
    const goal = call?.status === 'active' ? call : null;
    const to = dip ?? goal?.target;
    const reach = to ? Math.hypot(to.x - heli.pos.x, to.z - heli.pos.z) : Infinity;
    zoom = goal?.type === 'pursuit' && !dip ? (isSearch(goal) ? RADAR_FAR : RADAR_CAR) : reach < (zoom === RADAR_FAR ? 75 : 95) ? RADAR_NEAR : RADAR_FAR;

    const speed = Math.round(Math.hypot(heli.vel.x, heli.vel.z) * 3.6), degrees = Math.round((heli.heading * 180) / Math.PI) % 360;
    // Speed, height and heading on one line; below it only the bars that say something now.
    const hurt = heli.damage >= 0.5, wet = heli.bucket || heli.water > 0;
    const fx = EDGES + RADAR_W + 6, rows = 1 + Number(hurt) + Number(wet);
    noted = note.at(performance.now());
    // A note is one more line there. With three bars there is no room for it, and it takes the place of the damage for a moment.
    const full = rows > 2, tall = 13 + 10 * (rows + Number(!!noted && !full));
    let y = H - EDGES - tall;
    glass(fx - 4, y, FIGURES + 2, tall);
    y += 3;
    text(`${speed} KM/H`, fx, y, PALE);
    const high = `${showHeight(above)} M`, way = compass(heli.heading);
    text(high, fx + 82 - textWidth(high), y, PALE);
    text(way, fx + FIGURES - 6 - textWidth(way), y, PALE);
    bar('FUEL', heli.fuel, heli.fuel < LOW_FUEL ? AMBER : GREEN, y += 10);
    if (noted) { rect(fx - 4, (y += 10) - 2, FIGURES + 2, 10, 'rgba(162,236,170,0.22)'); text(fit(noted, FIGURES - 8), fx, y, WHITE); }
    if (hurt && !(noted && full)) bar('DAMAGE', heli.damage / 100, heli.damage >= HEAVY_DAMAGE ? AMBER : '#e08a6a', y += 10);
    if (wet) bar('BUCKET', heli.water, WATER, y += 10, undefined, heli.pouring && blink);
    const cash = Math.round(earned(snap.money, snap.tick)), fame = Math.round(famed(snap.reputation, snap.tick));
    purse(plain(cash ? signed(cash, '$') : `$${Math.round(snap.money).toLocaleString('en-CA')}`), cash, snap.reputation, fame, !!shop || snap.tick < LEARNING);

    // Messages show only while there is something to say.
    const line = radio.at(snap.tick);
    // New lines start inverted, to catch the eye.
    const flash = !!line?.dispatcher && snap.tick - line.shown < 24;
    // Lines are split when they come in; a window made narrower since then needs them shorter.
    const said = line && line.lines.some((l) => l.length > cols()) ? wrap(line.lines.join(' '), cols()) : line?.lines;
    const shown = said ?? (snap.tick < LEARNING ? snap.tick % 600 < 400 ? HINTS : KEYS : []);
    if (shown.length) {
      const w = Math.max(...shown.map((s) => textWidth(s))) + 10, h = shown.length * 10 + 3, top = H - lineUp - h;
      glass(Math.round(W / 2 - w / 2), top, w, h, flash ? GREEN : undefined);
      shown.forEach((s, i) => centred(s, W / 2, top + 3 + i * 10, flash ? INK : line ? GREEN : SOFT));
    }

    const showMap = mapOpen && !looking;
    const landing = !showMap && !shop && (above < GAUGE_TOP || looking) && !heli.wrecked;
    if (landing) {
      if (heli.bucket && situation.overWater) dipGauge(heli.pos.y - BUCKET_BELOW - world.heightAt(heli.pos.x, heli.pos.z), heli.water, situation.filling, speed > FAST);
      else if (heli.ladder && goal?.type === 'rescue' && (goal.stage === 'reach' || goal.stage === 'board') && reach < 40 && !situation.covered) ladderGauge(situation.gap ?? 0, above, reach > goal.radius, goal.stage === 'board' && !!situation.climbing);
      else landingGauge(above, -heli.vel.y, heli.grounded);
    }
    // The shop keeps to the left edge, or in narrow windows right under the call, so the pad stays in view.
    const reply = snap.tick - answered < NEWS ? answer : null;
    const column = !!shop && W >= 384 && W > H;
    shopWide = column ? COLUMN + 4 : 0;
    const middle = (shopWide + W) / 2;
    const cardTall = call ? drawCard(pen, call, situation, whichCall(missions, call), shopWide, W, blink, fame) : 0;
    let card = call ? cardTall + 6 : 0;
    if (shop) {
      const wide = column ? COLUMN : Math.min(W - 8, 272), high = shopHeight(shop, snap.money, reply, wide);
      drawShop(pen, shop, snap, reply, { x: column ? 4 : Math.floor((W - wide) / 2), y: column ? 4 : card + 4, w: wide, h: high });
      if (!column) card += high + 6;
    }
    // The big map needs the room, and the voice can be heard.
    if (heli.shouting && !showMap) {
      const words = 'MEGAPHONE ON', w = textWidth(words) + 30, y = foot() - 18, on = Math.floor(snap.tick / 8) % 4;
      const mx = shopWide ? middle - w / 2 : 4;
      glass(Math.round(mx), y, w, 14);
      text(words, Math.round(mx) + 6, y + 4, AMBER);
      // Sound bars that grow while it is on.
      for (let i = 0; i < 4; i++) rect(Math.round(mx) + w - 20 + i * 4, y + 7 - i, 2, 1 + i * 2, i <= on ? AMBER : DIM);
    }
    const alarms = warnings(heli);
    sheet = null;
    area.left = shopWide + 4; area.top = card + 4; area.bottom = foot() - 4; area.right = landing ? W - 52 : W - 4;
    if (showMap && map) {
      // The whole city, in a window of its shape.
      const { minX, maxX, minZ, maxZ } = world.bounds;
      // Below the call and any warnings.
      const head = card + (alarms.length ? 8 + alarms.length * 11 : 0);
      const cell = Math.max((maxX - minX) / Math.min(W - shopWide - 32, 420), (maxZ - minZ) / Math.min(foot() - 34 - head, 280));
      const legend = goal && isSearch(goal) ? 'N ↑  B BASE  ? SEARCH HERE' : dip ? 'N ↑  B BASE  W WATER  ! CALL' : 'N ↑  B BASE  H HOSPITAL  ! CALL';
      const iw = Math.max(textWidth(legend) + 2, Math.round((maxX - minX) / cell)), ih = Math.round((maxZ - minZ) / cell);
      const mx = Math.floor(middle - iw / 2 - 4), my = head + Math.floor((foot() - head - ih - 18) / 2);
      bevel(mx, my, iw + 8, ih + 18, true, FACE);
      centred(legend, mx + 4 + iw / 2, my + 4, INK);
      bevel(mx + 3, my + 13, iw + 2, ih + 2, false, LCD);
      sheet = { box: { x: mx + 4, y: my + 14, w: iw, h: ih }, cell };
    }
    if (alarms.length) box(alarms, middle, card + 6, blink);
    return { speed, degrees, alarms, words: [...(call ? [callInWords(call, situation)] : []), ...(shop ? [`Base shop. ${shopInWords(shop, snap.money)}`] : []), ...(reply && shop ? [reply.text] : []), ...(noted ? [noted] : []), shown.join(' ')] };
  };

  const drawMaps = (snap: Snapshot, chosen: number) => {
    if (!map) return;
    const picture = map, { heli } = snap, blink = Math.floor(snap.tick / 20) % 2 === 0;
    const small = { x: EDGES + 1, y: H - EDGES - RADAR_H - 1, w: RADAR_W, h: RADAR_H };
    radarScope.draw(small, dot, (c, t) => drawRadar(c, t, picture, world, snap, blink, small, heli.pos, heli.heading, zoom, dot, chosen, dip));
    if (!sheet) { mapScope.hide(); return; }
    const { box, cell } = sheet, { minX, maxX, minZ, maxZ } = world.bounds;
    mapScope.draw(box, dot, (c, t) => drawRadar(c, t, picture, world, snap, blink, box, { x: (minX + maxX) / 2, z: (minZ + maxZ) / 2 }, 0, cell, dot, chosen, dip));
  };

  return {
    /** Builds the map picture. Slow enough to belong in loading. */
    prepare(): void { map ??= bakeMap(world); },
    /** Letters are about 14 pixels high on most screens, whatever the size of the picture's own pixels. */
    resize(width: number, height: number): void {
      const s = Math.max(1, Math.min(Math.max(2, Math.floor(height / STEP)), Math.floor(width / MIN_WIDTH)));
      W = Math.ceil(width / s);
      H = Math.ceil(height / s);
      canvas.width = W;
      canvas.height = H;
      canvas.style.width = `${W * s}px`;
      canvas.style.height = `${H * s}px`;
      canvas.style.position = 'relative';
      dot = s;
      makeRoom();
      pointer.resize(s);
      drawn = -Infinity;
    },
    /** Share of the picture's width that the shop covers at the left edge. */
    get cover(): number { return shopWide / W; },
    /** Where the marker should point instead of at the call: the water, while the bucket is empty. */
    get goal(): Vec3 | null { return dip; },
    /** A few words for about two seconds, below the speed and the fuel. */
    note(words: string): void { note.say(plain(words), performance.now()); drawn = spoken = -Infinity; },
    toggleMap(): void { mapOpen = !mapOpen; drawn = -Infinity; },
    /** `above` is the height of the skids over whatever is below; `bearing` is where the camera sees `call`, the one to show. */
    update(snap: Snapshot, above: number, events: readonly GameEvent[], bearing: Bearing, call: Mission | null, lookDown = false, overWater = false, cockpit = false, lost = false): void {
      calls = snap.missions;
      const { heli } = snap, chosen = call ? call.id : NaN;
      if (heli.water > water + 1e-6) risen = snap.tick;
      water = heli.water;
      situation.pos = heli.pos; situation.water = heli.water; situation.pouring = heli.pouring; situation.shouting = heli.shouting;
      situation.filling = snap.tick - risen < 15 && heli.water < 0.995;
      situation.overWater = overWater; situation.blind = cockpit && !lookDown;
      situation.heading = heli.heading; situation.lost = lost;
      // The map would hide the very thing the pilot wants to see.
      if (lookDown !== looking) { looking = lookDown; drawn = -Infinity; }
      if (events.length) {
        // At base the shop itself shows the answer.
        for (const e of events) if (e.t === 'order') { answer = e; answered = snap.tick; }
        radio.hear(snap.shop ? events.filter((e) => e.t !== 'order') : events, snap.tick, cols(), ROWS, about);
        drawn = -Infinity;
      }
      // Mostly behind, so turning round beats turning a little.
      const m = Math.round(bearing.distance / 5), way = !bearing.moving && bearing.drop > bearing.distance ? 'BELOW ' : isBehind(bearing) ? 'BEHIND ' : '';
      if (m !== metres || way !== side || !!dip !== wet) { metres = m; side = way; wet = !!dip; far = `${wet ? 'WATER ' : call && isSearch(call) && !side ? 'CIRCLE ' : ''}${side}${showDistance(bearing.distance)}`; }
      pointer.update(bearing, far, W, H, (shopWide + W) / 2, H / 2, area, mapOpen && !looking, wet ? WATER : undefined);
      if (note.at(performance.now()) !== noted) drawn = -Infinity;
      // Twenty times a second is plenty for figures.
      if (Math.abs(snap.tick - drawn) < 3) { drawMaps(snap, chosen); return; }
      drawn = snap.tick;
      makeRoom();
      situation.river = call?.type === 'fire' && call.status === 'active' ? river(heli.pos.x, heli.pos.z, call.target.x, call.target.z) : null;
      if (call?.type === 'rescue' && call.status === 'active' && call.stage !== 'deliver' && call.stage !== 'unload') countRaft(snap, call);
      const first = waterFirst(situation);
      if (first && (first.x !== spot.x || first.z !== spot.z)) { spot.x = first.x; spot.z = first.z; spot.y = world.heightAt(first.x, first.z); }
      dip = first ? spot : null;
      const { speed, degrees, alarms, words } = draw(snap, above, call);
      drawMaps(snap, chosen);
      // The same in words for screen readers and tests.
      if (Math.abs(snap.tick - spoken) < 30) return;
      spoken = snap.tick;
      const { fuel, damage } = snap.heli;
      canvas.setAttribute('aria-label', `${speed} km/h, ${showHeight(above)} m high, heading ${degrees}, fuel ${Math.round(fuel * 100)}%, damage ${Math.round(damage)}%, bucket ${Math.round(snap.heli.water * 100)}%, $${snap.money}, reputation ${Math.round(snap.reputation)} of 100. ${[...alarms, ...words].join('. ')}`);
    },
    dispose(): void { root.replaceChildren(); },
  };
};
