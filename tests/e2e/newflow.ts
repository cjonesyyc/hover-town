// node tests/e2e/newflow.ts [case…]   What surrounds the two M5 calls in the real app: an M4 save and a new
// career, reloading in the middle of each new call, and three calls at once with N. Pictures: artifacts/v5-*.
import { careerWith } from '../../src/sim/testCalls.ts';
import { KEY, launch, runCases } from './keys.ts';
import { app, open, state, until } from './newkit.ts';

/** A career as M4 wrote it: no news and no met. */
const m4 = JSON.stringify({ version: 1, seed: 5, money: 3000, reputation: 30, calls: 7, flying: 'magpie', hangar: { magpie: { fuel: 1, damage: 0 } } });
const plain = await app([], 'flow');
const browser = await launch();
const calls = async (k: Awaited<ReturnType<typeof open>>) => (await state(k.page)).missions.map((m) => `${m.type} ${m.status} ${m.stage}`).join(', ');

const reload = async (name: string, save: string, type: string) => {
  const k = await open(browser, plain.url, name, { save });
  await until(k.page, (s) => s.missions.some((m) => m.type === type), 60);
  await k.page.keyboard.down('Space'); await k.page.keyboard.down('KeyW'); await k.page.waitForTimeout(6000); await k.page.keyboard.up('Space'); await k.page.keyboard.up('KeyW');
  const before = await state(k.page);
  await k.page.reload();
  await k.page.waitForSelector('html[data-state="ready"]', { state: 'attached', timeout: 60_000 });
  await k.page.waitForTimeout(800);
  let s = await state(k.page);
  const stored = await k.page.evaluate((key) => localStorage.getItem(key), KEY);
  k.say(s.money === before.money && s.reputation === before.reputation && s.chasers.length === 0 && s.rafts.length === 0 && s.missions.length === 0, `reloaded mid ${type}: $${s.money} rep ${s.reputation} (was $${before.money} ${before.reputation}), ${s.rafts.length} rafts ${s.chasers.length} cars, calls "${await calls(k)}" | saved ${stored}`);
  await k.shot('1-reloaded');
  const got = await until(k.page, (q) => q.missions.length > 0, 45);
  await k.page.waitForTimeout(1000);
  s = await state(k.page);
  k.say(got, `next call: ${await calls(k)}`);
  await k.radio('next'); await k.shot('2-next');
  await k.close();
};

await runCases({
  m4: async () => {
    const k = await open(browser, plain.url, 'm4', { save: m4 });
    const s0 = await state(k.page);
    k.say(s0.money === 3000 && s0.reputation === 30, `M4 save loaded: $${s0.money}, reputation ${s0.reputation}`);
    await k.radio('start');
    await until(k.page, (s) => s.missions.length > 0, 40);
    await k.page.waitForTimeout(1500);
    await k.radio('first'); await k.shot('1-first');
    k.say((await state(k.page)).missions[0]?.type === 'rescue', `first call: ${await calls(k)}`);
    await until(k.page, (s) => s.missions.length > 1, 140);
    await k.page.waitForTimeout(1500);
    await k.radio('second'); await k.shot('2-second');
    k.say((await state(k.page)).missions.some((m) => m.type === 'pursuit'), `then: ${await calls(k)}`);
    await k.close();
  },
  new: async () => {
    const k = await open(browser, plain.url, 'new', {});
    await until(k.page, (s) => s.missions.length > 0, 40);
    k.say((await state(k.page)).missions[0]?.type === 'medevac', `new career, first call: ${await calls(k)}`);
    await k.radio('first'); await k.shot('1-first');
    await k.close();
  },
  'reload-rescue': () => reload('reload-rescue', careerWith(8, { met: ['pursuit'], calls: 5, reputation: 10, money: 1234 }), 'rescue'),
  'reload-pursuit': () => reload('reload-pursuit', careerWith(29, { met: ['rescue'], calls: 5, reputation: 10, money: 1234 }), 'pursuit'),
  three: async () => {
    for (const [seed, width, height] of [[1, 1512, 860], [2, 800, 600]] as const) {
      const k = await open(browser, plain.url, `three-${width}`, { save: careerWith(seed, { met: [], news: 0, calls: 7, reputation: 75 }), size: { width, height } });
      await until(k.page, (s) => s.missions.length >= 3, 220);
      await k.page.waitForTimeout(1500);
      k.note(`calls: ${await calls(k)}`);
      for (let i = 0; i < 3; i++) {
        await k.radio(`card ${i}`); await k.shot(`card-${i}`);
        await k.page.keyboard.press('Tab'); await k.page.waitForTimeout(500); await k.shot(`map-${i}`); await k.page.keyboard.press('Tab');
        await k.page.keyboard.press('KeyN'); await k.page.waitForTimeout(700);
      }
      await k.close();
    }
  },
});
await browser.close();
await plain.close();
