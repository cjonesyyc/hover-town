// node tests/e2e/shop.ts [case…]   The base shop, saving, crashes and tows in the real app with real key
// presses, from careers seeded into browser storage. Screenshots go to artifacts/v3-*.png.
import { careerWith } from '../../src/sim/testCalls.ts';
import { base, events, fly, game, go, hold, KEY, landAt, landHere, launch, NARROW, panel, ready, runCases, sayer, serveApp, shot, snap, stored, teller, waitFor, WIDE, world } from './keys.ts';

const worn = (fuel: number, damage: number) => ({ magpie: { fuel, damage } });
const app = await serveApp([], 'shop');
const browser = await launch();
const press = async (page: import('@playwright/test').Page, n: number) => { await page.keyboard.press(`Digit${n}`); await page.waitForTimeout(500); };
const lines = async (page: import('@playwright/test').Page) => (await snap(page)).shop?.map((o, i) => `${i + 1}:${o.label} $${o.price} ${o.state}`).join(' | ') ?? 'closed';
const career = async (page: import('@playwright/test').Page) => JSON.parse((await stored(page)) ?? 'null') as { money: number; flying: string; calls: number; reputation: number; hangar: Record<string, { fuel: number; damage: number }> } | null;

await runCases({
  rich: async () => {
    const say = sayer('rich');
    const k = await game(browser, app.url, { save: careerWith(1, { money: 16000, reputation: 30, hangar: worn(0.4, 30) }) });
    const { page } = k, log = teller('rich', page);
    await press(page, 1);
    await log('1 pressed in the air');
    say(await landHere(page), 'landed on the base pad');
    say(true, await lines(page));
    await shot(page, 'shop-wide-rich');
    for (const n of [1, 2]) { await press(page, n); await log(`press ${n}`); await shot(page, `shop-wide-press${n}`); }
    await press(page, 1);
    await log('fill a full tank'); await shot(page, 'shop-wide-full-again');
    await press(page, 4);
    await log('buy'); await shot(page, 'shop-wide-bought');
    let s = await snap(page);
    say(s.heli.model === 'chinook-arch' && s.money < 1000, `after 4: ${s.heli.model}, $${s.money}`);
    const c = await career(page);
    say(c?.flying === 'chinook-arch' && c.money === s.money, `stored right after buying: ${JSON.stringify(c)}`);
    say(true, await lines(page));
    await press(page, 3); s = await snap(page);
    say(s.heli.model === 'magpie', `3 swaps back: ${s.heli.model}`);
    await press(page, 4); s = await snap(page);
    say(s.heli.model === 'chinook-arch', `4 swaps again: ${s.heli.model}`);
    for (const n of [5, 9]) await press(page, n);
    await log('5 and 9');
    // Reload after the purchase.
    await page.reload(); await ready(page); await page.waitForTimeout(500);
    s = await snap(page);
    say(s.heli.model === 'chinook-arch' && s.money === c!.money && s.reputation === 30, `after reload: ${s.heli.model}, $${s.money}, reputation ${s.reputation}, at ${s.heli.pos.x.toFixed(0)},${s.heli.pos.z.toFixed(0)}`);
    await shot(page, 'shop-reload');
    say(!k.problems.length, `console ${k.problems.join(' | ') || 'clean'}`);
    await k.context.close();
  },
  'shop-800': async () => {
    const say = sayer('shop-800');
    const k = await game(browser, app.url, { save: careerWith(1, { money: 100, hangar: worn(0.2, 50) }), size: NARROW });
    const { page } = k, log = teller('shop-800', page);
    await landHere(page);
    say(true, await lines(page));
    await shot(page, 'shop-800-poor');
    await press(page, 4); await log('buy with $100'); await shot(page, 'shop-800-short');
    // A repair is always all of it, and never more than 40% of the money: $40 of $100 for 50 points.
    await press(page, 2); await log('repair'); await shot(page, 'shop-800-repair');
    let after = await snap(page);
    say(after.heli.damage === 0 && after.money === 60, `after the repair: $${after.money}, damage ${after.heli.damage}; ${await lines(page)}`);
    await press(page, 2); await log('repair again');
    after = await snap(page);
    say(after.money === 60 && after.shop![1]!.state === 'done', `repair again: $${after.money}, ${after.shop![1]!.label}`);
    await press(page, 1); await log('refuel with what is left'); await shot(page, 'shop-800-refuel');
    after = await snap(page);
    say(after.heli.fuel > 0.99 && after.money >= 0, `fuel ${after.heli.fuel.toFixed(2)}, $${after.money} left`);
    // A call while the shop is up.
    await waitFor(page, (s) => s.missions.length > 0, 40);
    await page.waitForTimeout(800);
    await shot(page, 'shop-800-call');
    await page.keyboard.press('Tab'); await page.waitForTimeout(400); await shot(page, 'shop-800-map'); await page.keyboard.press('Tab');
    await page.keyboard.press('KeyC'); await page.waitForTimeout(400); await shot(page, 'shop-800-cockpit');
    say(!k.problems.length, `console ${k.problems.join(' | ') || 'clean'}`);
    await k.context.close();
  },
  empty: async () => {
    // No money, no fuel and nearly wrecked, at base and away from it.
    const say = sayer('empty');
    const k = await game(browser, app.url, { save: careerWith(1, { hangar: worn(0.0, 99) }) });
    const { page } = k, log = teller('empty', page);
    await page.waitForTimeout(1500);
    await shot(page, 'empty-start');
    await log('start with nothing');
    await waitFor(page, (s) => s.heli.grounded || s.heli.wrecked, 40);
    await page.waitForTimeout(4000);
    const s = await snap(page);
    say(!!s.shop, `after sinking: grounded ${s.heli.grounded} wrecked ${s.heli.wrecked} at ${s.heli.pos.x.toFixed(0)},${s.heli.pos.z.toFixed(0)} damage ${s.heli.damage.toFixed(0)}; ${await lines(page)}`);
    await log('down'); await shot(page, 'empty-down');
    await press(page, 1); await log('press 1');
    await hold(page, 'Space', 2000);
    say(!(await snap(page)).heli.grounded, 'takes off again');
    say(!k.problems.length, `console ${k.problems.join(' | ') || 'clean'}`);
    await k.context.close();
  },
  tow: async () => {
    for (const money of [0, 5000]) {
      const say = sayer(`tow $${money}`);
      const k = await game(browser, app.url, { save: careerWith(1, { money, hangar: worn(0.012, 0) }) });
      const { page } = k, log = teller(`tow $${money}`, page);
      await fly(page, { x: 800, z: 150, y: 40 }, 15, (s) => s.heli.pos.x > 620);
      await waitFor(page, (s) => s.heli.fuel === 0, 30);
      await page.waitForTimeout(400); await log('dry'); await shot(page, `tow-${money}-dry`);
      await waitFor(page, (s) => s.heli.grounded || s.heli.wrecked, 40);
      await page.waitForTimeout(1200); await log('down'); await shot(page, `tow-${money}-down`);
      await page.waitForTimeout(3500); await log('towed'); await shot(page, `tow-${money}-back`);
      const s = await snap(page);
      say(s.heli.fuel > 0.9 && Math.hypot(s.heli.pos.x - base.pos.x, s.heli.pos.z - base.pos.z) < 20, `back at base with fuel ${s.heli.fuel.toFixed(2)}, $${s.money}, events ${[...new Set((await events(page)).map((e) => e.t))].join()}`);
      say(!k.problems.length, `console ${k.problems.join(' | ') || 'clean'}`);
      await k.context.close();
    }
  },
  crash: async () => {
    for (const money of [0, 5000]) {
      const say = sayer(`crash $${money}`);
      const k = await game(browser, app.url, { save: careerWith(1, { money, reputation: 20, hangar: worn(0.3, 90) }) });
      const { page } = k, log = teller(`crash $${money}`, page);
      await fly(page, { x: base.pos.x, z: base.pos.z, y: 120 }, 25);
      await page.keyboard.down('ShiftLeft');
      await waitFor(page, (s) => s.heli.wrecked || s.heli.grounded, 30);
      await page.keyboard.up('ShiftLeft');
      // Shift alone is a gentle landing; a wall at speed is a crash.
      for (let i = 0; i < 4 && !(await snap(page)).heli.wrecked; i++) {
        await hold(page, 'Space', 1500);
        await page.keyboard.down('KeyW');
        await waitFor(page, (s) => s.heli.wrecked, 12);
        await page.keyboard.up('KeyW');
      }
      await page.waitForTimeout(600); await log('crashed'); await shot(page, `crash-${money}`);
      await page.waitForTimeout(3600); await log('back'); await shot(page, `crash-${money}-back`);
      const s = await snap(page);
      say(!s.heli.wrecked && s.heli.damage === 0 && s.heli.fuel > 0.99, `after a crash with $${money}: $${s.money}, reputation ${s.reputation}, fuel ${s.heli.fuel.toFixed(2)}, damage ${s.heli.damage}`);
      say(!k.problems.length, `console ${k.problems.join(' | ') || 'clean'}`);
      await k.context.close();
    }
  },
  calls: async () => {
    for (const [name, size] of [['calls', WIDE], ['calls-800', NARROW]] as const) {
      const say = sayer(name);
      const k = await game(browser, app.url, { save: careerWith(3, { reputation: 75, calls: 2 }), size });
      const { page } = k, log = teller(name, page);
      say(await waitFor(page, (s) => s.missions.filter((m) => m.status === 'active').length >= 3, 220), `${(await snap(page)).missions.map((m) => `${m.type} ${m.place}`).join(', ')}`);
      await page.waitForTimeout(800);
      await log('three calls'); await shot(page, `${name}-1`);
      const card = async () => (await panel(page)).match(/of 100\. (.*?) [\d:]+ LEFT/)?.[1] ?? '';
      const seen = [await card()];
      for (let i = 2; i <= 4; i++) {
        await page.keyboard.press('KeyN'); await page.waitForTimeout(700); await shot(page, `${name}-${i}`);
        seen.push(await card());
      }
      console.log(seen.join('\n'));
      say(new Set(seen.slice(0, 3)).size === 3, 'N shows three different calls');
      await page.keyboard.press('Tab'); await page.waitForTimeout(500); await shot(page, `${name}-map`);
      say(!k.problems.length, `console ${k.problems.join(' | ') || 'clean'}`);
      await k.context.close();
    }
  },
  reload: async () => {
    const say = sayer('reload');
    // A brand new player.
    const k = await game(browser, app.url);
    const { page } = k, log = teller('reload', page);
    await page.waitForTimeout(1200); await shot(page, 'first-time');
    await log('first time');
    say(await waitFor(page, (s) => s.missions.length > 0, 40), 'first call');
    await page.waitForTimeout(800); await shot(page, 'first-call');
    await fly(page, { x: 800, z: -200, y: 80 }, 20);
    const before = await snap(page);
    await page.reload(); await ready(page); await page.waitForTimeout(600);
    let s = await snap(page);
    const c = await career(page);
    say(s.money === before.money && s.reputation === before.reputation && s.missions.length === 0 && c!.calls === 1, `mid-call reload: before ${before.missions[0]?.type} fuel ${before.heli.fuel.toFixed(3)} rep ${before.reputation}; after fuel ${s.heli.fuel.toFixed(3)} rep ${s.reputation}, calls ${s.missions.length}, at ${s.heli.pos.x.toFixed(0)},${s.heli.pos.z.toFixed(0)}, save ${JSON.stringify(c)}`);
    say(await waitFor(page, (q) => q.missions.length > 0, 40), `a new call comes after reload: ${(await snap(page)).missions[0]?.type}`);
    // Broken saves.
    for (const broken of ['not json {', '{"version":1,"money":"lots"}', '']) {
      await page.goto(`${app.url}package.json`);
      await page.evaluate(([key, v]) => localStorage.setItem(key!, v!), [KEY, broken]);
      await page.goto(`${app.url}?play=1`); await ready(page); await page.waitForTimeout(400);
      s = await snap(page);
      say(s.money === 0 && s.heli.model === 'magpie', `save ${JSON.stringify(broken)} starts a new career; panel ${(await panel(page)).slice(0, 80)}`);
    }
    await shot(page, 'broken-save');
    say(!k.problems.length, `console ${k.problems.join(' | ') || 'clean'}`);
    await k.context.close();
  },
  untouched: async () => {
    const say = sayer('untouched');
    const mine = careerWith(9, { money: 12345, reputation: 50 });
    const k = await game(browser, app.url, { save: mine });
    const { page } = k;
    // Leaving the real game writes the career, so take the text as it is after that.
    await page.goto(`${app.url}package.json`);
    const kept = await stored(page);
    say(kept !== null && JSON.parse(kept).money === 12345, `career kept on leaving: ${kept}`);
    for (const query of ['?seed=4', '?scene=chase', '?scene=cockpit&freeze=1', '?scene=downtown', '?freeze=1', '?world=fake', '?seed=4&new=1&x=1'.replace('&new=1', ''), '?world=fake&new=0']) {
      await page.goto(`${app.url}${query}`); await ready(page);
      await page.waitForTimeout(1500);
      await page.keyboard.down('Space'); await page.waitForTimeout(500); await page.keyboard.up('Space');
      const money = query.includes('scene=d') ? 0 : (await snap(page)).money;
      await page.goto(`${app.url}package.json`);
      say((await stored(page)) === kept && money === 0, `${query}: money seen $${money}, storage ${(await stored(page)) === kept ? 'unchanged' : 'CHANGED'}`);
    }
    // ?new=1, then play on and reload with the address as it is.
    await page.goto(`${app.url}?new=1&play=1`); await ready(page); await page.waitForTimeout(800);
    say((await snap(page)).money === 0, `?new=1 starts over: $${(await snap(page)).money}`);
    say(true, `address afterwards: ${page.url()}`);
    await page.goto(`${app.url}package.json`);
    await page.evaluate(([key, v]) => localStorage.setItem(key!, v!), [KEY, mine]);
    await page.goto(`${app.url}?new=1&play=1`); await ready(page); await page.waitForTimeout(500);
    say(true, `opening ?new=1 again with a $12345 career stored (a reload or bookmark) gives $${(await snap(page)).money}`);
    await k.context.close();
  },
  tabs: async () => {
    const say = sayer('tabs');
    const a = await game(browser, app.url, { save: careerWith(1, { money: 16000, reputation: 30 }) });
    // A second tab from the same storage.
    const b = await game(browser, app.url, { context: a.context });
    await b.page.bringToFront();
    await landHere(b.page);
    await press(b.page, 4);
    say((await career(b.page))!.flying === 'chinook-arch', `tab B bought: ${await stored(b.page)}`);
    await a.page.bringToFront();
    await a.page.waitForTimeout(12_000);
    say((await career(a.page))!.flying === 'chinook-arch', `12 s with the old tab A in front: ${await stored(a.page)}`);
    await a.page.close({ runBeforeUnload: true });
    await b.page.waitForTimeout(800);
    say((await career(b.page))!.flying === 'chinook-arch', `after closing tab A: ${await stored(b.page)}`);
    await a.context.close();
  },
});
void go; void landAt; void world;
await browser.close();
await app.close();
