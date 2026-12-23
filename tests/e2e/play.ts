// node tests/e2e/play.ts   Flies the real app at its normal address with real key presses, several
// flights at once. Screenshots go to artifacts/play-*.png. Takes a few minutes: it flies in real time.
import { mkdir } from 'node:fs/promises';
import { chromium, type Page } from '@playwright/test';
import { createServer } from 'vite';
import type { Heli, Snapshot } from '../../src/contracts/index.ts';
import { loadWorldFromDisk } from '../../src/world/disk.ts';
import { root } from './harness.ts';

const world = await loadWorldFromDisk();
const base = world.places.find((p) => p.kind === 'base')!;
/** Road height of the Centre Street bridge's middle carriageway at z. */
const deckY = (x: number, z: number) => {
  const s = world.decksNear(x, z, 3).find(({ a, b }) => Math.abs(a.x - x) < 3 && Math.min(a.z, b.z) <= z && Math.max(a.z, b.z) >= z)!;
  return s.a.y + ((s.b.y - s.a.y) * (z - s.a.z)) / (s.b.z - s.a.z);
};

// Test-only hook, added as the server serves the file. Game code is not touched.
const HOOK = 'return { prev, curr, alpha';
await mkdir(`${root}artifacts`, { recursive: true });
const server = await createServer({
  root, logLevel: 'warn', server: { port: 0, host: '127.0.0.1', hmr: false },
  plugins: [{
    name: 'e2e-snapshot', enforce: 'pre',
    transform: (code, id) => (id.endsWith('/src/app/loop.ts') ? code.replace(HOOK, `(globalThis as any).__snap = curr; ((globalThis as any).__events ??= []).push(...events.map((e) => e.t)); ${HOOK}`) : null),
  }],
});
await server.listen();
const browser = await chromium.launch({ channel: 'chrome' });

interface Goal { x: number; z: number; y: number; land?: boolean; max?: number; /** m of height error that counts as there. */ tol?: number; /** Leave the height to the helicopter. */ level?: boolean }
const snap = (page: Page) => page.evaluate(() => (globalThis as unknown as { __snap: Snapshot }).__snap.heli);
const events = (page: Page) => page.evaluate(() => (globalThis as unknown as { __events: string[] }).__events.join());

const keyboard = (page: Page) => {
  const held = new Set<string>();
  const set = async (code: string, on: boolean) => {
    if (on === held.has(code)) return;
    if (on) { held.add(code); await page.keyboard.down(code); } else { held.delete(code); await page.keyboard.up(code); }
  };
  return { set, release: async () => { for (const code of [...held]) await set(code, false); } };
};

/** Holds the keys a person would until the goal is reached, the helicopter is wrecked or time runs out. */
const fly = async (page: Page, goal: Goal, seconds = 90, watch?: (h: Heli, t: number) => Promise<void>) => {
  const keys = keyboard(page);
  const began = Date.now();
  let over = false;
  let h = await snap(page);
  while (Date.now() - began < seconds * 1000) {
    h = await snap(page);
    if (h.wrecked) break;
    const dx = goal.x - h.pos.x, dz = goal.z - h.pos.z, far = Math.hypot(dx, dz);
    const sin = Math.sin(h.heading), cos = Math.cos(h.heading);
    const max = goal.max ?? 35;
    const want = (d: number, cap: number) => Math.max(-cap, Math.min(cap, d * 0.45));
    const ahead = want(dx * sin - dz * cos, max) - (h.vel.x * sin - h.vel.z * cos);
    const right = want(dx * cos + dz * sin, Math.min(15, max)) - (h.vel.x * cos + h.vel.z * sin);
    // The keys are all or nothing, so within about 2 m no direction key is worth holding.
    if (far < 2.5 && Math.hypot(h.vel.x, h.vel.z) < 1.5) over = true;
    if (over && (goal.land ? h.grounded : Math.abs(goal.y - h.pos.y) < (goal.tol ?? 2))) break;
    const off = Math.atan2(Math.sin(Math.atan2(dx, -dz) - h.heading), Math.cos(Math.atan2(dx, -dz) - h.heading));
    const climbing = !goal.level && h.pos.y < goal.y - 3 && !over;
    await keys.set('KeyD', far > 150 && off > 0.15);
    await keys.set('KeyA', far > 150 && off < -0.15);
    await keys.set('KeyW', !climbing && ahead > 0.8);
    await keys.set('KeyS', !climbing && ahead < -0.8);
    await keys.set('KeyE', !climbing && right > 0.8);
    await keys.set('KeyQ', !climbing && right < -0.8);
    await keys.set('Space', !goal.level && !over && h.pos.y < goal.y - 0.5);
    await keys.set('ShiftLeft', !goal.level && (over && goal.land ? !h.grounded : h.pos.y > goal.y + 0.8));
    await watch?.(h, (Date.now() - began) / 1000);
    await page.waitForTimeout(25);
  }
  await keys.release();
  return h;
};

