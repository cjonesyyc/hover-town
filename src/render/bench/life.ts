// node src/render/bench/life.ts [case…]   Made-up traffic, people and calls on the real map.
// Saves artifacts/life-<case>.png; "play" plays a medevac in the real sim; "shimmer" and "time" print measurements.
import { mkdir } from 'node:fs/promises';
import { chromium, type Page } from '@playwright/test';
import { createServer } from 'vite';
import { Person, type GameEvent, type Mission } from '../../contracts/index.ts';
import type { Life, Setup } from './lifePage.ts';

const { stand, walk, run, wave, hurt, cheer } = Person;
/** Open ground near the base, and a junction downtown. */
const FIELD = { x: 485, z: 180 };
const crowd = { ...FIELD, list: [[0, 0, hurt], [2.6, 0.5, wave], [-3, 2, stand], [-6, -3, walk], [7, 5, run], [5, -4, cheer], [-4.5, 4, stand]] as const };
const call: Setup['mission'] = { ...FIELD };
const far: Setup['mission'] = { x: -4892, z: -2615, stage: 'deliver', radius: 15, place: 'Foothills' };
const say = (text: string, t: 'dispatch' | 'update' | 'missionEnd' = 'dispatch'): GameEvent => ({ t, mission: 1, text });
const heli = { x: 485, up: 40, z: 262, heading: 0 };

