// Shared by the M5 tests (river rescue and getaway car): the real app, real keys, and a pilot that can
// follow something that moves. Test-only hooks: the snapshot, the events and the picture's camera.
import type { Page } from '@playwright/test';
import type { Chaser, GameEvent, Heli, Mission, Raft, Snapshot } from '../../src/contracts/index.ts';
import { createDeckFinder, createPrismFinder } from '../../src/sim/buildings.ts';
import { clearView } from '../../src/sim/missions/pursuit.ts';
import { highest } from '../../src/sim/testCalls.ts';
import { root } from './harness.ts';
import { game, serveApp, world, type Size } from './keys.ts';

const parts = createPrismFinder(world), decks = createDeckFinder(world);
export const finder = { world, findPrisms: (x: number, z: number, r: number) => [...parts(x, z, r), ...decks(x, z, r)] };

export interface State {
  tick: number; heli: Heli; missions: Mission[]; money: number; reputation: number;
  rafts: Raft[]; chasers: Chaser[]; people: number[];
  cam: { pos: number[]; view: number[]; proj: number[] } | null;
  panel: string;
}
export const state = (page: Page): Promise<State> => page.evaluate(() => {
  const g = globalThis as unknown as { __snap: Snapshot; __cam?: { position: { toArray(): number[] }; matrixWorldInverse: { elements: number[] }; projectionMatrix: { elements: number[] } } };
  const s = g.__snap, c = g.__cam;
  const people: number[] = [];
  for (let i = 0; i < s.people.length; i += 4) if (s.people[i] === s.people[i]) people.push(s.people[i]!, s.people[i + 1]!, s.people[i + 2]!, s.people[i + 3]!);
  return {
    tick: s.tick, heli: s.heli, missions: [...s.missions], money: s.money, reputation: s.reputation, rafts: [...s.rafts], chasers: [...s.chasers], people,
    cam: c ? { pos: c.position.toArray(), view: [...c.matrixWorldInverse.elements], proj: [...c.projectionMatrix.elements] } : null,
    panel: document.querySelector('[role=img]')?.getAttribute('aria-label') ?? '',
  };
});

export const app = (edits: [string, string, string][] = [], tag = 'new') =>
  serveApp([['/src/render/view.ts', "let look: Parameters<typeof heli.setLook>[0] = pilot ? 'cockpit' : 'outside';", "(globalThis as any).__cam = camera; let look: Parameters<typeof heli.setLook>[0] = pilot ? 'cockpit' : 'outside';"], ...edits], tag);

/** Where a point is in the picture, −1…1, and whether it is in front. */
export const project = (s: State, p: { x: number; y: number; z: number }) => {
  const mul = (m: number[], v: number[]) => [0, 1, 2, 3].map((r) => m[r]! * v[0]! + m[r + 4]! * v[1]! + m[r + 8]! * v[2]! + m[r + 12]! * v[3]!);
  const e = mul(s.cam!.view, [p.x, p.y, p.z, 1]), c = mul(s.cam!.proj, e);
  return { x: c[0]! / c[3]!, y: c[1]! / c[3]!, front: e[2]! < 0 };
};
/** Could somebody see it on the screen: in the picture and nothing solid between it and the camera. */
export const onScreen = (s: State, p: { x: number; y: number; z: number }) => {
  const q = project(s, p);
  const [x, y, z] = s.cam!.pos;
  return q.front && Math.abs(q.x) < 1 && Math.abs(q.y) < 1 && clearView(finder, { x: x!, y: y!, z: z! }, { x: p.x, y: p.y + 1.2, z: p.z });
};

export interface Goal { x: number; z: number; y: number; vx?: number; vz?: number; max?: number; land?: boolean }
export class Keys {
  held = new Set<string>();
  page: Page;
  constructor(page: Page) { this.page = page; }
  async set(code: string, on: boolean) {
    if (on === this.held.has(code)) return;
    if (on) { this.held.add(code); await this.page.keyboard.down(code); } else { this.held.delete(code); await this.page.keyboard.up(code); }
  }
  async release() { for (const c of [...this.held]) await this.set(c, false); }
  /** One look and one correction towards a goal that may move. `lift` overrides the height control. */
  async steer(s: State, g: Goal, lift?: -1 | 0 | 1) {
    const h = s.heli, dx = g.x - h.pos.x, dz = g.z - h.pos.z, far = Math.hypot(dx, dz), max = g.max ?? 45;
    const sin = Math.sin(h.heading), cos = Math.cos(h.heading);
    let wx = dx * 0.45, wz = dz * 0.45;
    const w = Math.hypot(wx, wz);
    if (w > max) { wx *= max / w; wz *= max / w; }
    wx += g.vx ?? 0; wz += g.vz ?? 0;
    const ex = wx - h.vel.x, ez = wz - h.vel.z;
    const ahead = ex * sin - ez * cos, right = ex * cos + ez * sin;
    const off = Math.atan2(Math.sin(Math.atan2(dx, -dz) - h.heading), Math.cos(Math.atan2(dx, -dz) - h.heading));
    const climbing = h.pos.y < g.y - 8 && far > 60;
    await this.set('KeyD', far > 40 && off > 0.12);
    await this.set('KeyA', far > 40 && off < -0.12);
    await this.set('KeyW', !climbing && ahead > 0.6);
    await this.set('KeyS', !climbing && ahead < -0.6);
    await this.set('KeyE', !climbing && right > 0.6);
    await this.set('KeyQ', !climbing && right < -0.6);
    const up = lift ?? (h.pos.y < g.y - 0.6 ? 1 : h.pos.y > g.y + 0.8 ? -1 : 0);
    await this.set('Space', up === 1);
    await this.set('ShiftLeft', up === -1);
  }
}

