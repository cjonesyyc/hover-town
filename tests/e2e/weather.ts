// node tests/e2e/weather.ts [case…]   G8: the Chinook in the real app with real keys. The only change made to
// the game as it is served: the first one comes at once (tuning numbers). Pictures: artifacts/m6-wx-*.png.
import type { Page } from '@playwright/test';
import { BUCKET_BELOW, type GameEvent, type Snapshot } from '../../src/contracts/index.ts';
import { createDeckFinder, createPrismFinder } from '../../src/sim/buildings.ts';
import { landingSpots } from '../../src/sim/missions/site.ts';
import { careerWith } from '../../src/sim/testCalls.ts';
import { root } from './harness.ts';
import { base, game, go, landAt, launch, runCases, sayer, serveApp, snap, waitFor, world, fly } from './keys.ts';
import { app, chaseTo, open, raftTracker, state, travel, until, type State } from './newkit.ts';

const soon: [string, string, string][] = [
  ['/src/sim/tuning.ts', 'firstSoonest: 300', 'firstSoonest: 0'], ['/src/sim/tuning.ts', 'firstLatest: 480', 'firstLatest: 0'], ['/src/sim/tuning.ts', 'calmCalls: 2', 'calmCalls: 0'],
];
const long: [string, string, string][] = [['/src/sim/tuning.ts', 'shortest: 140', 'shortest: 3000'], ['/src/sim/tuning.ts', 'longest: 240', 'longest: 3000'], ['/src/sim/tuning.ts', 'warning: 15', 'warning: 0']];
const brief: [string, string, string][] = [['/src/sim/tuning.ts', 'shortest: 140', 'shortest: 90'], ['/src/sim/tuning.ts', 'longest: 240', 'longest: 90']];
const calm = await serveApp([], 'wx-calm');
const blowing = await app([...soon, ...long], 'wx-long');
const passing = await app([...soon, ...brief], 'wx-brief');
const browser = await launch();
const shot = (page: Page, n: string) => page.screenshot({ path: `${root}artifacts/m6-wx-${n}.png` });
const look = (page: Page) => page.evaluate(() => { const s = (globalThis as unknown as { __snap: Snapshot }).__snap; return { level: s.chinook, wind: Math.hypot(s.wind.x, s.wind.z), wx: s.wind.x, t: s.tick / 60 }; });
const lines = (page: Page) => page.evaluate(() => (globalThis as unknown as { __events: GameEvent[] }).__events.flatMap((e) => ('text' in e ? [e.text] : [])));
const parts = createPrismFinder(world), decks = createDeckFinder(world);
const findPrisms = (x: number, z: number, r: number) => [...parts(x, z, r), ...decks(x, z, r)];

/** A first medevac, start to finish. Returns what it paid and how the landings went. */
const medevac = async (name: string, url: string) => {
  const say = sayer(name);
  const k = await game(browser, url, { save: careerWith(1, {}), size: { width: 1512, height: 860 } });
  const { page } = k;
  await waitFor(page, (s) => s.missions.length > 0, 40);
  const m = (await snap(page)).missions[0]!;
  const spot = landingSpots({ world, findPrisms }, m.target.x, m.target.z).sort((a, b) => Math.hypot(a.x - base.pos.x, a.z - base.pos.z) - Math.hypot(b.x - base.pos.x, b.z - base.pos.z))[0]!;
  const offered = m.reward;
  const began = Date.now();
  await landAt(page, spot);
  let s = await snap(page);
  say(s.heli.grounded && s.heli.damage === 0, `${m.type} in ${m.place}: landed by the patient after ${((Date.now() - began) / 1000).toFixed(0)} s, damage ${s.heli.damage.toFixed(0)}, chinook ${(await look(page)).level.toFixed(2)}, wind ${(await look(page)).wind.toFixed(1)} m/s`);
  await shot(page, `${name}-patient`);
  await waitFor(page, (q) => q.missions[0]?.stage === 'deliver', 25);
  const pad = (await snap(page)).missions[0]!.target;
  await page.keyboard.down('Space'); await page.waitForTimeout(2500); await page.keyboard.up('Space');
  await go(page, pad, pad.y + 30, 55, 200);
  const t = Date.now();
  await fly(page, { x: pad.x, z: pad.z, y: pad.y + 1.5, land: true, max: 8 }, 60);
  s = await snap(page);
  say(s.heli.grounded && s.heli.damage === 0, `landed on the pad (final descent ${((Date.now() - t) / 1000).toFixed(0)} s), damage ${s.heli.damage.toFixed(0)}`);
  await waitFor(page, (q) => q.missions[0]?.status !== 'active', 25);
  await page.waitForTimeout(500);
  await shot(page, `${name}-paid`);
  s = await snap(page);
  const done = s.missions[0]!;
  say(done.status === 'won', `offered $${offered}, paid $${s.money} with ${(done.timeLeft / done.timeLimit * 100).toFixed(0)}% of the time left; radio: ${(await lines(page)).join(' / ')}`);
  say(!k.problems.length, `console ${k.problems.join(' | ') || 'clean'}`);
  await k.context.close();
};

