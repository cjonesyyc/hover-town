// node tests/e2e/look.ts [case…]   The maps, the look-down key, cars stopping for a landing and finding the
// patient, in the real app with real keys. Screenshots go to artifacts/look-*.png.
// Test-only: the snapshot is exposed, some cases move the base, and one shortens the fuel.
import { mkdir } from 'node:fs/promises';
import { chromium, type Page } from '@playwright/test';
import { createServer } from 'vite';
import { CAR_STRIDE, type Snapshot } from '../../src/contracts/index.ts';
import { loadWorldFromDisk } from '../../src/world/disk.ts';
import { root } from './harness.ts';

const world = await loadWorldFromDisk();
const serveApp = async (fuel: boolean) => {
  const server = await createServer({
    root, logLevel: 'warn', server: { port: 0, host: '127.0.0.1', hmr: false }, cacheDir: `${process.env.SCRATCH ?? '/private/tmp'}/vite-look-${fuel}`,
    plugins: [{
      name: 'e2e-look', enforce: 'pre',
      transform: (code, id) => {
        if (id.endsWith('/src/app/loop.ts')) return code.replace('return { prev, curr, alpha', `(globalThis as any).__snap = curr; return { prev, curr, alpha`);
        if (fuel && id.endsWith('/src/sim/tuning.ts')) return code.replace('lasts: 720', 'lasts: 45');
        return null;
      },
    }],
  });
  await server.listen();
  return server;
};
const snap = (page: Page) => page.evaluate(() => (globalThis as unknown as { __snap: Snapshot }).__snap);
const shot = (page: Page, name: string) => page.screenshot({ path: `${root}artifacts/look-${name}.png` });
const hold = async (page: Page, key: string, ms: number) => { await page.keyboard.down(key); await page.waitForTimeout(ms); await page.keyboard.up(key); };
const wait = (page: Page, ms: number) => page.waitForTimeout(ms);
/** Where the panel's canvases sit, in screen pixels. */
const canvases = (page: Page) => page.evaluate(() => [...document.querySelectorAll('#hud canvas')].filter((c) => getComputedStyle(c).display !== 'none').map((c) => {
  const r = c.getBoundingClientRect();
  return `${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)}`;
}).join(' | '));
/** V down, picture, V up, picture: returns when done. */
const look = async (page: Page, name: string) => {
  await shot(page, `${name}-a`);
  await page.keyboard.down('KeyV');
  await wait(page, 700);
  await shot(page, `${name}-b-down`);
  await page.keyboard.up('KeyV');
  await wait(page, 1500);
  await shot(page, `${name}-c-back`);
};
type Say = (ok: boolean, what: string) => void;
interface Case { base?: { x: number; z: number; heading?: number }; size?: { width: number; height: number }; fuel?: boolean; run: (page: Page, say: Say) => Promise<void> }

