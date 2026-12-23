// node src/render/bench/land.ts [-o prefix] [-s] [name…]   Pictures of the second set of landmarks from about where their
// best photographs were taken, to artifacts/<prefix>-<name>.png (prefix `land`), with draw calls and triangles.
import { launch, open, root, serve } from '../../../tests/e2e/harness.ts';

type V = readonly [number, number, number];
/** Camera and the point it looks at, world metres. */
const VIEWS: Record<string, readonly [V, V]> = {
  library: [[592, 9, 34], [648, 17, -60]],
  'library-prow': [[606, 8, -196], [630, 15, -140]],
  'library-air': [[500, 90, 60], [645, 14, -80]],
  cityhall: [[330, 130, -20], [515, 22, -95]],
  oldhall: [[418, 40, -205], [476, 14, -146]],
  studiobell: [[826, 60, -92], [780, 14, 18]],
  'studiobell-south': [[800, 9, 100], [782, 17, 30]],
  suncor: [[-85, 225, -165], [14, 120, -360]],
  eighth: [[-900, 40, 20], [-610, 110, -75]],
  'eighth-south': [[-660, 95, 190], [-612, 125, -67]],
  'eighth-north': [[-450, 240, -260], [-600, 130, -67]],
  brookfield: [[60, 150, -60], [-127, 130, -270]],
  base: [[554, 60, 190], [0, 90, -150]],
  west: [[-1700, 200, 350], [0, 80, -150]],
};
const args = process.argv.slice(2);
const prefix = args[0] === '-o' ? args.splice(0, 2)[1]! : 'land';
const wanted = args.length ? args : Object.keys(VIEWS);
/** Besides the names above: x,y,z,lookX,lookY,lookZ[,label]. */
const views = wanted.map((a): [string, V, V] => {
  const known = VIEWS[a];
  if (known) return [a, ...known];
  const n = a.split(',');
  const v = n.slice(0, 6).map(Number) as [number, number, number, number, number, number];
  return [n[6] ?? n.slice(0, 3).join('_'), [v[0], v[1], v[2]], [v[3], v[4], v[5]]];
});
const server = await serve();
const chrome = await launch();
const browser = await chrome.newContext();
try {
  await Promise.all([0, 1, 2, 3].map(async () => {
    for (let v = views.shift(); v; v = views.shift()) {
      const [name, cam, look] = v;
      const { page, problems } = await open(browser as unknown as typeof chrome, server.url, { cam: cam.join(), look: look.join() });
      const stats = await page.evaluate(async () => {
        const { game } = globalThis as unknown as { game: { settle(n: number): Promise<unknown>; stats?(): unknown } };
        await game.settle(60);
        return game.stats?.();
      });
      await page.screenshot({ path: `${root}artifacts/${prefix}-${name}.png` });
      await page.close();
      console.log(name, JSON.stringify(stats), problems.join(' | '));
    }
  }));
} finally {
  await chrome.close();
  await server.close();
}
