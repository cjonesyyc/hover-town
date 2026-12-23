// node tests/e2e/calls.ts [case…]   Plays fire and jam calls in the real app with real key presses, from seeded
// careers. Screenshots go to artifacts/v3-<case>-*.png.
import { careerWith } from '../../src/sim/testCalls.ts';
import { BUCKET_BELOW } from '../../src/contracts/index.ts';
import { base, events, fly, game, go, hold, landAt, launch, NARROW, panel, runCases, sayer, serveApp, shot, snap, teller, waitFor, WIDE, world, type Size } from './keys.ts';

const FIRE_SAVE = careerWith(1, { reputation: 10, calls: 1 });
const WATER = { x: 2079, z: -60 };
const JAM_SAVE = careerWith(1, { reputation: 10, calls: 2 });
const level = world.heightAt(WATER.x, WATER.z);
const DIP = level + BUCKET_BELOW - 0.8;

const plain = await serveApp();
const browser = await launch();
const servers = [plain];

const start = async (tag: string, save: string, url: string, size: Size = WIDE, cockpit = false) => {
  const g = await game(browser, url, { save, size });
  const say = sayer(tag), log = teller(tag, g.page);
  if (cockpit) await g.page.keyboard.press('KeyC');
  await waitFor(g.page, (s) => s.missions.length > 0, 40);
  await g.page.waitForTimeout(1000);
  await log('call');
  const m = (await snap(g.page)).missions[0]!;
  return { ...g, say, log, m, snapshot: () => snap(g.page) };
};
type Run = Awaited<ReturnType<typeof start>>;
/** Down into the river and up again with a full bucket. */
const fill = async (k: Run, tag?: string) => {
  await go(k.page, WATER, level + 25);
  if (tag) await shot(k.page, `${tag}-over-river-25m`);
  await fly(k.page, { ...WATER, y: DIP, tol: 0.6, max: 6 }, 25);
  if (tag) { await k.page.waitForTimeout(500); await shot(k.page, `${tag}-dipping`); await k.log('dipping'); }
  await k.page.keyboard.down('ShiftLeft'); await k.page.waitForTimeout(150); await k.page.keyboard.up('ShiftLeft');
  const full = await waitFor(k.page, (s) => s.heli.water >= 0.999, 12);
  const h = (await k.snapshot()).heli;
  k.say(full && h.damage === 0, `bucket ${(h.water * 100).toFixed(0)}% after dipping, skids ${(h.pos.y - 1.5 - level).toFixed(1)} m over the water, damage ${h.damage}`);
};
const pour = async (k: Run, tag?: string) => {
  await k.page.keyboard.down('KeyF');
  await k.page.waitForTimeout(900);
  if (tag) { await shot(k.page, `${tag}-pouring`); await k.log(`pouring ${tag}`); }
  await k.page.waitForTimeout(2200);
  await k.page.keyboard.up('KeyF');
  await k.page.waitForTimeout(2500);
};
const fires = async (k: Run) => (await k.snapshot()).fires.map((f) => `heat ${f.heat.toFixed(2)} r ${f.radius.toFixed(1)}`).join(', ') || 'none';

