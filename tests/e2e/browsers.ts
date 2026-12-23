// node tests/e2e/browsers.ts [chrome firefox webkit]   V4: the production build and one medevac with real keys
// in Playwright's Chromium-based Chrome, Firefox and WebKit, one browser after the other. Pictures:
// artifacts/m6-br-*.png.
import { chromium, firefox, webkit, type Browser, type Page } from '@playwright/test';
import { createDeckFinder, createPrismFinder } from '../../src/sim/buildings.ts';
import { landingSpots } from '../../src/sim/missions/site.ts';
import { root } from './harness.ts';
import { base, fly, game, go, landAt, ready, serveApp, snap, stored, waitFor, world } from './keys.ts';
import { buildSite, host } from './statichost.ts';

const listen = `(() => { const g = globalThis; g.__csp = []; addEventListener('securitypolicyviolation', (e) => g.__csp.push(e.violatedDirective + ' ' + e.blockedURI));
  g.__ears = []; g.__ctx = []; const Real = g.AudioContext, connect = AudioNode.prototype.connect;
  if (Real) g.AudioContext = class extends Real { constructor(o) { super(o); g.__ctx.push(this); } };
  AudioNode.prototype.connect = function (to, ...rest) { if (to instanceof AudioDestinationNode) { const ear = this.context.createAnalyser(); ear.fftSize = 2048; connect.call(this, ear); g.__ears.push(ear); } return connect.call(this, to, ...rest); }; })()`;
const sound = (page: Page) => page.evaluate(() => {
  const g = globalThis as unknown as { __ctx: AudioContext[]; __ears: AnalyserNode[] };
  let db = -140;
  if (g.__ears[0]) { const d = new Float32Array(2048); g.__ears[0].getFloatTimeDomainData(d); db = Math.round(10 * Math.log10(d.reduce((a, v) => a + v * v, 0) / d.length + 1e-14)); }
  return { state: g.__ctx[0]?.state ?? 'none', db };
});
const renderer = (page: Page) => page.evaluate(() => { const gl = document.createElement('canvas').getContext('webgl2'); if (!gl) return 'no WebGL2'; const i = gl.getExtension('WEBGL_debug_renderer_info'); return String(gl.getParameter(i ? i.UNMASKED_RENDERER_WEBGL : gl.RENDERER)); });
const frames = (page: Page) => page.evaluate(async () => {
  const gaps: number[] = [];
  let last = 0;
  await new Promise<void>((done) => { const from = performance.now(); const tick = (now: number) => { if (last) gaps.push(now - last); last = now; if (now - from < 6000) requestAnimationFrame(tick); else done(); }; requestAnimationFrame(tick); });
  gaps.sort((a, b) => a - b);
  return `${gaps.length} frames in 6 s, gap median ${gaps[gaps.length >> 1]!.toFixed(0)} ms, p99 ${gaps[Math.floor(gaps.length * 0.99)]!.toFixed(0)} ms`;
});

const parts = createPrismFinder(world), decks = createDeckFinder(world);
const findPrisms = (x: number, z: number, r: number) => [...parts(x, z, r), ...decks(x, z, r)];
const site = await buildSite();
const server = await host(site.dir);
const dev = await serveApp([], 'browsers');
const LAUNCH: Record<string, () => Promise<Browser>> = { chrome: () => chromium.launch({ channel: 'chrome' }), firefox: () => firefox.launch(), webkit: () => webkit.launch() };
const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(LAUNCH);

