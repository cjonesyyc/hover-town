// node src/render/bench/run.ts [view…]   Flies over the full-size synthetic map at 1080p and prints timings.
// With view names (see page.ts) it saves artifacts/bench-<view>.png instead.
import { mkdir } from 'node:fs/promises';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

const views = process.argv.slice(2);
await mkdir('artifacts', { recursive: true });
const server = await createServer({ server: { port: 0, host: '127.0.0.1', hmr: false }, logLevel: 'warn' });
await server.listen();
const browser = await chromium.launch({ channel: 'chrome' });
try {
  for (const view of views.length ? views : ['']) {
    const page = await browser.newPage({ viewport: view ? { width: 1280, height: 720 } : { width: 1920, height: 1080 } });
    page.on('pageerror', (e) => { console.error(`FAIL  ${e.message}`); process.exitCode = 1; });
    page.on('console', (m) => { if (m.type() !== 'debug') console.log(m.text()); });
    await page.goto(`${server.resolvedUrls!.local[0]!}src/render/bench/index.html${view && `?view=${view}`}`);
    await page.waitForSelector('html[data-result]', { state: 'attached', timeout: 120_000 });
    console.log(view, JSON.stringify(JSON.parse(await page.evaluate(() => document.documentElement.dataset.result!)), (_, v) => (typeof v === 'number' ? Math.round(v * 10) / 10 : v), 1));
    if (view) await page.screenshot({ path: `artifacts/bench-${view}.png` });
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
}