await runCases({
  // The whole of a short one (90 s): warning, rise, peak, fall, end. Hovering high, looking west.
  arrive: async () => {
    const say = sayer('arrive');
    const k = await game(browser, passing.url, { save: careerWith(1, {}), size: { width: 1512, height: 860 } });
    const { page } = k;
    await page.keyboard.down('Space'); await page.waitForTimeout(9000); await page.keyboard.up('Space');
    const trace: { level: number; wind: number; wx: number; t: number }[] = [];
    let n = 0, heard = 0;
    const end = Date.now() + 140_000;
    while (Date.now() < end) {
      const q = await look(page);
      trace.push(q);
      const all = await lines(page);
      for (; heard < all.length; heard++) console.log(`[arrive] ${q.t.toFixed(0)} s level ${q.level.toFixed(2)} wind ${q.wind.toFixed(1)}: "${all[heard]}"`);
      if (n % 50 === 0) await shot(page, `arrive-${String(n / 50).padStart(2, '0')}`);
      n++;
      if (q.t > 30 && q.level === 0 && trace.some((x) => x.level > 0.9) && all.some((l) => /gone|That was|Wind is down/.test(l))) break;
      await page.waitForTimeout(200);
    }
    await shot(page, 'arrive-over');
    let jump = 0;
    for (let i = 1; i < trace.length; i++) jump = Math.max(jump, Math.abs(trace[i]!.level - trace[i - 1]!.level) / Math.max(0.2, trace[i]!.t - trace[i - 1]!.t));
    const all = await lines(page);
    say(all.some((l) => /on the way|coming from|is coming/.test(l)) && all.some((l) => /20% extra/.test(l)) && all.some((l) => /gone|That was|Wind is down/.test(l)), 'warning, bonus line and goodbye all said');
    say(Math.max(...trace.map((x) => x.level)) > 0.99 && trace.at(-1)!.level === 0 && jump < 0.1, `peak ${Math.max(...trace.map((x) => x.level)).toFixed(2)}, ends ${trace.at(-1)!.level}, fastest change ${jump.toFixed(3)} per second, wind up to ${Math.max(...trace.map((x) => x.wind)).toFixed(1)} m/s (x ${Math.max(...trace.map((x) => x.wx)).toFixed(1)})`);
    say(!k.problems.length, `console ${k.problems.join(' | ') || 'clean'}`);
    await k.context.close();
  },

  // All round the horizon at the peak, low and very high, and the same without it.
  sky: async () => {
    for (const [name, url] of [['sky', blowing.url], ['calmsky', calm.url]] as const) {
      const k = await game(browser, url, { save: careerWith(1, {}), size: { width: 1512, height: 860 } });
      const { page } = k;
      for (const [label, secs] of [['low', 4], ['high', 40]] as const) {
        await page.keyboard.down('Space'); await page.waitForTimeout(secs * 1000); await page.keyboard.up('Space');
        await page.waitForTimeout(2000);
        for (let i = 0; i < 4; i++) {
          const want = (i * Math.PI) / 2;
          for (let t = 0; t < 200; t++) {
            const h = (await snap(page)).heli.heading, off = Math.atan2(Math.sin(want - h), Math.cos(want - h));
            if (Math.abs(off) < 0.08) break;
            const key = off > 0 ? 'KeyD' : 'KeyA';
            await page.keyboard.down(key); await page.waitForTimeout(Math.min(200, Math.abs(off) * 300)); await page.keyboard.up(key); await page.waitForTimeout(150);
          }
          await page.waitForTimeout(800);
          await shot(page, `${name}-${label}-${['n', 'e', 's', 'w'][i]}`);
        }
      }
      console.log(`[sky] ${name}: chinook ${(await look(page)).level.toFixed(2)} at ${(await snap(page)).heli.pos.y.toFixed(0)} m, console ${k.problems.join(' | ') || 'clean'}`);
      await k.context.close();
    }
  },

  'medevac-wind': () => medevac('medevac-wind', blowing.url),
  'medevac-calm': () => medevac('medevac-calm', calm.url),

  dip: async () => {
    const say = sayer('dip');
    const k = await game(browser, blowing.url, { save: careerWith(1, { reputation: 10, calls: 1, heard: 1 }), size: { width: 1512, height: 860 } });
    const { page } = k;
    await waitFor(page, (s) => s.missions.length > 0, 40);
    const m = (await snap(page)).missions[0]!;
    const WATER = { x: 2079, z: -60 }, level = world.heightAt(WATER.x, WATER.z);
    await go(page, WATER, level + 25, 45, 150);
    await fly(page, { ...WATER, y: level + BUCKET_BELOW + 4 }, 20);
    await page.keyboard.down('ShiftLeft');
    const full = await waitFor(page, (s) => s.heli.water >= 0.999, 25);
    await page.waitForTimeout(1500);
    let s = await snap(page);
    await shot(page, 'dip');
    await page.keyboard.up('ShiftLeft');
    say(full && !s.heli.wrecked && s.heli.damage === 0, `dip with Shift in the wind (${(await look(page)).wind.toFixed(1)} m/s): water ${s.heli.water.toFixed(2)}, ${(s.heli.pos.y - level).toFixed(1)} m up, ${Math.hypot(s.heli.pos.x - WATER.x, s.heli.pos.z - WATER.z).toFixed(0)} m from where it began, damage ${s.heli.damage.toFixed(0)}`);
    // Hands off: how far does it drift in 8 s?
    const a = (await snap(page)).heli.pos;
    await page.waitForTimeout(8000);
    const b = (await snap(page)).heli.pos;
    console.log(`[dip] hands off for 8 s in the wind: moved ${Math.hypot(b.x - a.x, b.z - a.z).toFixed(1)} m`);
    for (let drop = 0; drop < 5 && (await snap(page)).missions[0]?.status === 'active'; drop++) {
      if ((await snap(page)).heli.water < 0.6) { await go(page, WATER, level + 14, 45, 100); await page.keyboard.down('ShiftLeft'); await waitFor(page, (q) => q.heli.water >= 0.999, 25); await page.keyboard.up('ShiftLeft'); }
      await go(page, m.target, m.target.y + 14, 45, 100);
      await fly(page, { x: m.target.x, z: m.target.z, y: m.target.y + 14, max: 6 }, 20);
      await page.keyboard.down('KeyF'); await page.waitForTimeout(1200); await shot(page, `drop-${drop}`); await page.waitForTimeout(2500); await page.keyboard.up('KeyF');
      s = await snap(page);
      console.log(`[dip] drop ${drop}: fire ${s.missions[0]?.status} progress ${s.missions[0]?.progress.toFixed(2)}`);
    }
    await page.waitForTimeout(700);
    s = await snap(page);
    say(s.missions[0]?.status === 'won', `fire in the wind: ${s.missions[0]?.status}, $${s.money}, damage ${s.heli.damage.toFixed(0)}`);
    say(!k.problems.length, `console ${k.problems.join(' | ') || 'clean'}`);
    await k.context.close();
  },

  rescue: async () => {
    const k = await open(browser, blowing.url, 'wx-rescue', { save: careerWith(8, { met: ['pursuit'], calls: 5, reputation: 10 }), size: { width: 1512, height: 860 } });
    await until(k.page, (s) => s.missions.length > 0, 40);
    const off = (s: State) => Math.hypot(s.rafts[0]!.pos.x - s.heli.pos.x, s.rafts[0]!.pos.z - s.heli.pos.z);
    const t = raftTracker();
    await travel(k, (s) => { const r = t(s); return r && { ...r, y: r.y + 25 }; }, 120);
    await chaseTo(k, (s) => { const r = t(s); return r && { ...r, y: r.y + 14, max: 12 }; }, (s) => off(s) < 6 && s.heli.pos.y < s.rafts[0]!.pos.y + 17, 60);
    // As a first-timer: only Shift from here.
    const from = (await state(k.page)).tick;
    await k.page.keyboard.down('ShiftLeft');
    const got = await until(k.page, (s) => s.missions[0]?.stage !== 'reach', 25);
    let s = await state(k.page);
    k.say(got, `only Shift held over the raft in the wind: climb ${got ? `began after ${((s.tick - from) / 60).toFixed(1)} s` : 'never began'}, ${s.rafts[0] ? off(s).toFixed(1) : '?'} m beside`);
    await k.shot('climb');
    if (!got) await chaseTo(k, (q) => { const r = t(q); return r && { ...r, max: 8 }; }, (q) => q.missions[0]?.stage === 'deliver', 60, () => -1);
    await until(k.page, (q) => q.missions[0]?.stage === 'deliver', 30);
    await k.page.keyboard.up('ShiftLeft');
    const m = (await state(k.page)).missions[0]!, g = world.heightAt(m.target.x, m.target.z);
    await travel(k, () => ({ x: m.target.x, z: m.target.z, y: g + 35 }), 60);
    await chaseTo(k, () => ({ x: m.target.x, z: m.target.z, y: g + 30, max: 10 }), (q) => Math.hypot(m.target.x - q.heli.pos.x, m.target.z - q.heli.pos.z) < 3, 40);
    await chaseTo(k, () => ({ x: m.target.x, z: m.target.z, y: g + 1.5, max: 4 }), (q) => q.heli.grounded, 40, () => -1);
    await until(k.page, (q) => q.missions[0]?.status !== 'active', 25);
    await k.page.waitForTimeout(500);
    s = await state(k.page);
    k.say(s.missions[0]?.status === 'won' && s.heli.damage === 0, `rescue in the wind: ${s.missions[0]?.status}, offered $${m.reward}, paid $${s.money}, damage ${s.heli.damage.toFixed(0)}`);
    await k.radio('end'); await k.shot('end');
    await k.close();
  },

  // Everything at once: a Chinook, three calls, fire and smoke, at 1920x1080. Frame gaps from the page.
  busy: async () => {
    const say = sayer('busy');
    const k = await game(browser, blowing.url, { save: careerWith(6, { reputation: 70, calls: 5 }), size: { width: 1920, height: 1080 } });
    const { page } = k;
    await waitFor(page, (s) => s.missions.length >= 3, 200);
    const s = await snap(page);
    const fire = s.missions.find((m) => m.type === 'fire') ?? s.missions[0]!;
    await go(page, fire.target, fire.target.y + 30, 55, 120);
    const out = await page.evaluate(async () => {
      const gaps: number[] = [];
      let calls = 0, last = 0;
      await new Promise<void>((done) => {
        const from = performance.now();
        const tick = (now: number) => {
          if (last) gaps.push(now - last);
          last = now;
          calls = Math.max(calls, (JSON.parse(document.documentElement.dataset.stats ?? '{}') as { drawCalls?: number }).drawCalls ?? 0);
          if (now - from < 20_000) requestAnimationFrame(tick); else done();
        };
        requestAnimationFrame(tick);
      });
      gaps.sort((a, b) => a - b);
      return { frames: gaps.length, median: gaps[gaps.length >> 1]!, p99: gaps[Math.floor(gaps.length * 0.99)]!, max: gaps.at(-1)!, over20: gaps.filter((g) => g > 20).length, calls };
    });
    await shot(page, 'busy');
    say(out.p99 < 20 && out.calls <= 250, `calls ${(await snap(page)).missions.map((m) => m.type).join()}, fires ${(await snap(page)).fires.length}, chinook ${(await look(page)).level.toFixed(2)}: ${JSON.stringify(out)}`);
    say(!k.problems.length, `console ${k.problems.join(' | ') || 'clean'}`);
    await k.context.close();
  },
});
await browser.close();
await calm.close(); await blowing.close(); await passing.close();