await runCases({
  fire: async () => {
    const k = await start('fire', FIRE_SAVE, plain.url);
    const { page, say, m } = k, t = m.target;
    say(m.type === 'fire', `${m.type} in ${m.place}, ${m.timeLimit} s, $${m.reward}; ${await fires(k)}`);
    await shot(page, 'fire-call');
    // Halfway there with an empty bucket, to see the card, arrow and radar.
    await go(page, { x: 1500, z: -40 }, 80);
    await k.log('halfway, empty'); await shot(page, 'fire-halfway-empty');
    await page.keyboard.press('Tab'); await page.waitForTimeout(500); await shot(page, 'fire-map'); await page.keyboard.press('Tab');
    // Hovering over the bank beside the river: can one tell it is not over water?
    await go(page, { x: WATER.x, z: WATER.z + 60 }, level + 25);
    await k.log('beside river'); await shot(page, 'fire-beside-river');
    await fill(k, 'fire');
    await page.keyboard.press('KeyC'); await page.waitForTimeout(600); await shot(page, 'fire-dipping-cockpit'); await page.keyboard.press('KeyC');
    await k.log('full'); await shot(page, 'fire-full');
    // Too high.
    await go(page, t, t.y + 75);
    await shot(page, 'fire-high-before');
    await pour(k, 'fire-high');
    await k.log('after high drop');
    say(true, `after a drop from 75 m: ${await fires(k)}`);
    // A miss, 25 m to the side.
    await fill(k);
    await go(page, { x: t.x - 24, z: t.z + 6 }, t.y + 14);
    await shot(page, 'fire-miss-24m');
    await page.keyboard.press('KeyV').catch(() => {});
    await page.keyboard.down('KeyV'); await page.waitForTimeout(900); await shot(page, 'fire-miss-24m-lookdown'); await page.keyboard.up('KeyV');
    await page.waitForTimeout(700);
    await pour(k, 'fire-miss');
    await k.log('after miss');
    say(true, `after a drop 25 m off: ${await fires(k)}`);
    for (let n = 0; n < 6 && (await k.snapshot()).missions.some((q) => q.id === m.id && q.status === 'active'); n++) {
      await fill(k);
      // The call's target moves to the neighbour when the fire jumps and the first one goes out.
      const t = (await k.snapshot()).missions.find((q) => q.id === m.id)?.target ?? m.target;
      await go(page, { x: t.x - 10, z: t.z }, t.y + 14);
      if (n === 0) await shot(page, 'fire-10m-short');
      await fly(page, { x: t.x, z: t.z, y: t.y + 14, max: 6 }, 30);
      if (n === 0) {
        await shot(page, 'fire-over');
        await page.keyboard.down('KeyV'); await page.waitForTimeout(900); await shot(page, 'fire-over-lookdown'); await page.keyboard.up('KeyV');
        await page.keyboard.press('KeyC'); await page.waitForTimeout(600); await shot(page, 'fire-over-cockpit'); await page.keyboard.press('KeyC');
        await page.waitForTimeout(500);
      }
      await pour(k, `fire-drop${n}`);
      await k.log(`after drop ${n}`);
      say(true, `drop ${n}: ${await fires(k)}`);
    }
    await page.waitForTimeout(800);
    const s = await k.snapshot();
    say(s.missions.find((q) => q.id === m.id)?.status === 'won' && s.money > 0, `fire ${s.missions.find((q) => q.id === m.id)?.status}, money $${s.money}, reputation ${s.reputation}, damage ${s.heli.damage}`);
    await shot(page, 'fire-won');
    await page.waitForTimeout(6500);
    await shot(page, 'fire-after');
    say(!k.problems.length, `console ${k.problems.join(' | ') || 'clean'}`);
    await k.context.close();
  },
  'fire-800': async () => {
    // The whole fire from the cockpit at 800x600.
    const k = await start('fire-800', FIRE_SAVE, plain.url, NARROW, true);
    const { page, say, m } = k, down = async (name: string) => { await page.keyboard.down('KeyV'); await page.waitForTimeout(900); await shot(page, name); await page.keyboard.up('KeyV'); await page.waitForTimeout(500); };
    await shot(page, 'f800-call');
    for (let n = 0; n < 6 && (await k.snapshot()).missions.some((q) => q.id === m.id && q.status === 'active'); n++) {
      await go(page, WATER, level + 25);
      if (!n) { await shot(page, 'f800-over-river'); await down('f800-over-river-down'); }
      await fly(page, { ...WATER, y: DIP, tol: 0.6, max: 6 }, 25);
      await page.keyboard.down('ShiftLeft'); await page.waitForTimeout(150); await page.keyboard.up('ShiftLeft');
      if (!n) { await page.waitForTimeout(300); await shot(page, 'f800-dipping'); }
      await waitFor(page, (s) => s.heli.water >= 0.999, 12);
      const t = (await k.snapshot()).missions.find((q) => q.id === m.id)?.target ?? m.target;
      await go(page, t, t.y + 14);
      await fly(page, { x: t.x, z: t.z, y: t.y + 14, max: 6 }, 20);
      if (!n) { await shot(page, 'f800-over-fire'); await down('f800-over-fire-down'); }
      await pour(k, !n ? 'f800' : undefined);
      say(true, `drop ${n}: ${await fires(k)}`);
    }
    await shot(page, 'f800-won');
    say((await k.snapshot()).missions.find((q) => q.id === m.id)?.status === 'won', `fire from the cockpit, $${(await k.snapshot()).money}`);
    say(!k.problems.length, `console ${k.problems.join(' | ') || 'clean'}`);
    await k.context.close();
  },
  weak: async () => {
    const k = await start('weak', FIRE_SAVE, plain.url);
    const { page, say, m } = k, t = m.target;
    for (let n = 0; n < 1; n++) {
      await fill(k);
      await go(page, t, t.y + 14);
      await pour(k);
      await k.log(`after drop ${n}`);
      say(true, `drop ${n}: ${await fires(k)}`);
    }
    // Look back at it from a distance, nose towards the fire.
    const face = async () => {
      for (let i = 0; i < 200; i++) {
        const h = (await k.snapshot()).heli, off = Math.atan2(Math.sin(Math.atan2(t.x - h.pos.x, -(t.z - h.pos.z)) - h.heading), Math.cos(Math.atan2(t.x - h.pos.x, -(t.z - h.pos.z)) - h.heading));
        if (Math.abs(off) < 0.06) break;
        await hold(page, off > 0 ? 'KeyD' : 'KeyA', Math.min(400, Math.abs(off) * 500));
      }
      await page.waitForTimeout(1500);
    };
    for (const [far, up] of [[270, 40], [800, 110]] as const) {
      await go(page, { x: t.x - far * 0.93, z: t.z + far * 0.37 }, t.y + up);
      await face();
      await shot(page, `fire-weak-${far}m`);
      await page.keyboard.press('KeyC'); await page.waitForTimeout(600); await shot(page, `fire-weak-${far}m-cockpit`); await page.keyboard.press('KeyC');
    }
    say(true, `from 800 m: ${await fires(k)}`);
    await k.context.close();
  },
  'fire-lost': async () => {
    const quick = await serveApp([['/src/sim/tuning.ts', 'longest: 600', 'longest: 55']], 'lost');
    servers.push(quick);
    const k = await start('fire-lost', FIRE_SAVE, quick.url, NARROW, true);
    const { page, say, m } = k;
    await shot(page, 'lost-call-800');
    await page.keyboard.press('KeyC');
    await page.waitForTimeout(500);
    await shot(page, 'lost-call-800-chase');
    await waitFor(page, (s) => (s.missions[0]?.timeLeft ?? 0) < 44, 60);
    await k.log('hurry'); await shot(page, 'lost-hurry-800');
    say(await waitFor(page, (s) => s.missions[0]?.status === 'lost', 90), `fire burnt down, limit ${m.timeLimit}`);
    await page.waitForTimeout(700);
    await k.log('lost'); await shot(page, 'lost-800');
    say(true, `right after the loss fires: ${await fires(k)}`);
    await page.waitForTimeout(22_000);
    say((await k.snapshot()).fires.length === 0, `20 s later fires: ${await fires(k)}; money $${(await k.snapshot()).money} reputation ${(await k.snapshot()).reputation}`);
    say(!k.problems.length, `console ${k.problems.join(' | ') || 'clean'}`);
    await k.context.close();
  },
  spread: async () => {
    const hot = await serveApp([['/src/sim/tuning.ts', 'jumpAfter: 60', 'jumpAfter: 3'], ['/src/sim/tuning.ts', 'jumpHeat: 0.9', 'jumpHeat: 0.5']], 'spread');
    servers.push(hot);
    const k = await start('spread', FIRE_SAVE, hot.url);
    const { page, say, m } = k;
    say(await waitFor(page, (s) => s.fires.length === 2, 30), `two fires: ${await fires(k)}`);
    await page.waitForTimeout(700);
    await k.log('spread'); await shot(page, 'spread-base');
    let t = (await k.snapshot()).missions[0]!.target;
    await go(page, { x: t.x - 120, z: t.z + 60 }, t.y + 45);
    await shot(page, 'spread-two-fires');
    for (let n = 0; n < 8 && (await k.snapshot()).missions.some((q) => q.id === m.id && q.status === 'active'); n++) {
      await fill(k);
      t = (await k.snapshot()).missions.find((q) => q.id === m.id)!.target;
      await go(page, t, t.y + 14);
      await pour(k, n < 2 ? `spread-drop${n}` : undefined);
      await k.log(`after drop ${n}`);
      say(true, `drop ${n}: ${await fires(k)}; card ${(await panel(page)).split('. ').slice(5).join('. ')}`);
    }
    const s = await k.snapshot();
    say(s.missions.find((q) => q.id === m.id)?.status === 'won', `spread fire ${s.missions.find((q) => q.id === m.id)?.status}, $${s.money}`);
    say(!k.problems.length, `console ${k.problems.join(' | ') || 'clean'}`);
    await k.context.close();
  },
  jam: async () => {
    const k = await start('jam', JAM_SAVE, plain.url);
    const { page, say, m } = k, t = m.target;
    say(m.type === 'jam', `${m.type} in ${m.place}, ${m.timeLimit} s, $${m.reward}`);
    await shot(page, 'jam-call');
    await go(page, t, t.y + 75);
    await k.log('over, high');
    await page.keyboard.down('KeyM'); await page.waitForTimeout(2500); await shot(page, 'jam-too-high'); await page.keyboard.up('KeyM');
    await k.log('shouting from 75 m');
    say((await k.snapshot()).missions[0]!.progress === 0, `progress from too high: ${(await k.snapshot()).missions[0]!.progress}`);
    await fly(page, { x: t.x, z: t.z, y: t.y + 18, max: 8 }, 40);
    await page.waitForTimeout(500);
    await shot(page, 'jam-low');
    await k.log('low');
    await hold(page, 'KeyM', 4000);
    await shot(page, 'jam-half');
    const half = (await k.snapshot()).missions[0]!.progress;
    await k.log('shouted 4 s');
    // Leave halfway.
    // Out of earshot but not so far that the clock runs out on the way back.
    await fly(page, { x: t.x, z: t.z, y: t.y + 90 }, 25);
    await page.waitForTimeout(3000);
    await k.log('left'); await shot(page, 'jam-left');
    const left = (await k.snapshot()).missions[0]!;
    say(left.status === 'active' && Math.abs(left.progress - half) < 0.01, `progress ${half.toFixed(2)} before leaving, ${left.progress.toFixed(2)} and ${left.status} after; reward now $${left.reward}`);
    await fly(page, { x: t.x, z: t.z, y: t.y + 18, max: 8 }, 30);
    await page.keyboard.down('KeyM');
    const won = await waitFor(page, (s) => s.missions[0]?.status === 'won', 30);
    await page.keyboard.up('KeyM');
    await page.waitForTimeout(500);
    await k.log('done'); await shot(page, 'jam-won');
    say(won && (await k.snapshot()).money > 0, `jam ${won ? 'won' : 'not won'}, $${(await k.snapshot()).money}`);
    await page.waitForTimeout(3000);
    await shot(page, 'jam-clearing');
    say(!k.problems.length, `console ${k.problems.join(' | ') || 'clean'}`);
    await k.context.close();
  },
  'jam-cockpit': async () => {
    const k = await start('jam-cockpit', JAM_SAVE, plain.url, NARROW, true);
    const { page, say, m } = k, t = m.target;
    await shot(page, 'jamc-call');
    await go(page, t, t.y + 18);
    await page.waitForTimeout(500);
    await shot(page, 'jamc-low');
    await page.keyboard.down('KeyV'); await page.waitForTimeout(900); await shot(page, 'jamc-lookdown'); await page.keyboard.up('KeyV');
    await page.keyboard.down('KeyM'); await page.waitForTimeout(3000); await shot(page, 'jamc-shouting');
    const won = await waitFor(page, (s) => s.missions[0]?.status === 'won', 30);
    await page.keyboard.up('KeyM');
    await page.waitForTimeout(500);
    await shot(page, 'jamc-won');
    await k.log('done');
    say(won, `jam in cockpit ${won ? 'won' : 'not won'}, $${(await k.snapshot()).money}; events ${(await events(page)).filter((e) => e.t === 'bump' || e.t === 'crash').length} bumps`);
    say(!k.problems.length, `console ${k.problems.join(' | ') || 'clean'}`);
    await k.context.close();
  },
});
void base; void landAt;
await browser.close();
for (const s of servers) await s.close();
