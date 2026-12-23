// node tests/e2e/mapperf.ts   Frame times in the real app with the big map closed and open, flying. Run alone.
import { chromium } from '@playwright/test';
import { createServer } from 'vite';
import { root } from './harness.ts';

const server = await createServer({ root, logLevel: 'warn', server: { port: 0, host: '127.0.0.1', hmr: false } });
await server.listen();
const browser = await chromium.launch({ channel: 'chrome' });
for (const [width, height] of [[1920, 1080], [2560, 1300]] as const) {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.addInitScript(() => {
    const times: number[] = [], gaps: number[] = [];
    Object.assign(globalThis, { __times: times, __gaps: gaps });
    const raf = globalThis.requestAnimationFrame.bind(globalThis);
    let last = 0;
    globalThis.requestAnimationFrame = (cb) => raf((now) => {
      if (last) gaps.push(now - last);
      last = now;
      const t = performance.now(); cb(now); times.push(performance.now() - t);
    });
  });
  await page.goto(`${server.resolvedUrls!.local[0]!}?seed=1`);
  await page.waitForSelector('html[data-state="ready"]', { state: 'attached', timeout: 60_000 });
  await page.keyboard.down('Space'); await page.waitForTimeout(5000); await page.keyboard.up('Space');
  await page.keyboard.down('KeyW'); await page.waitForTimeout(1000);
  for (const map of ['closed', 'open', 'closed', 'open']) {
    await page.evaluate(() => { const g = globalThis as unknown as { __times: number[]; __gaps: number[] }; g.__times.length = 0; g.__gaps.length = 0; });
    await page.waitForTimeout(5000);
    const r = await page.evaluate(() => {
      const g = globalThis as unknown as { __times: number[]; __gaps: number[] };
      const s = (l: number[], p: number) => [...l].sort((a, b) => a - b)[Math.min(l.length - 1, Math.floor(l.length * p))]!.toFixed(1);
      return `frames ${g.__gaps.length}, script per frame median ${s(g.__times, 0.5)} p95 ${s(g.__times, 0.95)} max ${s(g.__times, 1)} ms; gap p99 ${s(g.__gaps, 0.99)} max ${s(g.__gaps, 1)} ms, over 20 ms: ${g.__gaps.filter((v) => v > 20).length}`;
    });
    console.log(`${width}x${height} map ${map}: ${r}`);
    await page.keyboard.press('Tab');
  }
  await page.keyboard.up('KeyW');
  await page.close();
}
await browser.close();
await server.close();
