// node tests/e2e/rescue.ts [case…]   River rescue in the real app with real key presses.
// Pictures go to artifacts/v5-<case>-*.png. Runs three cases at a time.
import { careerWith } from '../../src/sim/testCalls.ts';
import { Surface } from '../../src/contracts/index.ts';
import { base, launch, runCases, world, type Size } from './keys.ts';
import { app, chaseTo, open, raftTracker, state, travel, until, type Ctl, type State } from './newkit.ts';

const WIDE = { width: 1512, height: 860 }, SMALL = { width: 800, height: 600 };
const saveFor = (seed: number, more: Parameters<typeof careerWith>[1] = {}) => careerWith(seed, { met: ['pursuit'], calls: 5, reputation: 10, ...more });
const plain = await app([], 'resc');
const quick = await app([['/src/sim/tuning.ts', 'overhead: 95,', 'overhead: 25,']], 'resc-quick');
const browser = await launch();

const start = async (name: string, seed: number, size: Size = WIDE, url = plain.url, more: Parameters<typeof careerWith>[1] = {}) => {
  const k = await open(browser, url, name, { save: saveFor(seed, more), size });
  await until(k.page, (s) => s.missions.length > 0, 40);
  await k.page.waitForTimeout(1200);
  await k.radio('call'); await k.shot('1-call');
  const s = await state(k.page);
  k.say(s.missions[0]?.type === 'rescue', `call ${s.missions[0]?.type} at ${s.missions[0]?.place}, ${s.rafts.length} raft, ${s.people.length / 4} people, ${s.missions[0]?.timeLimit.toFixed(0)} s, $${s.missions[0]?.reward}`);
  return k;
};
const off = (s: State) => Math.hypot(s.rafts[0]!.pos.x - s.heli.pos.x, s.rafts[0]!.pos.z - s.heli.pos.z);
/** To within 25 m of the raft, high enough to be harmless. */
const toRaft = async (k: Ctl, height = 25) => {
  const t = raftTracker();
  await travel(k, (s) => { const r = t(s); return r && { ...r, y: r.y + height }; }, 120);
  return chaseTo(k, (s) => { const r = t(s); return r && { ...r, y: r.y + height, max: 12 }; }, (s) => off(s) < 8 && s.heli.pos.y < s.rafts[0]!.pos.y + height + 4, 60);
};
/** Over the raft with Shift held until `done`. */
const hover = async (k: Ctl, done: (s: State) => boolean, seconds = 60, shots?: (s: State) => Promise<void>) => {
  const t = raftTracker(), end = Date.now() + seconds * 1000;
  let s = await state(k.page);
  while (Date.now() < end) {
    s = await state(k.page);
    if (s.heli.wrecked || done(s)) break;
    const r = t(s);
    if (!r) break;
    await shots?.(s);
    await k.keys.steer(s, { ...r, y: r.y, max: 8 }, -1);
    await k.page.waitForTimeout(30);
  }
  await k.keys.release();
  return state(k.page);
};
const toBank = async (k: Ctl) => {
  const m = (await state(k.page)).missions[0]!, t = m.target, g = world.heightAt(t.x, t.z);
  await travel(k, () => ({ x: t.x, z: t.z, y: g + 35 }), 60);
  await chaseTo(k, () => ({ x: t.x, z: t.z, y: g + 30, max: 10 }), (s) => Math.hypot(t.x - s.heli.pos.x, t.z - s.heli.pos.z) < 3 && Math.hypot(s.heli.vel.x, s.heli.vel.z) < 1.5, 40);
  await k.shot('6-over-bank');
  await chaseTo(k, () => ({ x: t.x, z: t.z, y: g + 1.5, max: 4 }), (s) => s.heli.grounded, 40, () => -1);
};

