// node tests/e2e/medevac.ts [case…]   Plays medevac calls in the real app at its normal address with real
// key presses. Cases run at the same time. Screenshots go to artifacts/med-<case>-*.png.
// Test-only hooks, added as the server serves the files (game code is not touched): the snapshot, the events
// and, in the cases that say so, a much shorter call clock.
import { mkdir } from 'node:fs/promises';
import { chromium, type Page } from '@playwright/test';
import { createServer } from 'vite';
import type { GameEvent, Heli, Input, Mission, Snapshot } from '../../src/contracts/index.ts';
import { createPrismFinder, createDeckFinder } from '../../src/sim/buildings.ts';
import { createSim } from '../../src/sim/index.ts';
import { landingSpots } from '../../src/sim/missions/site.ts';
import { loadWorldFromDisk } from '../../src/world/disk.ts';
import { root } from './harness.ts';

const world = await loadWorldFromDisk();
const base = world.places.find((p) => p.kind === 'base')!;
const parts = createPrismFinder(world), decks = createDeckFinder(world);
const findPrisms = (x: number, z: number, r: number) => [...parts(x, z, r), ...decks(x, z, r)];

// The first call of a pilot who waits above the base, so cases can plan where to go.
const first = (() => {
  const sim = createSim(world, 1);
  const idle: Input = { pitch: 0, turn: 0, strafe: 0, lift: 0, tool: false, megaphone: false };
  for (let i = 0; i < 1300; i++) { const s = sim.step(idle); if (s.missions[0]) return s.missions[0]; }
  throw new Error('no call');
})();

const serveApp = async (short: boolean) => {
  const server = await createServer({
    root, logLevel: 'warn', server: { port: 0, host: '127.0.0.1', hmr: false }, cacheDir: `${process.env.SCRATCH ?? '/private/tmp'}/vite-med-${short}`,
    plugins: [{
      name: 'e2e-med', enforce: 'pre',
      transform: (code, id) => {
        if (id.endsWith('/src/app/loop.ts')) return code.replace('return { prev, curr, alpha', `(globalThis as any).__snap = curr; ((globalThis as any).__events ??= []).push(...events); return { prev, curr, alpha`);
        if (short && id.endsWith('/src/sim/tuning.ts')) return code.replace('overhead: 130', 'overhead: 75').replace('pace: 28', 'pace: 1e9').replace('refuel: 30,', 'refuel: 0,');
        return null;
      },
    }],
  });
  await server.listen();
  return server;
};

const snap = (page: Page) => page.evaluate(() => (globalThis as unknown as { __snap: Snapshot }).__snap);
const events = (page: Page) => page.evaluate(() => (globalThis as unknown as { __events: GameEvent[] }).__events);
const panel = (page: Page) => page.evaluate(() => document.querySelector('[role=img]')?.getAttribute('aria-label') ?? '');

