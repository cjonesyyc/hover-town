// node tests/e2e/prod.ts   I2/V4: the production build under netlify.toml's headers: errors, CSP, sound, tiles,
// the career file, what a first and second visit download and how long until playable on slower lines.
import { readFile } from 'node:fs/promises';
import { chromium, type BrowserContext, type Page } from '@playwright/test';
import { root } from './harness.ts';
import { buildSite, host, type Sent } from './statichost.ts';

const say = (ok: boolean, what: string) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`); if (!ok) process.exitCode = 1; };
const site = await buildSite();
const browser = await chromium.launch({ channel: 'chrome' });
const listen = `(() => { const g = globalThis; g.__csp = []; addEventListener('securitypolicyviolation', (e) => g.__csp.push(e.violatedDirective + ' ' + e.blockedURI));
  g.__ears = []; g.__ctx = []; const Real = g.AudioContext, connect = AudioNode.prototype.connect;
  g.AudioContext = class extends Real { constructor(o) { super(o); g.__ctx.push(this); } };
  AudioNode.prototype.connect = function (to, ...rest) { if (to instanceof AudioDestinationNode) { const ear = this.context.createAnalyser(); ear.fftSize = 8192; connect.call(this, ear); g.__ears.push(ear); } return connect.call(this, to, ...rest); }; })()`;
const watch = async (context: BrowserContext) => {
  await context.addInitScript(listen);
  const page = await context.newPage(), problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()); });
  page.on('requestfailed', (r) => problems.push(`failed ${r.url()} ${r.failure()?.errorText}`));
  return { page, problems };
};
const ready = (page: Page) => page.waitForSelector('html[data-state="ready"]', { state: 'attached', timeout: 120_000 });
const total = (list: Sent[]) => list.reduce((a, s) => a + s.bytes, 0);
const mb = (n: number) => `${(n / 1e6).toFixed(2)} MB`;

try {
  {
    const h = await host(site.dir);
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, acceptDownloads: true });
    const { page, problems } = await watch(context);
    const response = await page.goto(h.url);
    await ready(page);
    say(!!response!.headers()['content-security-policy'], `policy sent: ${response!.headers()['content-security-policy']}`);
    await page.screenshot({ path: `${root}artifacts/m6-prod-title.png` });
    await page.getByRole('button', { name: 'PLAY', exact: true }).click();
    await page.keyboard.down('Space'); await page.waitForTimeout(3000);
    const level = await page.evaluate(() => { const g = globalThis as unknown as { __ctx: AudioContext[]; __ears: AnalyserNode[] }; const d = new Float32Array(8192); g.__ears[0]?.getFloatTimeDomainData(d); return { state: g.__ctx[0]?.state, db: Math.round(10 * Math.log10(d.reduce((a, v) => a + v * v, 0) / d.length + 1e-14)) }; });
    say(level.state === 'running' && level.db > -60, `sound: ${JSON.stringify(level)}`);
    await page.keyboard.down('KeyW'); await page.waitForTimeout(20_000); await page.keyboard.up('KeyW'); await page.keyboard.up('Space');
    await page.screenshot({ path: `${root}artifacts/m6-prod-flying.png` });
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'CREDITS', exact: true }).click();
    const licences = await (await page.request.get(`${h.url}licenses.txt`)).text();
    say(/three/.test(licences) && /earcut/.test(licences) && /ISC/.test(licences), `licenses.txt is served (${licences.length} characters)`);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'SETTINGS', exact: true }).click();
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 8000 }), page.getByRole('button', { name: 'SAVE CAREER TO A FILE' }).count().then(async (n) => { if (n) await page.getByRole('button', { name: 'SAVE CAREER TO A FILE' }).click(); })]).catch(() => [null]);
    say(!!download, `career file under the policy: ${download ? download.suggestedFilename() : 'no career yet or blocked'}`);
    const csp = await page.evaluate(() => (globalThis as unknown as { __csp: string[] }).__csp);
    say(!csp.length && !problems.length, `policy violations: ${csp.join() || 'none'}; console: ${problems.join(' | ') || 'clean'}`);
    const bad = h.sent.filter((s) => s.status >= 400);
    say(!bad.length, `${h.sent.length} requests, ${h.sent.filter((s) => s.path.startsWith('/world/tiles/')).length} tiles, failed: ${bad.map((s) => s.path).join() || 'none'}`);
    await context.close();
    h.close();
  }
  const first: Record<string, number> = {};
  for (const [name, rate] of [['unthrottled', 0], ['20 Mbit/s', 2_500_000], ['5 Mbit/s', 625_000]] as const) {
    const h = await host(site.dir, rate);
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const { page, problems } = await watch(context);
    let t = Date.now();
    await page.goto(h.url, { timeout: 120_000 });
    await ready(page);
    first[name] = (Date.now() - t) / 1000;
    const sent = [...h.sent];
    const part = (test: (p: string) => boolean) => mb(total(sent.filter((s) => test(s.path))));
    console.log(`      ${name}: first visit playable after ${first[name]!.toFixed(1)} s, ${mb(total(sent))} of bodies in ${sent.length} requests (code ${part((p) => p.startsWith('/assets/'))}, .bin ${part((p) => p.endsWith('.bin'))}, tiles ${part((p) => p.startsWith('/world/tiles/'))}, graph and rest ${part((p) => p.startsWith('/world/') && !p.endsWith('.bin') && !p.startsWith('/world/tiles/'))})`);
    h.sent.length = 0;
    const again = await context.newPage();
    t = Date.now();
    await again.goto(h.url, { timeout: 120_000 });
    await ready(again);
    console.log(`      ${name}: second visit playable after ${((Date.now() - t) / 1000).toFixed(1)} s, ${mb(total(h.sent))} of bodies in ${h.sent.length} requests (${h.sent.filter((s) => s.status === 304).length} "not changed"): ${h.sent.map((s) => `${s.path} ${s.status}`).join(', ')}`);
    say(!problems.length && total(sent) < 15e6, `${name}: console ${problems.join(' | ') || 'clean'}; within 15 MB`);
    await context.close();
    h.close();
  }
  void readFile;
} finally {
  await browser.close();
  await site.remove();
}