for (const name of names) {
  const say = (ok: boolean, what: string) => { console.log(`[${name}] ${ok ? 'PASS' : 'FAIL'}  ${what}`); if (!ok) process.exitCode = 1; };
  let browser: Browser | undefined;
  try {
    browser = await LAUNCH[name]!();
    console.log(`[${name}] version ${browser.version()}`);
    // The production build.
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, acceptDownloads: true });
    await context.addInitScript(listen);
    const page = await context.newPage(), problems: string[] = [];
    page.on('pageerror', (e) => problems.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()); });
    const began = Date.now();
    await page.goto(server.url);
    await ready(page);
    console.log(`[${name}] ready after ${((Date.now() - began) / 1000).toFixed(1)} s on localhost; renderer ${await renderer(page)}`);
    await page.waitForTimeout(1000);
    await page.screenshot({ path: `${root}artifacts/m6-br-${name}-title.png` });
    await page.getByRole('button', { name: 'PLAY', exact: true }).click();
    await page.keyboard.down('Space'); await page.waitForTimeout(3000); await page.keyboard.up('Space');
    const on = await sound(page);
    say(on.state === 'running' && on.db > -60, `sound after PLAY: ${JSON.stringify(on)}`);
    console.log(`[${name}] flying at base: ${await frames(page)}`);
    await page.screenshot({ path: `${root}artifacts/m6-br-${name}-flying.png` });
    await page.keyboard.press('Escape'); await page.waitForTimeout(800);
    const paused = await sound(page);
    say((await page.evaluate(() => document.documentElement.dataset.menu)) === 'pause' && paused.state !== 'running', `Escape pauses: sound ${JSON.stringify(paused)}`);
    await page.screenshot({ path: `${root}artifacts/m6-br-${name}-paused.png` });
    await page.getByRole('button', { name: 'SETTINGS', exact: true }).click();
    const save = page.getByRole('button', { name: 'SAVE CAREER TO A FILE' });
    if (await save.count()) {
      const [download] = await Promise.all([page.waitForEvent('download', { timeout: 8000 }).catch(() => null), save.click()]);
      say(!!download, `career to a file: ${download?.suggestedFilename() ?? 'no download'}`);
    } else console.log(`[${name}] no career yet, so no file button`);
    await page.screenshot({ path: `${root}artifacts/m6-br-${name}-settings.png` });
    const csp = await page.evaluate(() => (globalThis as unknown as { __csp: string[] }).__csp);
    say(!csp.length && !problems.length, `production build: policy violations ${csp.join() || 'none'}; console ${problems.join(' | ') || 'clean'}`);
    // The same picture in each browser.
    for (const scene of ['downtown', 'peace-bridge', 'chase']) {
      await page.goto(`${server.url}?scene=${scene}&freeze=1`); await ready(page); await page.waitForTimeout(2500);
      await page.screenshot({ path: `${root}artifacts/m6-br-${name}-${scene}.png` });
    }
    await context.close();

    // A medevac with real keys (dev server, so that the state can be read).
    const k = await game(browser, dev.url, { query: '?m=1', size: { width: 1280, height: 720 } });
    await k.page.getByRole('button', { name: 'PLAY', exact: true }).click();
    await waitFor(k.page, (s) => s.missions.length > 0, 60);
    const m = (await snap(k.page)).missions[0]!;
    const spot = landingSpots({ world, findPrisms }, m.target.x, m.target.z).sort((a, b) => Math.hypot(a.x - base.pos.x, a.z - base.pos.z) - Math.hypot(b.x - base.pos.x, b.z - base.pos.z))[0]!;
    await landAt(k.page, spot);
    await waitFor(k.page, (s) => s.missions[0]?.stage === 'deliver', 25);
    const pad = (await snap(k.page)).missions[0]!.target;
    await k.page.keyboard.down('Space'); await k.page.waitForTimeout(2500); await k.page.keyboard.up('Space');
    await go(k.page, pad, pad.y + 30, 55, 220);
    await fly(k.page, { x: pad.x, z: pad.z, y: pad.y + 1.5, land: true, max: 8 }, 60);
    await waitFor(k.page, (s) => s.missions[0]?.status !== 'active', 25);
    let s = await snap(k.page);
    say(s.missions[0]?.status === 'won' && s.money > 0, `${m.type} with keys: ${s.missions[0]?.status}, $${s.money}, damage ${s.heli.damage.toFixed(0)}`);
    await k.page.screenshot({ path: `${root}artifacts/m6-br-${name}-won.png` });
    const money = s.money;
    await k.page.waitForTimeout(500);
    await k.page.reload(); await ready(k.page); await k.page.waitForTimeout(600);
    const title = await k.page.locator('#menu .sr').allTextContents();
    await k.page.screenshot({ path: `${root}artifacts/m6-br-${name}-continue.png` });
    await k.page.getByRole('button', { name: 'CONTINUE', exact: true }).click();
    await k.page.waitForTimeout(500);
    s = await snap(k.page);
    say(s.money === money, `saved and reloaded: title "${title.slice(0, 5).join(' / ')}", $${s.money}, stored ${await stored(k.page)}`);
    say(!k.problems.length, `dev server console: ${k.problems.join(' | ') || 'clean'}`);
    await k.context.close();
  } catch (e) {
    say(false, (e as Error).message.slice(0, 600));
  } finally {
    await browser?.close();
  }
}
await dev.close();
server.close();
await site.remove();
