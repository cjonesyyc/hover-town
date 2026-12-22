// node tests/e2e/views.ts [name…]   Saves artifacts/real-<name>.png: the real map from known viewpoints.
import type { Game } from './realPage.ts';
import type { Goal } from './pilot.ts';
import { launch, open, root, serve } from './harness.ts';
import { loadWorldFromDisk } from '../../src/world/disk.ts';

const world = await loadWorldFromDisk();
const ground = world.heightAt;
type V = [number, number, number];
/** Heights are above the ground at that point. */
const at = (x: number, h: number, z: number): V => [x, Math.round((ground(x, z) + h) * 10) / 10, z];
const fixed = (cam: V, look: V, fov = 60) => ({ query: { cam: cam.join(), look: look.join(), fov: String(fov) } });
/** Straight down on a square roughly 1.15 × `height` across. */
const top = (x: number, z: number, height: number) => fixed(at(x, height, z + 1), at(x, 0, z), 60);

const basePad = world.places.find((p) => p.kind === 'base')!;
const pad = world.places.find((p) => p.kind === 'hospital')!;
const onto = (p: { pos: { x: number; y: number; z: number } }): Goal[] => [
  { x: p.pos.x, z: p.pos.z, y: p.pos.y + 40 },
  { x: p.pos.x, z: p.pos.z, y: p.pos.y + 40, land: true },
];
const high = (p: { x: number; z: number }): Goal => ({ x: p.x, z: p.z, y: 330, crab: true });
/** A point to hover at, `h` metres above the ground. */
const hover = (x: number, h: number, z: number, more?: Partial<Goal>): Goal => ({ x, z, y: ground(x, z) + h, crab: true, ...more });
interface View { query: Record<string, string>; goals?: Goal[] }
const VIEWS: Record<string, View> = {
  'downtown-south': fixed(at(-250, 230, 1500), at(-350, 70, -250), 55),
  'downtown-close': fixed(at(-350, 190, 420), at(-500, 40, -450)),
  'calgary-tower': fixed(at(-130, 110, 330), at(74, 105, 50), 70),
  'the-bow': fixed(at(380, 130, -60), at(135, 110, -345), 75),
  'plus15-street': fixed(at(-661, 3, -662), at(-661, 6, -718), 70),
  'plus15-street-ns': fixed(at(-312, 3, -535), at(-361, 6, -535), 70),
  'blocked-2482123': fixed(at(-421, 3, -445), at(-421, 6, -492), 70),
  'bow-bridge-centre': fixed(at(330, 45, -800), at(110, 8, -930)),
  'bow-bridge-low': fixed(at(420, 8, -930), at(110, 10, -900), 55),
  'bow-bridge-under': fixed(at(45, 4, -905), at(115, 7, -915), 75),
  'bow-bridges-east': fixed(at(720, 55, -470), at(900, 0, -640)),
  'peace-bridge': fixed(at(-920, 35, -960), at(-1032, 3, -1022)),
  'interchange-east': fixed(at(3150, 190, 80), at(3250, 0, -250)),
  'interchange-crowchild': fixed(at(-3650, 200, 120), at(-3760, 0, -260)),
  'interchange-crowchild-low': fixed(at(-3700, 25, -80), at(-3760, 5, -260), 70),
  'steep-deck-ramsay': fixed(at(2545, 18, 1450), at(2505, 2, 1415)),
  'steep-deck-path': fixed(at(2560, 20, -2340), at(2545, 3, -2392)),
  residential: fixed(at(-2040, 70, -1120), at(-2040, 0, -1330)),
  saddledome: fixed(at(690, 85, 1010), at(857, 18, 816)),
  'foothills-area': fixed(at(-4700, 170, -2250), at(-4880, 0, -2560)),
  'road-in-building-nw': fixed(at(-4836, 90, -2110), at(-4840, 0, -2210)),
  'top-downtown': top(-400, -300, 1100),
  'top-bow-west': top(-4300, -1500, 1700),
  'top-bow-mid': top(-1500, -1100, 1400),
  'top-confluence': top(1500, -200, 1400),
  'top-elbow': top(100, 1500, 1500),
  'blocked-1427204': fixed(at(-513, 3, -200), at(-515, 6, -160), 70),
  'blocked-2482152': fixed(at(322, 3, -288), at(345, 5, -289), 70),
  'blocked-2482071': fixed(at(422, 3, -48), at(421, 5, -17), 70),
  'blocked-22255': fixed(at(432, 3, 580), at(460, 5, 579), 70),
  'blocked-2476634': fixed(at(-1080, 3, -353), at(-1052, 5, -353), 70),
  'under-skywalk': { query: { follow: 'chase' }, goals: [high(basePad.pos), high({ x: -661, z: -672 }), hover(-661, 2.2, -672, { within: 1 }), hover(-661, 2.2, -707, { speed: 6, within: 1.5 })] },
  'tall-roof-landed': { query: { follow: 'chase' }, goals: [high(basePad.pos), high({ x: -46, z: -384 }), { x: -46, z: -384, y: 232, crab: true, within: 1.5 }, { x: -46, z: -384, y: 224.2, crab: true, land: true }] },
  'base-landed': { query: { follow: 'chase' }, goals: onto(basePad) },
  'base-landed-cockpit': { query: { follow: 'cockpit' }, goals: onto(basePad) },
  'hospital-pad-landed': { query: { follow: 'chase' }, goals: [high(basePad.pos), { x: -1500, z: -100, y: 330 }, high(pad.pos), ...onto(pad)] },
};

const wanted = process.argv.slice(2);
const names = Object.keys(VIEWS).filter((n) => !wanted.length || wanted.includes(n));
const server = await serve();
const browser = await launch();
const began = performance.now();
try {
  let next = 0;
  // A few pages at a time: each holds the whole city.
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let name = names[next++]; name; name = names[next++]) {
      const { query, goals } = VIEWS[name]!;
      try {
        const { page, problems } = await open(browser, server.url, query);
        const note = await page.evaluate(async (g) => {
          const game = (globalThis as unknown as { game: Game }).game;
          if (!g) return { stats: await game.settle(40) };
          const r = await game.fly(g, 30, 400);
          await game.settle(300);
          return { stats: game.stats(), reached: `${r.reached}/${g.length}`, grounded: r.heli.grounded, damage: Math.round(r.heli.damage), events: r.events.join(), pos: r.heli.pos };
        }, goals ?? null);
        await page.screenshot({ path: `${root}artifacts/real-${name}.png` });
        console.log(problems.length ? 'FAIL' : 'OK  ', name, JSON.stringify(note), problems.join(' | '));
        if (problems.length) process.exitCode = 1;
        await page.close();
      } catch (e) {
        console.log('FAIL', name, (e as Error).message);
        process.exitCode = 1;
      }
    }
  }));
} finally {
  await browser.close();
  await server.close();
}
console.log(`${names.length} views in ${((performance.now() - began) / 1000).toFixed(1)}s`);
