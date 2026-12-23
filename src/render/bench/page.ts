import type { Snapshot, Vec3 } from '../../contracts/index.ts';
import type { FixedCamera } from '../../contracts/view.ts';
import { createGameView } from '../view.ts';
import { createBigWorld } from './bigWorld.ts';

/** Views for judging the full-size map. */
const VIEWS: Record<string, FixedCamera> = {
  downtown: { pos: { x: -1400, y: 170, z: 900 }, lookAt: { x: 0, y: 60, z: -100 }, fov: 60 },
  suburb: { pos: { x: -2300, y: 95, z: 1180 }, lookAt: { x: -2150, y: 58, z: 950 }, fov: 60 },
  skyline: { pos: { x: -5200, y: 160, z: 1500 }, lookAt: { x: 0, y: 60, z: 0 }, fov: 50 },
  high: { pos: { x: 1800, y: 500, z: 2300 }, lookAt: { x: 0, y: 0, z: 0 }, fov: 60 },
};
const snapshot = (tick: number, pos: Vec3, heading: number): Snapshot => ({
  tick,
  rafts: [], chasers: [], heli: { pos, vel: { x: 60, y: 0, z: 0 }, heading, pitch: 0.1, roll: 0, rotor: 1, fuel: 1, damage: 0, water: 0, bucket: false, pouring: false, ladder: false, shouting: false, passengers: 0, grounded: false, wrecked: false, model: 'magpie' },
  missions: [], money: 0, reputation: 0, shop: null, wind: { x: 0, y: 0, z: 0 }, chinook: 0, cars: new Float32Array(), people: new Float32Array(), fires: [], events: [],
});
const share = (list: number[], p: number) => [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * p))] ?? 0;

const world = createBigWorld();
const name = new URLSearchParams(location.search).get('view');
const canvas = document.getElementById('view') as HTMLCanvasElement;
const view = createGameView(canvas, document.getElementById('hud')!, world, name ? VIEWS[name] : undefined);
view.resize(innerWidth, innerHeight);
const t0 = performance.now();
await view.ready();
const loadMs = performance.now() - t0;
const publish = (result: unknown) => { document.documentElement.dataset.result = JSON.stringify(result); };

if (name) {
  const s = snapshot(60, { x: 0, y: 60, z: 400 }, 0);
  view.render({ prev: s, curr: s, alpha: 0, events: [] });
  requestAnimationFrame(() => publish({ loadMs, ...view.stats() }));
} else {
  // West to east across downtown at 60 m/s of game time, eight steps per frame, turning all the while.
  const cpu: number[] = [], gaps: number[] = [];
  let calls = 0, triangles = 0, tick = 0, last = performance.now();
  const gl = canvas.getContext('webgl2')!;
  const pixel = new Uint8Array(4);
  const frame = (now: number) => {
    gaps.push(now - last);
    last = now;
    const x = -5000 + tick;
    const s = snapshot(tick, { x, y: 90 + 40 * Math.sin(tick / 300), z: 200 }, (Math.PI / 2 + Math.sin(tick / 200) * 1.2 + 2 * Math.PI) % (2 * Math.PI));
    const start = performance.now();
    view.render({ prev: s, curr: s, alpha: 0, events: [] });
    cpu.push(performance.now() - start);
    // Waiting for the graphics card now and then shows its real cost.
    if (tick % 400 === 0) gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    const n = view.stats();
    calls = Math.max(calls, n.drawCalls);
    triangles = Math.max(triangles, n.triangles);
    tick += 8;
    if (tick <= 8000) requestAnimationFrame(frame);
    else publish({
      loadMs, frames: cpu.length, drawCallsMax: calls, trianglesMax: triangles,
      cpuMs: { median: share(cpu, 0.5), p99: share(cpu, 0.99), max: share(cpu, 1), worstFrame: cpu.indexOf(share(cpu, 1)), over8: cpu.filter((v) => v > 8).length }, gapMs: { median: share(gaps, 0.5), p99: share(gaps, 0.99), max: share(gaps, 1) },
      memory: view.memory(), times: view.times, perTile: { build: view.times.build / view.times.tiles, paint: view.times.paint / view.times.paints },
    });
  };
  requestAnimationFrame(frame);
}
