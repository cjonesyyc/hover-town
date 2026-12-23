// node tests/e2e/badge.ts <copy of /.netlify/scripts/hud>   The production build with Netlify's free-plan badge added
// as Netlify adds it: does the policy let it show, and what does it cover? artifacts/badge-*.png
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';
import { root } from './harness.ts';
import { buildSite, host } from './statichost.ts';

const site = await buildSite();
const id = '00000000-0000-4000-8000-000000000000';
await mkdir(`${site.dir}/badge`);
await copyFile(process.argv[2]!, `${site.dir}/badge/hud.js`);
const page = await readFile(`${site.dir}/index.html`, 'utf8');
await writeFile(`${site.dir}/index.html`, page.replace('</body>', `<script async src="/badge/hud.js?variant=public" data-nf-variant="public" data-netlify-site-id="${id}" data-app-host="app.netlify.com" data-account-tier="free"></script></body>`));
const h = await host(site.dir), browser = await chromium.launch({ channel: 'chrome' });
try {
  for (const [width, height] of [[1280, 720], [1920, 1080], [700, 600]] as const) {
    const p = await browser.newPage({ viewport: { width, height } }), blocked: string[] = [];
    p.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') blocked.push(m.text()); });
    p.on('pageerror', (e) => blocked.push(e.message));
    await p.goto(h.url);
    await p.waitForSelector('html[data-state="ready"]', { state: 'attached', timeout: 60_000 });
    await p.waitForTimeout(1500);
    const frame = async () => p.evaluate(() => [...document.querySelectorAll('iframe')].map((f) => { const r = f.getBoundingClientRect(); return `${f.id} x ${r.left}-${r.right}, y ${r.top}-${r.bottom}, visibility ${getComputedStyle(f).visibility}`; }).join('; ') || 'no badge');
    console.log(`${width}x${height} title: ${await frame()}`);
    await p.screenshot({ path: `${root}artifacts/badge-title-${width}.png` });
    await p.getByRole('button', { name: 'PLAY', exact: true }).click();
    await p.waitForTimeout(1500);
    console.log(`${width}x${height} flying: ${await frame()}; focus in the game ${await p.evaluate(() => document.activeElement?.tagName !== 'IFRAME')}`);
    await p.screenshot({ path: `${root}artifacts/badge-fly-${width}.png` });
    console.log(`${blocked.length ? 'FAIL' : 'PASS'}  console: ${blocked.join(' | ') || 'clean'}`);
    if (blocked.length) process.exitCode = 1;
    await p.close();
  }
} finally { await browser.close(); h.close(); await site.remove(); }
