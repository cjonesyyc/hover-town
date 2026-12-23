// node tests/e2e/recheck.ts [case…]   The fixes to the M5 defects, in the real app with real keys.
// Pictures go to artifacts/r5-*.png.
import { Surface, type GameEvent } from '../../src/contracts/index.ts';
import { careerWith } from '../../src/sim/testCalls.ts';
import { launch, runCases, world, type Size } from './keys.ts';
import { app, chaseTo, onScreen, open, project, raftTracker, state, travel, until, type Ctl, type State } from './newkit.ts';
import { root } from './harness.ts';

const WIDE = { width: 1512, height: 860 }, SMALL = { width: 800, height: 600 };
const rescueSave = (seed: number) => careerWith(seed, { met: ['pursuit'], calls: 5, reputation: 10 });
const chaseSave = (seed: number) => careerWith(seed, { met: ['rescue'], calls: 5, reputation: 10 });
const plain = await app([], 'recheck');
const browser = await launch();

const shot = (k: Ctl, n: string) => k.page.screenshot({ path: `${root}artifacts/r5-${k.name}-${n}.png` });
const start = async (name: string, save: string, size: Size = WIDE) => {
  const k = await open(browser, plain.url, name, { save, size });
  // Every text the panel ever reads, so that a radio line that was only up for a moment is not missed.
  await k.page.evaluate(() => { const g = globalThis as unknown as { __read: string[] }; g.__read = []; setInterval(() => g.__read.push(document.querySelector('[role=img]')?.getAttribute('aria-label') ?? ''), 50); });
  await until(k.page, (s) => s.missions.length > 0, 40);
  await k.page.waitForTimeout(800);
  return k;
};
const read = (k: Ctl) => k.page.evaluate(() => (globalThis as unknown as { __read: string[] }).__read);
const events = (k: Ctl) => k.page.evaluate(() => (globalThis as unknown as { __events: GameEvent[] }).__events);
const texts = async (k: Ctl) => (await events(k)).flatMap((e) => ('text' in e ? [e.text] : []));
const count = async (k: Ctl, t: string) => (await events(k)).filter((e) => e.t === t).length;
const DUNK = /HELICOPTERS DO NOT FLOAT/;

const off = (s: State) => Math.hypot(s.rafts[0]!.pos.x - s.heli.pos.x, s.rafts[0]!.pos.z - s.heli.pos.z);
const air = (s: State) => s.heli.pos.y - 1.5 - world.heightAt(s.heli.pos.x, s.heli.pos.z);
const wet = (s: State) => world.surfaceAt(s.heli.pos.x, s.heli.pos.z) === Surface.water;
const toRaft = async (k: Ctl, height = 14) => {
  const t = raftTracker();
  await travel(k, (s) => { const r = t(s); return r && { ...r, y: r.y + 25 }; }, 120);
  return chaseTo(k, (s) => { const r = t(s); return r && { ...r, y: r.y + height, max: 12 }; }, (s) => off(s) < 6 && s.heli.pos.y < s.rafts[0]!.pos.y + height + 3, 60);
};
const hover = (k: Ctl, done: (s: State) => boolean, seconds = 60) => {
  const t = raftTracker();
  return chaseTo(k, (s) => { const r = t(s); return r && { ...r, max: 8 }; }, done, seconds, () => -1);
};
const toBank = async (k: Ctl) => {
  const t = (await state(k.page)).missions[0]!.target, g = world.heightAt(t.x, t.z);
  await travel(k, () => ({ x: t.x, z: t.z, y: g + 35 }), 60);
  await chaseTo(k, () => ({ x: t.x, z: t.z, y: g + 30, max: 10 }), (s) => Math.hypot(t.x - s.heli.pos.x, t.z - s.heli.pos.z) < 3 && Math.hypot(s.heli.vel.x, s.heli.vel.z) < 1.5, 40);
  await chaseTo(k, () => ({ x: t.x, z: t.z, y: g + 1.5, max: 4 }), (s) => s.heli.grounded, 40, () => -1);
  await until(k.page, (s) => s.missions[0]?.status !== 'active' || s.missions[0]?.stage === 'reach', 25);
};
const won = async (k: Ctl) => {
  const s = await state(k.page);
  k.say(s.missions[0]?.status === 'won' && s.money > 0, `ends ${s.missions[0]?.status}, $${s.money}, damage ${s.heli.damage.toFixed(0)}`);
};

