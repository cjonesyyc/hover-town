// node tests/e2e/hudsize.ts [tag]   Pictures of the panel at common window sizes, on the ground (shop open) and flying a call.
import { launch, serve } from './harness.ts';
const tag = process.argv[2] ?? 'now', server = await serve(), browser = await launch();
const SIZES = [[1512, 860], [1728, 1000], [1280, 720], [2560, 1300], [800, 600], [700, 900]] as const;
const shoot = async ([width, height]: readonly [number, number]) => {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.goto(new URL('/?seed=1', server.url).href);
  await page.waitForSelector('html[data-state="ready"]', { state: 'attached' });
  await page.keyboard.down('Space'); await page.waitForTimeout(5000); await page.keyboard.up('Space');
  await page.keyboard.down('KeyW'); await page.waitForTimeout(18000);
  await page.screenshot({ path: `artifacts/hud-${tag}-${width}.png` });
  await page.close();
};
try { for (let i = 0; i < SIZES.length; i += 3) await Promise.all(SIZES.slice(i, i + 3).map(shoot)); } finally { await browser.close(); await server.close(); }