interface Goal { x: number; z: number; y: number; land?: boolean; max?: number }
const fly = async (page: Page, goal: Goal, seconds = 90, watch?: (s: Snapshot) => Promise<boolean | void>) => {
  const held = new Set<string>();
  const set = async (code: string, on: boolean) => {
    if (on === held.has(code)) return;
    if (on) { held.add(code); await page.keyboard.down(code); } else { held.delete(code); await page.keyboard.up(code); }
  };
  const began = Date.now();
  let over = false, s = await snap(page);
  while (Date.now() - began < seconds * 1000) {
    s = await snap(page);
    const h = s.heli;
    if (h.wrecked || (await watch?.(s))) break;
    const dx = goal.x - h.pos.x, dz = goal.z - h.pos.z, far = Math.hypot(dx, dz);
    const sin = Math.sin(h.heading), cos = Math.cos(h.heading);
    const max = goal.max ?? 45;
    const want = (d: number, cap: number) => Math.max(-cap, Math.min(cap, d * 0.45));
    const ahead = want(dx * sin - dz * cos, max) - (h.vel.x * sin - h.vel.z * cos);
    const right = want(dx * cos + dz * sin, Math.min(15, max)) - (h.vel.x * cos + h.vel.z * sin);
    if (far < 2.5 && Math.hypot(h.vel.x, h.vel.z) < 1.5) over = true;
    if (over && (goal.land ? h.grounded : Math.abs(goal.y - h.pos.y) < 3)) break;
    const off = Math.atan2(Math.sin(Math.atan2(dx, -dz) - h.heading), Math.cos(Math.atan2(dx, -dz) - h.heading));
    const climbing = h.pos.y < goal.y - 8 && !over && far > 30;
    await set('KeyD', far > 60 && off > 0.12);
    await set('KeyA', far > 60 && off < -0.12);
    await set('KeyW', !climbing && ahead > 0.8);
    await set('KeyS', !climbing && ahead < -0.8);
    await set('KeyE', !climbing && right > 0.8);
    await set('KeyQ', !climbing && right < -0.8);
    await set('Space', !over && h.pos.y < goal.y - 0.5);
    await set('ShiftLeft', over && goal.land ? !h.grounded : h.pos.y > goal.y + 0.8);
    await page.waitForTimeout(25);
  }
  for (const code of [...held]) await set(code, false);
  return snap(page);
};

const at = (h: Heli) => `${h.pos.x.toFixed(0)},${h.pos.y.toFixed(1)},${h.pos.z.toFixed(0)}`;
type Say = (ok: boolean, what: string) => void;
interface Kit { page: Page; say: Say; shot: (n: string) => Promise<void>; log: (label: string) => Promise<void>; mission: () => Promise<Mission | undefined>; waitFor: (test: (s: Snapshot) => boolean, seconds: number) => Promise<boolean> }

/** A landing spot near the patient, the nearest to the base. */
const spotNear = (t: { x: number; z: number }) => {
  const spots = landingSpots({ world, findPrisms }, t.x, t.z);
  return spots.sort((a, b) => Math.hypot(a.x - base.pos.x, a.z - base.pos.z) - Math.hypot(b.x - base.pos.x, b.z - base.pos.z))[0]!;
};
const CRUISE = 290;
/** Up, across above the towers, and down on to a point. */
const trip = async (page: Page, x: number, z: number, mid?: () => Promise<void>, high = CRUISE) => {
  let h = (await snap(page)).heli;
  if (Math.hypot(x - h.pos.x, z - h.pos.z) > 200) {
    await fly(page, { x: h.pos.x, z: h.pos.z, y: high }, 30);
    await fly(page, { x, z, y: high, max: 55 }, 200);
  }
  const floor = world.heightAt(x, z);
  await fly(page, { x, z, y: floor + 45, max: 12 }, 60);
  await mid?.();
  return (await fly(page, { x, z, y: floor + 1.5, land: true, max: 8 }, 45)).heli;
};
/** Waits for the first call, then lands by the patient. */
const toPatient = async (k: Kit, name: string) => {
  await k.waitFor((s) => s.missions.length > 0, 30);
  await k.page.waitForTimeout(900);
  await k.log('call');
  await k.shot(`${name}-1-call`);
  const m = (await k.mission())!;
  k.say(Math.hypot(m.target.x - first.target.x, m.target.z - first.target.z) < 5, `call at ${m.target.x.toFixed(0)},${m.target.z.toFixed(0)} (${m.place}), ${m.timeLimit} s, $${m.reward}`);
  return m;
};
const takeOff = async (page: Page, ms = 2500) => { await page.keyboard.down('Space'); await page.waitForTimeout(ms); await page.keyboard.up('Space'); };

