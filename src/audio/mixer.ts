import type { World } from '../contracts/index.ts';
import type { CameraMode, ViewFrame } from '../contracts/view.ts';
import { createCues, type Cue } from './cues.ts';
import { createHearing, type Channel } from './hearing.ts';
import { MIX } from './levels.ts';
import { type LoopName, type ShotName } from './sounds.ts';
import { RATE, type Wave } from './synth.ts';

/** Places for short sounds: more than may sound at once, so one can fade out while another begins. */
const SLOTS = MIX.voices + 4;
/** Seconds without a frame after which old news is not played any more. */
const STALE = 1;
/** Below this strength a sound is silent, and after so many seconds of that its source is let go. */
const SILENT = 0.0006, LINGER = 2;
/** Highest value that can ever leave the mixer, −1.2 dB. */
export const CEILING = 0.87;

interface Slot { gain: GainNode; pan: StereoPannerNode; source: AudioBufferSourceNode | null; rank: number; ends: number }
interface Loop { channel: Channel; gain: GainNode; tone: BiquadFilterNode; pan: StereoPannerNode; source: AudioBufferSourceNode | null; quiet: number; level: number; rate: number; cut: number; side: number }

/** Up to 0.6 nothing changes; above that peaks are rounded off, and nothing gets past CEILING. */
const roundOff = (): Float32Array<ArrayBuffer> => Float32Array.from({ length: 2049 }, (_, i) => {
  const x = i / 1024 - 1, a = Math.abs(x), from = 0.6, room = CEILING - from;
  return Math.sign(x) * (a <= from ? a : from + room * Math.tanh((a - from) / room));
});

