// node src/render/bench/landcheck.ts [-s]   Shimmer and flicker on the second set of landmarks, seen from flying distance and close by.
// Shimmer: the share of picture pixels that flash while the camera glides past in the middle of the picture, where the building is
// (as tests/e2e/shimmer.ts; fails above 0.05% from far off, only a figure to compare close by, where everything rushes past).
// Flicker: patches that change wholesale when the camera moves 3 cm (as tests/e2e/flicker.ts, fails above 0).
import { launch, open, root, serve } from '../../../tests/e2e/harness.ts';
import type { Game } from '../../../tests/e2e/realPage.ts';

type V = readonly [number, number, number];
/** Camera, target, metres a frame. */
const VIEWS: Record<string, readonly [V, V, V]> = {
  'library-far': [[420, 130, 160], [645, 14, -80], [0.5, 0, -0.5]],
  'library-near': [[585, 25, 0], [645, 15, -80], [0, 0, -0.4]],
  'cityhall-far': [[250, 170, 80], [515, 22, -95], [0.5, 0, -0.5]],
  'oldhall-near': [[418, 40, -205], [476, 14, -146], [0.4, 0, 0]],
  'studiobell-far': [[860, 130, -260], [780, 14, 18], [-0.6, 0, 0.2]],
  'studiobell-near': [[826, 50, -60], [780, 14, 18], [-0.4, 0, 0]],
  'suncor-far': [[-120, 250, -20], [14, 122, -360], [0.7, 0, 0]],
  'suncor-near': [[-75, 200, -260], [-10, 190, -355], [0.3, 0, -0.2]],
  'eighth-far': [[-950, 200, 60], [-610, 120, -75], [0.6, 0, -0.4]],
  'eighth-near': [[-690, 190, 40], [-600, 170, -67], [0.3, 0, 0.1]],
  'brookfield-far': [[-60, 200, 60], [-127, 130, -270], [-0.8, 0, 0]],
  'brookfield-near': [[-60, 230, -190], [-127, 220, -270], [-0.3, 0, 0]],
};
const server = await serve();
const chrome = await launch();
const context = await chrome.newContext();
const views = Object.entries(VIEWS);
try {
  await Promise.all([0, 1, 2].map(async () => {
    for (let v = views.shift(); v; v = views.shift()) {
      const [name, [cam, look, step]] = v;
      const shots: string[] = [];
      let share = 0;
      for (const nudge of [0.03, 0]) {
        const { page, problems } = await open(context as unknown as typeof chrome, server.url, { cam: cam.map((c) => c + nudge).join(), look: look.join() });
        if (problems.length) { console.log(problems.join(' | ')); process.exitCode = 1; }
        await page.evaluate(() => (globalThis as unknown as { game: Game }).game.settle(60));
        shots.push((await page.screenshot()).toString('base64'));
        if (nudge === 0) {
          share = await page.evaluate((by) => (globalThis as unknown as { game: Game }).game.glide([...by], [0.35, 0.2, 0.65, 0.7]), step);
          await page.screenshot({ path: `${root}artifacts/landcheck-${name}.png` });
        }
        await page.close();
      }
      const page = await context.newPage();
      const patches = await page.evaluate(async (pngs) => {
        const [p, q] = await Promise.all(pngs.map(async (data) => {
          const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
          const ctx = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
          ctx.drawImage(image, 0, 0);
          return ctx.getImageData(0, 0, image.width, image.height);
        }));
        let found = 0;
        for (let row = 0; row + 24 <= p!.height; row += 24) for (let col = 0; col + 24 <= p!.width; col += 24) {
          let n = 0;
          for (let j = 0; j < 24; j++) for (let k = 0; k < 24; k++) {
            const i = ((row + j) * p!.width + col + k) * 4;
            if ([0, 1, 2].some((c) => Math.abs(p!.data[i + c]! - q!.data[i + c]!) > 40)) n++;
          }
          if (n > 288) found++;
        }
        return found;
      }, shots);
      await page.close();
      const ok = (share < 0.0005 || name.endsWith('near')) && patches === 0;
      if (!ok) process.exitCode = 1;
      console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}: ${(share * 100).toFixed(3)}% shimmers, ${patches} patches flicker`);
    }
  }));
} finally {
  await chrome.close();
  await server.close();
}
