// node tests/e2e/hudstates.ts [case…]   The new corner displays in every state they can be in, at five window
// sizes and in both cameras. Each picture is also checked: no two panels may overlap or leave the window.
// Pictures go to artifacts/hs-<state>-<width>[-cockpit].png.
import { careerWith } from '../../src/sim/testCalls.ts';
import { BUCKET_BELOW } from '../../src/contracts/index.ts';
import { base, fly, game, go, landAt, launch, panel, runCases, sayer, serveApp, snap, waitFor, world } from './keys.ts';
import { root } from './harness.ts';
import type { Page } from '@playwright/test';
import { Keys, raftTracker, state, travel, chaseTo, type Ctl, type State } from './newkit.ts';

const SIZES = [[1512, 860], [1728, 1000], [1280, 720], [800, 600], [700, 900]] as const;
const WATER = { x: 2079, z: -60 };
const level = world.heightAt(WATER.x, WATER.z);
// Test-only: note where every panel is drawn.
const note = (k: string, x = 'x', y = 'y', w = 'w', h = 'h') => `((globalThis as any).__boxes ??= []).push({ k: '${k}', x: ${x}, y: ${y}, w: ${w}, h: ${h} });`;
const app = await serveApp([
  ['/src/ui/pen.ts', "tint = 'rgba(14,22,20,0.6)'): void => rect(x, y, w, h, tint),", `tint = 'rgba(14,22,20,0.6)'): void => { ${note('glass')} rect(x, y, w, h, tint); },`],
  ['/src/ui/pen.ts', 'rect(x, y, w, h, raised ? LIGHT : DARK);', `${note('bevel')} rect(x, y, w, h, raised ? LIGHT : DARK);`],
  ['/src/ui/hud.ts', 'ctx.clearRect(0, 0, W, H);', 'ctx.clearRect(0, 0, W, H); (globalThis as any).__boxes = [];'],
  ['/src/ui/hud.ts', 'rect(x, y, w, h, EDGE);\n    rect(x + 1', `${note('warning')} rect(x, y, w, h, EDGE);\n    rect(x + 1`],
  ['/src/ui/hud.ts', 'rect(EDGES, H - EDGES - RADAR_H - 2, RADAR_W + 2, RADAR_H + 2, EDGE);', `${note('radar', 'EDGES', 'H - EDGES - RADAR_H - 2', 'RADAR_W + 2', 'RADAR_H + 2')} rect(EDGES, H - EDGES - RADAR_H - 2, RADAR_W + 2, RADAR_H + 2, EDGE);`],
], 'hud');
const browser = await launch();