const CASES: Record<string, Case> = {
  maps: {
    run: async (page, say) => {
      await page.waitForFunction(() => (globalThis as unknown as { __snap: Snapshot }).__snap.missions.length > 0, undefined, { timeout: 40_000 });
      await page.keyboard.press('Tab');
      for (const [w, h] of [[1280, 720], [1920, 1080], [800, 600], [700, 900], [390, 844], [2560, 1300], [1280, 720]] as const) {
        await page.setViewportSize({ width: w, height: h });
        await wait(page, 700);
        await shot(page, `map-${w}x${h}`);
        console.log(`      ${w}x${h} canvases: ${await canvases(page)}`);
      }
      await page.keyboard.down('KeyV'); await wait(page, 600);
      await shot(page, 'map-v-held');
      const held = await canvases(page);
      await page.keyboard.up('KeyV'); await wait(page, 700);
      await shot(page, 'map-v-released');
      const after = await canvases(page);
      say(held.split('|').length === 3 && after.split('|').length === 4, `map hides while V is held and comes back: held [${held}] after [${after}]`);
      await page.keyboard.press('KeyC'); await wait(page, 500); await shot(page, 'map-cockpit'); await page.keyboard.press('KeyC');
      await page.keyboard.press('Tab'); await wait(page, 300);
      say((await canvases(page)).split('|').length === 3, 'Tab closes the map');
    },
  },
  'maps-warning': {
    fuel: true,
    run: async (page) => {
      await page.waitForFunction(() => (globalThis as unknown as { __snap: Snapshot }).__snap.missions.length > 0, undefined, { timeout: 40_000 });
      await page.waitForFunction(() => (globalThis as unknown as { __snap: Snapshot }).__snap.heli.fuel < 0.18, undefined, { timeout: 60_000 });
      await page.keyboard.press('Tab');
      for (const [w, h] of [[1280, 720], [800, 600], [390, 844], [1024, 500]] as const) {
        await page.setViewportSize({ width: w, height: h });
        await wait(page, 500);
        await shot(page, `warn-map-${w}x${h}`);
      }
    },
  },
  glide: {
    run: async (page, say) => {
      // Fly north-west with the big map open and follow the arrow's middle on it, frame by frame.
      await hold(page, 'Space', 6000);
      await page.keyboard.down('KeyD');
      await page.waitForFunction(() => (globalThis as unknown as { __snap: Snapshot }).__snap.heli.heading > 5.4, undefined, { polling: 'raf' });
      await page.keyboard.up('KeyD');
      await page.keyboard.press('Tab');
      await page.keyboard.down('KeyW');
      await wait(page, 4000);
      const track = await page.evaluate(async () => {
        const big = [...document.querySelectorAll('#hud canvas')].filter((c) => getComputedStyle(c).display !== 'none').sort((a, b) => b.clientWidth - a.clientWidth)[1] as HTMLCanvasElement;
        const out: [number, number][] = [];
        for (let f = 0; f < 240; f++) {
          await new Promise(requestAnimationFrame);
          const d = big.getContext('2d')!.getImageData(0, 0, big.width, big.height).data;
          let x = 0, y = 0, n = 0;
          for (let i = 0; i < d.length; i += 4) if (d[i] === 0x9f && d[i + 1] === 0xf0 && d[i + 2] === 0xa8) { x += (i / 4) % big.width; y += Math.floor(i / 4 / big.width); n++; }
          out.push([(x / n) * (big.clientWidth / big.width), (y / n) * (big.clientWidth / big.width)]);
        }
        return out;
      });
      await shot(page, 'glide-nw');
      let worst = 0, back = 0;
      for (let i = 1; i < track.length; i++) {
        const dx = track[i]![0] - track[i - 1]![0], dy = track[i]![1] - track[i - 1]![1];
        worst = Math.max(worst, Math.hypot(dx, dy));
        if (dx > 0.3 || dy > 0.3) back++;
      }
      const moved = [track.at(-1)![0] - track[0]![0], track.at(-1)![1] - track[0]![1]];
      say(worst < 2.5, `big map arrow flying NW: moved ${moved.map((v) => v.toFixed(0)).join(',')} screen px in 240 frames, biggest step ${worst.toFixed(2)} px, ${back} steps back over 0.3 px`);
    },
  },
  'v-base': {
    run: async (page) => {
      await hold(page, 'Space', 1500); await wait(page, 2500);
      await look(page, 'v-chase');
      await page.keyboard.press('KeyC'); await wait(page, 800);
      await look(page, 'v-cockpit');
    },
  },
  'v-roof': {
    base: { x: -748, z: -419 },
    run: async (page, say) => {
      await page.keyboard.down('ShiftLeft');
      await page.waitForFunction(() => (globalThis as unknown as { __snap: Snapshot }).__snap.heli.grounded, undefined, { polling: 'raf', timeout: 30_000 });
      await page.keyboard.up('ShiftLeft');
      await wait(page, 1500);
      const s = await snap(page);
      say(s.heli.damage === 0 && s.heli.pos.y - world.heightAt(-748, -419) > 8, `landed on a roof ${(s.heli.pos.y - 1.5 - world.heightAt(-748, -419)).toFixed(1)} m up`);
      await look(page, 'v-roof');
      await page.keyboard.press('KeyC'); await wait(page, 800);
      await look(page, 'v-roof-cockpit');
    },
  },
  'v-bridge': {
    base: { x: 72, z: -949, heading: Math.PI / 2 },
    run: async (page, say) => {
      await page.keyboard.down('ShiftLeft');
      await page.waitForFunction(() => (globalThis as unknown as { __snap: Snapshot }).__snap.heli.pos.y < 6, undefined, { polling: 'raf' });
      await page.keyboard.up('ShiftLeft');
      await wait(page, 1500);
      await page.keyboard.down('KeyW');
      await page.waitForFunction(() => (globalThis as unknown as { __snap: Snapshot }).__snap.heli.pos.x > 100, undefined, { polling: 'raf' });
      await page.keyboard.up('KeyW'); await page.keyboard.down('KeyS');
      await page.waitForFunction(() => (globalThis as unknown as { __snap: Snapshot }).__snap.heli.vel.x < 1, undefined, { polling: 'raf' });
      await page.keyboard.up('KeyS');
      await wait(page, 1500);
      const s = await snap(page);
      say(s.heli.damage === 0, `under the bridge at ${s.heli.pos.x.toFixed(0)},${s.heli.pos.y.toFixed(1)}`);
      await look(page, 'v-under');
      await page.keyboard.press('KeyC'); await wait(page, 800);
      await look(page, 'v-under-cockpit');
    },
  },
  road: {
    // Above a two-way street with nothing beside it, then down on to it.
    base: { x: 1173, z: 85, heading: 1.67 },
    run: async (page, say) => {
      await wait(page, 1000);
      await shot(page, 'road-above');
      await page.keyboard.down('ShiftLeft');
      await page.waitForFunction(() => (globalThis as unknown as { __snap: Snapshot }).__snap.heli.grounded || (globalThis as unknown as { __snap: Snapshot }).__snap.heli.wrecked, undefined, { polling: 'raf', timeout: 30_000 });
      await page.keyboard.up('ShiftLeft');
      const sample = () => page.evaluate((stride) => {
        const w = globalThis as unknown as { __snap: Snapshot };
        const { heli, cars } = w.__snap;
        const near: { i: number; x: number; z: number; d: number }[] = [];
        for (let i = 0; i < cars.length; i += stride) {
          const d = Math.hypot(cars[i]! - heli.pos.x, cars[i + 2]! - heli.pos.z);
          if (d < 60) near.push({ i, x: cars[i]!, z: cars[i + 2]!, d });
        }
        return { near, pos: heli.pos, grounded: heli.grounded, damage: heli.damage };
      }, CAR_STRIDE);
      await wait(page, 25_000);
      const a = await sample();
      await wait(page, 2000);
      const b = await sample();
      await shot(page, 'road-landed');
      await page.keyboard.down('KeyV'); await wait(page, 700); await shot(page, 'road-landed-down'); await page.keyboard.up('KeyV');
      const stopped = b.near.filter((c) => a.near.some((o) => o.i === c.i && Math.hypot(o.x - c.x, o.z - c.z) < 0.2));
      say(b.grounded && stopped.length > 0, `on the road at ${b.pos.x.toFixed(0)},${b.pos.z.toFixed(0)} (damage ${b.damage}): ${stopped.length} of ${b.near.length} cars within 60 m stand still, nearest ${Math.min(...b.near.map((c) => c.d)).toFixed(1)} m`);
      await hold(page, 'Space', 3000);
      await wait(page, 8000);
      const c = await sample();
      const moved = stopped.filter((s) => !c.near.some((o) => o.i === s.i && Math.hypot(o.x - s.x, o.z - s.z) < 1));
      await shot(page, 'road-after');
      say(moved.length >= stopped.length * 0.7, `after take-off ${moved.length} of ${stopped.length} stopped cars have moved on`);
    },
  },
  patient: {
    run: async (page) => {
      await page.waitForFunction(() => (globalThis as unknown as { __snap: Snapshot }).__snap.missions.length > 0, undefined, { timeout: 40_000 });
      const t = (await snap(page)).missions[0]!.target;
      await hold(page, 'Space', 3000);
      // Turn to face the patient and fly there at a modest height.
      const turnTo = async () => {
        for (let i = 0; i < 200; i++) {
          const { heli } = await snap(page);
          const off = Math.atan2(Math.sin(Math.atan2(t.x - heli.pos.x, -(t.z - heli.pos.z)) - heli.heading), Math.cos(Math.atan2(t.x - heli.pos.x, -(t.z - heli.pos.z)) - heli.heading));
          if (Math.abs(off) < 0.06) break;
          await hold(page, off > 0 ? 'KeyD' : 'KeyA', Math.min(200, Math.abs(off) * 500));
          await wait(page, 150);
        }
      };
      await hold(page, 'Space', 2500);
      for (const distance of [250, 120, 60, 35]) {
        await turnTo();
        await page.keyboard.down('KeyW');
        await page.waitForFunction(({ x, z, d }) => { const h = (globalThis as unknown as { __snap: Snapshot }).__snap.heli; return Math.hypot(h.pos.x - x, h.pos.z - z) < d + Math.hypot(h.vel.x, h.vel.z) * 1.2; }, { x: t.x, z: t.z, d: distance }, { polling: 'raf', timeout: 60_000 }).catch(() => {});
        await page.keyboard.up('KeyW');
        await hold(page, 'KeyS', 500);
        await wait(page, 1500);
        await turnTo();
        await wait(page, 1000);
        await shot(page, `patient-${distance}`);
        await page.keyboard.press('KeyC'); await wait(page, 500); await shot(page, `patient-${distance}-cockpit`); await page.keyboard.press('KeyC');
        if (distance === 120) await hold(page, 'ShiftLeft', 2000);
      }
    },
  },
};

