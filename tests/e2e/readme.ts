// node tests/e2e/readme.ts   Retakes the README's pictures in `docs/images/` by flying the first call of a new career
// with real key presses, so that helicopter, money and reputation belong together.
import { createDeckFinder, createPrismFinder } from '../../src/sim/buildings.ts';
import { landingSpots } from '../../src/sim/missions/site.ts';
import { root } from './harness.ts';
import { base, fly, game, go, launch, runCases, sayer, serveApp, snap, waitFor, world } from './keys.ts';

const app = await serveApp([], 'readme');
const browser = await launch();
const parts = createPrismFinder(world), decks = createDeckFinder(world);
const findPrisms = (x: number, z: number, r: number) => [...parts(x, z, r), ...decks(x, z, r)];

await runCases({
  pictures: async () => {
    const say = sayer('readme');
    const k = await game(browser, app.url);
    const { page } = k;
    const picture = (name: string) => page.screenshot({ path: `${root}docs/images/${name}.png` });
    await page.waitForTimeout(800); await picture('downtown');
    const first = await snap(page);
    say(first.heli.model === 'magpie' && first.money === 0 && first.reputation === 0, `new career: ${first.heli.model}, $${first.money}, reputation ${first.reputation}`);
    await waitFor(page, (s) => s.missions.length > 0, 60);
    const m = (await snap(page)).missions[0]!;
    say(m.type === 'medevac', `first call is a ${m.type}`);
    const spot = landingSpots({ world, findPrisms }, m.target.x, m.target.z).sort((a, b) => Math.hypot(a.x - m.target.x, a.z - m.target.z) - Math.hypot(b.x - m.target.x, b.z - m.target.z))[0]!;
    const ground = world.heightAt(spot.x, spot.z);
    await fly(page, { x: base.pos.x, z: base.pos.z, y: 200 }, 30);
    await go(page, spot, ground + 30, 55);
    await picture('medevac');
    let h = (await fly(page, { x: spot.x, z: spot.z, y: ground + 1.5, land: true, max: 8 }, 45)).heli;
    say(h.grounded && h.damage === 0, `landed by the patient, damage ${h.damage}`);
    say(await waitFor(page, (s) => s.missions[0]?.stage === 'deliver', 25), 'boarded');
    const pad = (await snap(page)).missions[0]!.target;
    await page.keyboard.down('Space'); await page.waitForTimeout(2000); await page.keyboard.up('Space');
    await go(page, pad, pad.y + 40, 55, 200);
    h = (await fly(page, { x: pad.x, z: pad.z, y: pad.y + 1.5, land: true, max: 8 }, 45)).heli;
    say(h.grounded && h.damage === 0, `landed on the hospital roof, damage ${h.damage}`);
    say(await waitFor(page, (s) => s.missions.some((q) => q.status === 'won'), 20), `won, $${(await snap(page)).money}`);
    await page.waitForTimeout(800); await picture('hospital-roof');
    say(!k.problems.length, `console ${k.problems.join(' | ') || 'clean'}`);
    await k.context.close();
  },
});
await browser.close();
await app.close();
