// node tests/e2e/m0.ts   Live controls and error page in installed Chrome. Starts and stops its own server.
// Screenshots go to artifacts/m0-*.png.
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium, type Page } from '@playwright/test';
import { createServer } from 'vite';
import { mixHeading, type Heli, type Snapshot } from '../../src/contracts/index.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
await mkdir(`${root}artifacts`, { recursive: true });

// Test-only hook, added as the server serves the file: publishes the latest snapshot. Game code is not touched.
const HOOK = 'return { prev, curr, alpha';
let hooked = false;
const server = await createServer({
  root, logLevel: 'warn', server: { port: 0, host: '127.0.0.1', hmr: false },
  plugins: [{
    name: 'e2e-snapshot', enforce: 'pre',
    transform(code, id) {
      if (!id.endsWith('/src/app/loop.ts')) return null;
      if (!code.includes(HOOK)) throw new Error('e2e hook point is missing from src/app/loop.ts');
      hooked = true;
      return code.replace(HOOK, `(globalThis as any).__snap = curr; ${HOOK}`);
    },
  }],
});
await server.listen();
const url = server.resolvedUrls!.local[0]!;
const browser = await chromium.launch({ channel: 'chrome' });

const expect = (ok: boolean, what: string) => { if (!ok) throw new Error(what); };
const heli = (page: Page) => page.evaluate(() => (globalThis as unknown as { __snap: Snapshot }).__snap.heli);
const speed = (h: Heli) => Math.hypot(h.vel.x, h.vel.y, h.vel.z);
/** Movement from a to b, split into the starting heading's forward, right and up. */
const moved = (a: Heli, b: Heli) => {
  const dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z;
  const sin = Math.sin(a.heading), cos = Math.cos(a.heading);
  return { forward: dx * sin - dz * cos, right: dx * cos + dz * sin, up: b.pos.y - a.pos.y, turn: mixHeading(a.heading, b.heading, 1) - a.heading };
};
const hold = async (page: Page, key: string, ms = 800) => {
  const before = await heli(page);
  await page.keyboard.down(key);
  await page.waitForTimeout(ms);
  const after = await heli(page);
  await page.keyboard.up(key);
  return moved(before, after);
};
/** Pixels in the helicopter's body red, which nothing else in the fake world shares. Update the thresholds if its paint changes. */
const redPixels = async (page: Page, path: string) => {
  const png = (await page.screenshot({ path: `${root}artifacts/${path}` })).toString('base64');
  return page.evaluate(async (data) => {
    const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
    const ctx = new OffscreenCanvas(img.width, img.height).getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const p = ctx.getImageData(0, 0, img.width, img.height).data;
    let n = 0;
    for (let i = 0; i < p.length; i += 4) if (p[i]! > 90 && p[i + 1]! < 40 && p[i + 2]! < 70) n++;
    return n;
  }, png);
};

