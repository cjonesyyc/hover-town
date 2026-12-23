// Made-up traffic, people and calls on the real map, in the real view. See life.ts for how it is run.
import { arrived, IDLE, steer, type Goal } from '../../../tests/e2e/pilot.ts';
import { Person, type Chaser, type GameEvent, type Heli, type Mission, type Raft, type Snapshot } from '../../contracts/index.ts';
import type { CameraMode, FixedCamera } from '../../contracts/view.ts';
import { loadWorld } from '../../world/load.ts';
import { pixelScale } from '../retro.ts';
import { createObstacles } from '../obstacles.ts';
import { createGameView } from '../view.ts';
import { madeUpCars, madeUpPeople, type Crowd } from './madeUp.ts';

export interface Setup {
  /** Fixed camera, or the helicopter's own. */
  cam?: FixedCamera;
  follow?: CameraMode;
  heli: { x: number; /** Metres above the ground. */ up: number; /** World height instead of `up`. */ y?: number; z: number; heading: number };
  cars: number;
  /** Metres round the helicopter where cars start. */
  reach?: number;
  crowd?: { x: number; z: number; list: Crowd };
  /** `target` gets the ground height unless `y` is given. */
  mission?: Partial<Omit<Mission, 'target'>> & { x: number; z: number; y?: number };
  events?: GameEvent[];
  map?: boolean;
  /** The look-down key is held. */
  down?: boolean;
  /** m/s downwards, all the time. */
  sink?: number;
  wrecked?: boolean;
  /** Anything else about the helicopter. `vel` also moves it. */
  more?: Partial<Pick<Heli, 'vel' | 'water' | 'bucket' | 'pouring' | 'shouting' | 'model' | 'damage' | 'fuel' | 'grounded' | 'ladder' | 'passengers'>>;
  /** Fires on the roofs at these places; `y` is found. */
  fires?: { x: number; z: number; radius: number; heat: number }[];
  /** More calls after the first. */
  others?: Setup['mission'][];
  shop?: Snapshot['shop'];
  money?: number;
  reputation?: number;
  wind?: { x: number; y: number; z: number };
  /** 0…1 */
  chinook?: number;
  /** Shares of a bucket that run in per second. */
  filling?: number;
  /** Presses of N. */
  next?: number;
  /** A raft with this many people on it and `climbing` more on the ladder. A rescue call that is not on the way to the bank follows it. */
  raft?: { x: number; z: number; sitting: number; climbing?: number; heading?: number; speed?: number };
  /** Cars of a chase, starting on roads near a point. A pursuit in its `work` stage follows the first. `over`: the helicopter stays this far behind it. `row`: they stand side by side instead. */
  chase?: { x: number; z: number; cars: Omit<Chaser, 'id' | 'pos' | 'heading'>[]; over?: number; row?: boolean };
}

const world = await loadWorld(async (name) => (await fetch(new URL(name, new URL('/world/', location.href)))).arrayBuffer());
const frame = () => new Promise<number>(requestAnimationFrame);
const canvas = document.getElementById('view') as HTMLCanvasElement;
const share = (list: number[], p: number) => [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * p))] ?? 0;

