import { createFakeWorld } from '../../contracts/fakeWorld.ts';
import type { Chaser, GameEvent, Mission, Snapshot } from '../../contracts/index.ts';
import type { CameraMode } from '../../contracts/view.ts';
import { pilotWith, careerWith, clearJam, fightFire, doMedevac, playCareer } from '../../sim/testCalls.ts';
import { doPursuit } from '../../sim/testPursuit.ts';
import { doRescue } from '../../sim/testRescue.ts';
import { pilot } from '../../sim/testPilot.ts';
import { fetchWorld } from '../../world/fetch.ts';
import { createSound } from '../index.ts';
import { createCues } from '../cues.ts';
import { createMixer } from '../mixer.ts';
import { bake, NAMES } from '../sounds.ts';

/** Renders the game's sound without a speaker, faster than it would play. */
interface Film { frames: Snapshot[]; camera: CameraMode; volume?: (second: number) => number | null; world: typeof world }
const world = await fetchWorld(() => {});
const fake = createFakeWorld();
const waves = NAMES.map((n) => [n, bake(n)] as const);

const calm = pilot(fake, 1).last;
type Change = (t: number, i: number) => Partial<Omit<Snapshot, 'heli'>> & { heli?: Partial<Snapshot['heli']> };
/** Made-up frames: a helicopter over the small city, changed by `f`. */
const madeUp = (seconds: number, f: Change, camera: CameraMode = 'chase', volume?: Film['volume']): Film => ({
  world: fake, camera, ...(volume && { volume }),
  frames: Array.from({ length: seconds * 60 }, (_, i) => { const { heli, ...rest } = f(i / 60, i); return { ...calm, tick: i + 1, missions: [], events: [], cars: new Float32Array(0), ...rest, heli: { ...calm.heli, pos: { x: 100, y: 60, z: 100 }, vel: { x: 0, y: 0, z: 0 }, rotor: 0.6, ...heli } }; }),
});
const at = { x: 130, y: 0, z: 80 };
const once = (i: number, second: number, ...events: GameEvent[]) => (i === Math.round(second * 60) ? events : []);
const call = (id: number, type: Mission['type'], status: Mission['status'] = 'active'): Mission => ({ id, type, status, stage: 'reach', target: at, radius: 20, place: 'Somewhere', timeLeft: 60, timeLimit: 90, reward: 900, progress: 0 });
const flying = (speed: number, y = 60) => ({ pos: { x: 100, y, z: 100 }, vel: { x: 0, y: 0, z: -speed }, rotor: 0.6 + (speed / 60) * 0.15 });
const EVENTS: GameEvent[] = [
  ...(['crash', 'bump', 'hardLanding', 'splash', 'overboard', 'scoop', 'drench', 'quench', 'ignite', 'burnt', 'board', 'unboard', 'spotted', 'lostSight', 'caught', 'tow', 'respawn'] as const).map((t) => ({ t, at })),
  { t: 'order', ok: true, amount: 5, text: '' }, { t: 'order', ok: false, amount: 0, text: '' }, { t: 'bill', amount: 5, text: '' },
  { t: 'missionEnd', mission: 1, text: '' }, { t: 'missionEnd', mission: 2, text: '' }, { t: 'dispatch', mission: 3, text: '' }, { t: 'update', mission: 3, text: '' },
];
/** The sim, played by a test pilot; every snapshot is kept, or only the last `keep` seconds before the end. */
const played = (type: Mission['type'], act: (p: ReturnType<typeof pilot>, m: Mission) => unknown): Film => {
  const { p, m } = pilotWith(world, type, { money: 16_000, reputation: 38 }, 1), frames: Snapshot[] = [], fly = p.fly;
  p.fly = (seconds, controls, watch) => fly(seconds, controls, (h) => { frames.push(p.last); watch?.(h); });
  act(p, m);
  p.fly(6);
  return { frames, camera: 'chase', world };
};
const chaser = (id: number, kind: Chaser['kind'], x: number, z: number, heading = 0): Chaser => ({ id, kind, body: 'car', color: 'red', pos: { x, y: 0, z }, heading });
const chase = (t: number) => {
  const z = 260 - t * 22, bend = t % 5 > 4 ? (t % 1) * 1.4 : 0;
  return { missions: [{ ...call(1, 'pursuit'), stage: 'work' as const }], chasers: [chaser(10, 'getaway', 105, z - 30, bend), chaser(11, 'police', 100, z + 10), chaser(12, 'police', 112, z + 45)], heli: { pos: { x: 110, y: 45, z }, vel: { x: 0, y: 0, z: -22 }, rotor: 0.66 } };
};
const FILMS: Record<string, () => Film> = {
  hover: () => madeUp(12, () => ({})),
  'hover-arch': () => madeUp(12, () => ({ heli: { model: 'chinook-arch' } })),
  'hover-cockpit': () => madeUp(12, () => ({}), 'cockpit'),
  'full-speed': () => madeUp(12, () => ({ heli: flying(60) })),
  'full-speed-arch': () => madeUp(12, () => ({ heli: { ...flying(75), model: 'chinook-arch' } })),
  'take-off': () => madeUp(16, (t) => ({ heli: { grounded: t < 3, rotor: t < 3 ? 0.3 : t < 8 ? 0.85 : t < 11 ? 0.6 : 0.4, vel: { x: 0, y: t < 3 ? 0 : t < 8 ? 9 : t < 11 ? 0 : -7, z: 0 }, pos: { x: 100, y: 1.5 + Math.max(0, Math.min(5, t - 3)) * 9 - Math.max(0, t - 11) * 7, z: 100 } } })),
  'fire-drop': () => madeUp(12, (t, i) => ({ missions: [{ ...call(1, 'fire', t > 8 ? 'won' : 'active'), stage: 'work' }], fires: t < 8 ? [{ building: 1, at, radius: 9, heat: 1 - t / 9 }] : [], heli: { pos: { x: 120, y: 32, z: 90 }, bucket: true, pouring: t > 2 && t < 7, water: 0.5 }, events: [...(i > 150 && i < 440 && i % 24 === 0 ? [{ t: 'drench' as const, at }] : []), ...once(i, 8, { t: 'quench', at }, { t: 'missionEnd', mission: 1, text: '' })] })),
  chase: () => madeUp(12, chase),
  crash: () => madeUp(12, (t, i) => ({ missions: [call(1, 'medevac', t < 2 ? 'active' : 'lost')], events: [...once(i, 2, { t: 'crash', at }, { t: 'bill', amount: 5, text: '' }, { t: 'missionEnd', mission: 1, text: '' }), ...once(i, 7, { t: 'respawn', at })], heli: { wrecked: t >= 2 && t < 7, rotor: t < 2 || t >= 7 ? 0.6 : 0.6 * Math.exp(-(t - 2) / 0.4) } })),
  'river-crash': () => madeUp(8, (t, i) => ({ events: once(i, 2, { t: 'splash', at }, { t: 'crash', at }), heli: { wrecked: t >= 2, rotor: t < 2 ? 0.6 : 0.6 * Math.exp(-(t - 2) / 0.4) } })),
  'swap-and-mute': () => madeUp(12, (t) => ({ heli: { model: t < 3 ? 'magpie' : 'chinook-arch', rotor: 0.6 } }), 'chase', (t) => (t === 6 ? 0 : t === 9 ? 1 : null)),
  shouting: () => madeUp(9, (t) => ({ heli: { shouting: t > 1 && t < 7, pos: { x: 100, y: 25, z: 100 } } })),
  'low-fuel': () => madeUp(9, () => ({ heli: { fuel: 0.1 } })),
  /** As much as can happen in one second, with three calls running. */
  'three-calls': () => madeUp(12, (t, i) => ({ ...chase(t), missions: [{ ...call(1, 'pursuit'), stage: 'work' }, call(2, 'fire', t > 5 ? 'won' : 'active'), call(3, 'rescue')], fires: t < 5 ? [{ building: 1, at: { x: 120, y: 20, z: 160 }, radius: 9, heat: 1 }] : [], heli: { ...chase(t).heli, shouting: t > 3 && t < 6, pouring: t > 2 && t < 5, bucket: true, water: 0.4, fuel: 0.15 }, reputation: t < 5 ? 39 : 45, events: [...once(i, 3, ...EVENTS.filter((e) => e.t !== 'missionEnd' && e.t !== 'crash' && e.t !== 'respawn')), ...once(i, 5, { t: 'missionEnd', mission: 2, text: '' }, { t: 'quench', at }, { t: 'caught', at }, { t: 'dispatch', mission: 3, text: '' }), ...once(i, 5.2, { t: 'crash', at })] })),
  /** Every event alone, 2.6 s apart, over a silent rotor. */
  parade: () => madeUp(EVENTS.length * 2.6 + 1, (_, i) => ({ missions: [call(1, 'fire', 'won'), call(2, 'fire', 'lost'), call(3, 'fire')], heli: { rotor: 0, wrecked: true }, events: i % 156 === 30 && EVENTS[Math.floor(i / 156)] ? [EVENTS[Math.floor(i / 156)]!] : [] })),
  'real-rescue': () => played('rescue', doRescue),
  'real-chase': () => played('pursuit', doPursuit),
  'real-fire': () => played('fire', fightFire),
  'real-jam': () => played('jam', clearJam),
  'real-medevac': () => played('medevac', doMedevac),
};

