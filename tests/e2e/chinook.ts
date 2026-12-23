// node tests/e2e/chinook.ts [case…]   Flies the Chinook Arch in the real app with real key presses (medevac,
// bucket, cameras), and tries what a new player might do over the river: hold Shift until the bucket is in.
import { createDeckFinder, createPrismFinder } from '../../src/sim/buildings.ts';
import { landingSpots } from '../../src/sim/missions/site.ts';
import { careerWith } from '../../src/sim/testCalls.ts';
import { base, events, fly, game, go, launch, panel, runCases, sayer, serveApp, shot, snap, teller, waitFor, world } from './keys.ts';

const hangar = { magpie: { fuel: 1, damage: 0 }, 'chinook-arch': { fuel: 1, damage: 0 } };
const WATER = { x: 2079, z: -60 };
const level = world.heightAt(WATER.x, WATER.z);
const app = await serveApp([], 'chinook');
const browser = await launch();
const parts = createPrismFinder(world), decks = createDeckFinder(world);
const findPrisms = (x: number, z: number, r: number) => [...parts(x, z, r), ...decks(x, z, r)];

await runCases({
  medevac: async () => {
    const say = sayer('ch-med');
    const k = await game(browser, app.url, { save: careerWith(1, { money: 0, flying: 'chinook-arch', hangar }) });
    const { page } = k, log = teller('ch-med', page);
    await page.waitForTimeout(800); await shot(page, 'ch-start');
    await page.keyboard.press('KeyC'); await page.waitForTimeout(600); await shot(page, 'ch-cockpit'); await page.keyboard.press('KeyC');
    await waitFor(page, (s) => s.missions.length > 0, 40);
    const m = (await snap(page)).missions[0]!;
    await log('call');
    const spot = landingSpots({ world, findPrisms }, m.target.x, m.target.z).sort((a, b) => Math.hypot(a.x - base.pos.x, a.z - base.pos.z) - Math.hypot(b.x - base.pos.x, b.z - base.pos.z))[0]!;
    // Flat out on the way, to see the camera at its top speed.
    await fly(page, { x: base.pos.x, z: base.pos.z, y: 200 }, 30);
    let top = 0, pictured = false;
    const began = Date.now();
    await fly(page, { x: -1500, z: -600, y: 200, max: 75 }, 45, (s) => {
      top = Math.max(top, Math.hypot(s.heli.vel.x, s.heli.vel.z));
      return top > 72 && Date.now() - began > 4000;
    });
    pictured = top > 70; await shot(page, 'ch-fast');
    say(pictured, `top speed reached ${top.toFixed(1)} m/s`);
    await go(page, spot, world.heightAt(spot.x, spot.z) + 30, 75);
    await shot(page, 'ch-over-patient');
    let h = (await fly(page, { x: spot.x, z: spot.z, y: world.heightAt(spot.x, spot.z) + 1.5, land: true, max: 8 }, 45)).heli;
    say(h.grounded && h.damage === 0, `landed by the patient, damage ${h.damage}`);
    await page.waitForTimeout(600); await shot(page, 'ch-boarding');
    say(await waitFor(page, (s) => s.missions[0]?.stage === 'deliver', 25), `boarded; passengers ${(await snap(page)).heli.passengers}`);
    const pad = (await snap(page)).missions[0]!.target;
    await page.keyboard.down('Space'); await page.waitForTimeout(2000); await page.keyboard.up('Space');
    await go(page, pad, pad.y + 40, 75, 150);
    h = (await fly(page, { x: pad.x, z: pad.z, y: pad.y + 1.5, land: true, max: 8 }, 45)).heli;
    say(h.grounded && h.damage === 0, `landed on the hospital pad, damage ${h.damage}`);
    say(await waitFor(page, (s) => s.missions.some((q) => q.status === 'won'), 20), `won, $${(await snap(page)).money}`);
    await page.waitForTimeout(800); await shot(page, 'ch-pad');
    await page.keyboard.press('KeyC'); await page.waitForTimeout(600); await shot(page, 'ch-pad-cockpit');
    say(!k.problems.length, `console ${k.problems.join(' | ') || 'clean'}`);
    await k.context.close();
  },
  bucket: async () => {
    const say = sayer('ch-bucket');
    const k = await game(browser, app.url, { save: careerWith(1, { reputation: 10, calls: 1, flying: 'chinook-arch', hangar }) });
    const { page } = k, log = teller('ch-bucket', page);
    await waitFor(page, (s) => s.missions.length > 0, 40);
    const m = (await snap(page)).missions[0]!;
    await log(`call ${m.type}`);
    for (let n = 0; n < 4 && (await snap(page)).missions.some((q) => q.id === m.id && q.status === 'active'); n++) {
      await go(page, WATER, level + 25);
      await fly(page, { ...WATER, y: level + 6.2, tol: 0.6, max: 6 }, 25);
      await page.keyboard.down('ShiftLeft'); await page.waitForTimeout(150); await page.keyboard.up('ShiftLeft');
      say(await waitFor(page, (s) => s.heli.water >= 0.999, 12), `filled; damage ${(await snap(page)).heli.damage}`);
      if (n === 0) await shot(page, 'ch-dipping');
      const t = (await snap(page)).missions.find((q) => q.id === m.id)!.target;
      await go(page, t, t.y + 14);
      await fly(page, { x: t.x, z: t.z, y: t.y + 14, max: 6 }, 20);
      await page.keyboard.down('KeyF'); await page.waitForTimeout(900);
      if (n === 0) await shot(page, 'ch-pouring');
      await page.waitForTimeout(2000); await page.keyboard.up('KeyF'); await page.waitForTimeout(2500);
      const s = await snap(page);
      say(true, `drop ${n}: ${s.fires.map((f) => `heat ${f.heat.toFixed(2)}`).join() || 'all out'}`);
    }
    await log('end');
    const s = await snap(page);
    say(s.missions.find((q) => q.id === m.id)?.status === 'won', `fire ${s.missions.find((q) => q.id === m.id)?.status}, $${s.money}`);
    await shot(page, 'ch-won');
    say(!k.problems.length, `console ${k.problems.join(' | ') || 'clean'}`);
    await k.context.close();
  },
  'shift-into-river': async () => {
    // "Go down until the bucket is in the river": hold Shift from 25 m, and see how long there is to let go.
    const say = sayer('dip-trap');
    const k = await game(browser, app.url, { save: careerWith(1, { reputation: 10, calls: 1 }) });
    const { page } = k;
    await waitFor(page, (s) => s.missions.length > 0, 40);
    await go(page, WATER, level + 25);
    await page.keyboard.down('ShiftLeft');
    const began = Date.now();
    let touched = 0, full = 0;
    for (;;) {
      const h = (await snap(page)).heli, t = (Date.now() - began) / 1000;
      if (!touched && h.water > 0) { touched = t; await shot(page, 'trap-bucket-in'); console.log(`[dip-trap] panel: ${await panel(page)}`); }
      if (!full && h.water >= 1) full = t;
      if (h.wrecked || t > 15) break;
      await page.waitForTimeout(50);
    }
    const wrecked = (await snap(page)).heli.wrecked, at = (Date.now() - began) / 1000;
    await page.keyboard.up('ShiftLeft');
    await page.waitForTimeout(500); await shot(page, 'trap-after');
    say(!wrecked, wrecked ? `crashed into the river ${(at - touched).toFixed(1)} s after the bucket touched water (full after ${full ? (full - touched).toFixed(1) : 'never'} s); events ${[...new Set((await events(page)).map((e) => e.t))].join()}` : 'holding Shift is safe');
    await k.context.close();
  },
});
await browser.close();
await app.close();