const start = async (s: Setup) => {
  const cam = s.cam;
  const view = createGameView(canvas, document.getElementById('hud')!, world, cam);
  view.setCamera(s.follow ?? 'chase');
  view.resize(innerWidth, innerHeight);
  const { x, z, heading } = s.heli;
  const pos = { x, y: s.heli.y ?? world.heightAt(x, z) + s.heli.up + 1.5, z };
  const heli: Heli = { pos, vel: { x: 0, y: -(s.sink ?? 0), z: 0 }, heading, pitch: 0, roll: 0, rotor: 0.6, fuel: 0.7, damage: 0, water: 0, bucket: false, pouring: false, ladder: false, shouting: false, passengers: 0, grounded: s.heli.up < 0.1, wrecked: s.wrecked ?? false, model: 'magpie', ...s.more };
  const cars = madeUpCars(world, cam ? cam.lookAt : pos, s.cars, s.reach ?? 450);
  const people = s.crowd ? madeUpPeople(world, s.crowd, s.crowd.list) : () => new Float32Array();
  const roofs = createObstacles(world);
  const roof = (x: number, z: number) => { roofs.gather(x, z); return roofs.floor(x, z, 1000); };
  const fires = (s.fires ?? []).map((f, i) => ({ building: i + 1, at: { x: f.x, y: roof(f.x, f.z), z: f.z }, radius: f.radius, heat: f.heat }));
  const makeCall = ({ x: mx, z: mz, y, ...rest }: NonNullable<Setup['mission']>, id: number): Mission => ({
    id, type: 'medevac', stage: 'reach', radius: 25, place: 'Beltline', timeLeft: 95, timeLimit: 180, reward: 860, status: 'active', progress: 0, ...rest,
    target: { x: mx, y: y ?? (rest.type === 'fire' ? roof(mx, mz) : world.heightAt(mx, mz)), z: mz },
  });
  let mission = s.mission ? makeCall(s.mission, 1) : null;
  const others = (s.others ?? []).map((m, i) => makeCall(m!, i + 2));
  const now = { money: s.money ?? 1240, reputation: s.reputation ?? 0, shop: s.shop ?? null, wind: s.wind ?? { x: 0, y: 0, z: 0 }, chinook: s.chinook ?? 0, fires };
  let tick = 600;
  const chaseCars = s.chase ? madeUpCars(world, s.chase, s.chase.cars.length, 70) : null;
  let rafts: Raft[] = [], chasers: Chaser[] = [];
  const story = () => {
    let afloat: Float32Array | null = null;
    if (s.raft) {
      const { x: rx, z: rz, sitting, climbing = 0, heading: way = 0.6, speed = 0 } = s.raft, t = (tick - 600) / 60, px = rx + Math.sin(way) * speed * t, pz = rz - Math.cos(way) * speed * t, py = world.heightAt(px, pz);
      rafts = [{ id: 1, pos: { x: px, y: py, z: pz }, heading: way }];
      if (mission?.type === 'rescue' && mission.stage !== 'deliver' && mission.stage !== 'unload') mission = { ...mission, target: { x: px, y: py, z: pz } };
      const data = new Float32Array((sitting + climbing) * 4), sin = Math.sin(way), cos = Math.cos(way);
      for (let i = 0; i < sitting + climbing; i++) {
        const side = i % 2 ? 0.55 : -0.55, along = (Math.floor(i / 2) - 0.5) * 1.5;
        if (i < sitting) data.set([px + side * cos - along * sin, py + 0.2, pz + side * sin + along * cos, Person.sit], i * 4);
        else data.set([pos.x, pos.y - 6 + ((t * 0.7 + (i - sitting) * 2) % 4), pos.z, Person.climb], i * 4);
      }
      afloat = data;
    }
    if (chaseCars) {
      const d = chaseCars(1 / 60);
      chasers = s.chase!.cars.map((c, i) => ({ ...c, id: i + 1, pos: { x: d[i * 4]!, y: d[i * 4 + 1]!, z: d[i * 4 + 2]! }, heading: d[i * 4 + 3]! }));
      if (s.chase!.row) chasers = chasers.map((c, i) => { const x = s.chase!.x + i * 5, z = s.chase!.z; return { ...c, pos: { x, y: world.heightAt(x, z), z }, heading: 0.5 }; });
      const first = chasers[0]!;
      if (mission?.type === 'pursuit' && mission.stage === 'work') mission = { ...mission, target: { ...first.pos } };
      if (s.chase!.over !== undefined) { pos.x = first.pos.x; pos.z = first.pos.z + s.chase!.over; }
    }
    return afloat;
  };
  const step = (events: readonly GameEvent[] = []): Snapshot => {
    tick++;
    if (s.more?.vel) { pos.x += heli.vel.x / 60; pos.y += heli.vel.y / 60; pos.z += heli.vel.z / 60; } else pos.y -= (s.sink ?? 0) / 60;
    heli.water = Math.min(1, heli.water + (s.filling ?? 0) / 60);
    if (mission) mission = { ...mission, timeLeft: Math.max(0, mission.timeLeft - 1 / 60) };
    const afloat = story();
    return { tick, heli: { ...heli, pos: { ...heli.pos } }, missions: mission ? [mission, ...others] : [], ...now, rafts, chasers, cars: cars(1 / 60), people: afloat ?? people(tick / 60), events };
  };
  let prev = step(), curr = step();
  await view.ready();
  if (s.map) view.toggleMap();
  view.setLookDown(s.down ?? false);
  const next = (events: readonly GameEvent[] = []) => { prev = curr; curr = step(events); view.render({ prev, curr, alpha: 1, events }); };
  // A little speed for a moment ends the opening shot, unless it is parked.
  if (!cam && s.heli.up > 0.1) { heli.vel = { ...heli.vel, x: heli.vel.x + 4 }; next(); heli.vel = { ...heli.vel, x: heli.vel.x - 4 }; }
  next(s.events);
  for (let i = 0; i < (s.next ?? 0); i++) { view.nextCall(); next(); }
  return {
    run: async (frames: number) => { for (let i = 0; i < frames; i++) { await frame(); next(); } return view.stats(); },
    setMission: (change: Partial<Mission>) => { mission = mission && { ...mission, ...change }; },
    /** Changes the helicopter, the fires (by position in the list) or the rest of the snapshot. */
    change: (h: Partial<Heli>, rest: Partial<Pick<Snapshot, 'money' | 'reputation' | 'shop' | 'fires' | 'chinook'>> = {}) => { Object.assign(heli, h); Object.assign(now, rest); },
    fires,
    tell: (events: GameEvent[]) => next(events),
    /** Time spent in the view's own code per frame while the helicopter flies on, in milliseconds. */
    time: async (frames: number, speed: number) => {
      const cpu: number[] = [], gaps: number[] = [];
      let calls = 0, triangles = 0, was = await frame();
      for (let i = 0; i < frames; i++) {
        const at = await frame();
        gaps.push(at - was);
        was = at;
        heli.pos.x += Math.sin(heading) * speed / 60; heli.pos.z -= Math.cos(heading) * speed / 60;
        prev = curr; curr = step();
        const t = performance.now();
        view.render({ prev, curr, alpha: 1, events: [] });
        cpu.push(performance.now() - t);
        const n = view.stats();
        calls = Math.max(calls, n.drawCalls); triangles = Math.max(triangles, n.triangles);
      }
      return { median: share(cpu, 0.5), p99: share(cpu, 0.99), max: share(cpu, 1), over8: cpu.filter((v) => v > 8).length, calls, triangles, gapMedian: share(gaps, 0.5), gapP99: share(gaps, 0.99), over20: gaps.filter((g) => g > 20).length };
    },
    /** Share of picture pixels a frame that jump and come straight back, as in tests/e2e/shimmer.ts, while the camera glides. */
    shimmer: async (move: [number, number, number], frames = 60) => {
      const scale = pixelScale(canvas.height), w = Math.floor(canvas.width / scale), h = Math.floor(canvas.height / scale);
      const ctx = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })!;
      ctx.imageSmoothingEnabled = false;
      const seen: Uint8ClampedArray[] = [];
      let jumps = 0;
      const light = (d: Uint8ClampedArray, k: number) => 0.3 * d[k]! + 0.59 * d[k + 1]! + 0.11 * d[k + 2]!;
      for (let i = 0; i < frames; i++) {
        for (const p of [cam!.pos, cam!.lookAt]) { p.x += move[0]; p.y += move[1]; p.z += move[2]; }
        await frame();
        next();
        ctx.drawImage(canvas, 0, 0, w * scale, h * scale, 0, 0, w, h);
        seen.push(ctx.getImageData(0, 0, w, h).data);
        const [a, b, c] = seen.slice(-3);
        if (!a || !b || !c) continue;
        for (let k = 0; k < w * h * 4; k += 4) {
          const m = light(b, k), back = m - light(a, k), on = m - light(c, k);
          if (back * on > 0 && Math.min(Math.abs(back), Math.abs(on)) > 16) jumps++;
        }
        seen.splice(0, seen.length - 2);
      }
      return jumps / (w * h * (frames - 2));
    },
  };
};
/** The real sim with a simple pilot, flying without drawing until something is worth a picture. */
const play = async (follow: CameraMode, seed: number) => {
  const view = createGameView(canvas, document.getElementById('hud')!, world);
  view.setCamera(follow);
  view.resize(innerWidth, innerHeight);
  // Only here, so the made-up pictures also work while the sim is being rebuilt.
  const { createSim } = await import('../../sim/index.ts');
  const sim = createSim(world, seed);
  let last = sim.step(IDLE), prev = last;
  const log: string[] = [];
  let heard: GameEvent[] = [];
  const step = (goal: Goal | null) => {
    prev = last;
    last = sim.step(goal ? steer(last.heli, goal) : IDLE);
    heard.push(...last.events);
    for (const e of last.events) if ('text' in e) log.push(`${Math.round(last.tick / 60)}s ${e.t}: ${e.text}`);
  };
  await view.ready();
  const show = () => { view.render({ prev, curr: last, alpha: 1, events: heard }); heard = []; };
  const call = () => last.missions[0];
  /** A clear place to land near the target. */
  const spot = (): Goal => {
    const { target: t, stage } = call()!;
    if (stage === 'deliver') return { x: t.x, z: t.z, y: t.y + 45 };
    for (const r of [11, 15, 19]) for (let k = 0; k < 12; k++) {
      const x = t.x + Math.sin(k / 1.91) * r, z = t.z - Math.cos(k / 1.91) * r;
      if (world.buildingsNear(x, z, 9).length === 0 && world.surfaceAt(x, z) !== 1 && Math.abs(world.heightAt(x, z) - t.y) < 1.5) return { x, z, y: t.y + 45 };
    }
    return { x: t.x + 10, z: t.z, y: t.y + 45 };
  };
  return {
    log,
    state: () => ({ stage: call()?.stage, status: call()?.status, left: call()?.timeLeft, cars: last.cars.filter((v, i) => i % 4 === 0 && v === v).length, people: last.people.filter((v, i) => i % 4 === 0 && v === v).length, heli: last.heli.pos, damage: last.heli.damage, money: last.money }),
    /** Waits, or flies to within `near` metres of the target, high above the towers; or lands there. Then draws `frames` frames. */
    go: async (what: 'wait' | 'near' | 'over' | 'land', until: string, frames: number, near = 200) => {
      const done = () => {
        const m = call();
        if (until === 'call') return !!m;
        if (until === 'near') return !!m && Math.hypot(m.target.x - last.heli.pos.x, m.target.z - last.heli.pos.z) < near;
        if (until === 'over') return !!m && Math.hypot(m.target.x - last.heli.pos.x, m.target.z - last.heli.pos.z) < 22 && last.heli.pos.y < m.target.y + 50;
        if (until === 'half') return !!m && m.progress > 0.5;
        return !!m && (m.stage === until || m.status === until);
      };
      const goal = what === 'wait' ? null : spot();
      for (let i = 0; i < 60 * 240 && !done(); i++) {
        if (goal && what !== 'land') { const far = Math.hypot(goal.x - last.heli.pos.x, goal.z - last.heli.pos.z); step({ ...goal, y: far > 90 ? 290 : goal.y, speed: 55 }); }
        else step(goal && { ...goal, land: true, crab: true });
        if (goal && what === 'over' && arrived(last.heli, goal)) break;
        // The radio still hears everything; only pictures are skipped.
        if (i % 600 === 0) await new Promise((r) => setTimeout(r));
      }
      for (let i = 0; i < frames; i++) { await frame(); step(what === 'near' && goal ? { ...goal, y: 290, speed: 55 } : what === 'over' ? goal : null); show(); }
      return done();
    },
    toggleCamera: (m: CameraMode) => view.setCamera(m),
    toggleMap: () => view.toggleMap(),
    settle: async (n: number) => { for (let i = 0; i < n; i++) { await frame(); step(null); show(); } return view.stats(); },
  };
};
/** Plays a fire or jam in the real sim without drawing and keeps every snapshot, to show any part of it afterwards. */
const record = async (follow: CameraMode, type: 'fire' | 'jam' | 'rescue' | 'pursuit', seed: number) => {
  const { pilotWith, fightFire, clearJam, goHome, ask } = await import('../../sim/testCalls.ts');
  const { doRescue } = await import('../../sim/testRescue.ts');
  const { doPursuit } = await import('../../sim/testPursuit.ts');
  const view = createGameView(canvas, document.getElementById('hud')!, world);
  view.setCamera(follow);
  view.resize(innerWidth, innerHeight);
  const { p, m } = pilotWith(world, type, { money: 16_000, reputation: 30 }, seed);
  const film: Snapshot[] = [];
  const fly = p.fly;
  p.fly = (seconds, controls, watch) => fly(seconds, controls, (h) => { film.push(p.last); watch?.(h); });
  p.fly(1);
  const result = type === 'fire' ? fightFire(p, m) : type === 'rescue' ? doRescue(p, m) : type === 'pursuit' ? doPursuit(p, m) : clearJam(p, m);
  p.fly(3);
  const home = goHome(p);
  p.fly(2);
  for (const order of [{ do: 'refuel' }, { do: 'buy', model: 'chinook-arch' }, { do: 'fly', model: 'magpie' }, { do: 'buy', model: 'chinook-arch' }] as const) { ask(p, order); p.fly(3); }
  await view.ready();
  let at = 1;
  const show = () => { at = Math.min(at + 1, film.length - 1); view.render({ prev: film[at - 1]!, curr: film[at]!, alpha: 1, events: film[at]!.events }); };
  return {
    result, home, length: film.length, view,
    said: film.flatMap((s) => s.events.flatMap((e) => ('text' in e ? [`${Math.round(s.tick / 60)}s ${e.t}: ${e.text}`] : e.t === 'drench' ? [] : [`${Math.round(s.tick / 60)}s ${e.t}`]))),
    /** Index of the first snapshot from `from` on for which the code is true. */
    find: (code: string, from = 0): number => { const test = new Function('s', `return ${code}`) as (s: Snapshot) => boolean; for (let i = from; i < film.length; i++) if (test(film[i]!)) return i; return -1; },
    /** Plays `lead` snapshots before `to` in real time and stops there. */
    playTo: async (to: number, lead = 150) => { at = Math.max(1, to - lead); while (at < to) { await frame(); show(); } return { ...view.stats(), tick: film[at]!.tick, heat: film[at]!.fires.map((f) => Math.round(f.heat * 100)), water: film[at]!.heli.water, money: film[at]!.money, reputation: film[at]!.reputation }; },
  };
};
export type Play = Awaited<ReturnType<typeof play>>;
export type Life = Awaited<ReturnType<typeof start>>;
Object.assign(globalThis, { start, play, record });
document.documentElement.dataset.state = 'ready';