const shot = (page: Page, name: string) => page.screenshot({ path: `${root}artifacts/play-${name}.png` });
const at = (h: Heli) => `${h.pos.x.toFixed(1)},${h.pos.y.toFixed(1)},${h.pos.z.toFixed(1)}`;
const state = (h: Heli) => `at ${at(h)} grounded ${h.grounded} damage ${h.damage.toFixed(0)}`;

type Say = (ok: boolean, what: string) => void;
const CASES: Record<string, (page: Page, say: Say) => Promise<void>> = {
  base: async (page, say) => {
    await shot(page, 'start');
    const down = await fly(page, { x: base.pos.x, z: base.pos.z, y: base.pos.y + 1.5, land: true });
    await page.waitForTimeout(800);
    await shot(page, 'base-landed');
    say(down.grounded && down.damage === 0, `land at base: ${state(down)}`);
    await page.keyboard.press('KeyC');
    await page.waitForTimeout(300);
    await shot(page, 'base-cockpit');
    await page.keyboard.press('KeyC');
    await page.keyboard.press('Tab');
    await page.waitForTimeout(300);
    await shot(page, 'map');
    await page.keyboard.press('Tab');
    await page.keyboard.down('Space');
    await page.waitForTimeout(2000);
    await page.keyboard.up('Space');
    const up = await snap(page);
    say(up.pos.y - down.pos.y > 8 && !up.grounded, `take off: climbed ${(up.pos.y - down.pos.y).toFixed(1)} m in 2 s`);
  },
  downtown: async (page, say) => {
    await fly(page, { x: base.pos.x, z: base.pos.z, y: 300 });
    let shots = 0;
    const west = await fly(page, { x: -1400, z: -300, y: 300 }, 90, async (h) => {
      if (shots === 0 && h.pos.x < -300) { shots++; await shot(page, 'downtown-crossing'); }
    });
    say(Math.abs(west.pos.x + 1400) < 10 && west.damage === 0, `cross downtown: ${state(west)}`);
    await fly(page, { x: -46, z: -384, y: 300 });
    await fly(page, { x: -46, z: -384, y: 232 });
    const roof = await fly(page, { x: -46, z: -384, y: 224.2, land: true }, 40);
    await page.waitForTimeout(800);
    await shot(page, 'roof-landed');
    say(roof.grounded && Math.abs(roof.pos.y - 224.2) < 0.5 && roof.damage === 0, `land on a roof: ${state(roof)}`);
    await page.keyboard.press('KeyC');
    await page.waitForTimeout(300);
    await shot(page, 'roof-cockpit');
  },
  bridge: async (page, say) => {
    const x = 114.5, z = -909, top = deckY(x, z);
    await fly(page, { x, z, y: top + 10 });
    const landed = await fly(page, { x, z, y: top + 1.5, land: true, max: 8 }, 40);
    await page.waitForTimeout(1500);
    const still = await snap(page);
    await shot(page, 'bridge-landed');
    const slid = Math.hypot(still.pos.x - landed.pos.x, still.pos.z - landed.pos.z);
    say(still.grounded && Math.abs(still.pos.y - top - 1.5) < 0.6 && still.damage === 0, `land on Centre Street bridge (road ${top.toFixed(1)}): ${state(still)}, slid ${slid.toFixed(2)} m in 1.5 s`);
    await page.keyboard.press('KeyC');
    await page.waitForTimeout(300);
    await shot(page, 'bridge-cockpit');
    await page.keyboard.press('KeyC');
  },
  'bridge-under': async (page, say) => {
    // Across all three carriageways, through the gap between two rows of piers.
    const z = -949;
    await fly(page, { x: 70, z, y: 4.3 });
    let n = 0, next = 0, highest = 0, hurt = 0;
    const end = await fly(page, { x: 155, z, y: 4.3, max: 8 }, 35, async (h, t) => {
      // Says where it was hit and by what stood nearest, so a failure explains itself.
      if (h.damage > hurt) {
        hurt = h.damage;
        const near = world.buildingsNear(h.pos.x, h.pos.z, 4).map(({ b, ox, oz }) => `${b.id} x ${b.parts[0]!.ring.filter((_, i) => i % 2 === 0).map((v) => (ox + v / 10).toFixed(0))} z ${b.parts[0]!.ring.filter((_, i) => i % 2).map((v) => (oz + v / 10).toFixed(0))}`);
        console.log(`      damage ${hurt.toFixed(0)} at ${at(h)}, speed ${h.vel.x.toFixed(1)},${h.vel.z.toFixed(1)}; near ${near.join(' | ') || 'no building'}`);
      }
      highest = Math.max(highest, h.pos.y);
      if (t >= next && n < 6) { next = t + 2; await shot(page, `bridge-under-${n++}`); }
    });
    say(end.pos.x > 145 && end.damage === 0 && highest < 8, `fly under it between the piers: ${state(end)}, highest ${highest.toFixed(1)}`);
  },
  'bridge-side': async (page, say) => {
    const z = -909, top = deckY(114.5, z);
    // Level with the slab: nothing may lift the helicopter over it.
    await fly(page, { x: 60, z, y: top - 0.5, tol: 0.8 });
    const from = await snap(page);
    const before = await events(page);
    let furthest = 0, highest = 0, through = 0;
    const trail: string[] = [];
    await fly(page, { x: 175, z, y: top - 0.5, max: 8, level: true }, 14, async (h) => {
      furthest = Math.max(furthest, h.pos.x);
      highest = Math.max(highest, h.pos.y);
      // Where the body meets the road slab by more than a skid's clearance, it is inside the bridge.
      const inside = world.decksNear(h.pos.x, h.pos.z, 3).some(({ a, b, width }) => {
        const dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz) || 1;
        const t = ((h.pos.x - a.x) * dx + (h.pos.z - a.z) * dz) / l, c = Math.abs((h.pos.x - a.x) * dz - (h.pos.z - a.z) * dx) / l;
        const road = a.y + ((b.y - a.y) * t) / l;
        return t >= 0 && t <= l && c <= width / 2 && h.pos.y - 1.5 < road - 0.55 && h.pos.y + 1.8 > road - 0.45;
      });
      if (inside) through++;
      if (h.pos.x > 96 && trail.length < 40 && h.pos.x - (Number(trail.at(-1)?.split('/')[0]) || 0) > 1) trail.push(`${h.pos.x.toFixed(1)}/${h.pos.y.toFixed(1)}/${h.pos.z.toFixed(0)}`);
    });
    console.log(`      samples inside a slab ${through}; path x/y/z ${trail.join(' ')}`);
    await shot(page, 'bridge-side');
    const bumps = (await events(page)).slice(before.length).split(',').filter((e) => e === 'bump' || e === 'crash').length;
    say(through === 0 && bumps > 0 && furthest < 110, `fly at a bridge side-on: ${through} samples inside it, ${bumps} bumps, got to x ${furthest.toFixed(1)} (its edge is at x 104); started ${at(from)}, rose to ${highest.toFixed(1)}, road is ${top.toFixed(1)}`);
  },
  crash: async (page, say) => {
    await fly(page, { x: base.pos.x, z: base.pos.z, y: 90 });
    await fly(page, { x: 250, z: -900, y: 90 });
    await page.evaluate(() => {
      const gaps: number[] = [];
      (globalThis as unknown as { __gaps: number[] }).__gaps = gaps;
      let last = performance.now();
      const tick = (now: number) => { gaps.push(now - last); last = now; requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
    });
    await page.keyboard.down('ShiftLeft');
    await page.waitForFunction(() => (globalThis as unknown as { __snap: Snapshot }).__snap.heli.wrecked, undefined, { timeout: 40_000, polling: 'raf' });
    await page.waitForTimeout(250);
    await shot(page, 'crash');
    await page.keyboard.up('ShiftLeft');
    await page.waitForFunction(() => !(globalThis as unknown as { __snap: Snapshot }).__snap.heli.wrecked, undefined, { timeout: 15_000, polling: 'raf' });
    await shot(page, 'respawn');
    await page.waitForTimeout(1000);
    await shot(page, 'respawn-1s');
    const h = await snap(page);
    const gaps = await page.evaluate(() => (globalThis as unknown as { __gaps: number[] }).__gaps);
    say(Math.hypot(h.pos.x - base.pos.x, h.pos.z - base.pos.z) < 2 && h.damage === 0 && h.fuel > 0.99, `crash and respawn: ${state(h)}, events ${[...new Set((await events(page)).split(','))].join()}, longest frame gap ${Math.max(...gaps).toFixed(0)} ms`);
  },
};