await mkdir(`${root}artifacts`, { recursive: true });
const wanted = process.argv.slice(2);
const names = Object.keys(CASES).filter((n) => !wanted.length || wanted.includes(n));
const servers = { false: await serveApp(false), true: await serveApp(true) };
const browser = await chromium.launch({ channel: 'chrome' });
try {
  await Promise.all(names.map(async (name) => {
    const { base, fuel = false, size = { width: 1280, height: 720 }, run } = CASES[name]!;
    const context = await browser.newContext({ viewport: size });
    const problems: string[] = [];
    const say: Say = (ok, what) => { console.log(`[${name}] ${ok ? 'PASS' : 'FAIL'}  ${what}`); if (!ok) process.exitCode = 1; };
    const page = await context.newPage();
    try {
      page.on('pageerror', (e) => problems.push(e.message));
      page.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !m.text().includes('willReadFrequently')) problems.push(m.text()); });
      if (base) await page.route('**/world/places.json*', (route) => route.fulfill({ json: world.places.map((q) => (q.kind === 'base' ? { ...q, pos: { x: base.x, y: world.heightAt(base.x, base.z), z: base.z }, heading: base.heading ?? 0 } : q)) }));
      await page.goto(`${servers[`${fuel}`].resolvedUrls!.local[0]!}?seed=1`);
      await page.waitForSelector('html[data-state="ready"]', { state: 'attached', timeout: 60_000 });
      await run(page, say);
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