export interface Ctl { page: Page; keys: Keys; problems: string[]; name: string; say(ok: boolean, what: string): void; note(what: string): void; shot(n: string): Promise<void>; radio(label: string): Promise<void>; close(): Promise<void> }
export const open = async (browser: Parameters<typeof game>[0], url: string, name: string, opts: { save?: string; query?: string; size?: Size } = {}): Promise<Ctl> => {
  const k = await game(browser, url, opts);
  let told = 0;
  const note = (what: string) => console.log(`[${name}] ${what}`);
  return {
    page: k.page, keys: new Keys(k.page), problems: k.problems, name, note,
    say: (ok, what) => { note(`${ok ? 'PASS' : 'FAIL'}  ${what}`); if (!ok) process.exitCode = 1; },
    shot: async (n) => { await k.page.screenshot({ path: `${root}artifacts/v5-${name}-${n}.png` }); },
    radio: async (label) => {
      const all = await k.page.evaluate(() => (globalThis as unknown as { __events: GameEvent[] }).__events.filter((e) => 'text' in e || e.t === 'splash' || e.t === 'crash' || e.t === 'caught' || e.t === 'spotted' || e.t === 'lostSight').map((e) => ('text' in e ? `"${e.text}"` : e.t)));
      const lines = all.slice(told); told = all.length;
      note(`<${label}> radio: ${lines.join(' ') || '-'} | panel: ${(await state(k.page)).panel}`);
    },
    close: async () => { if (k.problems.length) { note(`FAIL console: ${k.problems.join(' | ')}`); process.exitCode = 1; } else note('console clean'); await k.context.close(); },
  };
};

/** Polls until `test` is true; false after `seconds`. */
export const until = async (page: Page, test: (s: State) => boolean, seconds: number) => {
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end) { if (test(await state(page))) return true; await page.waitForTimeout(100); }
  return false;
};
/** Speed of the first raft, from two looks. */
export const raftTracker = () => {
  let last: { t: number; x: number; z: number } | null = null, vx = 0, vz = 0;
  return (s: State) => {
    const r = s.rafts[0];
    if (!r) return null;
    if (last && s.tick - last.t >= 30) { vx = ((r.pos.x - last.x) * 60) / (s.tick - last.t); vz = ((r.pos.z - last.z) * 60) / (s.tick - last.t); last = { t: s.tick, x: r.pos.x, z: r.pos.z }; }
    last ??= { t: s.tick, x: r.pos.x, z: r.pos.z };
    return { ...r.pos, vx, vz };
  };
};
/** Flies to a point or a moving thing until `done`. */
export const chaseTo = async (k: Ctl, goal: (s: State) => Goal | null, done: (s: State) => boolean, seconds: number, lift?: (s: State) => -1 | 0 | 1 | undefined) => {
  const end = Date.now() + seconds * 1000;
  let s = await state(k.page);
  while (Date.now() < end) {
    s = await state(k.page);
    if (s.heli.wrecked || done(s)) break;
    const g = goal(s);
    if (!g) break;
    await k.keys.steer(s, g, lift?.(s));
    await k.page.waitForTimeout(30);
  }
  await k.keys.release();
  return state(k.page);
};
/** Up, over everything in between, to a place (which may move), at a height above the ground. */
export const travel = async (k: Ctl, to: (s: State) => Goal | null, within: number, seconds = 90) => {
  let s = await state(k.page);
  const first = to(s)!;
  const cruise = Math.max(highest(world, s.heli.pos, first) + 15, first.y);
  await chaseTo(k, (q) => ({ x: q.heli.pos.x, z: q.heli.pos.z, y: cruise }), (q) => q.heli.pos.y > cruise - 3, 30);
  s = await chaseTo(k, (q) => { const g = to(q); return g && { ...g, y: cruise }; }, (q) => { const g = to(q)!; return Math.hypot(g.x - q.heli.pos.x, g.z - q.heli.pos.z) < within; }, seconds);
  return s;
};
