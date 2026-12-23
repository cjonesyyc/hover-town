// Shared by the career tests: the real app at its normal address, driven by real key presses.
// Test-only hook, added as the server serves the files (game code is not touched): the snapshot and the events.
import { mkdir } from 'node:fs/promises';
import { chromium, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { createServer } from 'vite';
import type { GameEvent, Heli, Mission, Snapshot } from '../../src/contracts/index.ts';
import { highest } from '../../src/sim/testCalls.ts';
import { loadWorldFromDisk } from '../../src/world/disk.ts';
import { root } from './harness.ts';

export const world = await loadWorldFromDisk();
export const base = world.places.find((p) => p.kind === 'base')!;
export const KEY = 'chinook-career';
export interface Size { width: number; height: number }
export const WIDE: Size = { width: 1280, height: 720 };
export const NARROW: Size = { width: 800, height: 600 };

/** `edits` shortens clocks and the like, to reach rare states: [file ending, from, to]. */
export const serveApp = async (edits: [string, string, string][] = [], tag = 'plain') => {
  await mkdir(`${root}artifacts`, { recursive: true });
  const server = await createServer({
    root, logLevel: 'warn', server: { port: 0, host: '127.0.0.1', hmr: false }, cacheDir: `${process.env.SCRATCH ?? '/private/tmp'}/vite-keys-${tag}`,
    plugins: [{
      name: 'e2e-keys', enforce: 'pre',
      transform: (code, id) => {
        let out = code;
        if (id.endsWith('/src/app/loop.ts')) out = out.replace('return { prev, curr, alpha', '(globalThis as any).__snap = curr; ((globalThis as any).__events ??= []).push(...events); return { prev, curr, alpha');
        for (const [file, from, to] of edits) if (id.endsWith(file)) {
          if (!out.includes(from)) throw new Error(`edit not found: ${from}`);
          out = out.replace(from, to);
        }
        return out === code ? null : out;
      },
    }],
  });
  await server.listen();
  return { url: server.resolvedUrls!.local[0]!, close: () => server.close() };
};
export const launch = () => chromium.launch({ channel: 'chrome' });

export interface Seen { tick: number; heli: Heli; missions: Mission[]; money: number; reputation: number; shop: Snapshot['shop']; fires: Snapshot['fires'] }
export const snap = (page: Page): Promise<Seen> => page.evaluate(() => {
  const s = (globalThis as unknown as { __snap: Snapshot }).__snap;
  return { tick: s.tick, heli: s.heli, missions: [...s.missions], money: s.money, reputation: s.reputation, shop: s.shop, fires: s.fires };
});
export const events = (page: Page) => page.evaluate(() => (globalThis as unknown as { __events: GameEvent[] }).__events);
export const panel = (page: Page) => page.evaluate(() => document.querySelector('[role=img]')?.getAttribute('aria-label') ?? '');
export const stored = (page: Page) => page.evaluate((k) => localStorage.getItem(k), KEY);

export const game = async (browser: Browser, url: string, { save, query = '', size = WIDE, context }: { save?: string; query?: string; size?: Size; context?: BrowserContext } = {}) => {
  const own = context ?? (await browser.newContext({ viewport: size }));
  const page = await own.newPage();
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('response', (r) => { if (r.status() >= 400 && !r.url().endsWith('/favicon.ico')) problems.push(`${r.status()} ${r.url()}`); });
  page.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !m.location().url.endsWith('/favicon.ico')) problems.push(`${m.text()} ${m.location().url}`); });
  if (save !== undefined) {
    // A same-origin page without the game, so nothing writes over the save before the game reads it.
    await page.goto(`${url}package.json`);
    await page.evaluate(([k, v]) => localStorage.setItem(k!, v!), [KEY, save]);
  }
  await page.goto(`${url}${query || '?play=1'}`);
  await ready(page);
  return { page, problems, context: own };
};
export const ready = (page: Page) => page.waitForSelector('html[data-state="ready"]', { state: 'attached', timeout: 60_000 });
export const waitFor = async (page: Page, test: (s: Seen) => boolean, seconds: number) => {
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end) { if (test(await snap(page))) return true; await page.waitForTimeout(100); }
  return false;
};
export const shot = (page: Page, name: string) => page.screenshot({ path: `${root}artifacts/v3-${name}.png` });
export const hold = async (page: Page, code: string, ms: number) => { await page.keyboard.down(code); await page.waitForTimeout(ms); await page.keyboard.up(code); };