type Case = Setup & { size?: [number, number]; frames?: number; later?: Partial<Mission>; act?: (page: Page) => Promise<unknown> };
const at = (x: number, y: number, z: number, lx: number, ly: number, lz: number) => ({ pos: { x, y, z }, lookAt: { x: lx, y: ly, z: lz }, fov: 60 });
const CASES: Record<string, Case> = {
  'traffic-above': { cam: at(240, 125, -700, 90, 0, -930), heli, cars: 300 },
  'traffic-street': { cam: at(-651, 13, -500, -663, 7, -560), heli, cars: 300, reach: 260 },
  'traffic-bridge': { cam: at(190, 34, -860, 114, 9, -960), heli, cars: 300, reach: 350 },
  'people-near': { cam: at(485, 12, 193, 485, 6, 181), heli: { ...heli, z: 200, up: 5 }, cars: 0, crowd },
  'people-100m': { cam: at(485, 105, 220, 485, 5, 178), heli: { ...heli, x: 520, up: 60 }, cars: 60, crowd },
  'marker-chase': { follow: 'chase', heli, cars: 200, crowd, mission: call, events: [say('Hiker down near the river. Patient needs a lift.')] },
  'marker-cockpit': { follow: 'cockpit', heli: { ...heli, up: 25, z: 240 }, cars: 200, crowd, mission: call },
  'marker-far': { follow: 'chase', heli: { x: 1300, up: 150, z: 500, heading: 5.1 }, cars: 200, crowd, mission: call },
  'arrow-side': { follow: 'chase', heli: { ...heli, heading: 2.2 }, cars: 200, crowd, mission: far, events: [say('Take them to Foothills. Keep it smooth.', 'update')] },
  'arrow-behind': { follow: 'cockpit', heli: { ...heli, heading: Math.PI }, cars: 200, crowd, mission: { ...call, timeLeft: 21 } },
  'down-over': { cam: at(488, 65, 184, 488, 5, 183.9), heli: { ...heli, x: 520, up: 60 }, cars: 200, crowd, mission: call },
  'down-off': { cam: at(488, 65, 330, 488, 5, 329.9), heli: { ...heli, z: 330, up: 60 }, cars: 200, crowd, mission: call },
  ...Object.fromEntries([['', [1280, 720]], ['narrow-', [700, 900]]].flatMap(([label, size]) => [55, 34, 23].map((up): [string, Case] =>
    [`${label}descent-${up}`, { size: size as [number, number], follow: 'chase', heli: { x: 481, up, z: 186, heading: 0 }, cars: 200, crowd, mission: call, sink: 5, frames: 200 }]))),
  'look-chase': { follow: 'chase', heli: { x: 481, up: 30, z: 186, heading: 0.6 }, cars: 200, crowd, mission: call, down: true, map: true },
  'look-cockpit': { follow: 'cockpit', heli: { x: 481, up: 30, z: 186, heading: 0.6 }, cars: 200, crowd, mission: call, down: true },
  'look-low': { follow: 'chase', heli: { x: 481, up: 3, z: 187, heading: 0 }, cars: 200, crowd, mission: call, down: true },
  'look-ground': { follow: 'cockpit', heli: { x: 478, up: 0, z: 188, heading: 0 }, cars: 200, crowd, mission: { ...call, stage: 'board', progress: 0.3 }, down: true },
  'look-roof': { follow: 'chase', heli: { x: 486, up: 18, z: 145, heading: 1.2 }, cars: 200, crowd, mission: call, down: true },
  'look-roof-cockpit': { follow: 'cockpit', heli: { x: 486, up: 18, z: 145, heading: 1.2 }, cars: 200, crowd, mission: call, down: true },
  'look-bridge': { follow: 'chase', heli: { x: 117, up: 0, y: 6, z: -980, heading: 1.57 }, cars: 200, mission: call, down: true },
  'look-wreck': { follow: 'cockpit', heli: { x: 481, up: 0, z: 187, heading: 0 }, cars: 200, crowd, mission: call, down: true, wrecked: true },
  boarding: { follow: 'chase', heli: { ...heli, up: 0, z: 192 }, cars: 200, crowd, mission: { ...call, stage: 'board', progress: 0.55 } },
  won: { follow: 'chase', heli: { ...heli, up: 0, z: 192 }, cars: 200, mission: { ...call, status: 'won', place: 'Foothills' }, events: [say('Patient delivered. Nice flying.', 'missionEnd')] },
  lost: { follow: 'chase', heli, cars: 200, mission: { ...call, status: 'lost', timeLeft: 0 }, events: [say('We lost the patient. Come home, pilot.', 'missionEnd')] },
  'narrow-chase': { size: [700, 900], follow: 'chase', heli, cars: 200, crowd, mission: call, events: [say('Cyclist hurt near the Saddledome. Land close by and pick up.')] },
  'narrow-hurry': { size: [700, 900], follow: 'cockpit', heli: { ...heli, heading: 1.9 }, cars: 200, crowd, mission: { ...call, timeLeft: 14 } },
  map: { follow: 'chase', heli, cars: 200, crowd, mission: call, map: true },
  'narrow-map': { size: [700, 900], follow: 'chase', heli, cars: 200, crowd, mission: far, map: true },
};
const glide = (cars: number): Setup[] => [
  { cam: at(-100, 200, 500, -300, 60, -300), heli, cars }, { cam: at(200, 150, 900, -600, 0, 300), heli, cars }, { cam: at(260, 130, -640, 60, 0, -960), heli, cars },
];
const MOVES: [number, number, number][] = [[-0.4, 0, 0], [0, 0.17, 0], [-0.4, 0, 0]];

await mkdir('artifacts', { recursive: true });
const server = await createServer({ server: { port: 0, host: '127.0.0.1', hmr: false }, logLevel: 'warn' });
await server.listen();
const browser = await chromium.launch({ channel: 'chrome' });
const open = async ([width, height]: [number, number]) => {
  const page = await browser.newPage({ viewport: { width, height } });
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()); });
  await page.goto(`${server.resolvedUrls!.local[0]!}src/render/bench/life.html`);
  await page.waitForSelector('html[data-state="ready"]', { state: 'attached', timeout: 60_000 });
  return { page, problems };
};
const launch = async (setup: Setup, size: [number, number] = [1280, 720]) => {
  const { page, problems } = await open(size);
  await page.evaluate(async (s) => { const g = globalThis as unknown as { start(s: Setup): Promise<Life>; life: Life }; g.life = await g.start(s); }, setup);
  return { page, problems };
};
const life = <A, R>(page: Page, f: (l: Life, a: A) => Promise<R>, a: A): Promise<R> =>
  page.evaluate(`(${f.toString()})(globalThis.life, ${JSON.stringify(a)})`) as Promise<R>;

