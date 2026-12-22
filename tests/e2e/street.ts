// node tests/e2e/street.ts   Fixed cameras on streets with the sim running, to look at traffic.
// Screenshots go to artifacts/street-<name>-<n>.png.
import type { Game } from './realPage.ts';
import { launch, open, root, serve } from './harness.ts';
import { loadWorldFromDisk } from '../../src/world/disk.ts';

// name: camera, look-at, and where to hover (x,z) so that cars are there.
const VIEWS: Record<string, [string, string, number, number]> = {
  'bridge-foot': ['150,40,-760', '108,4,-815', 200, -800],
  'centre-bridge': ['150,55,-820', '105,8,-890', 200, -800],
  'bridges-east': ['1150,90,-500', '1050,5,-750', 900, -500],
  '9ave-closed': ['515,130,-90', '515,4,-180', 450, -100],
  '9ave-14': ['20,75,-165', '5,5,-206', 60, -100],
  'west-closed': ['-1538,140,-180', '-1538,10,-270', -1500, -200],
  'junction': ['40,75,-100', '30,2,-145', 100, -100],
  'junction-busy': ['-560,90,-160', '-570,8,-228', -500, -100],
};
const world = await loadWorldFromDisk();
const server = await serve();
const browser = await launch();
await Promise.all(Object.entries(VIEWS).map(async ([name, [cam, look, x, z]]) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  await context.route('**/world/places.json*', (route) => route.fulfill({ json: world.places.map((q) => (q.kind === 'base' ? { ...q, pos: { x, y: world.heightAt(x, z), z } } : q)) }));
  const { page, problems } = await open(context as unknown as typeof browser, server.url, { cam, look, fov: '55' });
  for (let i = 0; i < 4; i++) {
    await page.evaluate(() => (globalThis as unknown as { game: Game }).game.fly([], 240, 0));
    await page.screenshot({ path: `${root}artifacts/street-${name}-${i}.png` });
  }
  console.log(name, problems.join(' | ') || 'clean');
}));
await browser.close();
await server.close();
