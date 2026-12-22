// node src/render/bench/live.ts [case…]   Flies the real app with key presses and saves artifacts/live-<case>.png.
import { mkdir } from 'node:fs/promises';
import { chromium, type Page } from '@playwright/test';
import { createServer } from 'vite';
import type { Snapshot } from '../../contracts/index.ts';
import { createFakeWorld } from '../../contracts/fakeWorld.ts';
import { tileOrigin } from '../../contracts/index.ts';

const HOOK = 'return { prev, curr, alpha';
const server = await createServer({
  server: { port: 0, host: '127.0.0.1', hmr: false }, logLevel: 'warn',
  plugins: [{ name: 'live-snapshot', enforce: 'pre', transform: (code, id) => (id.endsWith('/src/app/loop.ts') ? code.replace(HOOK, `(globalThis as any).__snap = curr; (globalThis as any).__edit?.(curr); ${HOOK}`) : null) }],
});
await server.listen();
await mkdir('artifacts', { recursive: true });
const browser = await chromium.launch({ channel: 'chrome' });

type Goal = { x: number; z: number; y: number; land?: boolean };
/** Holds keys to reach a place at a height, then lands if asked. Runs inside the page. */
const fly = (page: Page, goal: Goal, ms = 60_000) => page.evaluate(async ({ x, z, y, land, limit }) => {
  const held = new Set<string>();
  const key = (code: string, on: boolean) => {
    if (on === held.has(code)) return;
    on ? held.add(code) : held.delete(code);
    dispatchEvent(new KeyboardEvent(on ? 'keydown' : 'keyup', { code }));
  };
  const began = performance.now();
  let over = false;
  while (performance.now() - began < limit) {
    await new Promise(requestAnimationFrame);
    const { heli } = (globalThis as unknown as { __snap: Snapshot }).__snap;
    if (heli.wrecked) break;
    const dx = x - heli.pos.x, dz = z - heli.pos.z, sin = Math.sin(heli.heading), cos = Math.cos(heli.heading);
    const want = (d: number, max: number) => Math.max(-max, Math.min(max, d * 0.45));
    const ahead = want(dx * sin - dz * cos, 35) - (heli.vel.x * sin - heli.vel.z * cos);
    const right = want(dx * cos + dz * sin, 15) - (heli.vel.x * cos + heli.vel.z * sin);
    key('KeyW', ahead > 0.8); key('KeyS', ahead < -0.8); key('KeyE', right > 0.8); key('KeyQ', right < -0.8);
    if (Math.hypot(dx, dz) < 1.5 && Math.hypot(heli.vel.x, heli.vel.z) < 1.2) over = true;
    // Climb first when below the goal.
    if (heli.pos.y < y - 3 && !over) for (const k of ['KeyW', 'KeyS', 'KeyE', 'KeyQ']) key(k, false);
    key('Space', heli.pos.y < y - 1 && !over);
    key('ShiftLeft', over ? !!land && !heli.grounded : heli.pos.y > y + 3);
    if (over && (!land || heli.grounded)) break;
  }
  for (const k of [...held]) key(k, false);
  const { heli } = (globalThis as unknown as { __snap: Snapshot }).__snap;
  return { over, grounded: heli.grounded, wrecked: heli.wrecked, damage: heli.damage, pos: heli.pos };
}, { ...goal, limit: ms });

const world = createFakeWorld();
const roofs = (await Promise.all(world.tiles.map((t) => world.loadTile(t.ix, t.iz)))).flatMap((t) => t.buildings.map((b) => {
  const { ox, oz } = tileOrigin(t.ix, t.iz);
  const p = b.parts.at(-1)!;
  const xs = p.ring.filter((_, i) => i % 2 === 0), zs = p.ring.filter((_, i) => i % 2);
  return { kind: b.kind, holes: !!b.parts[0]!.holes, x: ox + (Math.min(...xs) + Math.max(...xs)) / 20, z: oz + (Math.min(...zs) + Math.max(...zs)) / 20, top: p.top / 10 };
}));
const office = roofs.find((r) => r.kind === 'office' && !r.holes)!;
const tower = roofs.filter((r) => r.kind === 'tower').sort((a, b) => b.top - a.top)[0]!;
const base = world.places.find((p) => p.kind === 'base')!.pos;

