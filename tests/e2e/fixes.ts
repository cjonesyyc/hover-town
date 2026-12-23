// node tests/e2e/fixes.ts [case…]   The fixes after the M4 check, in the real app: unlock lines, the arrow to
// water, dipping advice only over real water, and a jam nobody answers. Pictures go to artifacts/v3-fix-*.png.
import { careerWith } from '../../src/sim/testCalls.ts';
import { game, go, launch, panel, runCases, sayer, serveApp, shot, snap, waitFor, world } from './keys.ts';

const app = await serveApp([], 'fixes');
const short = await serveApp([['/src/sim/missions/jam.ts', 'const limit = seconds + clamp(JAM.longest - seconds, 0, JAM.wait);', 'const limit = 40;']], 'fixes-jam');
const browser = await launch();
const level = world.heightAt(2079, -60);

await runCases({
  unlocks: async () => {
    const say = sayer('unlocks');
    for (const [reputation, heard, words] of [[6, 0, /fire calls can come/i], [30, 1, /up to two calls/i], [75, 2, /up to three calls/i]] as const) {
      const k = await game(browser, app.url, { save: careerWith(1, { reputation, heard }) });
      let text = '';
      for (let i = 0; i < 100 && !words.test(text = await panel(k.page)); i++) await k.page.waitForTimeout(400);
      say(words.test(text), `reputation ${reputation}: ${text.slice(text.indexOf('of 100.'))}`);
      // Said once only: not again after a reload.
      await k.page.reload(); await k.page.waitForSelector('html[data-state="ready"]', { state: 'attached' });
      await k.page.waitForTimeout(30_000);
      const again = await k.page.evaluate(() => ((globalThis as any).__events ?? []).map((e: any) => e.text ?? '').join(' | '));
      say(!words.test(again), `after a reload the radio said: ${again}`);
      await k.context.close();
    }
  },
  water: async () => {
    const say = sayer('water');
    const k = await game(browser, app.url, { save: careerWith(1, { reputation: 10, calls: 1, heard: 1 }) });
    const { page } = k;
    await waitFor(page, (s) => s.missions.length > 0, 40);
    await page.waitForTimeout(800);
    await shot(page, 'fix-arrow-water');
    say(/WATER [\d.]+ K?M/i.test(await panel(page)), `empty bucket at base: ${(await panel(page)).slice(-170)}`);
    for (const [name, x, z, over] of [['bank', 2100, -75, false], ['river', 2079, -40, true]] as const) {
      await go(page, { x, z }, Math.max(world.heightAt(x, z), level) + 22);
      await page.waitForTimeout(1200);
      const h = (await snap(page)).heli, wet = world.surfaceAt(h.pos.x, h.pos.z) === 1, text = await panel(page);
      await shot(page, `fix-advice-${name}`);
      say(wet === over && /LOWER THE BUCKET INTO THE WATER/.test(text) === over, `${name} (${wet ? 'water' : 'land'} below): ${text.slice(text.indexOf('of 100.'), text.indexOf(' LEFT'))}`);
    }
    await k.context.close();
  },
  jam: async () => {
    const say = sayer('ignored-jam');
    const k = await game(browser, short.url, { save: careerWith(1, { reputation: 10, calls: 2, heard: 1 }) });
    const { page } = k;
    await waitFor(page, (s) => s.missions.length > 0, 40);
    await waitFor(page, (s) => s.missions[0]?.status !== 'active', 60);
    await page.waitForTimeout(700);
    await shot(page, 'fix-jam-ignored');
    const s = await snap(page), text = await panel(page);
    say(/ROAD CLEAR\. NO PAY/.test(text) && s.money === 0 && s.reputation === 10, `$${s.money}, reputation ${s.reputation}: ${text.slice(text.indexOf('of 100.'))}`);
    say(!k.problems.length, `console ${k.problems.join(' | ') || 'clean'}`);
    await k.context.close();
  },
});
await browser.close();
await app.close();
await short.close();