/** Item 1. All aboard, Shift never let go, along the river (or straight away from the circle) until far from it. */
const dry = async (name: string, seed: number, way: 'down' | 'up' | 'away') => {
  const k = await start(name, rescueSave(seed));
  await toRaft(k);
  await k.page.keyboard.down('ShiftLeft');
  await hover(k, (s) => s.missions[0]?.stage === 'deliver', 60);
  await k.page.keyboard.down('ShiftLeft');
  let s = await state(k.page);
  const bank = s.missions[0]!.target, raft = s.rafts[0]!;
  const from = (q: State) => Math.hypot(bank.x - q.heli.pos.x, bank.z - q.heli.pos.z);
  await k.page.waitForTimeout(1500);
  const later = (await state(k.page)).rafts[0]!;
  let dx = later.pos.x - raft.pos.x, dz = later.pos.z - raft.pos.z;
  const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
  if (way === 'up') { dx = -dx; dz = -dz; }
  s = await state(k.page);
  if (way === 'away') { const n = from(s) || 1; dx = (s.heli.pos.x - bank.x) / n; dz = (s.heli.pos.z - bank.z) / n; }
  let low = 99, far = 0, farWet = 0, shotTaken = false;
  await chaseTo(k, (q) => ({ x: q.heli.pos.x + dx * 25, z: q.heli.pos.z + dz * 25, y: 0, max: 12 }), (q) => {
    far = from(q);
    if (wet(q)) { low = Math.min(low, air(q)); farWet = Math.max(farWet, far); }
    if (far > 120 && !shotTaken) { shotTaken = true; void shot(k, 'far'); }
    return far > 220 || (!wet(q) && far > 60);
  }, 40, () => -1);
  await k.page.keyboard.up('ShiftLeft');
  s = await state(k.page);
  k.say(!s.heli.wrecked && s.heli.damage === 0 && (await count(k, 'splash')) === 0 && farWet > 100, `Shift held, ${way}: ${farWet.toFixed(0)} m from the circle over water, lowest ${low.toFixed(1)} m of air, ended ${far.toFixed(0)} m over ${wet(s) ? 'water' : 'land'}, ${air(s).toFixed(1)} m up, damage ${s.heli.damage.toFixed(0)}`);
  await toBank(k);
  await won(k);
  await k.close();
};

/** Item 2. */
const words = async (k: Ctl, wanted: RegExp) => {
  const panels = await read(k);
  k.say(panels.some((p) => wanted.test(p)) && !panels.some((p) => DUNK.test(p)), `radio showed ${wanted}: ${panels.some((p) => wanted.test(p))}; showed DO NOT FLOAT: ${panels.some((p) => DUNK.test(p))}; splash events ${await count(k, 'splash')}, overboard ${await count(k, 'overboard')}`);
};