const render = async ({ frames, camera, volume, world: w }: Film, rate = 48_000, from = 0, till = frames.length) => {
  const ctx = new OfflineAudioContext(2, Math.floor(((till - from) / 60) * rate), rate), mixer = createMixer(ctx, w);
  for (const [name, wave] of waves) mixer.stock(name, wave);
  mixer.volume(volume?.(0) ?? 1);
  let most = 0, spent = 0;
  const step = (i: number) => {
    const curr = frames[i]!, prev = frames[Math.max(0, i - 1)]!, began = performance.now(), v = (i - from) % 60 ? null : volume?.((i - from) / 60) ?? null;
    if (v !== null) mixer.volume(v);
    mixer.play({ prev, curr, alpha: 1, events: curr.events }, camera);
    spent += performance.now() - began;
    most = Math.max(most, mixer.sources);
  };
  const next = (i: number) => {
    if (i >= till) return;
    // A context only stops at whole blocks of 128 samples.
    const t = (Math.round(((i - from) / 60) * rate / 128) * 128) / rate;
    if (t * rate >= ctx.length) return;
    void ctx.suspend(t).then(() => { step(i); next(i + 1); void ctx.resume(); });
  };
  step(from);
  next(from + 1);
  const buffer = await ctx.startRendering();
  return { channels: [buffer.getChannelData(0), buffer.getChannelData(1)], most, left: mixer.sources, perFrame: spent / (till - from) };
};
const pack = (x: Float32Array) => { const b = new Uint8Array(x.buffer, x.byteOffset, x.byteLength); let s = ''; for (let i = 0; i < b.length; i += 32_768) s += String.fromCharCode(...b.subarray(i, i + 32_768)); return btoa(s); };