const CASES: Record<string, { short?: boolean; size?: { width: number; height: number }; run: (k: Kit) => Promise<void> }> = {
  won: {
    run: async (k) => {
      const { page, say } = k;
      await page.waitForTimeout(1500);
      await k.log('start'); await k.shot('won-0-start');
      const m = await toPatient(k, 'won');
      const spot = spotNear(m.target);
      const down = await trip(page, spot.x, spot.z, async () => { await k.log('over'); await k.shot('won-2-over'); });
      say(down.grounded && down.damage === 0, `landed by the patient at ${at(down)}, damage ${down.damage}`);
      await page.waitForTimeout(700);
      await k.log('boarding'); await k.shot('won-3-boarding');
      say(await k.waitFor((s) => s.missions[0]?.stage === 'deliver', 20), 'patient boarded');
      await page.waitForTimeout(1200);
      await k.log('aboard'); await k.shot('won-4-aboard');
      const d = (await k.mission())!;
      await takeOff(page);
      let shots = 0;
      const pad = d.target;
      let h = (await snap(page)).heli;
      await fly(page, { x: h.pos.x, z: h.pos.z, y: CRUISE }, 30);
      await fly(page, { x: pad.x, z: pad.z, y: CRUISE, max: 55 }, 220, async (s) => {
        if (shots === 0 && Math.hypot(pad.x - s.heli.pos.x, pad.z - s.heli.pos.z) < 2500) { shots++; await k.log('enroute'); await k.shot('won-5-enroute'); }
      });
      await fly(page, { x: pad.x, z: pad.z, y: pad.y + 45, max: 12 }, 60);
      await k.log('over pad'); await k.shot('won-6-overpad');
      h = (await fly(page, { x: pad.x, z: pad.z, y: pad.y + 1.5, land: true, max: 8 }, 45)).heli;
      say(h.grounded && h.damage === 0, `landed on the ${d.place} pad at ${at(h)}`);
      await page.waitForTimeout(600);
      await k.log('unloading'); await k.shot('won-7-unloading');
      say(await k.waitFor((s) => s.missions[0]?.status === 'won', 15), 'call won');
      // The delivered patient: everybody within 20 m of the helicopter, twice a second for 9 s.
      const track: string[] = [];
      const began = Date.now();
      let walked = 0;
      while (Date.now() - began < 9000) {
        const s = await snap(page), t = (Date.now() - began) / 1000, h = s.heli;
        const sin = Math.sin(h.heading), cos = Math.cos(h.heading);
        let found = 'nobody';
        for (let i = 0; i < s.people.length; i += 4) {
          const dx = s.people[i]! - h.pos.x, dz = s.people[i + 2]! - h.pos.z;
          if (Math.hypot(dx, dz) < 20) found = `state ${s.people[i + 3]} ${(dx * cos + dz * sin).toFixed(1)} m right ${(dx * sin - dz * cos).toFixed(1)} ahead`;
        }
        track.push(`${t.toFixed(1)}s ${found}`);
        if (walked < 4 && t >= [0.2, 1.5, 3, 5][walked]!) await k.shot(`won-walk-${walked++}`);
        await page.waitForTimeout(400);
      }
      console.log(`[won]    patient: ${track.join(' | ')}`);
      await k.log('won'); await k.shot('won-8-won');
      const s = await snap(page);
      say(s.money > 0, `paid $${s.money}, ${s.missions[0]?.timeLeft.toFixed(0)} s left of ${s.missions[0]?.timeLimit ?? '-'}`);
      say(await k.waitFor((s) => s.missions.some((m) => m.status === 'active'), 45), 'a next call came while parked on the pad');
      await page.waitForTimeout(6000);
      const quiet = async () => (await events(page)).filter((e) => 'text' in e && /Fine landing|No patient yet/.test(e.text)).length;
      await k.log('next call, still parked'); await k.shot('won-10-next');
      say((await quiet()) === 0, 'no empty-at-hospital hint while still parked');
      await takeOff(page, 2000);
      await fly(page, { x: pad.x, z: pad.z, y: pad.y + 1.5, land: true, max: 8 }, 45);
      await page.waitForTimeout(1500);
      await k.log('landed there again after the call');
      // Only a medevac has a patient to miss; since M4 the next call may be a fire or a jam.
      const due = (await snap(page)).missions.some((m) => m.status === 'active' && m.type === 'medevac') ? 1 : 0;
      say((await quiet()) === due, `hint after landing there again: ${await quiet()} time(s), ${due} due`);
    },
  },
  clock: {
    short: true,
    run: async (k) => {
      const { page, say } = k;
      await toPatient(k, 'clock');
      say(await k.waitFor((s) => (s.missions[0]?.timeLeft ?? 99) < 25, 80), 'clock running low');
      await k.log('hurry'); await k.shot('clock-2-hurry');
      say(await k.waitFor((s) => s.missions[0]?.status === 'lost', 40), 'lost by the clock');
      await page.waitForTimeout(700);
      await k.log('lost'); await k.shot('clock-3-lost');
      await page.waitForTimeout(6500);
      await k.log('after'); await k.shot('clock-4-after');
    },
  },
  crash: {
    run: async (k) => {
      const { page, say } = k;
      const m = await toPatient(k, 'crash');
      const spot = spotNear(m.target);
      await trip(page, spot.x, spot.z, undefined, 150);
      say(await k.waitFor((s) => s.missions[0]?.stage === 'deliver', 20), 'patient boarded');
      // Climb well up, then fly flat out straight down into the ground until wrecked.
      let tries = 0;
      while (!(await snap(page)).heli.wrecked && tries++ < 4) {
        await takeOff(page, 6000);
        await page.keyboard.down('ShiftLeft'); await page.keyboard.down('KeyW');
        await k.waitFor((s) => s.heli.wrecked || s.heli.grounded, 15);
        await page.keyboard.up('ShiftLeft'); await page.keyboard.up('KeyW');
      }
      await page.waitForTimeout(500);
      await k.log('crashed'); await k.shot('crash-2-crashed');
      say((await snap(page)).missions[0]?.status === 'lost', 'call lost by the crash');
      await page.waitForTimeout(3500);
      await k.log('back at base'); await k.shot('crash-3-base');
      const s = await snap(page);
      say(s.heli.passengers === 0 && s.money === 0, `after respawn passengers ${s.heli.passengers}, money ${s.money}`);
    },
  },
  leave: {
    run: async (k) => {
      const { page, say } = k;
      const m = await toPatient(k, 'leave');
      const spot = spotNear(m.target);
      // Beside the ring first: a dry open spot 35 to 75 m away.
      let outside: { x: number; z: number } | undefined;
      for (let r = 45; r < 75 && !outside; r += 5) for (let a = 0; a < 6.28 && !outside; a += 0.3) {
        const x = m.target.x + r * Math.cos(a), z = m.target.z + r * Math.sin(a);
        if (world.surfaceAt(x, z) !== 1 && !findPrisms(x, z, 9).length) outside = { x, z };
      }
      if (outside) {
        const h = await trip(page, outside.x, outside.z);
        await page.waitForTimeout(1500);
        await k.log('outside the ring'); await k.shot('leave-2-outside');
        say(h.grounded && (await k.mission())!.stage === 'reach', `landed ${Math.hypot(h.pos.x - m.target.x, h.pos.z - m.target.z).toFixed(0)} m away`);
        await takeOff(page);
      }
      await trip(page, spot.x, spot.z);
      say(await k.waitFor((s) => s.missions[0]?.stage === 'board', 10), 'boarding started');
      await page.waitForTimeout(600);
      await k.shot('leave-3-walking');
      await takeOff(page, 1800);
      await page.waitForTimeout(900);
      await k.log('left early'); await k.shot('leave-4-left');
      say((await k.mission())!.stage === 'reach', `stage after leaving: ${(await k.mission())!.stage}`);
      await page.waitForTimeout(3000);
      await k.shot('leave-5-waiting');
      await trip(page, spot.x, spot.z);
      say(await k.waitFor((s) => s.missions[0]?.stage === 'deliver', 20), 'boarded at the second try');
      await takeOff(page, 1500);
      await page.waitForTimeout(500);
      await k.log('airborne with patient');
    },
  },
  'hospital-first': {
    run: async (k) => {
      const { page, say } = k;
      await toPatient(k, 'hfirst');
      const hospital = world.places.filter((p) => p.kind === 'hospital').reduce((a, b) => (Math.hypot(a.pos.x - first.target.x, a.pos.z - first.target.z) <= Math.hypot(b.pos.x - first.target.x, b.pos.z - first.target.z) ? a : b));
      await takeOff(page);
      const h = await trip(page, hospital.pos.x, hospital.pos.z);
      await page.waitForTimeout(1500);
      await k.log('empty at hospital'); await k.shot('hfirst-2-pad');
      say(h.grounded && (await k.mission())!.stage === 'reach', `landed at ${hospital.name} first, stage ${(await k.mission())!.stage}`);
    },
  },
  small: {
    short: true, size: { width: 800, height: 600 },
    run: async (k) => {
      const { page } = k;
      await toPatient(k, 'small');
      await page.keyboard.press('Tab'); await page.waitForTimeout(400); await k.shot('small-2-map'); await page.keyboard.press('Tab');
      await page.keyboard.press('KeyC'); await page.waitForTimeout(400); await k.shot('small-3-cockpit');
      await k.waitFor((s) => s.missions[0]?.status === 'lost', 90);
      await page.waitForTimeout(500); await k.shot('small-4-lost');
    },
  },
};

