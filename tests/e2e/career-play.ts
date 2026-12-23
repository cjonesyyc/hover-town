// node tests/e2e/career-play.ts [minutes]   A stretch of one career in the real app with real key presses:
// takes whatever calls come, goes home to the shop, reloads, and checks the career is the same afterwards.
import { careerWith, waterNear } from '../../src/sim/testCalls.ts';
import { BUCKET_BELOW } from '../../src/contracts/index.ts';
import { createDeckFinder, createPrismFinder } from '../../src/sim/buildings.ts';
import { landingSpots } from '../../src/sim/missions/site.ts';
import { base, fly, game, go, landAt, launch, panel, ready, sayer, serveApp, shot, snap, stored, teller, waitFor, world } from './keys.ts';

const minutes = Number(process.argv[2] ?? 8);
const app = await serveApp([], 'career');
const browser = await launch();
const parts = createPrismFinder(world), decks = createDeckFinder(world);
const findPrisms = (x: number, z: number, r: number) => [...parts(x, z, r), ...decks(x, z, r)];
const say = sayer('career');
const k = await game(browser, app.url, { save: careerWith(3, { reputation: 6 }) });
const { page } = k, log = teller('career', page);
const began = Date.now();
const elapsed = () => ((Date.now() - began) / 60_000).toFixed(1);

const home = async () => {
  await landAt(page, base.pos);
  for (const [i, o] of ((await snap(page)).shop ?? []).entries()) if (o.state === 'open' && o.order.do !== 'fly') { await page.keyboard.press(`Digit${i + 1}`); await page.waitForTimeout(400); }
  await log('at base');
};
let done = 0;
while (Date.now() - began < minutes * 60_000) {
  if (!(await waitFor(page, (s) => s.missions.some((m) => m.status === 'active'), 45))) { say(false, 'no call for 45 s'); break; }
  let s = await snap(page);
  if (s.heli.fuel < 0.45 || s.heli.damage > 40) await home();
  const m = (await snap(page)).missions.find((q) => q.status === 'active')!;
  if (!m) continue;
  const still = (q: Awaited<ReturnType<typeof snap>>) => q.missions.find((x) => x.id === m.id && x.status === 'active');
  console.log(`[career] ${elapsed()} min: ${m.type} in ${m.place}, ${m.timeLimit} s`);
  if (m.type === 'medevac') {
    const spot = landingSpots({ world, findPrisms }, m.target.x, m.target.z).sort((a, b) => Math.hypot(a.x - base.pos.x, a.z - base.pos.z) - Math.hypot(b.x - base.pos.x, b.z - base.pos.z))[0]!;
    await landAt(page, spot);
    if (await waitFor(page, (q) => still(q)?.stage === 'deliver', 25)) {
      const pad = still(await snap(page))!.target;
      await page.keyboard.down('Space'); await page.waitForTimeout(2000); await page.keyboard.up('Space');
      await landAt(page, pad, pad.y);
      await waitFor(page, (q) => !still(q), 20);
    }
  } else if (m.type === 'fire') {
    for (let n = 0; n < 8 && still(await snap(page)); n++) {
      const t = still(await snap(page))!.target, water = waterNear(world, t), level = world.heightAt(water.x, water.z);
      await go(page, water, level + 25);
      await fly(page, { ...water, y: level + BUCKET_BELOW - 0.8, tol: 0.6, max: 6 }, 25);
      await page.keyboard.down('ShiftLeft'); await page.waitForTimeout(150); await page.keyboard.up('ShiftLeft');
      await waitFor(page, (q) => q.heli.water >= 0.999, 12);
      await go(page, t, t.y + 14);
      await fly(page, { x: t.x, z: t.z, y: t.y + 14, max: 6 }, 20);
      await page.keyboard.down('KeyF'); await page.waitForTimeout(2900); await page.keyboard.up('KeyF');
      await page.waitForTimeout(2500);
    }
  } else {
    await go(page, m.target, m.target.y + 18);
    await page.keyboard.down('KeyM'); await waitFor(page, (q) => !still(q), 45); await page.keyboard.up('KeyM');
  }
  await page.waitForTimeout(700);
  s = await snap(page);
  const end = s.missions.find((x) => x.id === m.id);
  done++;
  say(end?.status === 'won' && !s.heli.wrecked, `${elapsed()} min: ${m.type} ${end?.status ?? 'gone'}, $${s.money}, reputation ${s.reputation}, fuel ${s.heli.fuel.toFixed(2)}, damage ${s.heli.damage.toFixed(0)}`);
  await log(`after ${m.type}`);
  await shot(page, `career-${done}-${m.type}`);
}
await home();
await shot(page, 'career-home');
const before = await snap(page), text = await stored(page);
console.log(`[career] save before reload ${text}`);
await page.reload(); await ready(page); await page.waitForTimeout(600);
const after = await snap(page), kept = JSON.parse((await stored(page))!), was = JSON.parse(text!);
say(after.money === before.money && after.reputation === before.reputation && after.heli.model === before.heli.model
  && Math.abs(after.heli.fuel - before.heli.fuel) < 0.01 && after.heli.damage === before.heli.damage && kept.calls === was.calls && kept.seed === was.seed,
`after ${done} calls and a reload: $${before.money} -> $${after.money}, reputation ${before.reputation} -> ${after.reputation}, fuel ${before.heli.fuel.toFixed(3)} -> ${after.heli.fuel.toFixed(3)}, calls ${was.calls} -> ${kept.calls}; ${await panel(page)}`);
say(!k.problems.length, `console ${k.problems.join(' | ') || 'clean'}`);
await browser.close();
await app.close();