const bench = {
  films: Object.keys(FILMS),
  film: async (name: string) => {
    const film = FILMS[name]!(), real = name.startsWith('real-');
    // The last part of a real call, where things happen.
    const { channels, ...rest } = await render(film, 48_000, real ? Math.max(0, film.frames.length - 75 * 60) : 0);
    const counts: Record<string, number> = {};
    for (const f of film.frames) for (const e of f.events) counts[e.t] = (counts[e.t] ?? 0) + 1;
    const cues = createCues(), played: Record<string, string> = {};
    film.frames.forEach((curr, i) => { for (const c of cues.hear({ prev: film.frames[Math.max(0, i - 1)]!, curr, alpha: 1, events: curr.events }, i / 60)) played[c.sound] = `${played[c.sound] ?? ''} ${Math.round(i / 6) / 10 + c.wait}`; });
    return { ...rest, counts, played, channels: channels.map(pack) };
  },
  /** What a quiet tone loses or gains on its way through, in dB; should be 0. */
  through: async () => {
    const ctx = new OfflineAudioContext(1, 48_000, 48_000), mixer = createMixer(ctx, fake), wave = new Float32Array(32_000).map((_, i) => 0.05 * Math.sin((i / 32_000) * 6283));
    mixer.stock('orderOk', wave); mixer.volume(1);
    const frame = madeUp(1, () => ({ heli: { rotor: 0, wrecked: true } })).frames[0]!;
    mixer.play({ prev: frame, curr: frame, alpha: 1, events: [] }, 'chase');
    mixer.play({ prev: frame, curr: frame, alpha: 1, events: [{ t: 'order', ok: true, amount: 1, text: '' }] }, 'chase');
    const x = (await ctx.startRendering()).getChannelData(0).subarray(12_000, 40_000);
    return Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length) / (0.05 / Math.SQRT2);
  },
  /** A long session of the real sim, at a low sample rate: do sources pile up? */
  session: async (seconds: number) => {
    const p = pilot(world, 3, careerWith(3, { money: 16_000, reputation: 80 })), frames: Snapshot[] = [], fly = p.fly;
    p.fly = (s, controls, watch) => fly(s, controls, (h) => { frames.push(p.last); watch?.(h); });
    const lines = playCareer(p, seconds);
    const { channels: _, ...rest } = await render({ frames, camera: 'chase', world }, 16_000);
    return { ...rest, minutes: frames.length / 3600, calls: lines.length, events: frames.reduce((n, f) => n + f.events.length, 0) };
  },
  /** The real thing on a live context, one frame at a time as in the game. */
  live: async (seconds: number) => {
    const Real = AudioContext, start = AudioBufferSourceNode.prototype.start, workers = Worker;
    let context: AudioContext | null = null, starts = 0, baked = 0;
    globalThis.AudioContext = class extends Real { constructor(o?: AudioContextOptions) { super(o); context = this; } };
    globalThis.Worker = class extends workers { constructor(u: string | URL, o?: WorkerOptions) { super(u, o); this.addEventListener('message', () => baked++); } };
    AudioBufferSourceNode.prototype.start = function (...a) { starts++; start.apply(this, a); };
    const film = FILMS['three-calls']!(), sound = createSound(fake), costs: number[] = [], states: string[] = [];
    const rest = (ms: number) => new Promise((r) => setTimeout(r, ms)), note = (what: string) => states.push(`${what}: ${context?.state ?? 'no context'}, ${starts} started`);
    // Safe before the first key press, too.
    sound.play({ prev: calm, curr: calm, alpha: 1, events: [{ t: 'crash', at }] }, 'chase');
    await new Promise((r) => setTimeout(r, 4000));
    note('before the first key');
    sound.wake(); sound.setVolume(0.6);
    await new Promise((r) => setTimeout(r, 300));
    let i = 1;
    await new Promise<void>((done) => { const began = performance.now(); const draw = () => {
      const curr = film.frames[i % film.frames.length]!, prev = film.frames[(i % film.frames.length) - 1] ?? curr, t = performance.now();
      i++;
      sound.play({ prev, curr, alpha: 0.5, events: curr.events }, i % 600 < 300 ? 'chase' : 'cockpit');
      costs.push(performance.now() - t);
      if (i % 97 === 0) { sound.hush(true); sound.wake(); setTimeout(() => sound.hush(false), 60); }
      if (i % 131 === 0) sound.setVolume((i % 262) / 262);
      if (performance.now() - began < seconds * 1000) requestAnimationFrame(draw); else done();
    }; requestAnimationFrame(draw); });
    note('after playing');
    sound.hush(true); await rest(700); sound.wake(); await rest(100); note('hidden, key pressed');
    sound.hush(false); await rest(200); note('back');
    sound.setVolume(0); await rest(700); note('muted');
    sound.setVolume(NaN); sound.setVolume(0.5); await rest(200); note('unmuted');
    sound.setVolume(0);
    costs.sort((a, b) => a - b);
    return { baked, states, frames: costs.length, mean: costs.reduce((a, b) => a + b, 0) / costs.length, p99: costs[Math.floor(costs.length * 0.99)], max: costs.at(-1) };
  },
};
export type Bench = typeof bench;
Object.assign(globalThis, { bench });
document.documentElement.dataset.state = 'ready';