/** A chase followed from a little behind; notes where on the screen the car was each time it was "found". */
const chase = async (k: Ctl, { height = 65, seconds = 300, stop }: { height?: number; seconds?: number; stop?: (s: State, followed: number) => boolean } = {}) => {
  const car = (s: State) => s.chasers.find((c) => c.kind === 'getaway');
  const first = await state(k.page), began = Date.now();
  let was = first.missions[0]!.stage, y = 0, safe = 0, followed = 0, prev: { tick: number; x: number; z: number } | null = null, stood = 0, longest = 0, hiddenShots = 0, hint = 0, below = 0, marks = 0;
  if (was === 'reach') await travel(k, (s) => ({ ...s.missions[0]!.target, y: s.missions[0]!.target.y + 80 }), first.missions[0]!.radius);
  const { highest } = await import('../../src/sim/testCalls.ts');
  while (Date.now() - began < seconds * 1000) {
    const s = await state(k.page), m = s.missions.find((q) => q.type === 'pursuit');
    if (!m || m.status !== 'active' || s.heli.wrecked || stop?.(s, followed)) break;
    const c = car(s), h = s.heli.pos;
    if (m.stage !== was) {
      if (m.stage === 'work' && c) {
        const q = project(s, c.pos), near = q.front && Math.abs(q.x) < 1.2 && Math.abs(q.y) < 1.2, seen = onScreen(s, c.pos);
        k.say(near, `"found it" with the car at ${q.x.toFixed(2)},${q.y.toFixed(2)} of the screen (±1 is the edge), ${Math.hypot(c.pos.x - h.x, c.pos.z - h.z).toFixed(0)} m off, ${((s.tick - first.tick) / 60).toFixed(0)} s, unobstructed ${seen}`);
        await shot(k, `found-${hiddenShots++}`);
        // The camera may still be turning down: look again a second and two seconds later, flying on as before.
        for (const after of [1, 2]) void k.page.waitForTimeout(after * 1000).then(async () => {
          const n = await state(k.page), d = n.chasers.find((x) => x.kind === 'getaway');
          if (!d || n.missions[0]?.stage !== 'work') return;
          const p2 = project(n, d.pos);
          k.note(`${after} s after "found it": car at ${p2.x.toFixed(2)},${p2.y.toFixed(2)}, visible ${onScreen(n, d.pos)}`);
          if (after === 1) await shot(k, `found-${hiddenShots}-later`);
        }).catch(() => {});
      }
      was = m.stage;
    }
    const a = (Date.now() - began) / 7000, r = m.stage === 'work' ? 0 : m.radius * 0.55;
    let to = { x: m.target.x + Math.cos(a) * r, z: m.target.z + Math.sin(a) * r }, vx = 0, vz = 0;
    if (c && prev && s.tick > prev.tick) { vx = ((c.pos.x - prev.x) * 60) / (s.tick - prev.tick); vz = ((c.pos.z - prev.z) * 60) / (s.tick - prev.tick); }
    if (m.stage === 'work' && c) to = { x: c.pos.x, z: c.pos.z };
    if (--safe < 0) { safe = 8; y = Math.max(highest(world, h, { x: h.x + s.heli.vel.x * 3, z: h.z + s.heli.vel.z * 3 }) + 12, world.heightAt(h.x, h.z) + height); }
    await k.keys.steer(s, { ...to, y, max: 30, ...(m.stage === 'work' ? { vx, vz } : {}) });
    if (m.stage === 'reach' && c && Math.floor((s.tick - first.tick) / 600) > marks) { marks = Math.floor((s.tick - first.tick) / 600); k.note(`searching: ${(h.y - world.heightAt(h.x, h.z)).toFixed(0)} m up, car ${Math.hypot(c.pos.x - h.x, c.pos.z - h.z).toFixed(0)} m off, circle centre ${Math.hypot(m.target.x - h.x, m.target.z - h.z).toFixed(0)} of ${m.radius.toFixed(0)}, ${m.timeLeft.toFixed(0)} s left`); }
    // LOOK=1: searching, turn slowly on the spot's circle to look around, as somebody at the keys would.
    if (process.env.LOOK && m.stage === 'reach' && Math.hypot(m.target.x - h.x, m.target.z - h.z) < m.radius) await k.keys.set('KeyD', true);
    if (c && (!prev || s.tick - prev.tick >= 30)) {
      if (prev && followed + (m.stage === 'work' ? 1 : 0) > 0) {
        const dt = (s.tick - prev.tick) / 60;
        followed += dt;
        if (Math.hypot(c.pos.x - prev.x, c.pos.z - prev.z) / dt < 0.6) stood += dt; else stood = 0;
        longest = Math.max(longest, stood);
      }
      if (m.stage === 'work' && s.panel.includes('V LOOKS DOWN')) { hint++; if (hint === 4) await shot(k, 'hint'); }
      if (m.stage === 'work' && !onScreen(s, c.pos)) below++;
      prev = { tick: s.tick, x: c.pos.x, z: c.pos.z };
    }
    await k.page.waitForTimeout(25);
  }
  await k.keys.release();
  k.note(`followed ${followed.toFixed(0)} s, longest standstill ${longest.toFixed(1)} s; car off screen in ${below} looks, V LOOKS DOWN shown in ${hint}`);
  return { longest, hint, below };
};
const chaseCase = (name: string, seed: number, size: Size = WIDE, cockpit = false) => async () => {
  const k = await start(name, chaseSave(seed), size);
  if (cockpit) await k.page.keyboard.press('KeyC');
  const r = await chase(k);
  await k.page.waitForTimeout(700);
  await shot(k, 'end');
  await won(k);
  k.say(r.longest <= 10, `longest standstill ${r.longest.toFixed(1)} s`);
  if (cockpit) k.say(r.hint > 0, `cockpit: V LOOKS DOWN shown (${r.hint} looks, car hidden in ${r.below})`);
  await k.close();
};