const shot = (page: Page, name: string) => page.screenshot({ path: `artifacts/live-${name}.png` });
const CASES: Record<string, (page: Page) => Promise<unknown>> = {
  fast: async (page) => {
    await page.keyboard.down('KeyW');
    await page.waitForTimeout(4500);
    await shot(page, 'fast-straight');
    await page.waitForTimeout(900);
    await page.keyboard.down('KeyD');
    await page.waitForTimeout(500);
    await shot(page, 'fast-chase');
    await page.keyboard.press('KeyC');
    await page.waitForTimeout(150);
    await shot(page, 'fast-cockpit');
  },
  ground: async (page) => {
    // Beside the pad, so nothing is repaired.
    await fly(page, { x: base.x, z: base.z - 22, y: base.y + 12 });
    await page.keyboard.down('ShiftLeft');
    await page.waitForTimeout(700);
    await shot(page, 'landing-chase');
    await page.keyboard.press('KeyC');
    await page.waitForTimeout(200);
    await shot(page, 'landing-cockpit');
    await page.keyboard.press('KeyC');
    await page.waitForTimeout(6000);
    await page.keyboard.up('ShiftLeft');
    await page.waitForTimeout(800);
    await shot(page, 'ground');
  },
  roof: async (page) => {
    const near = await fly(page, { x: office.x, z: office.z, y: office.top + 9 });
    await shot(page, 'roof-near');
    const end = await fly(page, { x: office.x, z: office.z, y: office.top + 9, land: true });
    await page.waitForTimeout(800);
    await shot(page, 'roof');
    await page.keyboard.press('KeyC');
    await page.waitForTimeout(200);
    await shot(page, 'roof-cockpit');
    return { near, end };
  },
  wreck: async (page) => {
    await fly(page, { x: tower.x, z: tower.z + 170, y: 60 });
    await page.keyboard.down('KeyW');
    await page.waitForFunction(() => (globalThis as unknown as { __snap: Snapshot }).__snap.heli.wrecked, undefined, { timeout: 15_000, polling: 'raf' });
    await page.waitForTimeout(120);
    await shot(page, 'crash');
    await page.keyboard.up('KeyW');
    await page.waitForTimeout(1500);
    await shot(page, 'wrecked');
    await page.waitForTimeout(1700);
    await shot(page, 'respawn');
  },
  splash: async (page) => {
    await fly(page, { x: -160, z: 110, y: 22 });
    await page.keyboard.down('ShiftLeft');
    await page.waitForFunction(() => (globalThis as unknown as { __snap: Snapshot }).__snap.heli.wrecked, undefined, { timeout: 15_000, polling: 'raf' });
    await page.waitForTimeout(350);
    await shot(page, 'splash');
  },
  warn: async (page) => {
    // Only the picture is told about the damage; the sim keeps its own state.
    await page.evaluate(() => { (globalThis as unknown as { __edit: (s: Snapshot) => void }).__edit = ({ heli }) => { heli.damage = 82; heli.fuel = 0.12; }; });
    await page.setViewportSize({ width: 800, height: 900 });
    await page.waitForTimeout(2500);
    await shot(page, 'warn');
  },
  map: async (page) => {
    await page.keyboard.press('Tab');
    await page.waitForTimeout(200);
    await shot(page, 'map');
  },
};

const wanted = process.argv.slice(2);
try {
  await Promise.all(Object.entries(CASES).filter(([name]) => !wanted.length || wanted.includes(name)).map(async ([name, run]) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await context.newPage();
    const problems: string[] = [];
    page.on('pageerror', (e) => problems.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
    try {
      await page.goto(`${server.resolvedUrls!.local[0]!}?world=fake`);
      await page.waitForSelector('html[data-state="ready"]', { state: 'attached', timeout: 20_000 });
      const note = await run(page);
      const heli = await page.evaluate(() => (globalThis as unknown as { __snap: Snapshot }).__snap.heli);
      console.log(problems.length ? 'FAIL' : 'OK  ', name, JSON.stringify(note ?? ''), `grounded ${heli.grounded} damage ${heli.damage.toFixed(0)} pos ${Object.values(heli.pos).map((v) => v.toFixed(1)).join(' ')}`, await page.getAttribute('#hud canvas', 'aria-label'), problems.join(' | '));
      if (problems.length) process.exitCode = 1;
    } catch (e) {
      console.log('FAIL', name, (e as Error).message, problems.join(' | '));
      process.exitCode = 1;
    } finally { await context.close(); }
  }));
} finally {
  await browser.close();
  await server.close();
}
