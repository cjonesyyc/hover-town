import type { CreateSound } from '../contracts/sound.ts';
import { createMixer, type Mixer } from './mixer.ts';
import { bake, NAMES, type LoopName, type ShotName } from './sounds.ts';
import type { Wave } from './synth.ts';

/** Seconds a fade to silence takes before the sound may be paused. */
const FADE = 0.45;

export const createSound: CreateSound = (world) => {
  const silent = { wake: () => {}, play: () => {}, setVolume: () => {}, hush: () => {} };
  const Context = typeof AudioContext === 'undefined' ? undefined : AudioContext;
  if (!Context) return silent;

  /** Finished sounds waiting for the first key press, as only then may there be a mixer to put them in. */
  const shelf: [LoopName | ShotName, Wave][] = [];
  let ctx: AudioContext | null = null, mixer: Mixer | null = null, volume = 1, quiet = false, broken = false, pausing: ReturnType<typeof setTimeout> | undefined;
  const store = (name: LoopName | ShotName, wave: Wave) => { if (mixer) mixer.stock(name, wave); else shelf.push([name, wave]); };
  /** Without a worker: one sound at a time, with pauses for the game. */
  const bakeHere = (names: readonly (LoopName | ShotName)[]) => { const [name, ...rest] = names; if (name) { store(name, bake(name)); setTimeout(bakeHere, 30, rest); } };
  const done = new Set<string>();
  const missing = () => NAMES.filter((n) => !done.has(n));
  try {
    const worker = new Worker(new URL('./bakery.ts', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data: { name, wave } }: MessageEvent<{ name: LoopName | ShotName; wave: Wave }>) => { store(name, wave); done.add(name); if (done.size === NAMES.length) worker.terminate(); };
    worker.onerror = (e) => { e.preventDefault(); worker.terminate(); bakeHere(missing()); };
  } catch { bakeHere(NAMES); }

  const silence = () => quiet || volume === 0;
  /** Fades out and then pauses, which also saves power; or plays on. */
  const settle = () => {
    if (!ctx || !mixer) return;
    clearTimeout(pausing);
    mixer.volume(silence() ? 0 : volume);
    if (silence()) { mixer.still(); pausing = setTimeout(() => { ctx?.suspend().catch(() => {}); }, FADE * 1000); }
    else if (ctx.state !== 'running') ctx.resume().catch(() => {});
  };
  /** Sound is an extra: whatever goes wrong with it, the game goes on. */
  const safely = (what: () => void) => { if (broken) return; try { what(); } catch { broken = true; try { ctx?.close().catch(() => {}); } catch { /* Already closed. */ } } };

  return {
    wake: () => safely(() => {
      if (!ctx) {
        ctx = new Context({ latencyHint: 'interactive' });
        mixer = createMixer(ctx, world);
        for (const [name, wave] of shelf.splice(0)) mixer.stock(name, wave);
        settle();
      } else if (!silence() && ctx.state !== 'running') settle();
    }),
    play: (frame, camera) => { if (mixer && ctx!.state === 'running' && !silence()) safely(() => mixer!.play(frame, camera)); },
    setVolume: (v) => { const to = Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0; if (to === volume) return; volume = to; safely(settle); },
    hush: (on) => { if (on === quiet) return; quiet = on; safely(settle); },
  };
};