/** Says what the radio said since the last call, and what the panel reads. */
export const teller = (tag: string, page: Page) => {
  let told = 0;
  return async (label: string) => {
    const all = (await events(page)).filter((e) => 'text' in e);
    const lines = all.slice(told).map((e) => `"${(e as { text: string }).text}"`);
    told = all.length;
    console.log(`[${tag}] <${label}> said: ${lines.join(' ') || '-'}\n[${tag}]    panel: ${await panel(page)}`);
  };
};

export interface Goal { x: number; z: number; y: number; land?: boolean; max?: number; tol?: number }
export const fly = async (page: Page, goal: Goal, seconds = 90, stop?: (s: Seen) => boolean) => {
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
    if (h.wrecked || stop?.(s)) break;
    const dx = goal.x - h.pos.x, dz = goal.z - h.pos.z, far = Math.hypot(dx, dz);
    const sin = Math.sin(h.heading), cos = Math.cos(h.heading);
    const max = goal.max ?? 45;
    const want = (d: number, cap: number) => Math.max(-cap, Math.min(cap, d * 0.45));
    const ahead = want(dx * sin - dz * cos, max) - (h.vel.x * sin - h.vel.z * cos);
    const right = want(dx * cos + dz * sin, Math.min(15, max)) - (h.vel.x * cos + h.vel.z * sin);
    if (far < 2.5 && Math.hypot(h.vel.x, h.vel.z) < 1.5) over = true;
    if (over && (goal.land ? h.grounded : Math.abs(goal.y - h.pos.y) < (goal.tol ?? 3))) break;
    const off = Math.atan2(Math.sin(Math.atan2(dx, -dz) - h.heading), Math.cos(Math.atan2(dx, -dz) - h.heading));
    const climbing = h.pos.y < goal.y - 8 && !over && far > 30;
    await set('KeyD', far > 60 && off > 0.12);
    await set('KeyA', far > 60 && off < -0.12);
    await set('KeyW', !climbing && ahead > 0.8);
    await set('KeyS', !climbing && ahead < -0.8);
    await set('KeyE', !climbing && right > 0.8);
    await set('KeyQ', !climbing && right < -0.8);
    await set('Space', (!over || !goal.land) && h.pos.y < goal.y - 0.5);
    await set('ShiftLeft', over && goal.land ? !h.grounded : h.pos.y > goal.y + 0.8);
    await page.waitForTimeout(25);
  }
  for (const code of [...held]) await set(code, false);
  return snap(page);
};

/** Up, across above everything in between, and down to `y`. */
export const go = async (page: Page, to: { x: number; z: number }, y: number, max = 45, seconds = 90) => {
  const h = (await snap(page)).heli;
  if (Math.hypot(to.x - h.pos.x, to.z - h.pos.z) > 60) {
    const cruise = Math.max(highest(world, h.pos, to) + 15, y);
    await fly(page, { x: h.pos.x, z: h.pos.z, y: cruise }, 40);
    await fly(page, { ...to, y: cruise, max }, seconds);
  }
  return fly(page, { ...to, y, max: 12 }, 60);
};
export const landAt = async (page: Page, to: { x: number; z: number }, y = world.heightAt(to.x, to.z)) => {
  await go(page, to, y + 30);
  return fly(page, { ...to, y: y + 1.5, land: true, max: 8 }, 45);
};
/** Straight down onto the base pad, where the game starts. */
export const landHere = async (page: Page) => {
  await page.keyboard.down('ShiftLeft');
  const ok = await waitFor(page, (s) => s.heli.grounded, 40);
  await page.keyboard.up('ShiftLeft');
  await page.waitForTimeout(500);
  return ok;
};

export type Say = (ok: boolean, what: string) => void;
export const sayer = (tag: string): Say => (ok, what) => { console.log(`[${tag}] ${ok ? 'PASS' : 'FAIL'}  ${what}`); if (!ok) process.exitCode = 1; };
/** Runs the named cases (all when none are named), `atOnce` at a time. */
export const runCases = async (cases: Record<string, () => Promise<void>>, atOnce = 3) => {
  const wanted = process.argv.slice(2);
  const queue = Object.entries(cases).filter(([n]) => !wanted.length || wanted.includes(n));
  await Promise.all(Array.from({ length: atOnce }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      try { await next[1](); } catch (e) { sayer(next[0])(false, (e as Error).stack ?? String(e)); }
    }
  }));
};