/** A full rescue. Cockpit as well when asked; V pressed for one picture. */
const win = async (k: Ctl, cockpit: boolean) => {
  if (cockpit) await k.page.keyboard.press('KeyC');
  let s = await toRaft(k);
  await k.radio('arrived'); await k.shot('2-arrived');
  k.say(s.heli.ladder, `ladder out ${off(s).toFixed(1)} m beside, ${(s.heli.pos.y - s.rafts[0]!.pos.y).toFixed(1)} m above`);
  for (let trip = 0; trip < 3 && (await state(k.page)).missions[0]?.status === 'active'; trip++) {
    const began = (await state(k.page)).tick;
    let n = 0;
    s = await hover(k, (q) => q.missions[0]?.stage === 'board' || q.missions[0]?.stage === 'deliver', 60, async () => { if (n++ === 40) await k.shot(`3-lowering-${trip}`); });
    k.say(s.missions[0]!.stage === 'board' || s.missions[0]!.stage === 'deliver', `climb began after ${((s.tick - began) / 60).toFixed(1)} s over it, at ${(s.heli.pos.y - (s.rafts[0]?.pos.y ?? 0)).toFixed(1)} m above, ${s.rafts[0] ? off(s).toFixed(1) : '?'} m beside`);
    n = 0;
    await hover(k, (q) => q.missions[0]?.stage === 'deliver' || q.missions[0]?.status !== 'active', 60, async () => {
      if (n === 10) { await k.radio('climbing'); await k.shot(`4-climbing-${trip}`); }
      if (n === 16) { await k.page.keyboard.down('KeyV'); await k.page.waitForTimeout(600); await k.shot(`4v-climbing-${trip}`); await k.page.keyboard.up('KeyV'); }
      if (n === 17) { await k.page.keyboard.press('KeyC'); await k.page.waitForTimeout(400); await k.shot(`4c-climbing-${trip}`); await k.page.keyboard.press('KeyC'); }
      n++;
    });
    await k.radio('aboard'); await k.shot(`5-aboard-${trip}`);
    s = await state(k.page);
    if (s.missions[0]?.stage !== 'deliver') break;
    await toBank(k);
    await k.page.waitForTimeout(500);
    await k.radio('on the bank'); await k.shot(`7-landed-${trip}`);
    await until(k.page, (q) => q.missions[0]?.status !== 'active' || q.missions[0]?.stage === 'reach', 20);
    s = await state(k.page);
    if (s.missions[0]?.stage === 'reach' && s.missions[0].status === 'active') { k.note('another trip'); await toRaft(k); }
  }
  await k.page.waitForTimeout(700);
  await k.radio('end'); await k.shot('8-end');
  s = await state(k.page);
  k.say(s.missions[0]?.status === 'won' && s.money > 0, `result ${s.missions[0]?.status}, money $${s.money}, damage ${s.heli.damage.toFixed(0)}`);
  await k.page.waitForTimeout(2500);
  await k.shot('9-after');
};

