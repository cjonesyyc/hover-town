// node tests/e2e/perf.ts [seconds]   Budgets on the real map at 1920×1080, from a production build.
// Run it alone: anything else running distorts the numbers. Four flights of `seconds` each, one after another; 40 gives steadier numbers.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import type { Game } from './realPage.ts';
import { steer, type Goal } from './pilot.ts';
import { launch, open, serve } from './harness.ts';
import { createSim } from '../../src/sim/index.ts';
import { loadWorldFromDisk } from '../../src/world/disk.ts';

const seconds = Number(process.argv[2] ?? 8);
const size = { width: 1920, height: 1080 };
const round = (_: string, v: unknown) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v);
const world = await loadWorldFromDisk();
const base = world.places.find((p) => p.kind === 'base')!.pos;
const up = (x: number, z: number, y = 280): Goal => ({ x, z, y, speed: 60, within: 60 });
const FLIGHTS: Record<string, Goal[]> = {
  'downtown-high': [up(base.x, base.z), up(-1400, -100), up(-1400, -700), up(300, -600), up(300, 500), up(-800, 400)],
  'downtown-low': [up(base.x, base.z), up(-900, 300, 150), up(-900, -900, 150), up(400, -900, 150), up(900, 700, 150)],
  'across-map': [up(base.x, base.z), up(-4900, -2500), up(2800, 1500)],
};

// Sim step, in Node on its own, over the same crossing.
{
  const sim = createSim(world, 1);
  let s = sim.step({ pitch: 0, turn: 0, strafe: 0, lift: 0, tool: false, megaphone: false });
  const goals = [up(base.x, base.z), up(-1400, -100, 100), up(400, -500, 60)];
  let n = 0, total = 0, worst = 0, next = 0;
  for (; n < 60 * 90; n++) {
    const g = goals[next % goals.length]!;
    if (Math.hypot(g.x - s.heli.pos.x, g.z - s.heli.pos.z) < 60) next++;
    const input = steer(s.heli, g);
    const t = performance.now();
    s = sim.step(input);
    const ms = performance.now() - t;
    total += ms;
    worst = Math.max(worst, ms);
  }
  console.log(`sim step: mean ${(total / n).toFixed(3)} ms, worst ${worst.toFixed(1)} ms over ${n} steps (budget 2 ms)`);
}

const server = await serve(true);
try {
  const gz = (dir: string): number => readdirSync(dir, { withFileTypes: true }).reduce((sum, e) =>
    sum + (e.isDirectory() ? gz(join(dir, e.name)) : gzipSync(readFileSync(join(dir, e.name))).length), 0);
  console.log(`download, gzipped: code ${(gz(join(server.outDir, 'assets')) / 1e6).toFixed(2)} MB + world ${(gz(join(server.outDir, 'world')) / 1e6).toFixed(2)} MB (budget 15 MB)`);

  for (const [label, args] of [['vsync', []], ['uncapped', ['--disable-gpu-vsync', '--disable-frame-rate-limit']]] as const) {
    const browser = await launch([...args]);
    try {
      for (const [name, goals] of Object.entries(FLIGHTS)) {
        if (label === 'uncapped' && name !== 'downtown-low') continue;
        const { page, problems } = await open(browser, server.url, { follow: 'chase' }, size);
        if (name === 'downtown-high' && label === 'vsync') {
          console.log(await page.evaluate(() => {
            const gl = document.createElement('canvas').getContext('webgl2')!;
            const info = gl.getExtension('WEBGL_debug_renderer_info');
            return `GPU: ${info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : 'unknown'}`;
          }));
          const load = await page.evaluate(() => {
            const game = (globalThis as unknown as { game: Game }).game;
            const bytes = performance.getEntriesByType('resource').reduce((a, e) => a + (e as PerformanceResourceTiming).transferSize, 0);
            return { ...game.load, transferredMB: bytes / 1e6 };
          });
          console.log('load on localhost', JSON.stringify(load, round));
        }
        // The climb out of the base happens first, untimed, so the whole measurement is spent travelling.
        const result = await page.evaluate(async ([g, s]) => {
          const game = (globalThis as unknown as { game: Game }).game;
          await game.fly([g[0]!], 1);
          await game.settle(180);
          return game.run(g.slice(1), s);
        }, [goals, seconds] as const);
        const { events, longTasksMs, ...rest } = result;
        console.log(`${label} ${name}`, JSON.stringify({ ...rest, longTasks: longTasksMs.length, longestTaskMs: Math.max(0, ...longTasksMs), events: [...new Set(events)] }, round));
        if (problems.length) { console.log('FAIL  console:', problems.join(' | ')); process.exitCode = 1; }
        await page.close();
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  await server.close();
}