const wanted = process.argv.slice(2);
const jobs: (() => Promise<void>)[] = Object.entries(CASES).filter(([name]) => !wanted.length || wanted.includes(name)).map(([name, { size, frames = 90, ...setup }]) => async () => {
  const { page, problems } = await launch(setup, size);
  const stats = await life(page, (l, n) => l.run(n), frames);
  await page.screenshot({ path: `artifacts/life-${name}.png` });
  console.log(problems.length ? 'FAIL' : 'OK  ', name, JSON.stringify(stats), problems.join(' | '));
  if (problems.length) process.exitCode = 1;
  await page.close();
});
/** The real sim, played through one medevac. */
const SEEDS: [string, [number, number], 'chase' | 'cockpit'][] = [['wide', [1280, 720], 'chase'], ['narrow', [700, 900], 'chase'], ['cockpit', [1280, 720], 'cockpit']];
if (wanted.includes('play')) for (const [label, size, camera] of SEEDS) jobs.push(async () => {
  const { page, problems } = await open(size);
  await page.evaluate(async (c) => { const g = globalThis as unknown as { play(c: string, seed: number): Promise<unknown>; p: unknown }; g.p = await g.play(c, 1); }, camera);
  const run = <T>(code: string) => page.evaluate(code) as Promise<T>;
  const shot = async (name: string, ok: unknown) => {
    await page.screenshot({ path: `artifacts/life-play-${label}-${name}.png` });
    console.log(ok ? 'OK  ' : 'FAIL', label, name, JSON.stringify(await run('p.state()'), (_, v) => (typeof v === 'number' ? Math.round(v) : v)));
    if (!ok) process.exitCode = 1;
  };
  await shot('1-call', await run(`p.go('wait', 'call', 60)`));
  await shot('2-near', await run(`p.go('near', 'near', 60, 420)`));
  await shot('3-over', await run(`p.go('over', 'over', 90)`));
  await shot('4-board', await run(`p.go('land', 'board', 0).then(() => p.go('wait', 'half', 60))`));
  await shot('5-deliver', await run(`p.go('wait', 'deliver', 60)`));
  await shot('6-pad', await run(`p.go('near', 'near', 0, 300).then(() => p.go('over', 'over', 90))`));
  await shot('7-won', await run(`p.go('land', 'won', 60)`));
  if (label === 'wide') console.log((await run<string[]>('p.log')).join('\n'));
  if (problems.length) { console.log('FAIL', label, problems.join(' | ')); process.exitCode = 1; }
  await page.close();
});
if (wanted.includes('shimmer')) for (const cars of [0, 300]) glide(cars).forEach((setup, i) => jobs.push(async () => {
  const { page } = await launch(setup, [1280, 800]);
  await life(page, (l, n) => l.run(n), 30);
  console.log(`shimmer view ${i} with ${cars} cars: ${(100 * (await life(page, (l, m) => l.shimmer(m), MOVES[i]!))).toFixed(3)}%`);
  await page.close();
}));
try {
  // Four pages at a time: each holds the whole city.
  const lanes = Array.from({ length: 4 }, async () => { for (let job = jobs.shift(); job; job = jobs.shift()) await job(); });
  await Promise.all(lanes);
  if (wanted.includes('time')) {
    // On its own, so nothing else distorts it.
    const { page } = await launch({ follow: 'chase', heli: { x: 300, up: 150, z: 200, heading: 4.9 }, cars: 300, crowd, mission: call }, [1920, 1080]);
    console.log('time', JSON.stringify(await life(page, (l, n) => l.time(n, 50), 900)));
  }
} finally {
  await browser.close();
  await server.close();
}
