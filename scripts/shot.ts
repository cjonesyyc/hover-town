// npm run shot -- <scene> [scene…]   Saves artifacts/<scene>.png. Fails on any page error.
import { mkdir } from 'node:fs/promises';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

const scenes = process.argv.slice(2);
if (scenes.length === 0) {
  console.error('Usage: npm run shot -- <scene> [scene…]');
  process.exit(2);
}
await mkdir('artifacts', { recursive: true });
const server = await createServer({ server: { port: 0, host: '127.0.0.1', hmr: false }, logLevel: 'warn' });
await server.listen();
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const url = server.resolvedUrls!.local[0]!;
  await Promise.all(scenes.map(async (scene) => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    const problems: string[] = [];
    page.on('pageerror', (e) => problems.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
    await page.goto(`${url}?scene=${encodeURIComponent(scene)}&seed=1&freeze=1`);
    await page.waitForSelector('html[data-state]', { state: 'attached', timeout: 30_000 });
    const { state, stats } = await page.evaluate(() => ({ ...document.documentElement.dataset }));
    if (state !== 'ready') problems.push((await page.textContent('#error')) ?? 'unknown page error');
    if (problems.length) {
      console.error(`FAIL  ${scene}: ${[...new Set(problems)].join(' | ')}`);
      process.exitCode = 1;
      return;
    }
    await page.screenshot({ path: `artifacts/${scene}.png` });
    console.log(`OK    artifacts/${scene}.png  ${stats}`);
  }));
} finally {
  await browser.close();
  await server.close();
}
