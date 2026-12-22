// The real map in the real view and sim. See harness.ts for how it is served.
//   ?cam=x,y,z&look=x,y,z&fov=60   a fixed view without the HUD
//   ?follow=chase|cockpit          the helicopter's own camera, with the HUD
import type { Input, Snapshot } from '../../src/contracts/index.ts';
import type { FixedCamera } from '../../src/contracts/view.ts';
import { createLoop } from '../../src/app/loop.ts';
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
const sim = createSim(world, Number(params.get('seed') ?? 1));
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
  stats: () => view.stats(),
  /** Draws `n` frames without moving time, so meshes and textures can finish. */
  settle: async (n = 120) => {
    for (let i = 0; i < n; i++) { await frame(); draw(last); }
    return view.stats();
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
