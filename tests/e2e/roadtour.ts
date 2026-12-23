// node tests/e2e/roadtour.ts x,z[,height[,bearing]] …   Pictures of roads and bridges from any spot, without tuning a scene:
// looks at (x, ground, z) from `height` metres up and as far away, from `bearing` degrees. artifacts/tour-<x>_<z>.png
import { chromium } from '@playwright/test';
import { root } from './harness.ts';
import { loadWorldFromDisk } from '../../src/world/disk.ts';
import { serveApp } from './keys.ts';

const world = await loadWorldFromDisk();

const spots = process.argv.slice(2).map((a) => a.split(',').map(Number));
const scenes = spots.map(([x = 0, z = 0, h = 60, b = 180]) => {
  const cx = x + Math.sin(b * Math.PI / 180) * h * 1.5, cz = z - Math.cos(b * Math.PI / 180) * h * 1.5, ground = world.heightAt(x, z);
  return `'t${x}_${z}': at('calgary', [${cx}, ${Math.max(ground + h, world.heightAt(cx, cz) + 5)}, ${cz}], [${x}, ${ground}, ${z}], 60),`;
}).join('\n');
const app = await serveApp([['/src/app/scenes.ts', "chase: { world: 'calgary', follow: 'chase' },", `${scenes}\n  chase: { world: 'calgary', follow: 'chase' },`]], 'tour');
const browser = await chromium.launch({ channel: 'chrome' });
const queue = [...spots];
await Promise.all([0, 1, 2].map(async () => {
  for (let s = queue.shift(); s; s = queue.shift()) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await page.goto(`${app.url}?scene=t${s[0]}_${s[1]}&freeze=1`);
    await page.waitForSelector('html[data-state="ready"]', { state: 'attached', timeout: 60_000 });
    await page.screenshot({ path: `${root}artifacts/tour-${s[0]}_${s[1]}.png` });
    await page.close();
  }
}));
await browser.close();
await app.close();
