// The real map in the real view and sim. See harness.ts for how it is served.
//   ?cam=x,y,z&look=x,y,z&fov=60   a fixed view without the HUD
//   ?follow=chase|cockpit          the helicopter's own camera, with the HUD
import type { Input, Snapshot } from '../../src/contracts/index.ts';
import type { FixedCamera } from '../../src/contracts/view.ts';
import { createLoop } from '../../src/app/loop.ts';
import { pixelScale } from '../../src/render/retro.ts';
import { createView } from '../../src/render/index.ts';
import { createSim } from '../../src/sim/index.ts';
import { arrived, IDLE, steer, type Goal } from './pilot.ts';
import { loadWorld } from '../../src/world/load.ts';

const params = new URLSearchParams(location.search);
const vec = (name: string) => {
  const [x = 0, y = 0, z = 0] = (params.get(name) ?? '').split(',').map(Number);
  return { x, y, z };
};
const fixed: FixedCamera | undefined = params.has('cam') ? { pos: vec('cam'), lookAt: vec('look'), fov: Number(params.get('fov') ?? 60) } : undefined;
const base = new URL(params.get('world') ?? '/world/', location.href);

const t0 = performance.now();
const world = await loadWorld(async (name) => {
  const res = await fetch(new URL(name, base));
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
  return res.arrayBuffer();
});
const fetched = performance.now();
const hud = fixed ? document.createElement('div') : document.getElementById('hud')!;
const view = createView(document.getElementById('view') as HTMLCanvasElement, hud, world, fixed);
view.setCamera(params.get('follow') === 'cockpit' ? 'cockpit' : 'chase');
view.resize(innerWidth, innerHeight);
const sim = createSim(world, Number(params.get('seed') ?? 1), params.get('save') ?? undefined);
let last: Snapshot = sim.step(IDLE);
await view.ready();
const ready = performance.now();

const frame = () => new Promise<number>(requestAnimationFrame);
const draw = (prev: Snapshot) => view.render({ prev, curr: last, alpha: 1, events: last.events });
draw(last);

const share = (list: number[], p: number) => [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * p))] ?? 0;

