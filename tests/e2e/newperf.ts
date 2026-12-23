// node tests/e2e/newperf.ts   Budgets while the M5 calls are on: sim step (headless), and frame gaps and draw
// calls in the real app (dev build, 1920x1080). Run it alone.
import { createSim } from '../../src/sim/index.ts';
import { careerWith, pilotWith } from '../../src/sim/testCalls.ts';
import { doPursuit } from '../../src/sim/testPursuit.ts';
import { doRescue } from '../../src/sim/testRescue.ts';
import { launch, world } from './keys.ts';
import { app, chaseTo, open, raftTracker, state, travel, until, type State } from './newkit.ts';

for (const [type, run] of [['rescue', doRescue], ['pursuit', doPursuit]] as const) for (const seed of [1, 7, 29]) {
  const { p, m } = pilotWith(world, type, {}, seed);
  const fly = p.fly;
  let n = 0, total = 0, worst = 0;
  p.fly = (seconds, controls, watch) => {
    let h = p.heli;
    for (let i = 0; i < Math.round(seconds * 60); i++) { const t = performance.now(); h = fly(1 / 60, controls, watch); const ms = performance.now() - t; n++; total += ms; worst = Math.max(worst, ms); }
    return h;
  };
  run(p, m);
  console.log(`sim ${type} seed ${seed}: mean ${(total / n).toFixed(3)} ms, worst ${worst.toFixed(1)} ms over ${n} steps`);
}
void createSim;

const plain = await app([], 'perfnew');
const browser = await launch();
const size = { width: 1920, height: 1080 };
const watch = (page: import('@playwright/test').Page) => page.evaluate(() => {
  const g = globalThis as unknown as { __m: { gaps: number[]; calls: number; tris: number; last: number } };
  g.__m = { gaps: [], calls: 0, tris: 0, last: 0 };
  const tick = (now: number) => {
    const s = JSON.parse(document.documentElement.dataset.stats ?? '{}') as { drawCalls?: number; triangles?: number };
    g.__m.calls = Math.max(g.__m.calls, s.drawCalls ?? 0); g.__m.tris = Math.max(g.__m.tris, s.triangles ?? 0);
    if (g.__m.last) g.__m.gaps.push(now - g.__m.last);
    g.__m.last = now;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
});
const report = async (page: import('@playwright/test').Page, what: string) => {
  const m = await page.evaluate(() => (globalThis as unknown as { __m: { gaps: number[]; calls: number; tris: number } }).__m);
  const gaps = [...m.gaps].sort((a, b) => a - b), at = (q: number) => gaps[Math.floor((gaps.length - 1) * q)]!.toFixed(1);
  console.log(`${what}: ${gaps.length} frames, gap median ${at(0.5)} p99 ${at(0.99)} max ${at(1)} ms, over 20 ms ${gaps.filter((g) => g > 20).length}, draw calls ${m.calls}, triangles ${m.tris}`);
};
const car = (s: State) => s.chasers.find((c) => c.kind === 'getaway')!;
{
  const k = await open(browser, plain.url, 'perf-rescue', { save: careerWith(6, { met: ['pursuit'], calls: 5, reputation: 10 }), size });
  await until(k.page, (s) => s.missions.length > 0, 40);
  const t = raftTracker();
  await travel(k, (s) => { const r = t(s); return r && { ...r, y: r.y + 16 }; }, 60);
  await watch(k.page);
  await chaseTo(k, (s) => { const r = t(s); return r && { ...r, max: 10 }; }, () => false, 20, () => -1);
  await report(k.page, 'rescue hover');
  await k.close();
}
{
  const k = await open(browser, plain.url, 'perf-pursuit', { save: careerWith(29, { met: ['rescue'], calls: 5, reputation: 10 }), size });
  await until(k.page, (s) => s.missions.length > 0, 40);
  await travel(k, (s) => ({ ...s.missions[0]!.target, y: s.missions[0]!.target.y + 90 }), 200);
  await watch(k.page);
  await chaseTo(k, (s) => { const c = car(s); return { x: c.pos.x, z: c.pos.z, y: world.heightAt(c.pos.x, c.pos.z) + 110, max: 30 }; }, (s) => s.missions[0]?.status !== 'active', 80);
  k.note(`police ${(await state(k.page)).chasers.length - 1}`);
  await report(k.page, 'pursuit');
  await k.close();
}
await browser.close();
await plain.close();