const NEAR_BRIDGE = -930;
const wanted = process.argv.slice(2);
const began = performance.now();
try {
  await Promise.all(Object.entries(CASES).filter(([n]) => !wanted.length || wanted.includes(n)).map(async ([name, run]) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const problems: string[] = [];
    const say: Say = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`); if (!ok) process.exitCode = 1; };
    try {
      const page = await context.newPage();
      page.on('pageerror', (e) => problems.push(e.message));
      page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()); });
      // The bridge flights begin beside the bridge: crossing the city first is what `downtown` tests.
      if (name.startsWith('bridge')) await page.route('**/world/places.json*', (route) => route.fulfill({ json: world.places.map((q) => (q.kind === 'base' ? { ...q, pos: { x: 66, y: world.heightAt(66, NEAR_BRIDGE), z: NEAR_BRIDGE }, heading: Math.PI / 2 } : q)) }));
      await page.goto(`${server.resolvedUrls!.local[0]!}?seed=1`);
      await page.waitForSelector('html[data-state="ready"]', { state: 'attached', timeout: 45_000 });
      await run(page, say);
      say(problems.length === 0, `${name}: console ${problems.join(' | ') || 'clean'}`);
    } catch (e) {
      say(false, `${name}: ${(e as Error).message} ${problems.join(' | ')}`);
    } finally {
      await context.close();
    }
  }));
} finally {
  await browser.close();
  await server.close();
}
console.log(`${((performance.now() - began) / 1000).toFixed(0)}s`);
