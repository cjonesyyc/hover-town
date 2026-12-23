// node tests/e2e/live.ts [address]   The published site: headers, tiles, sound, saving, the career file, second visit.
import { readFile } from 'node:fs/promises';
import { chromium, type Page } from '@playwright/test';
import { careerWith } from '../../src/sim/testCalls.ts';
import { root } from './harness.ts';
import { KEY } from './keys.ts';

const url = process.argv[2] ?? 'https://hovertown.netlify.app/';
const say = (ok: boolean, what: string) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`); if (!ok) process.exitCode = 1; };
const ready = (page: Page) => page.waitForSelector('html[data-state="ready"]', { state: 'attached', timeout: 60_000 });
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, acceptDownloads: true });
  await context.addInitScript(`(() => { const g = globalThis; g.__ears = []; g.__ctx = []; const Real = g.AudioContext, connect = AudioNode.prototype.connect;
    g.AudioContext = class extends Real { constructor(o) { super(o); g.__ctx.push(this); } };
    AudioNode.prototype.connect = function (to, ...rest) { if (to instanceof AudioDestinationNode) { const ear = this.context.createAnalyser(); ear.fftSize = 8192; connect.call(this, ear); g.__ears.push(ear); } return connect.call(this, to, ...rest); }; })()`);
  // A career with something in it: a new one offers nothing to save.
  await context.addInitScript(([k, v]) => { if (!localStorage.getItem(k!)) localStorage.setItem(k!, v!); }, [KEY, careerWith(1, { reputation: 64, calls: 17, money: 12400 })]);
  const page = await context.newPage(), problems: string[] = [];
  let tiles = 0, cache = '';
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()); });
  page.on('requestfailed', (r) => problems.push(`failed ${r.url()} ${r.failure()?.errorText}`));
  page.on('response', (r) => { if (r.status() >= 400) problems.push(`${r.status()} ${r.url()}`); if (r.url().includes('/world/tiles/')) { tiles++; cache = r.headers()['cache-control'] ?? ''; } });
  let from = Date.now();
  const first = await page.goto(url);
  await ready(page);
  console.log(`first visit ready in ${((Date.now() - from) / 1000).toFixed(1)} s`);
  say(!!first!.headers()['content-security-policy'], 'security policy sent');
  await page.getByRole('button', { name: 'CONTINUE', exact: true }).click();
  await page.keyboard.down('Space'); await page.waitForTimeout(4000);
  const sound = await page.evaluate(() => { const g = globalThis as unknown as { __ctx: AudioContext[]; __ears: AnalyserNode[] }; const d = new Float32Array(8192); g.__ears[0]?.getFloatTimeDomainData(d); return { state: g.__ctx[0]?.state, db: Math.round(10 * Math.log10(d.reduce((a, v) => a + v * v, 0) / d.length + 1e-14)) }; });
  say(sound.state === 'running' && sound.db > -60, `sound ${JSON.stringify(sound)}`);
  await page.keyboard.down('KeyW'); await page.waitForTimeout(12_000); await page.keyboard.up('KeyW'); await page.keyboard.up('Space');
  await page.screenshot({ path: `${root}artifacts/live-flying.png` });
  say(tiles > 0 && /immutable/.test(cache), `${tiles} map tiles, kept by the browser: ${cache}`);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'SETTINGS', exact: true }).click();
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'SAVE CAREER TO A FILE' }).click()]);
  const path = await file.path(), text = await readFile(path, 'utf8');
  say(text.startsWith('{'), `career file ${file.suggestedFilename()}, ${text.length} characters`);
  await page.getByRole('button', { name: 'LOAD CAREER FROM A FILE' }).click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'CHOOSE A FILE' }).click()]);
  await chooser.setFiles({ name: 'career.json', mimeType: 'application/json', buffer: Buffer.from(text) });
  await page.waitForTimeout(1500);
  await ready(page);
  from = Date.now();
  await page.goto(url); await ready(page);
  console.log(`second visit ready in ${((Date.now() - from) / 1000).toFixed(1)} s`);
  say(await page.getByRole('button', { name: 'CONTINUE', exact: true }).isVisible(), 'coming back offers CONTINUE');
  await page.screenshot({ path: `${root}artifacts/live-title.png` });
  say(await page.locator('#nl-badge-frame[data-nl-ready]').count() === 1, 'the badge of Netlify\'s free plan shows (see netlify.toml)');
  say((await page.request.get(new URL('licenses.txt', url).href)).ok(), 'licences open');
  say(!problems.length, `console and network: ${problems.join(' | ') || 'clean'}`);
} finally { await browser.close(); }
