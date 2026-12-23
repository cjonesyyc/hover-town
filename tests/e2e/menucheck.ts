// node tests/e2e/menucheck.ts [case…]   R9: title, pause, controls, settings, credits and the career file, in
// the real app with real keys and mouse. Pictures: artifacts/m6-*.png.
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BrowserContext, Page } from '@playwright/test';
import { careerWith } from '../../src/sim/testCalls.ts';
import { root } from './harness.ts';
import { base, fly, game, hold, KEY, launch, ready, runCases, sayer, serveApp, snap, waitFor, type Say, type Size } from './keys.ts';

const app = await serveApp([['/src/render/view.ts', 'if (!fixed && shaking && effects.shake > 0) {', 'if (effects.shake > 0) (globalThis as any).__trauma = ((globalThis as any).__trauma ?? 0) + 1; if (!fixed && shaking && effects.shake > 0) { (globalThis as any).__shook = ((globalThis as any).__shook ?? 0) + 1;']], 'menu');
const browser = await launch();
const dir = await mkdtemp(join(tmpdir(), 'm6-'));
const shot = (page: Page, n: string) => page.screenshot({ path: `${root}artifacts/m6-${n}.png` });
const SETTINGS = 'chinook-sound';
const tap = `(() => { const g = globalThis; g.__ctx = []; g.__ears = []; const Real = g.AudioContext, connect = AudioNode.prototype.connect;
  g.AudioContext = class extends Real { constructor(o) { super(o); g.__ctx.push(this); } };
  AudioNode.prototype.connect = function (to, ...rest) { if (to instanceof AudioDestinationNode) { const ear = this.context.createAnalyser(); ear.fftSize = 8192; connect.call(this, ear); g.__ears.push(ear); } return connect.call(this, to, ...rest); }; })()`;
const sound = (page: Page) => page.evaluate(() => {
  const g = globalThis as unknown as { __ctx: AudioContext[]; __ears: AnalyserNode[] };
  const state = g.__ctx[0]?.state ?? 'none';
  let db = -140;
  if (state === 'running' && g.__ears[0]) { const d = new Float32Array(8192); g.__ears[0].getFloatTimeDomainData(d); db = 10 * Math.log10(d.reduce((a, v) => a + v * v, 0) / d.length + 1e-14); }
  return { state, db: Math.round(db) };
});
const open = async (say: Say, { size = { width: 1280, height: 720 }, save, query = '?m=1', context }: { size?: Size; save?: string; query?: string; context?: BrowserContext } = {}) => {
  const own = context ?? (await browser.newContext({ viewport: size, acceptDownloads: true }));
  await own.addInitScript(tap);
  const k = await game(browser, app.url, { context: own, query, ...(save !== undefined ? { save } : {}) });
  void say;
  return k;
};
const menu = (page: Page) => page.evaluate(() => document.documentElement.dataset.menu ?? 'none');
const names = (page: Page) => page.locator('#menu button, #menu a, #menu input:not([hidden])').evaluateAll((l) => l.map((e) => (e as HTMLElement).getAttribute('aria-label') ?? e.textContent).join(' | '));
const words = (page: Page) => page.locator('#menu .sr').allTextContents().then((l) => l.join(' / '));
const click = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click();
const stored = (page: Page) => page.evaluate((k) => localStorage.getItem(k), KEY);
/** Is everything in the menu inside the window, or reachable by scrolling its page? */
const fits = (page: Page) => page.evaluate(() => {
  const bad: string[] = [];
  const body = document.querySelector('#menu .body') as HTMLElement;
  for (const e of document.querySelectorAll<HTMLElement>('#menu .panel, #menu h1, #menu .hint')) {
    const r = e.getBoundingClientRect();
    if (r.left < -1 || r.right > innerWidth + 1 || r.top < -1 || r.bottom > innerHeight + 1) bad.push(`${e.className || e.tagName} ${Math.round(r.left)},${Math.round(r.top)} to ${Math.round(r.right)},${Math.round(r.bottom)}`);
  }
  if (body && body.scrollWidth > body.clientWidth + 1) bad.push(`sideways scroll ${body.scrollWidth}>${body.clientWidth}`);
  return `${bad.join('; ') || 'fits'}${body && body.scrollHeight > body.clientHeight + 1 ? ' (scrolls)' : ''}`;
});