const game = {
  load: { fetchMs: fetched - t0, viewMs: ready - fetched, sinceNavigationMs: ready },
  heli: () => last.heli,
  snap: () => ({ missions: [...last.missions], fires: last.fires.length, shop: last.shop }),
  stats: () => view.stats(),
  /** Draws `n` frames without moving time, so meshes and textures can finish. */
  settle: async (n = 120) => {
    for (let i = 0; i < n; i++) { await frame(); draw(last); }
    return view.stats();
  },
  /**
   * Moves the fixed camera `step` metres a frame and returns the share of picture pixels that shimmer:
   * those that jump away from both the frame before and the frame after, in the same direction.
   * Only the given part of the picture counts (shares of its size): things rushing past nearby change every frame anyway.
   * Lays them over the page in magenta, stronger where it happens often.
   */
  glide: async (step: [number, number, number], [x0, y0, x1, y1]: [number, number, number, number], frames = 60) => {
    const canvas = document.getElementById('view') as HTMLCanvasElement;
    const scale = pixelScale(canvas.height), w = Math.floor(canvas.width / scale), h = Math.floor(canvas.height / scale);
    const ctx = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })!;
    ctx.imageSmoothingEnabled = false;
    const seen: Uint8ClampedArray[] = [];
    let jumps = 0;
    const heat = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < frames; i++) {
      for (const p of [fixed!.pos, fixed!.lookAt]) { p.x += step[0]; p.y += step[1]; p.z += step[2]; }
      await frame();
      draw(last);
      ctx.drawImage(canvas, 0, 0, w * scale, h * scale, 0, 0, w, h);
      seen.push(ctx.getImageData(0, 0, w, h).data);
      const [a, b, c] = seen.slice(-3);
      if (!a || !b || !c) continue;
      const light = (d: Uint8ClampedArray, k: number) => 0.3 * d[k]! + 0.59 * d[k + 1]! + 0.11 * d[k + 2]!;
      for (let y = Math.round(y0 * h); y < Math.round(y1 * h); y++) for (let x = Math.round(x0 * w); x < Math.round(x1 * w); x++) {
        const k = (y * w + x) * 4;
        const m = light(b, k), back = m - light(a, k), on = m - light(c, k);
        // Dithering alone moves a pixel by up to 8.
        if (back * on > 0 && Math.min(Math.abs(back), Math.abs(on)) > 16) { jumps++; heat[k] = heat[k + 2] = 255; heat[k + 3] = heat[k + 3]! + 24; }
      }
      seen.splice(0, seen.length - 2);
    }
    ctx.putImageData(new ImageData(heat, w, h), 0, 0);
    const over = Object.assign(document.createElement('canvas'), { id: 'heat', width: w, height: h });
    over.getContext('2d')!.drawImage(ctx.canvas, 0, 0);
    over.style.cssText = `position:fixed;left:0;top:0;width:${w * scale}px;height:${h * scale}px;image-rendering:pixelated;z-index:9`;
    document.body.append(over);
    return jumps / (w * h * (x1 - x0) * (y1 - y0) * (frames - 2));
  },
  /** Flies the goals at full speed without drawing, drawing only the last `tail` steps. */
  fly: async (goals: Goal[], tail = 90, seconds = 180) => {
    const events: string[] = [];
    let next = 0;
    const step = (input: Input) => {
      const prev = last;
      last = sim.step(input);
      events.push(...last.events.map((e) => e.t));
      return prev;
    };
    for (let i = 0; i < seconds * 60 && next < goals.length; i++) {
      step(steer(last.heli, goals[next]!));
      if (arrived(last.heli, goals[next]!)) next++;
    }
    for (let i = 0; i < tail; i++) {
      const prev = step(IDLE);
      await frame();
      draw(prev);
    }
    return { reached: next, events, heli: last.heli };
  },
  /** Real-time flight through the app's own loop, timing every frame. The goals repeat until time is up. */
  run: async (goals: Goal[], seconds: number) => {
    let next = 0;
    const events: string[] = [];
    const advance = createLoop(
      { save: sim.save, step: (i) => (last = sim.step(i)) },
      () => {
        if (arrived(last.heli, goals[next % goals.length]!)) next++;
        return steer(last.heli, goals[next % goals.length]!);
      },
    );
    const gaps: number[] = [], cpu: number[] = [], long: number[] = [];
    const observer = new PerformanceObserver((list) => long.push(...list.getEntries().map((e) => e.duration)));
    observer.observe({ entryTypes: ['longtask'] });
    let calls = 0, triangles = 0, damage = 0, distance = 0, previous = await frame();
    let was = last.heli.pos;
    const began = previous;
    while (previous - began < seconds * 1000) {
      const now = await frame();
      gaps.push(now - previous);
      const start = performance.now();
      const f = advance((now - previous) / 1000);
      view.render(f);
      cpu.push(performance.now() - start);
      previous = now;
      events.push(...f.events.map((e) => e.t));
      const n = view.stats();
      calls = Math.max(calls, n.drawCalls);
      triangles = Math.max(triangles, n.triangles);
      damage = Math.max(damage, last.heli.damage);
      distance += Math.hypot(last.heli.pos.x - was.x, last.heli.pos.z - was.z);
      was = last.heli.pos;
    }
    observer.disconnect();
    const detail = view as unknown as { times?: object; memory?: () => object };
    return {
      frames: gaps.length, seconds, distance, goalsReached: next, damage, events,
      drawCallsMax: calls, trianglesMax: triangles,
      gapMs: { median: share(gaps, 0.5), p95: share(gaps, 0.95), p99: share(gaps, 0.99), max: share(gaps, 1), over20: gaps.filter((g) => g > 20).length, over33: gaps.filter((g) => g > 33.4).length },
      cpuMs: { median: share(cpu, 0.5), p95: share(cpu, 0.95), p99: share(cpu, 0.99), max: share(cpu, 1), over8: cpu.filter((v) => v > 8).length },
      longTasksMs: long, times: detail.times, memory: detail.memory?.(),
    };
  },
};
export type Game = typeof game;
(globalThis as unknown as { game: Game }).game = game;
document.documentElement.dataset.state = 'ready';