await runCases({
  'win-wide': async () => { const k = await start('win-wide', 8); await win(k, false); await k.close(); },
  'win-small': async () => { const k = await start('win-small', 6, SMALL); await win(k, false); await k.close(); },
  'win-cockpit': async () => { const k = await start('win-cockpit', 2); await win(k, true); await k.close(); },
  arch: async () => { const k = await start('arch', 6, WIDE, plain.url, { flying: 'chinook-arch', hangar: { magpie: { fuel: 1, damage: 0 }, 'chinook-arch': { fuel: 1, damage: 0 } } }); await win(k, false); await k.close(); },

  // A first-timer: gets roughly there, then only holds Shift and touches nothing else.
  hands: async () => {
    const k = await start('hands', 8);
    for (const [dx, dz, up] of (process.env.HANDS === "far" ? [[0, 15, 25], [9, 0, 20], [18, 0, 30], [6, 6, 20]] : [[0, 0, 20], [9, 0, 20], [0, 15, 25], [18, 0, 30]]) as [number, number, number][]) {
      const t = raftTracker();
      await travel(k, (s) => { const r = t(s); return r && { ...r, y: r.y + 35 }; }, 120);
      await chaseTo(k, (s) => { const r = t(s); return r && { ...r, x: r.x + dx, z: r.z + dz, y: r.y + up, max: 10 }; }, (s) => Math.hypot(s.rafts[0]!.pos.x + dx - s.heli.pos.x, s.rafts[0]!.pos.z + dz - s.heli.pos.z) < 3, 60);
      await k.shot(`from-${dx}-${dz}`);
      const began = (await state(k.page)).tick;
      await k.page.keyboard.down('ShiftLeft');
      const got = await until(k.page, (s) => s.missions[0]?.stage !== 'reach', 25);
      const s = await state(k.page);
      await k.page.keyboard.up('ShiftLeft');
      k.note(`start ${dx},${dz} m off at ${up} m: ${got ? `climb began after ${((s.tick - began) / 60).toFixed(1)} s` : `nothing in 25 s; now ${off(s).toFixed(1)} m beside, ${(s.heli.pos.y - s.rafts[0]!.pos.y).toFixed(1)} m above`}, damage ${s.heli.damage.toFixed(0)}`);
      if (got) { await k.radio('boarding'); await k.shot('boarding'); break; }
    }
    await k.close();
  },

  // Flat out and low over the raft, again and again.
  wash: async () => {
    const k = await start('wash', 8);
    let s = await toRaft(k, 8);
    for (let pass = 0; pass < 8 && s.missions[0]?.status === 'active'; pass++) {
      const side = pass % 2 ? -1 : 1, t = raftTracker();
      await chaseTo(k, (q) => { const r = t(q); return r && { x: r.x + side * 260, z: r.z, y: r.y + 8, max: 60 }; }, (q) => Math.abs(q.heli.pos.x - q.rafts[0]!.pos.x - side * 260) < 40 || q.missions[0]?.status !== 'active', 30);
      s = await state(k.page);
      if (s.missions[0]?.status !== 'active') break;
      let closest = 1e9, speed = 0, shotTaken = false;
      await chaseTo(k, (q) => { const r = t(q); if (r && off(q) < closest) { closest = off(q); speed = Math.hypot(q.heli.vel.x, q.heli.vel.z); } return r && { x: r.x - side * 260, z: r.z, y: r.y + 6, max: 60 }; }, (q) => { if (!shotTaken && off(q) < 15) { shotTaken = true; void k.shot(`pass-${pass}`); } return Math.abs(q.heli.pos.x - q.rafts[0]!.pos.x + side * 260) < 40 || q.missions[0]?.status !== 'active'; }, 30);
      s = await state(k.page);
      await k.radio(`pass ${pass}: closest ${closest.toFixed(0)} m at ${speed.toFixed(0)} m/s`);
    }
    await k.page.waitForTimeout(600);
    await k.shot('end');
    s = await state(k.page);
    k.note(`after the passes: ${s.missions[0]?.status}, damage ${s.heli.damage.toFixed(0)}, height ${s.heli.pos.y.toFixed(0)}`);
    await k.page.waitForTimeout(2500); await k.shot('swim');
    await k.close();
  },

  leave: async () => {
    const k = await start('leave', 6);
    await toRaft(k, 14);
    await hover(k, (s) => s.missions[0]?.stage === 'board', 60);
    await k.page.waitForTimeout(800);
    await k.shot('2-climbing');
    await k.page.keyboard.down('KeyW'); await k.page.waitForTimeout(3000); await k.page.keyboard.up('KeyW');
    await k.radio('flew off while somebody climbed'); await k.shot('3-left');
    let s = await state(k.page);
    k.say(s.missions[0]?.stage === 'reach' && s.heli.passengers === 0, `stage ${s.missions[0]?.stage}, ${s.heli.passengers} aboard, ${s.rafts[0]?.pos ? 'raft there' : 'no raft'}`);
    await toRaft(k, 14);
    await hover(k, (q) => q.heli.passengers === 1, 60);
    s = await state(k.page);
    k.say(s.heli.passengers === 1, 'first one aboard after coming back');
    await k.page.keyboard.down('Space'); await k.page.waitForTimeout(3000); await k.page.keyboard.up('Space');
    await k.radio('climbed away with one aboard and one on the raft'); await k.shot('4-one-aboard');
    await k.close();
  },

  clock: async () => {
    const k = await start('clock', 6, WIDE, quick.url);
    await until(k.page, (s) => (s.missions[0]?.timeLeft ?? 99) < 25, 150);
    await k.radio('hurry'); await k.shot('2-hurry');
    await until(k.page, (s) => s.missions[0]?.status === 'lost', 40);
    await k.page.waitForTimeout(800);
    await k.radio('lost'); await k.shot('3-lost');
    const s = await state(k.page);
    k.say(s.missions[0]?.status === 'lost' && s.money === 0, `status ${s.missions[0]?.status}, money ${s.money}`);
    await k.close();
  },

  crash: async () => {
    const k = await start('crash', 8);
    await toRaft(k, 14);
    await hover(k, (s) => s.missions[0]?.stage === 'deliver', 60);
    for (let i = 0; i < 5 && !(await state(k.page)).heli.wrecked; i++) {
      await k.page.keyboard.down('Space'); await k.page.waitForTimeout(5000); await k.page.keyboard.up('Space');
      await k.page.keyboard.down('ShiftLeft'); await k.page.keyboard.down('KeyW');
      await until(k.page, (s) => s.heli.wrecked || s.heli.grounded, 12);
      await k.page.keyboard.up('ShiftLeft'); await k.page.keyboard.up('KeyW');
    }
    await k.page.waitForTimeout(400);
    await k.radio('crashed'); await k.shot('2-crashed');
    await k.page.waitForTimeout(3500);
    await k.radio('back at base'); await k.shot('3-base');
    const s = await state(k.page);
    k.say(s.missions[0]?.status !== 'active' && s.heli.passengers === 0, `status ${s.missions[0]?.status ?? 'gone'}, passengers ${s.heli.passengers}, damage ${s.heli.damage}`);
    await k.close();
  },

  // Shift held while drifting from over the raft into the bank, in several directions.
  drift: async () => {
    const k = await start('drift', 6);
    for (const [i, key] of (['KeyE', 'KeyQ', 'KeyW', 'KeyS'] as const).entries()) {
      await toRaft(k, 14);
      let s = await state(k.page);
      if (s.missions[0]?.status !== 'active') break;
      const before = s.heli.damage;
      await k.page.keyboard.down('ShiftLeft'); await k.page.waitForTimeout(2500);
      await k.page.keyboard.down(key);
      let land = false, wet = false, low = 99;
      for (let n = 0; n < 40; n++) {
        await k.page.waitForTimeout(250);
        s = await state(k.page);
        const h = s.heli.pos, water = world.surfaceAt(h.x, h.z) === Surface.water;
        low = Math.min(low, h.y - 1.5 - world.heightAt(h.x, h.z));
        if (!water) land = true;
        if (s.heli.wrecked) { wet = water; break; }
        if (s.heli.grounded || off(s) > 200) break;
        if (land && n % 6 === 0) await k.shot(`${key}-bank`);
      }
      await k.page.keyboard.up(key); await k.page.keyboard.up('ShiftLeft');
      s = await state(k.page);
      k.say(!s.heli.wrecked && s.heli.damage - before < 30, `drift ${key} with Shift: reached the bank ${land}, lowest skids ${low.toFixed(1)} m, grounded ${s.heli.grounded}, damage +${(s.heli.damage - before).toFixed(0)}, wrecked ${s.heli.wrecked}${s.heli.wrecked ? ` over ${wet ? 'water' : 'land'}` : ''}`);
      await k.radio(`after ${key}`); await k.shot(`${i}-${key}`);
      if (s.heli.wrecked) break;
      await k.page.keyboard.down('Space'); await k.page.waitForTimeout(3000); await k.page.keyboard.up('Space');
    }
    await k.close();
  },

  // The same, but the key is only tapped for a moment, as somebody lining up would, with Shift kept down.
  'drift-soft': async () => {
    const k = await start('drift-soft', 6);
    for (const ms of [500, 1200, 2500]) for (const key of ['KeyE', 'KeyQ'] as const) {
      let s = await state(k.page);
      if (s.missions[0]?.status !== 'active' || s.heli.wrecked || !s.rafts.length) { k.note('call or helicopter gone'); break; }
      s = await toRaft(k, 14);
      const before = s.heli.damage, started = off(s);
      await k.page.keyboard.down('ShiftLeft'); await k.page.waitForTimeout(1500);
      await k.page.keyboard.down(key); await k.page.waitForTimeout(ms); await k.page.keyboard.up(key);
      let low = 99, land = false;
      for (let n = 0; n < 24; n++) { await k.page.waitForTimeout(250); s = await state(k.page); const h = s.heli.pos; if (world.surfaceAt(h.x, h.z) !== Surface.water) land = true; low = Math.min(low, h.y - 1.5 - world.heightAt(h.x, h.z)); if (s.heli.wrecked) break; }
      await k.page.keyboard.up('ShiftLeft');
      if (s.heli.wrecked || s.heli.damage > before) { await k.radio('hit'); await k.shot(`hit-${key}-${ms}`); }
      k.note(`wrecked ${s.heli.wrecked}, over ${world.surfaceAt(s.heli.pos.x, s.heli.pos.z) === Surface.water ? 'water' : 'land'}, ground ${(world.heightAt(s.heli.pos.x, s.heli.pos.z) - (s.rafts[0]?.pos.y ?? 0)).toFixed(1)} m above the raft`);
      k.note(`tap ${key} ${ms} ms from ${started.toFixed(0)} m beside: over land ${land}, lowest skids ${low.toFixed(1)} m, damage +${(s.heli.damage - before).toFixed(0)}, grounded ${s.heli.grounded}`);
      await k.page.keyboard.down('Space'); await k.page.waitForTimeout(2000); await k.page.keyboard.up('Space');
    }
    await k.close();
  },

  // Over the raft with Shift held, hands otherwise off, and Shift still held for a few seconds after the last one is in.
  'keep-shift': async () => {
    for (const [seed, size] of [[8, WIDE], [6, SMALL]] as const) {
      const k = await start(`keep-shift-${seed}`, seed, size);
      await toRaft(k, 14);
      await hover(k, (s) => s.missions[0]?.stage === 'board', 60);
      await k.page.keyboard.down('ShiftLeft');
      const aboard = await until(k.page, (s) => s.missions[0]?.stage === 'deliver', 40);
      let s = await state(k.page);
      const from = s.tick;
      k.note(`all aboard ${aboard}: ${s.heli.passengers} aboard, ${(s.heli.pos.y - 1.5 - world.heightAt(s.heli.pos.x, s.heli.pos.z)).toFixed(1)} m of air under the skids, ${Math.hypot(s.missions[0]!.target.x - s.heli.pos.x, s.missions[0]!.target.z - s.heli.pos.z).toFixed(0)} m to the bank marker`);
      await k.shot('2-all-in');
      await until(k.page, (q) => q.heli.wrecked, 4);
      await k.page.keyboard.up('ShiftLeft');
      s = await state(k.page);
      k.say(!s.heli.wrecked, `Shift kept down ${((s.tick - from) / 60).toFixed(1)} s after the last one got in: wrecked ${s.heli.wrecked}, damage ${s.heli.damage.toFixed(0)}, call ${s.missions[0]?.status}`);
      await k.radio('after'); await k.shot('3-after');
      await k.close();
    }
  },

  // Seed 5 starts 60 m from a bridge: stay with the raft until it has passed under one.
  bridge: async () => {
    const k = await start('bridge', 5);
    await toRaft(k, 14);
    const t = raftTracker();
    let shots = 0, under = false, last = 0, hi = false;
    const end = Date.now() + 100_000;
    // Stay high enough that nobody can grab the ladder, so that the raft keeps its people.
    while (Date.now() < end && shots < 14) {
      const s = await state(k.page);
      const r = t(s);
      if (!r || s.heli.wrecked || s.missions[0]?.status !== 'active') break;
      const deck = world.decksNear(r.x, r.z, 30).some((d) => Math.hypot((d.a.x + d.b.x) / 2 - r.x, (d.a.z + d.b.z) / 2 - r.z) < 30);
      if (deck) under = true;
      hi = deck || Math.hypot(r.x - s.heli.pos.x, r.z - s.heli.pos.z) > 30;
      await k.keys.steer(s, { ...r, y: r.y + 16, max: 10 });
      if (deck && s.tick - last > 120) { last = s.tick; await k.shot(`under-${shots++}`); await k.radio('at a bridge'); }
      await k.page.waitForTimeout(30);
    }
    await k.keys.release();
    const s = await state(k.page);
    k.note(`raft reached a bridge ${under}; call ${s.missions[0]?.status}, damage ${s.heli.damage.toFixed(0)}, ${hi}`);
    await k.radio('end'); await k.shot('end');
    await k.close();
  },

  // A raft about to pass under a low bridge: over it with Shift held and nothing else, as it goes under.
  under: async () => {
    for (const [seed, when] of [[28, 112], [34, 100]] as const) {
      const k = await start(`under-${seed}`, seed);
      const born = (await state(k.page)).tick;
      await until(k.page, (s) => (s.tick - born) / 60 > when, 150);
      await toRaft(k, 14);
      await k.page.keyboard.down('ShiftLeft');
      let n = 0, s = await state(k.page);
      const hp = s.heli.damage;
      for (let i = 0; i < 80 && !s.heli.wrecked && s.missions[0]?.status === 'active' && s.rafts.length; i++) {
        await k.page.waitForTimeout(500);
        s = await state(k.page);
        if (!s.rafts.length) break;
        const r = s.rafts[0]!.pos, near = world.decksNear(r.x, r.z, 15).length > 0;
        if (near && n < 5 && i % 3 === 0) await k.shot(`bridge-${n++}`);
        if (s.missions[0]?.stage === 'deliver') break;
      }
      await k.page.keyboard.up('ShiftLeft');
      s = await state(k.page);
      await k.radio('end'); await k.shot('end');
      k.note(`stage ${s.missions[0]?.stage} ${s.missions[0]?.status}, aboard ${s.heli.passengers}, damage +${(s.heli.damage - hp).toFixed(0)}, wrecked ${s.heli.wrecked}`);
      await k.close();
    }
  },

  // Two calls at once: a rescue with a fire beside it, switching with N and the bucket in use.
  bucket: async () => {
    const k = await open(browser, plain.url, 'bucket', { save: saveFor(6, { reputation: 70, calls: 5 }), size: WIDE });
    await until(k.page, (s) => s.missions.some((m) => m.type === 'rescue') , 60);
    await k.radio('first');
    await until(k.page, (s) => s.missions.length >= 3, 200);
    let s = await state(k.page);
    k.note(`calls: ${s.missions.map((m) => `${m.type} ${m.place} ${m.timeLeft.toFixed(0)}s`).join(', ')}`);
    for (let i = 0; i < s.missions.length; i++) {
      await k.page.waitForTimeout(600);
      await k.radio(`card ${i}`); await k.shot(`card-${i}`);
      await k.page.keyboard.press('Tab'); await k.page.waitForTimeout(500); await k.shot(`map-${i}`); await k.page.keyboard.press('Tab');
      await k.page.keyboard.press('KeyN');
    }
    const fire = s.missions.find((m) => m.type === 'fire');
    if (fire && s.rafts[0]) {
      const water = s.rafts[0].pos;
      await travel(k, () => ({ x: water.x + 250, z: water.z, y: world.heightAt(water.x, water.z) + 30 }), 40);
      await toRaft(k, 14);
      await k.page.keyboard.down('KeyF'); await k.page.waitForTimeout(1500); await k.page.keyboard.up('KeyF');
      await k.radio('over the raft with the bucket'); await k.shot('over-raft');
      s = await state(k.page);
      k.note(`bucket ${s.heli.bucket} water ${s.heli.water.toFixed(2)} ladder ${s.heli.ladder}`);
    }
    await k.close();
  },
});
await browser.close();
await plain.close();
await quick.close();
void base;