interface Box { k: string; x: number; y: number; w: number; h: number }
const boxes = (page: Page): Promise<{ boxes: Box[]; W: number; H: number; s: number }> => page.evaluate(() => {
  const main = document.querySelector('canvas[role=img]') as HTMLCanvasElement;
  const s = main.getBoundingClientRect().width / main.width;
  const list = [...((globalThis as unknown as { __boxes: Box[] }).__boxes)];
  const arrow = document.querySelector('#hud canvas[aria-hidden]') as HTMLCanvasElement | null;
  if (arrow && arrow.style.visibility === 'visible') {
    const d = arrow.getContext('2d')!.getImageData(0, 0, arrow.width, arrow.height).data;
    let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
    for (let y = 0; y < arrow.height; y++) for (let x = 0; x < arrow.width; x++) if (d[(y * arrow.width + x) * 4 + 3]! > 0) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    const at = arrow.getBoundingClientRect(), from = main.getBoundingClientRect();
    if (x1 >= 0) list.push({ k: 'arrow', x: (at.left - from.left) / s + x0, y: (at.top - from.top) / s + y0, w: x1 - x0 + 1, h: y1 - y0 + 1 });
  }
  return { boxes: list, W: innerWidth / s, H: innerHeight / s, s };
});
const inside = (a: Box, b: Box) => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;
const bad0: string[] = [];
const found = new Map<string, string>();
const look = async (page: Page, tag: string, state: string, cockpits: boolean[] = [false, true], key = '') => {
  for (const cockpit of cockpits) {
    if (cockpit) await page.keyboard.press('KeyC');
    for (const [width, height] of SIZES) {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(450);
      // A note is gone after two seconds, so it is asked for again in every size.
      if (key) { await page.keyboard.press(key); await page.waitForTimeout(250); if (!/SOUND/.test(await panel(page))) bad0.push('no note on screen'); }
      const name = `hs-${state}-${width}${cockpit ? '-cockpit' : ''}`;
      await page.screenshot({ path: `${root}artifacts/${name}.png` });
      const b = await boxes(page);
      const top = b.boxes.filter((a, i) => !b.boxes.some((o, j) => j !== i && inside(a, o) && (!inside(o, a) || j < i)));
      const bad: string[] = bad0.splice(0);
      top.forEach((a, i) => {
        if (a.x < -0.5 || a.y < -0.5 || a.x + a.w > b.W + 0.5 || a.y + a.h > b.H + 0.5) bad.push(`${a.k} leaves the window (${Math.round(a.x)},${Math.round(a.y)} ${Math.round(a.w)}x${Math.round(a.h)} in ${Math.round(b.W)}x${Math.round(b.H)})`);
        for (const o of top.slice(i + 1)) {
          const w = Math.min(a.x + a.w, o.x + o.w) - Math.max(a.x, o.x), h = Math.min(a.y + a.h, o.y + o.h) - Math.max(a.y, o.y);
          if (w > 0.5 && h > 0.5) bad.push(`${a.k}(${Math.round(a.x)},${Math.round(a.y)} ${Math.round(a.w)}x${Math.round(a.h)}) over ${o.k}(${Math.round(o.x)},${Math.round(o.y)} ${Math.round(o.w)}x${Math.round(o.h)}) by ${Math.round(w)}x${Math.round(h)}`);
        }
      });
      // Share of the window under panels, for "how big is it".
      const share = top.filter((a) => a.k !== 'arrow').reduce((sum, a) => sum + a.w * a.h, 0) / (b.W * b.H);
      found.set(name, bad.join('; '));
      console.log(`[${tag}] ${bad.length ? 'FAIL' : 'ok  '} ${name} scale ${b.s} covers ${(share * 100).toFixed(1)}%${bad.length ? `: ${bad.join('; ')}` : ''}`);
    }
    if (cockpit) await page.keyboard.press('KeyC');
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.waitForTimeout(400);
};

const hangar = { magpie: { fuel: 0.15, damage: 75 } };
await runCases({
  start: async () => {
    const k = await game(browser, app.url);
    await k.page.waitForTimeout(1500);
    await look(k.page, 'start', 'start', [false]);
    await waitFor(k.page, (s) => s.missions.length > 0, 40);
    await k.page.waitForTimeout(800);
    await look(k.page, 'start', 'firstcall');
    // High over downtown, looking at bright sky.
    await fly(k.page, { x: -600, z: 0, y: 320 }, 25);
    await k.page.waitForTimeout(1000);
    await look(k.page, 'start', 'sky', [false, true]);
    await k.context.close();
  },
  shop: async () => {
    const k = await game(browser, app.url, { save: careerWith(3, { money: 100, reputation: 75, calls: 2, heard: 3, hangar }) });
    const { page } = k;
    await waitFor(page, (s) => s.missions.length >= 2, 120);
    await page.keyboard.down('ShiftLeft'); await waitFor(page, (s) => s.heli.grounded, 30); await page.keyboard.up('ShiftLeft');
    await page.waitForTimeout(600);
    await page.keyboard.press('Digit4');
    await page.waitForTimeout(500);
    await look(page, 'shop', 'shop');
    await page.keyboard.press('Tab'); await page.waitForTimeout(400);
    await look(page, 'shop', 'shopmap', [false]);
    await page.keyboard.press('Tab');
    await page.keyboard.press('Digit2'); await page.waitForTimeout(400);
    await look(page, 'shop', 'shopanswer', [false]);
    console.log(`[shop] panel: ${await panel(page)}`);
    await k.context.close();
  },
  unlock: async () => {
    // A reputation that has not been announced yet: the unlock line comes over the radio.
    const k = await game(browser, app.url, { save: careerWith(3, { reputation: 30, heard: 0, calls: 1 }) });
    const { page } = k;
    for (let i = 0; i < 80; i++) {
      if (/getting known|More people|Everybody asks/i.test(await panel(page))) break;
      await page.waitForTimeout(400);
    }
    console.log(`[unlock] panel: ${await panel(page)}`);
    await look(page, 'unlock', 'unlock', [false]);
    await k.context.close();
  },
  fire: async () => {
    const k = await game(browser, app.url, { save: careerWith(1, { reputation: 10, calls: 1, heard: 1 }) });
    const { page } = k;
    await waitFor(page, (s) => s.missions.length > 0, 40);
    const m = (await snap(page)).missions[0]!;
    await go(page, WATER, level + 25);
    await look(page, 'fire', 'river');
    await page.keyboard.press('Tab'); await page.waitForTimeout(400);
    await look(page, 'fire', 'map', [false]);
    await page.keyboard.press('Tab');
    await page.keyboard.down('ShiftLeft'); await page.waitForTimeout(3300);
    await look(page, 'fire', 'dip');
    await page.keyboard.up('ShiftLeft');
    await waitFor(page, (s) => s.heli.water >= 0.999, 12);
    const t = m.target;
    await go(page, t, t.y + 14);
    await fly(page, { x: t.x, z: t.z, y: t.y + 14, max: 6 }, 20);
    await look(page, 'fire', 'overfire');
    // Smoke and steam: the whitest the picture gets.
    for (const [width, height, cockpit] of [[1280, 720, false], [800, 600, false], [700, 900, false], [1512, 860, true]] as const) {
      if ((await snap(page)).heli.water < 0.6) {
        await go(page, WATER, level + 12);
        await page.keyboard.down('ShiftLeft'); await waitFor(page, (s) => s.heli.water >= 0.999, 20); await page.keyboard.up('ShiftLeft');
        const now = (await snap(page)).missions.find((q) => q.id === m.id);
        if (now?.status !== 'active') break;
        await go(page, now.target, now.target.y + 14);
        await fly(page, { x: now.target.x, z: now.target.z, y: now.target.y + 14, max: 6 }, 20);
      }
      await page.setViewportSize({ width, height });
      if (cockpit) { await page.keyboard.press('KeyC'); await page.keyboard.down('KeyV'); }
      await page.keyboard.down('KeyF'); await page.waitForTimeout(1300);
      const name = `hs-pour-${width}${cockpit ? '-cockpit' : ''}`;
      await page.screenshot({ path: `${root}artifacts/${name}.png` });
      await page.waitForTimeout(1700); await page.keyboard.up('KeyF');
      if (cockpit) { await page.keyboard.up('KeyV'); await page.keyboard.press('KeyC'); }
      await page.waitForTimeout(800);
      await page.screenshot({ path: `${root}artifacts/${name}-after.png` });
    }
    console.log(`[fire] panel: ${await panel(page)}`);
    await k.context.close();
  },
  // The note about the sound, with little and with much on the instruments, a radio line, the map and the megaphone.
  note: async () => {
    const k = await game(browser, app.url, { save: careerWith(1, { reputation: 10, calls: 1, heard: 1, hangar: { magpie: { fuel: 0.6, damage: 40 } } }) });
    const { page } = k;
    await waitFor(page, (s) => s.missions.length > 0, 40);
    await look(page, 'note', 'note', [false, true], 'Minus');
    await page.keyboard.press('Tab'); await page.keyboard.down('KeyM');
    await look(page, 'note', 'notemap', [false], 'Digit0');
    await page.keyboard.press('Tab'); await page.keyboard.up('KeyM');
    await go(page, WATER, level + 25);
    await look(page, 'note', 'notefull', [false], 'Equal');
    console.log(`[note] panel: ${await panel(page)}`);
    await page.waitForTimeout(2300);
    if (/SOUND/.test(await panel(page))) found.set('note', 'the note stays');
    await k.context.close();
  },
  jam: async () => {
    const k = await game(browser, app.url, { save: careerWith(1, { reputation: 10, calls: 2, heard: 1 }) });
    const { page } = k;
    await waitFor(page, (s) => s.missions.length > 0, 40);
    const m = (await snap(page)).missions[0]!;
    await go(page, m.target, m.target.y + 18);
    await page.keyboard.down('KeyM'); await page.waitForTimeout(1500);
    await look(page, 'jam', 'jam');
    await page.keyboard.up('KeyM');
    await page.keyboard.down('KeyM'); await waitFor(page, (s) => s.missions[0]?.status === 'won', 40); await page.keyboard.up('KeyM');
    await page.waitForTimeout(500);
    await look(page, 'jam', 'won', [false]);
    await k.context.close();
  },
  // M5: every stage of the river rescue.
  rescue: async () => {
    const k = await game(browser, app.url, { save: careerWith(6, { met: ['pursuit'], calls: 5, reputation: 10 }) });
    const { page } = k, c = { page, keys: new Keys(page) } as unknown as Ctl, t = raftTracker();
    await waitFor(page, (s) => s.missions.length > 0, 40);
    await page.waitForTimeout(800);
    await look(page, 'rescue', 'rcall', [false]);
    const off = (s: State) => Math.hypot(s.rafts[0]!.pos.x - s.heli.pos.x, s.rafts[0]!.pos.z - s.heli.pos.z);
    await travel(c, (s) => { const r = t(s); return r && { ...r, y: r.y + 16 }; }, 120);
    await chaseTo(c, (s) => { const r = t(s); return r && { ...r, y: r.y + 16, max: 12 }; }, (s) => off(s) < 4 && s.heli.pos.y < s.rafts[0]!.pos.y + 18, 60);
    await look(page, 'rescue', 'rover');
    await chaseTo(c, (s) => { const r = t(s); return r && { ...r, max: 8 }; }, (s) => s.missions[0]?.stage === 'board', 60, () => -1);
    await look(page, 'rescue', 'rclimb', [false]);
    await chaseTo(c, (s) => { const r = t(s); return r && { ...r, max: 8 }; }, (s) => s.missions[0]?.stage === 'deliver', 80, () => -1);
    await look(page, 'rescue', 'rbank');
    const b = (await state(page)).missions[0]!.target, g = world.heightAt(b.x, b.z);
    await travel(c, () => ({ x: b.x, z: b.z, y: g + 30 }), 40);
    await chaseTo(c, () => ({ x: b.x, z: b.z, y: g + 1.5, max: 6 }), (s) => s.heli.grounded, 40);
    await page.waitForTimeout(500);
    await look(page, 'rescue', 'rout', [false]);
    await waitFor(page, (s) => s.missions[0]?.status !== 'active', 20);
    await page.waitForTimeout(500);
    await look(page, 'rescue', 'rwon', [false]);
    await k.context.close();
  },
  // M5: searching, following, police, lost.
  pursuit: async () => {
    const k = await game(browser, app.url, { save: careerWith(29, { met: ['rescue'], calls: 5, reputation: 10 }) });
    const { page } = k, c = { page, keys: new Keys(page) } as unknown as Ctl;
    await waitFor(page, (s) => s.missions.length > 0, 40);
    await page.waitForTimeout(800);
    await look(page, 'pursuit', 'psearch', [false, true]);
    const car = (s: State) => s.chasers.find((q) => q.kind === 'getaway')!;
    await travel(c, (s) => ({ ...s.missions[0]!.target, y: s.missions[0]!.target.y + 90 }), 200);
    const follow = () => chaseTo(c, (s) => { const q = car(s); return { x: q.pos.x, z: q.pos.z, y: q.pos.y + 130, max: 25 }; }, (s) => s.missions[0]!.stage === 'work' && Math.hypot(car(s).pos.x - s.heli.pos.x, car(s).pos.z - s.heli.pos.z) < 30, 90);
    await follow();
    await look(page, 'pursuit', 'pfollow', [false]);
    await follow();
    await look(page, 'pursuit', 'pcockpit', [true]);
    await follow();
    await page.keyboard.press('Tab'); await page.waitForTimeout(400);
    await look(page, 'pursuit', 'pmap', [false]);
    await page.keyboard.press('Tab');
    const away = car(await state(page)).pos;
    await chaseTo(c, () => ({ x: away.x + 320, z: away.z + 320, y: away.y + 100, max: 40 }), (s) => s.missions[0]!.stage === 'reach', 30);
    await look(page, 'pursuit', 'plost', [false]);
    await waitFor(page, (s) => s.missions[0]?.status !== 'active', 80);
    await page.waitForTimeout(500);
    await look(page, 'pursuit', 'pend', [false]);
    await k.context.close();
  },
  lost: async () => {
    // A crash with a passenger-less call and money to lose: result, bill and reputation together.
    const k = await game(browser, app.url, { save: careerWith(1, { money: 5000, reputation: 20, heard: 1, hangar: { magpie: { fuel: 0.1, damage: 90 } } }) });
    const { page } = k;
    await waitFor(page, (s) => s.missions.length > 0, 40);
    for (let i = 0; i < 4 && !(await snap(page)).heli.wrecked; i++) {
      await page.keyboard.down('KeyW'); await page.keyboard.down('ShiftLeft');
      await waitFor(page, (s) => s.heli.wrecked, 10);
      await page.keyboard.up('KeyW'); await page.keyboard.up('ShiftLeft');
    }
    await page.setViewportSize({ width: 700, height: 900 });
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${root}artifacts/hs-crash-700.png` });
    console.log(`[lost] panel: ${await panel(page)}`);
    await k.context.close();
  },
});
void base; void landAt; void BUCKET_BELOW;
const bad = [...found].filter(([, v]) => v);
sayer('hud')(!bad.length, `${found.size} pictures checked, ${bad.length} with overlapping or clipped panels`);
await browser.close();
await app.close();