/** All WebAudio nodes and what they play. Works the same on a live and an offline context. */
export const createMixer = (ctx: BaseAudioContext, world: World, out: AudioNode = ctx.destination) => {
  const hearing = createHearing(world), cues = createCues();
  const waves = new Map<LoopName | ShotName, AudioBuffer>();
  const bed = ctx.createGain(), shots = ctx.createGain(), limiter = ctx.createDynamicsCompressor(), even = ctx.createGain(), round = ctx.createWaveShaper(), master = ctx.createGain();
  limiter.threshold.value = -9; limiter.knee.value = 6; limiter.ratio.value = 14; limiter.attack.value = 0.002; limiter.release.value = 0.18;
  round.curve = roundOff();
  bed.connect(limiter); shots.connect(limiter); limiter.connect(even).connect(round).connect(master).connect(out);
  // The browser's limiter makes everything louder by a fixed amount; this takes it back.
  even.gain.value = 0.62;
  master.gain.value = 0;
  let last = -Infinity, untilBed = 0, duckUntil = -Infinity, duckTo = 1, started = 0;

  const loops: Loop[] = hearing.channels.map((channel) => {
    const gain = ctx.createGain(), tone = ctx.createBiquadFilter(), pan = ctx.createStereoPanner();
    gain.gain.value = 0; tone.type = 'lowpass'; tone.Q.value = 0.5; tone.frequency.value = channel.tone;
    tone.connect(gain).connect(pan).connect(bed);
    return { channel, gain, tone, pan, source: null, quiet: 0, level: 0, rate: 1, cut: channel.tone, side: 0 };
  });
  const slots: Slot[] = Array.from({ length: SLOTS }, () => {
    const gain = ctx.createGain(), pan = ctx.createStereoPanner();
    gain.gain.value = 0; gain.connect(pan).connect(shots);
    return { gain, pan, source: null, rank: 0, ends: -Infinity };
  });

  const letGo = (holder: { source: AudioBufferSourceNode | null }, when: number) => { try { holder.source?.stop(when); } catch { /* It had ended by itself. */ } holder.source = null; };
  const play = (buffer: AudioBuffer, into: AudioNode): AudioBufferSourceNode => {
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(into);
    started++;
    source.onended = () => { source.disconnect(); started--; };
    return source;
  };
  const follow = (l: Loop, now: number, dt: number) => {
    const { sound, level, rate, tone, pan, lag } = l.channel;
    if (level < SILENT) { l.quiet += dt; if (l.source && l.quiet > LINGER + lag * 5) letGo(l, now); }
    else {
      l.quiet = 0;
      const buffer = waves.get(sound);
      if (!l.source && buffer) {
        l.source = play(buffer, l.tone);
        l.source.loop = true;
        l.source.playbackRate.value = l.rate = rate;
        l.tone.frequency.cancelScheduledValues(now); l.tone.frequency.setValueAtTime(l.cut = tone, now);
        l.pan.pan.cancelScheduledValues(now); l.pan.pan.setValueAtTime(l.side = pan, now);
        // Somewhere else each time, so two of the same never walk in step.
        l.source.start(now, Math.random() * buffer.duration);
      }
    }
    // Only real changes, so the browser's list of changes stays short.
    if (Math.abs(level - l.level) > 0.015 * Math.max(level, l.level) + 1e-6) { l.level = level; l.gain.gain.setTargetAtTime(level < SILENT ? 0 : level, now, lag); }
    if (!l.source) return;
    if (Math.abs(rate - l.rate) > 0.003) { l.rate = rate; l.source.playbackRate.setTargetAtTime(rate, now, lag); }
    if (Math.abs(tone - l.cut) > 0.02 * l.cut) { l.cut = tone; l.tone.frequency.setTargetAtTime(tone, now, lag); }
    if (Math.abs(pan - l.side) > 0.01) { l.side = pan; l.pan.pan.setTargetAtTime(pan, now, 0.12); }
  };
  const fire = ({ sound, gain, pan, wait, rank }: Cue, now: number) => {
    const buffer = waves.get(sound);
    if (!buffer) return;
    let free: Slot | null = null, least: Slot | null = null, busy = 0;
    for (const s of slots) {
      if (s.ends <= now) free ??= s;
      else if (s.source) { busy++; if (!least || s.rank < least.rank || (s.rank === least.rank && s.ends < least.ends)) least = s; }
    }
    if (busy >= MIX.voices && least) {
      if (least.rank > rank) return;
      least.gain.gain.cancelScheduledValues(now);
      least.gain.gain.setTargetAtTime(0, now, 0.012);
      letGo(least, now + 0.08);
      least.ends = now + 0.1;
    }
    if (!free) return;
    const at = now + wait;
    free.gain.gain.cancelScheduledValues(0); free.gain.gain.setValueAtTime(gain, now);
    free.pan.pan.cancelScheduledValues(0); free.pan.pan.setValueAtTime(pan, now);
    free.source = play(buffer, free.gain);
    free.source.start(at);
    free.rank = rank; free.ends = at + buffer.duration + 0.05;
    const radio = sound.startsWith('dispatch'), to = rank >= 7 ? MIX.duck : radio ? MIX.duckRadio : 1;
    if (to < 1 && (now > duckUntil || to <= duckTo || free.ends > duckUntil)) {
      duckTo = now > duckUntil ? to : Math.min(to, duckTo); duckUntil = Math.max(duckUntil, free.ends);
      bed.gain.cancelScheduledValues(now); bed.gain.setTargetAtTime(duckTo, at, 0.06); bed.gain.setTargetAtTime(1, Math.max(at + 0.1, duckUntil - 0.35), 0.4);
    }
  };

  return {
    /** Takes a finished sound. */
    stock(name: LoopName | ShotName, wave: Wave): void {
      const buffer = ctx.createBuffer(1, wave.length, RATE);
      buffer.copyToChannel(wave, 0);
      waves.set(name, buffer);
    },
    play(frame: ViewFrame, camera: CameraMode): void {
      const now = ctx.currentTime, dt = Math.min(0.1, now - last);
      const fresh = now - last > STALE;
      last = now;
      let cut = fresh;
      for (const e of frame.events) if (e.t === 'respawn') cut = true;
      if (cut) { hearing.forget(); untilBed = 0; }
      if ((untilBed -= dt) <= 0) {
        untilBed = 1 / 31;
        hearing.listen(frame, camera, 1 / 30);
        for (const l of loops) follow(l, now, 1 / 30);
      }
      for (const c of cues.hear(frame, now, fresh)) fire(c, now);
    },
    /** Loudness as the player set it. Ears count in ratios, hence the square. */
    volume(v: number): void {
      const now = ctx.currentTime, to = Math.min(1, Math.max(0, v || 0)) ** 2;
      master.gain.cancelScheduledValues(now);
      master.gain.setTargetAtTime(to, now, 0.03);
      // The curve never quite arrives; this does.
      master.gain.setValueAtTime(to, now + 0.4);
    },
    /** Ends every short sound, also those still to come, and forgets the last frame. */
    still(): void {
      const now = ctx.currentTime;
      for (const s of slots) if (s.source) { s.gain.gain.cancelScheduledValues(now); s.gain.gain.setTargetAtTime(0, now, 0.012); letGo(s, now + 0.08); s.ends = now + 0.1; }
      last = -Infinity;
    },
    /** Sources that exist now. */
    get sources(): number { return started; },
    get stocked(): number { return waves.size; },
    dispose(): void { for (const l of loops) letGo(l, 0); for (const s of slots) letGo(s, 0); master.disconnect(); },
  };
};
export type Mixer = ReturnType<typeof createMixer>;
