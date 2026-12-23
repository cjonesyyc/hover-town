// node tests/e2e/release.ts   The production build served from a subfolder: loading screen, missing
// map, and the panel at common window sizes. Screenshots go to artifacts/release-*.png.
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { chromium, type Page } from '@playwright/test';
import { build } from 'vite';
import { root } from './harness.ts';

const PREFIX = '/games/chinook/';
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.bin': 'application/octet-stream', '.css': 'text/css' };
await mkdir(`${root}artifacts`, { recursive: true });
const outDir = await mkdtemp(join(tmpdir(), 'chinook-release-'));
await build({ root, logLevel: 'error', build: { outDir, emptyOutDir: true } });
// A plain static host: nothing outside the subfolder, and a real 404 for a missing file.
const server = createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url!, 'http://x').pathname);
  try {
    if (!path.startsWith(PREFIX) || path.includes('..')) throw new Error('outside');
    const file = join(outDir, path.slice(PREFIX.length) || 'index.html');
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(body);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
  }
});
await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}${PREFIX}`;
const browser = await chromium.launch({ channel: 'chrome' });

const say = (ok: boolean, what: string) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`); if (!ok) process.exitCode = 1; };
const open = async (size = { width: 1280, height: 720 }, scale = 1) => {
  const context = await browser.newContext({ viewport: size, deviceScaleFactor: scale });
  const page = await context.newPage();
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
  return { page, problems };
};
const state = (page: Page, s: 'ready' | 'error') => page.waitForSelector(`html[data-state="${s}"]`, { state: 'attached', timeout: 30_000 });

try {
  // Loading screen, held half way, then ready.
  {
    const { page, problems } = await open();
    const outside: string[] = [];
    page.on('request', (r) => { if (!r.url().startsWith(url) && !r.url().startsWith('data:') && !r.url().startsWith('blob:')) outside.push(r.url()); });
    let release = () => {};
    const gate = new Promise<void>((done) => { release = done; });
    let n = 0;
    await page.route('**/world/tiles/**', async (route) => { if (n++ % 2) await gate; await route.continue(); });
    await page.goto(`${url}?play=1`, { waitUntil: 'commit' });
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `${root}artifacts/release-loading.png` });
    const width = await page.evaluate(() => document.getElementById('progress')!.style.width);
    say(await page.locator('#loading').isVisible() && parseFloat(width) > 20 && parseFloat(width) < 80, `loading screen shows progress (${width} with half the tiles held)`);
    release();
    await state(page, 'ready');
    say(!(await page.locator('#loading').isVisible()) && !problems.length && !outside.length,
      `build runs from ${PREFIX}; loading screen gone; console ${problems.join(' | ') || 'clean'}; requests outside the folder: ${outside.join() || 'none'}`);
    await page.screenshot({ path: `${root}artifacts/release-ready.png` });
    await page.context().close();
  }
  // No map at all, and one tile missing.
  for (const [name, pattern] of [['no-map', '**/world/**'], ['one-tile-missing', '**/world/tiles/8_5.json*']] as const) {
    const { page } = await open();
    await page.route(pattern, (route) => route.fulfill({ status: 404, contentType: 'text/plain', body: 'not found' }));
    await page.goto(`${url}?play=1`);
    await state(page, 'error');
    const message = (await page.getByRole('alert').textContent()) ?? '';
    say(/map could not be loaded/i.test(message) && !(await page.locator('#loading').isVisible()), `${name}: "${message}"`);
    await page.screenshot({ path: `${root}artifacts/release-${name}.png` });
    await page.context().close();
  }
  // The panel and the map at common window sizes.
  const SIZES = [[800, 600, 1], [1024, 640, 1], [1280, 720, 1], [1366, 657, 1], [1440, 800, 2], [1920, 960, 1], [2560, 1300, 1], [700, 900, 1], [390, 844, 3]] as const;
  await Promise.all(SIZES.map(async ([width, height, scale]) => {
    const { page, problems } = await open({ width, height }, scale);
    await page.goto(`${url}?play=1`);
    await state(page, 'ready');
    await page.screenshot({ path: `${root}artifacts/release-size-${width}x${height}.png`, scale: 'css' });
    await page.keyboard.press('Tab');
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${root}artifacts/release-map-${width}x${height}.png`, scale: 'css' });
    say(!problems.length, `${width}x${height} at ${scale}x drew; console ${problems.join(' | ') || 'clean'}`);
    await page.context().close();
  }));
} finally {
  await browser.close();
  server.close();
  await rm(outDir, { recursive: true, force: true });
}