await runCases({
  'dry-down': () => dry('dry-down', 8, 'down'),
  'dry-up': () => dry('dry-up', 6, 'up'),
  'dry-away': () => dry('dry-away', 2, 'away'),

  // Item 2: somebody falls off.
  fell: async () => {
    const k = await start('fell', rescueSave(6));
    await toRaft(k);
    await hover(k, (s) => s.missions[0]?.stage === 'board', 60);
    await k.page.waitForTimeout(800);
    await k.page.keyboard.down('KeyW'); await k.page.waitForTimeout(1800); await shot(k, 'splash'); await k.page.waitForTimeout(1500); await k.page.keyboard.up('KeyW');
    await k.page.waitForTimeout(2500);
    await shot(k, 'after');
    await words(k, /SPLASH! BACK ON THE RAFT/);
    await k.close();
  },
  tipped: async () => {
    const k = await start('tipped', rescueSave(8));
    let s = await toRaft(k, 8);
    for (let pass = 0; pass < 8 && s.missions[0]?.status === 'active'; pass++) {
      const side = pass % 2 ? -1 : 1, t = raftTracker();
      await chaseTo(k, (q) => { const r = t(q); return r && { x: r.x + side * 260, z: r.z, y: r.y + 8, max: 60 }; }, (q) => Math.abs(q.heli.pos.x - q.rafts[0]!.pos.x - side * 260) < 40 || q.missions[0]?.status !== 'active', 30);
      if ((await state(k.page)).missions[0]?.status !== 'active') break;
      await chaseTo(k, (q) => { const r = t(q); return r && { x: r.x - side * 260, z: r.z, y: r.y + 6, max: 60 }; }, (q) => Math.abs(q.heli.pos.x - q.rafts[0]!.pos.x + side * 260) < 40 || q.missions[0]?.status !== 'active', 30);
      s = await state(k.page);
    }
    await k.page.waitForTimeout(400);
    await shot(k, 'after');
    await k.page.waitForTimeout(12000);
    s = await state(k.page);
    k.note(`after the passes: ${s.missions[0]?.status} ${s.missions[0]?.stage}, damage ${s.heli.damage.toFixed(0)}, lines: ${(await texts(k)).join(' / ')}`);
    await words(k, /RAFT TIPPED/);
    await k.close();
  },
  // A real dunking, far from any raft.
  dunk: async () => {
    const k = await start('dunk', careerWith(1, { reputation: 0, calls: 0 }));
    const w = { x: 2079, z: -60 }, g = world.heightAt(w.x, w.z);
    await travel(k, () => ({ ...w, y: g + 30 }), 20, 120);
    await chaseTo(k, () => ({ ...w, y: g }), (s) => s.heli.wrecked, 30, () => -1);
    await k.page.waitForTimeout(500);
    await shot(k, 'dunk');
    k.say((await read(k)).some((p) => DUNK.test(p)) && (await count(k, 'splash')) > 0, `helicopter into the river: DO NOT FLOAT shown ${(await read(k)).some((p) => DUNK.test(p))}, splash events ${await count(k, 'splash')}`);
    await k.close();
  },

  // Item 3.
  climb: async () => {
    const k = await start('climb', rescueSave(6));
    await toRaft(k);
    await hover(k, (s) => s.heli.passengers === 1, 60);
    const stages: string[] = [];
    let shots = 0, last = '';
    await k.keys.set('Space', true);
    const end = Date.now() + 7000;
    while (Date.now() < end) {
      const s = await state(k.page), m = s.missions[0]!;
      const up = s.heli.pos.y - s.rafts[0]!.pos.y;
      if (m.stage !== last) { stages.push(`${m.stage}@${up.toFixed(0)}m`); last = m.stage; }
      if (up > 30) await k.keys.set('Space', false);
      
      if (up > 25 && shots++ === 5) await shot(k, 'high');
      await k.page.waitForTimeout(100);
    }
    await k.keys.release();
    await k.page.waitForTimeout(2000);
    const s = await state(k.page), up = s.heli.pos.y - s.rafts[0]!.pos.y;
    const card = s.panel.slice(s.panel.indexOf('reputation'));
    await shot(k, 'waiting-high');
    k.say(s.missions[0]!.stage === 'reach' && /GO DOWN|HOVER LOW/.test(card) && stages.length === 2, `at ${up.toFixed(0)} m: stages ${stages.join(' ')}; card: ${card}`);
    await toRaft(k);
    await hover(k, (q) => q.missions[0]?.stage === 'deliver', 60);
    await toBank(k);
    await won(k);
    await k.close();
  },

  // Item 4: Shift all the way down from different heights, on the way over the raft.
  quiet: async () => {
    for (const [seed, height, size, cockpit] of [[8, 30, WIDE, false], [6, 60, SMALL, false], [2, 40, WIDE, true]] as const) {
      const k = await start(`quiet-${height}`, rescueSave(seed), size);
      if (cockpit) await k.page.keyboard.press('KeyC');
      await toRaft(k, height);
      await hover(k, (s) => s.missions[0]?.stage === 'board', 60);
      await hover(k, (s) => s.missions[0]?.stage === 'deliver', 60);
      const high = (await texts(k)).filter((t) => /Too high/.test(t)).length;
      k.say(high === 0 && (await state(k.page)).missions[0]?.stage === 'deliver', `from ${height} m${cockpit ? ' in the cockpit' : ''}: "Too high" said ${high} times`);
      await k.close();
    }
  },
  // Waiting up there, hands off, should still earn the line.
  'quiet-wait': async () => {
    const k = await start('quiet-wait', rescueSave(8));
    const t = raftTracker();
    await toRaft(k, 22);
    let n = 0;
    await chaseTo(k, (s) => { const r = t(s); if (r && n++ % 40 === 0) k.note(`waiting: ${off(s).toFixed(1)} m beside, ${(s.heli.pos.y - s.rafts[0]!.pos.y).toFixed(1)} up, vy ${s.heli.vel.y.toFixed(1)}, ${s.missions[0]!.stage}`); return r && { ...r, y: r.y + 22, max: 8 }; }, () => false, 14, () => 0);
    await shot(k, 'waiting');
    k.say((await texts(k)).some((x) => /Too high/.test(x)), 'still said when waiting 22 m up');
    await k.close();
  },

  // Item 5: a sideways press with Shift held, while people wait.
  ...Object.fromEntries(([[6, 2500], [6, 6000], [28, 2500], [28, 6000], [6, 15000]] as const).map(([seed, ms]) => [`slide-${seed}-${ms}`, async () => {
    for (const key of ['KeyE', 'KeyQ'] as const) {
      const k = await start(`slide-${seed}-${ms}-${key}`, rescueSave(seed));
      const s0 = await toRaft(k, 14);
      const waiting = s0.rafts[0] ? 2 : 0, before = s0.heli.damage;
      // Turned first so that this key points at the nearest bank.
      let bank = { a: 0, far: 999 };
      for (let i = 0; i < 72; i++) for (let r = 5; r < bank.far; r += 3) {
        const a = (i / 72) * 2 * Math.PI, p = s0.rafts[0]!.pos;
        if (world.surfaceAt(p.x + Math.sin(a) * r, p.z - Math.cos(a) * r) !== Surface.water) { bank = { a, far: r }; break; }
      }
      const want = bank.a + (key === 'KeyE' ? -Math.PI / 2 : Math.PI / 2);
      for (let i = 0; i < 120; i++) {
        const h = (await state(k.page)).heli.heading, turn = Math.atan2(Math.sin(want - h), Math.cos(want - h));
        if (Math.abs(turn) < 0.15) break;
        await k.keys.set('KeyD', turn > 0); await k.keys.set('KeyA', turn < 0);
        await k.page.waitForTimeout(40);
      }
      await k.keys.release();
      k.note(`bank ${bank.far} m from the raft`);
      await k.page.keyboard.down('ShiftLeft'); await k.page.keyboard.down(key);
      let land = false, s = s0, aboard = 0, shots = 0;
      const t0 = (await state(k.page)).tick;
      while ((s.tick - t0) / 60 < ms / 1000) {
        await k.page.waitForTimeout(100);
        s = await state(k.page);
        aboard = Math.max(aboard, s.heli.passengers);
        if (!wet(s)) { land = true; if (shots++ === 3) await shot(k, 'bank'); }
        if (s.heli.wrecked) break;
      }
      await k.page.keyboard.up(key); await k.page.waitForTimeout(2000); await k.page.keyboard.up('ShiftLeft');
      s = await state(k.page);
      const hurt = s.heli.damage - before;
      const line = `${key} for ${ms / 1000} s (seed ${seed}): over land ${land}, raft ${s.rafts[0] ? off(s).toFixed(0) : '?'} m off, damage +${hurt.toFixed(0)}, wrecked ${s.heli.wrecked}, aboard ${aboard}${waiting ? '' : ' NO RAFT'}`;
      if (ms < 10000) k.say(!s.heli.wrecked && hurt <= 15, line); else k.note(`INFO ${line}`);
      await k.close();
    }
  }])),

  // Items 6, 8, 9.
  'c-29': chaseCase('c-29', 29),
  'c-7': chaseCase('c-7', 7, SMALL),
  'c-26': chaseCase('c-26', 26),
  'c-21': chaseCase('c-21', 21),
  'c-30': chaseCase('c-30', 30, WIDE, true),
  'c-15': chaseCase('c-15', 15, SMALL, true),
  'c-15-chase': chaseCase('c-15-chase', 15, SMALL),
  'c-12': chaseCase('c-12', 12),

  // Item 7.
  pcrash: async () => {
    const k = await start('pcrash', chaseSave(29));
    await chase(k, { stop: (_, f) => f > 7 });
    for (let i = 0; i < 4 && !(await state(k.page)).heli.wrecked; i++) {
      await k.page.keyboard.down('Space'); await k.page.waitForTimeout(3000); await k.page.keyboard.up('Space');
      await k.page.keyboard.down('ShiftLeft'); await k.page.keyboard.down('KeyW');
      await until(k.page, (s) => s.heli.wrecked, 12);
      await k.page.keyboard.up('ShiftLeft'); await k.page.keyboard.up('KeyW');
    }
    await k.radio('crashed');
    await until(k.page, (s) => !s.heli.wrecked, 20);
    await k.page.waitForTimeout(1500);
    let s = await state(k.page);
    const m = s.missions[0]!, far = Math.hypot(m.target.x - s.heli.pos.x, m.target.z - s.heli.pos.z) - m.radius;
    await shot(k, 'base'); await k.radio('at base');
    k.note(`back at base: ${m.status}, ${m.timeLeft.toFixed(0)} s left, circle ${far.toFixed(0)} m off`);
    const t0 = s.tick;
    await travel(k, (q) => ({ ...q.missions[0]!.target, y: q.missions[0]!.target.y + 80 }), m.radius);
    s = await state(k.page);
    k.say(s.missions[0]?.status === 'active' && s.missions[0].timeLeft > 8, `reached the circle ${((s.tick - t0) / 60).toFixed(0)} s later with ${s.missions[0]?.timeLeft.toFixed(0)} s left`);
    await chase(k);
    await k.page.waitForTimeout(700);
    await shot(k, 'end');
    await won(k);
    await k.close();
  },

  // Item 9: the raft goes under a bridge.
  bridge: async () => {
    for (const [seed, when] of [[28, 112], [34, 100]] as const) {
      const k = await start(`bridge-${seed}`, rescueSave(seed));
      const born = (await state(k.page)).tick;
      await until(k.page, (s) => (s.tick - born) / 60 > when, 150);
      await toRaft(k, 14);
      await k.page.keyboard.down('ShiftLeft');
      let said = '', s = await state(k.page), covered = 0, nearest = 999;
      for (let i = 0; i < 300 && !s.heli.wrecked && s.missions[0]?.status === 'active' && s.missions[0].stage !== 'deliver'; i++) {
        await k.page.waitForTimeout(150);
        s = await state(k.page);
        const r = s.rafts[0]?.pos;
        if (r) for (const d of world.decksNear(r.x, r.z, 60)) {
          const bx = d.b.x - d.a.x, bz = d.b.z - d.a.z, f = Math.max(0, Math.min(1, ((r.x - d.a.x) * bx + (r.z - d.a.z) * bz) / (bx * bx + bz * bz))), gap = Math.hypot(d.a.x + f * bx - r.x, d.a.z + f * bz - r.z) - d.width / 2;
          nearest = Math.min(nearest, gap);
          if (gap < 0 && covered++ % 10 === 0) { k.note(`raft under a deck: ${s.panel.slice(s.panel.indexOf('reputation'))} | ${off(s).toFixed(0)} m off, ${(s.heli.pos.y - r.y).toFixed(1)} m up, grounded ${s.heli.grounded}`); await shot(k, 'covered'); }
        }
        if (!said && s.panel.includes('THE RAFT IS UNDER THE BRIDGE')) { said = s.panel.slice(s.panel.indexOf('reputation')); await shot(k, 'under'); }
      }
      await k.page.keyboard.up('ShiftLeft');
      s = await state(k.page);
      k.note(`raft under a deck in ${covered} looks, closest ${nearest.toFixed(0)} m`);
      k.say(!!said && !s.heli.wrecked, `under-bridge card: ${said || 'never shown'} | damage ${s.heli.damage.toFixed(0)}, grounded ${s.heli.grounded}, stage ${s.missions[0]?.stage} ${s.missions[0]?.status}`);
      await k.close();
    }
  },
});
await browser.close();
await plain.close();