type Case = { name: string; query?: string; init?: () => void; errorPage?: boolean; run: (page: Page) => Promise<string | void> };
const KEYS: [string, 'forward' | 'right' | 'up' | 'turn', 1 | -1][] = [
  ['KeyW', 'forward', 1], ['KeyS', 'forward', -1], ['KeyD', 'turn', 1], ['KeyA', 'turn', -1],
  ['KeyE', 'right', 1], ['KeyQ', 'right', -1], ['Space', 'up', 1], ['ShiftLeft', 'up', -1], ['ShiftRight', 'up', -1],
];
const cases: Case[] = [
  ...KEYS.map(([key, axis, sign]): Case => ({
    name: `${key} moves ${axis} ${sign > 0 ? '+' : '-'}`,
    run: async (page) => {
      const d = await hold(page, key);
      expect(d[axis] * sign > (axis === 'turn' ? 0.2 : 1), `${axis} changed by ${d[axis].toFixed(2)}`);
      return `${axis} ${d[axis].toFixed(2)}`;
    },
  })),
  {
    name: 'C switches camera and back',
    run: async (page) => {
      const far = await redPixels(page, 'm0-camera-chase.png');
      await page.keyboard.press('KeyC');
      await page.waitForTimeout(200);
      const near = await redPixels(page, 'm0-camera-cockpit.png');
      await page.keyboard.press('KeyC');
      await page.waitForTimeout(200);
      const again = await redPixels(page, 'm0-camera-chase.png');
      // The cockpit view hides the helicopter.
      expect(far > 50 && near < far / 10 && again > 50, `helicopter pixels chase ${far}, cockpit ${near}, chase again ${again}`);
      return `helicopter pixels ${far} -> ${near} -> ${again}`;
    },
  },
  {
    name: 'Tab and Shift+Tab keep focus',
    run: async (page) => {
      await page.evaluate(() => {
        for (const id of ['a', 'b']) document.body.append(Object.assign(document.createElement('button'), { id }));
        document.getElementById('a')!.focus();
      });
      for (const key of ['Tab', 'Shift+Tab']) {
        await page.keyboard.press(key);
        const id = await page.evaluate(() => document.activeElement?.id);
        expect(id === 'a', `${key} moved focus to "${id}"`);
      }
    },
  },
  {
    name: 'held key is dropped when the window loses focus',
    run: async (page) => {
      await page.evaluate(() => document.body.append(document.createElement('iframe')));
      await page.keyboard.down('KeyW');
      await page.waitForTimeout(500);
      expect(speed(await heli(page)) > 1, 'W did not move the helicopter');
      // Focusing a frame fires a real blur on the window; W is never released.
      await page.evaluate(() => document.querySelector('iframe')!.contentWindow!.focus());
      await page.waitForTimeout(4000);
      const left = speed(await heli(page));
      expect(left < 1, `still moving at ${left.toFixed(1)} m/s`);
      return `speed ${left.toFixed(1)} m/s after blur`;
    },
  },
  {
    name: 'letter released while Cmd is held is not stuck',
    run: async (page) => {
      await page.keyboard.down('KeyW');
      await page.waitForTimeout(300);
      expect(speed(await heli(page)) > 1, 'W did not move the helicopter');
      // Real macOS sends no key-up for W here, so none is sent.
      await page.keyboard.down('Meta');
      await page.keyboard.up('Meta');
      await page.waitForTimeout(4000);
      const left = speed(await heli(page));
      expect(left < 1, `still moving at ${left.toFixed(1)} m/s`);
    },
  },
  {
    name: 'gamepad sticks',
    init: () => {
      navigator.getGamepads = () => [{ mapping: 'standard', axes: [1, -1, 0, -1], buttons: [] } as unknown as Gamepad];
    },
    run: async (page) => {
      const before = await heli(page);
      await page.waitForTimeout(800);
      const d = moved(before, await heli(page));
      expect(d.turn > 0.2 && d.up > 1 && Math.hypot(d.forward, d.right) > 1, JSON.stringify(d));
    },
  },
  {
    name: 'window resize',
    run: async (page) => {
      await page.setViewportSize({ width: 800, height: 900 });
      await page.waitForTimeout(200);
      const size = await page.evaluate(() => { const c = document.getElementById('view') as HTMLCanvasElement; return `${c.width}x${c.height}`; });
      expect(size === '800x900', `canvas is ${size}`);
      await page.screenshot({ path: `${root}artifacts/m0-resized.png` });
    },
  },
  ...[['unknown scene', '?scene=nope', /Unknown scene "nope".*fake/], ['bad seed', '?seed=abc', /seed/]].map(([name, query, text]): Case => ({
    name: `${name as string} shows a readable error`, query: query as string, errorPage: true,
    run: async (page) => {
      const box = page.getByRole('alert');
      expect(await box.isVisible(), 'no error box');
      const message = (await box.textContent()) ?? '';
      expect((text as RegExp).test(message), `message was "${message}"`);
      if (name === 'unknown scene') await page.screenshot({ path: `${root}artifacts/m0-error.png` });
      return message;
    },
  })),
];

const began = performance.now();
try {
  await Promise.all(cases.map(async ({ name, query = '', init, errorPage, run }) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const problems: string[] = [];
    try {
      const page = await context.newPage();
      page.on('pageerror', (e) => problems.push(e.message));
      page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
      if (init) await page.addInitScript(init);
      await page.goto(url + (query || '?world=fake'));
      await page.waitForSelector(`html[data-state="${errorPage ? 'error' : 'ready'}"]`, { state: 'attached', timeout: 20_000 });
      const note = await run(page);
      expect(problems.length === 0, `console errors: ${problems.join(' | ')}`);
      console.log(`PASS  ${name}${note ? `  (${note})` : ''}`);
    } catch (e) {
      console.log(`FAIL  ${name}  ${(e as Error).message}${problems.length ? `  [${problems.join(' | ')}]` : ''}`);
      process.exitCode = 1;
    } finally {
      await context.close();
    }
  }));
  if (!hooked) { console.log('FAIL  snapshot hook never applied'); process.exitCode = 1; }
} finally {
  await browser.close();
  await server.close();
}
console.log(`${cases.length} cases in ${((performance.now() - began) / 1000).toFixed(1)}s`);