await mkdir(`${root}artifacts`, { recursive: true });
const wanted = process.argv.slice(2);
const names = Object.keys(CASES).filter((n) => !wanted.length || wanted.includes(n));
const servers = { false: await serveApp(false), true: await serveApp(true) };
const browser = await chromium.launch({ channel: 'chrome' });
const began = performance.now();
try {
  await Promise.all(names.map(async (name) => {
    const { short = false, size = { width: 1280, height: 720 }, run } = CASES[name]!;
    const context = await browser.newContext({ viewport: size });
    const problems: string[] = [];
    const say: Say = (ok, what) => { console.log(`[${name}] ${ok ? 'PASS' : 'FAIL'}  ${what}`); if (!ok) process.exitCode = 1; };
    const page = await context.newPage();
    try {
      page.on('pageerror', (e) => problems.push(e.message));
      page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()); });
      await page.goto(`${servers[`${short}`].resolvedUrls!.local[0]!}?seed=1`);
      await page.waitForSelector('html[data-state="ready"]', { state: 'attached', timeout: 60_000 });
      let told = 0;
      const kit: Kit = {
        page, say,
        shot: async (n) => { await page.screenshot({ path: `${root}artifacts/med-${n}.png` }); },
        log: async (label) => {
          const all = (await events(page)).filter((e) => 'text' in e || e.t !== 'bump');
          const lines = all.slice(told).map((e) => ('text' in e ? `"${e.text}"` : e.t));
          told = all.length;
          console.log(`[${name}] <${label}> said: ${lines.join(' ') || '-'}\n[${name}]    panel: ${await panel(page)}`);
        },
        mission: async () => (await snap(page)).missions[0],
        waitFor: async (test, seconds) => {
          const end = Date.now() + seconds * 1000;
          while (Date.now() < end) { if (test(await snap(page))) return true; await page.waitForTimeout(100); }
          return false;
        },
      };
      await run(kit);
      say(problems.length === 0, `console ${problems.join(' | ') || 'clean'}`);
    } catch (e) {
      say(false, `${(e as Error).message} ${problems.join(' | ')}`);
    } finally {
      await context.close();
    }
  }));
} finally {
  await browser.close();
  await servers.false.close();
  await servers.true.close();
}
console.log(`${((performance.now() - began) / 1000).toFixed(0)}s`);