await runCases({
  first: async () => {
    const say = sayer('first');
    const k = await open(say, { size: { width: 1512, height: 860 } });
    const { page } = k;
    await page.waitForTimeout(3000);
    let s = await snap(page);
    say((await menu(page)) === 'title' && s.tick < 5, `first visit: menu ${await menu(page)}, tick ${s.tick} after 3 s, buttons ${await names(page)}, sound ${(await sound(page)).state}`);
    await shot(page, 'title');
    await click(page, 'CONTROLS'); await shot(page, 'controls'); console.log(`[first] controls: ${await words(page)}`);
    await page.keyboard.press('Escape');
    await click(page, 'CREDITS'); await shot(page, 'credits'); console.log(`[first] credits: ${await page.locator('#menu .prose').innerText()}`);
    const hrefs = await page.locator('#menu a').evaluateAll((l) => l.map((a) => (a as HTMLAnchorElement).href));
    for (const h of hrefs) {
      const [tab] = await Promise.all([page.context().waitForEvent('page'), page.locator(`#menu a`).nth(hrefs.indexOf(h)).click()]).catch(() => [null]);
      let text = '';
      if (tab && h.startsWith(app.url)) { await tab.waitForLoadState(); text = (await tab.locator('body').innerText()).slice(0, 60).replace(/\n+/g, ' '); }
      say(!!tab, `link ${h} opens a new tab${text ? `: "${text}"` : ''}`);
      await tab?.close();
    }
    await page.bringToFront();
    await page.keyboard.press('Escape');
    await click(page, 'SETTINGS'); await shot(page, 'settings'); console.log(`[first] settings: ${await names(page)}`);
    await page.keyboard.press('Escape');
    say((await menu(page)) === 'title' && (await snap(page)).tick < 5, 'Escape walks back to the title and does not start the game');
    await click(page, 'PLAY');
    await page.waitForTimeout(1500);
    s = await snap(page);
    say((await menu(page)) === 'none' && s.tick > 45 && s.tick < 200, `PLAY: menu ${await menu(page)}, tick ${s.tick}, sound ${JSON.stringify(await sound(page))}`);
    await waitFor(page, (q) => q.missions.length > 0, 40);
    await page.waitForTimeout(800);
    await shot(page, 'first-call');
    say((await snap(page)).missions[0]?.type === 'medevac', `first call ${(await snap(page)).missions[0]?.type} in ${(await snap(page)).missions[0]?.place}`);
    await page.keyboard.down('Space'); await page.waitForTimeout(1500);
    await page.keyboard.down('KeyW'); await page.waitForTimeout(2500);
    // Escape with both keys held, and let go while paused.
    const before = await sound(page);
    await page.keyboard.press('Escape');
    await page.keyboard.up('KeyW'); await page.keyboard.up('Space');
    await page.waitForTimeout(600);
    const a = await snap(page);
    await shot(page, 'paused');
    for (const code of ['KeyW', 'KeyS', 'KeyN', 'KeyC', 'Digit1', 'KeyF', 'ShiftLeft']) await hold(page, code, 150);
    await page.waitForTimeout(6000);
    const b = await snap(page);
    const quiet = await sound(page);
    say((await menu(page)) === 'pause' && a.tick === b.tick && a.heli.fuel === b.heli.fuel && a.missions[0]!.timeLeft === b.missions[0]!.timeLeft && a.heli.pos.x === b.heli.pos.x, `paused 7 s with keys pressed: tick ${a.tick}->${b.tick}, fuel ${a.heli.fuel.toFixed(4)}->${b.heli.fuel.toFixed(4)}, clock ${a.missions[0]!.timeLeft.toFixed(1)}->${b.missions[0]!.timeLeft.toFixed(1)}`);
    say(quiet.state !== 'running' || quiet.db < -90, `sound before pause ${JSON.stringify(before)}, paused ${JSON.stringify(quiet)}`);
    console.log(`[first] pause menu: ${await names(page)}`);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);
    const c = await snap(page);
    const jump = Math.hypot(c.heli.pos.x - b.heli.pos.x, c.heli.pos.z - b.heli.pos.z);
    say((await menu(page)) === 'none' && c.tick - b.tick < 20 && jump < 6, `resume: ${c.tick - b.tick} steps and ${jump.toFixed(1)} m in the first 100 ms`);
    await page.waitForTimeout(3500);
    s = await snap(page);
    say(Math.hypot(s.heli.vel.x, s.heli.vel.z) < 3 && Math.abs(s.heli.vel.y) < 1, `no key stuck: ${Math.hypot(s.heli.vel.x, s.heli.vel.z).toFixed(1)} m/s across, ${s.heli.vel.y.toFixed(1)} up; sound ${JSON.stringify(await sound(page))}`);
    // Escape while Space is held and still down for a while: does the menu stay?
    await page.keyboard.down('Space'); await page.waitForTimeout(800);
    await page.keyboard.press('Escape'); await page.waitForTimeout(600);
    await page.keyboard.up('Space'); await page.waitForTimeout(600);
    say((await menu(page)) === 'pause', `Escape during a climb, then letting go of Space: menu ${await menu(page)}`);
    // Space climbs, so it must not resume by accident.
    await page.keyboard.press('Space'); await page.waitForTimeout(300);
    say((await menu(page)) === 'pause', `Space on RESUME: menu ${await menu(page)}`);
    await page.keyboard.press('Escape');
    // The pause menu by mouse.
    await page.keyboard.press('Escape');
    await click(page, 'RESUME');
    say((await menu(page)) === 'none', 'RESUME by mouse');
    say(!k.problems.length, `console ${k.problems.join(' | ') || 'clean'}`);
    await k.context.close();
  },

  settings: async () => {
    const say = sayer('settings');
    const k = await open(say, { save: careerWith(1, { money: 2500, reputation: 45, calls: 9 }) });
    const { page } = k;
    say((await names(page)).startsWith('CONTINUE'), `returning career: ${await names(page)}; ${await words(page)}`);
    await shot(page, 'continue');
    await click(page, 'SETTINGS');
    const bar = page.getByRole('slider', { name: 'volume' });
    const box = (await bar.boundingBox())!;
    await page.mouse.click(box.x + box.width * 0.3, box.y + box.height / 2);
    const clicked = await bar.inputValue();
    await bar.focus(); await page.keyboard.press('ArrowRight');
    say(Number(clicked) <= 40 && Number(clicked) >= 20 && Number(await bar.inputValue()) === Number(clicked) + 10, `volume by mouse ${clicked}%, ArrowRight ${await bar.inputValue()}%`);
    await page.getByRole('switch', { name: 'camera shake' }).click();
    await page.getByRole('switch', { name: 'sound', exact: true }).click();
    const full = page.getByRole('switch', { name: 'full screen' });
    if (await full.count()) { await full.click(); await page.waitForTimeout(600); say(await page.evaluate(() => !!document.fullscreenElement), 'full screen on'); await full.click(); await page.waitForTimeout(600); say(await page.evaluate(() => !document.fullscreenElement), 'full screen off'); }
    await shot(page, 'settings-changed');
    const kept = await page.evaluate((s) => localStorage.getItem(s), SETTINGS);
    await page.reload(); await ready(page);
    await click(page, 'SETTINGS');
    const now = `volume ${await page.getByRole('slider').inputValue()}, sound ${await page.getByRole('switch', { name: 'sound', exact: true }).getAttribute('aria-checked')}, shake ${await page.getByRole('switch', { name: 'camera shake' }).getAttribute('aria-checked')}`;
    say(now === `volume ${Number(clicked) + 10}, sound false, shake false`, `after reload: ${now}; stored ${kept}`);
    await page.keyboard.press('Escape'); await click(page, 'CONTINUE');
    await page.waitForTimeout(500);
    say((await sound(page)).state !== 'running' || (await sound(page)).db < -90, `muted game is silent: ${JSON.stringify(await sound(page))}`);
    // The keys the controls page lists for sound.
    const level = () => page.evaluate((s) => localStorage.getItem(s), SETTINGS);
    await page.keyboard.press('Digit0'); const on = await level();
    await page.keyboard.press('Equal'); const up = await level();
    await page.keyboard.press('Minus'); await page.keyboard.press('Minus'); const down = await level();
    await page.waitForTimeout(800);
    say(/"muted":false/.test(on!) && up !== on && down !== up, `0 then = then - -: ${on} | ${up} | ${down}; sound now ${JSON.stringify(await sound(page))}`);
    await shot(page, 'sound-note');
    say(!k.problems.length, `console ${k.problems.join(' | ') || 'clean'}`);
    await k.context.close();
  },

  file: async () => {
    const say = sayer('file');
    const k = await open(say, { save: careerWith(4, { money: 7777, reputation: 65, calls: 12, flying: 'chinook-arch', hangar: { magpie: { fuel: 0.5, damage: 20 }, 'chinook-arch': { fuel: 0.8, damage: 5 } } }) });
    const { page } = k;
    const parsed = async () => JSON.parse((await stored(page))!) as Record<string, unknown>;
    await click(page, 'SETTINGS');
    const [download] = await Promise.all([page.waitForEvent('download'), click(page, 'SAVE CAREER TO A FILE')]);
    const file = join(dir, download.suggestedFilename());
    await download.saveAs(file);
    const text = await readFile(file, 'utf8');
    say(/hover-town-career-\d{4}-\d\d-\d\d\.json/.test(download.suggestedFilename()), `file ${download.suggestedFilename()}: ${text}`);
    await shot(page, 'saved-to-file');
    // New career asks first.
    await page.keyboard.press('Escape'); await click(page, 'CONTINUE'); await page.waitForTimeout(500);
    await page.keyboard.press('Escape'); await click(page, 'NEW CAREER');
    say(/YOU WILL LOSE \$7,777/.test(await words(page)), `asks: ${await words(page)}`);
    await shot(page, 'new-career-ask');
    say((await page.evaluate(() => document.activeElement?.textContent)) === 'KEEP MY CAREER', 'the safe choice has the focus');
    await click(page, 'KEEP MY CAREER');
    say((await parsed()).money === 7777 && (await menu(page)) === 'pause', 'KEEP MY CAREER keeps it');
    await click(page, 'NEW CAREER');
    await Promise.all([page.waitForEvent('load'), click(page, 'START OVER')]);
    await ready(page); await page.waitForTimeout(800);
    let s = await snap(page);
    say(s.money === 0 && s.reputation === 0 && s.heli.model === 'magpie' && (await menu(page)) === 'none', `START OVER: $${s.money}, reputation ${s.reputation}, ${s.heli.model}, menu ${await menu(page)}, address ${page.url().slice(app.url.length)}`);
    await waitFor(page, (q) => q.missions.length > 0, 40);
    await page.keyboard.press('Escape'); await click(page, 'SETTINGS');
    const before = await stored(page);
    const load = async (path: string) => {
      await click(page, 'LOAD CAREER FROM A FILE');
      const ask = page.getByRole('button', { name: 'CHOOSE A FILE', exact: true });
      const asked = (await ask.count()) > 0;
      const [chooser] = await Promise.all([page.waitForEvent('filechooser'), asked ? ask.click() : Promise.resolve()]);
      await chooser.setFiles(path);
      return asked;
    };
    const wrong: [string, string | Buffer][] = [['random.json', '{"hello":1}'], ['text.txt', 'not a career'], ['empty.json', ''], ['picture.png', Buffer.from([137, 80, 78, 71, 1, 2, 3, 4])], ['version.json', text.replace('"version":1', '"version":99')], ['negative.json', text.replace(/"money":\d+/, '"money":-5')], ['huge.json', text + ' '.repeat(200_000)], ['cut.json', text.slice(0, 60)]];
    for (const [name, body] of wrong) {
      await writeFile(join(dir, name), body);
      await load(join(dir, name));
      await page.waitForTimeout(500);
      const said = await words(page), same = (await stored(page)) === before;
      say(/NOT A SAVED CAREER/.test(said) && same, `wrong file ${name}: refused ${/NOT A SAVED CAREER/.test(said)}, career unchanged ${same}`);
      if (name === 'random.json') await shot(page, 'wrong-file');
      if (!(await page.getByRole('button', { name: 'LOAD CAREER FROM A FILE', exact: true }).count())) await page.keyboard.press('Escape');
    }
    let asked = false;
    await Promise.all([page.waitForEvent('load'), load(file).then((a) => { asked = a; })]);
    await ready(page); await page.waitForTimeout(800);
    const after = await parsed(), want = JSON.parse(text);
    say(asked && JSON.stringify(after) === JSON.stringify(want), `loaded the file (asked first: ${asked}): ${JSON.stringify(after)}`);
    say((await names(page)).startsWith('CONTINUE') && /\$7,777/.test(await words(page)), `title after loading: ${await words(page)}`);
    await shot(page, 'loaded');
    await click(page, 'CONTINUE'); await page.waitForTimeout(800);
    s = await snap(page);
    say(s.money === 7777 && s.reputation === 65 && s.heli.model === 'chinook-arch' && Math.abs(s.heli.fuel - 0.8) < 0.01, `in the game: $${s.money}, rep ${s.reputation}, ${s.heli.model}, fuel ${s.heli.fuel.toFixed(2)}, damage ${s.heli.damage}`);
    say(!k.problems.length, `console ${k.problems.join(' | ') || 'clean'}`);
    await k.context.close();
  },

  shake: async () => {
    const say = sayer('shake');
    for (const shake of [true, false]) {
      const k = await open(say, { save: careerWith(1, { reputation: 20, hangar: { magpie: { fuel: 0.5, damage: 90 } } }), query: '?play=1' });
      const { page } = k;
      await page.evaluate(([key, v]) => localStorage.setItem(key!, v!), [SETTINGS, JSON.stringify({ level: 1, muted: false, shake })]);
      await page.reload(); await ready(page);
      await fly(page, { x: base.pos.x, z: base.pos.z, y: 120 }, 25);
      for (let i = 0; i < 4 && !(await snap(page)).heli.wrecked; i++) {
        await page.keyboard.down('ShiftLeft'); await page.keyboard.down('KeyW');
        await waitFor(page, (s) => s.heli.wrecked || s.heli.grounded, 20);
        await page.keyboard.up('ShiftLeft'); await page.keyboard.up('KeyW');
        if (!(await snap(page)).heli.wrecked) await hold(page, 'Space', 3000);
      }
      await page.waitForTimeout(1500);
      const r = await page.evaluate(() => ({ t: (globalThis as { __trauma?: number }).__trauma ?? 0, s: (globalThis as { __shook?: number }).__shook ?? 0 }));
      say((await snap(page)).heli.wrecked && r.t > 5 && (shake ? r.s > 5 : r.s === 0), `shake ${shake ? 'ON' : 'OFF'}: crashed, ${r.t} frames with a jolt, camera shaken in ${r.s}`);
      await k.context.close();
    }
  },

  sizes: async () => {
    const say = sayer('sizes');
    for (const [w, h] of [[1512, 860], [800, 600], [700, 900], [1024, 640], [2560, 1300], [390, 844]] as const) {
      const k = await open(say, { size: { width: w, height: h }, save: careerWith(1, { money: 123456, reputation: 100, calls: 250 }) });
      const { page } = k, out: string[] = [];
      for (const p of ['main', 'CONTROLS', 'SETTINGS', 'CREDITS']) {
        if (p !== 'main') await click(page, p);
        out.push(`${p}: ${await fits(page)}`);
        await shot(page, `size-${w}x${h}-${p.toLowerCase()}`);
        if (p !== 'main') await page.keyboard.press('Escape');
      }
      say(out.every((o) => /: fits/.test(o)), `${w}x${h} ${out.join(', ')}`);
      await k.context.close();
    }
    const touch = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const k = await open(say, { context: touch });
    console.log(`[sizes] touch media: ${await k.page.evaluate(() => `hover none ${matchMedia('(hover: none)').matches}, coarse ${matchMedia('(pointer: coarse)').matches}, any fine ${matchMedia('(any-pointer: fine)').matches}`)}`);
    const notice = (await k.page.locator('#menu .notice').allTextContents()).join(' ');
    say(/needs a keyboard/.test(notice), `touch only: ${notice}`);
    await shot(k.page, 'touch');
    await touch.close();
  },
}, 2);
await browser.close();
await app.close();
