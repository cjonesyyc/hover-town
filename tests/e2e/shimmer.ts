// node tests/e2e/shimmer.ts   Glides the camera over the city at flying speed and measures shimmer:
// the share of picture pixels a frame that flash and go back. Fails above LIMIT.
import { launch, open, serve } from './harness.ts';
import type { Game } from './realPage.ts';

const LIMIT = 0.0005;
type V = [number, number, number];
type Part = [number, number, number, number];
/** Camera, where it looks, metres moved a frame (0.8 is 170 km/h), and the part of the picture to judge: x, y, x, y. */
const VIEWS: Record<string, [V, V, V, Part]> = {
  // The user's recording: over the Beltline, heading west beside the towers.
  'beltline-west': [[500, 185, 420], [-500, 60, 420], [-0.8, 0, 0], [0, 0.35, 0.9, 0.65]],
  'downtown-side': [[-100, 200, 500], [-300, 60, -300], [-0.4, 0, 0], [0, 0, 1, 1]],
  'rooftops-climb': [[200, 150, 900], [-600, 0, 300], [0, 0.17, 0], [0, 0, 1, 1]],
  'street-level': [[-661, 12, -500], [-661, 25, -900], [0, 0, -0.4], [0.4, 0, 0.6, 0.6]],
};
const server = await serve();
const browser = await launch();
try {
  await Promise.all(Object.entries(VIEWS).map(async ([name, [cam, look, step, part]]) => {
    const { page, problems } = await open(browser, server.url, { cam: cam.join(), look: look.join() }, { width: 1280, height: 800 });
    const share = await page.evaluate(async ([by, where]) => {
      const { game } = globalThis as unknown as { game: Game };
      await game.settle(60);
      return game.glide(by, where);
    }, [step, part] as const);
    const ok = share < LIMIT && problems.length === 0;
    if (!ok) process.exitCode = 1;
    await page.screenshot({ path: `artifacts/shimmer-${name}.png` });
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}: ${(share * 100).toFixed(3)}% of pixels shimmer ${problems.join(' | ')}`);
  }));
} finally {
  await browser.close();
  await server.close();
}
