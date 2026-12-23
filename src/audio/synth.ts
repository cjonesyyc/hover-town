import { loudest } from './loudness.ts';

/** Tools for making sounds as plain numbers. No WebAudio here, so all of it also runs in tests and in a worker. */
export type Wave = Float32Array<ArrayBuffer>;
export type Rng = () => number;
/** Samples a second of everything made here. */
export const RATE = 32_000;
const TAU = 2 * Math.PI;

export const make = (seconds: number, f: (t: number, i: number) => number): Wave => {
  const x = new Float32Array(Math.round(seconds * RATE));
  for (let i = 0; i < x.length; i++) x[i] = f(i / RATE, i);
  return x;
};
export const noise = (seconds: number, rng: Rng): Wave => make(seconds, () => rng() * 2 - 1);
/** Rises in `attack` seconds, then fades: down to a third every `decay` seconds. */
export const pluck = (t: number, attack: number, decay: number): number => (t < 0 ? 0 : t < attack ? t / attack : Math.exp((attack - t) / decay));
/** 0 to 1 and back over a length, with soft ends. */
export const swell = (t: number, length: number, up = 0.05, down = 0.1): number => (t <= 0 || t >= length ? 0 : Math.min(1, t / up, (length - t) / down));

/** Lets low, high or middle tones through. The frequency may change with time. */
export const filter = (x: Wave, kind: 'low' | 'high' | 'band', freq: number | ((t: number) => number), q = 0.7): Wave => {
  const y = new Float32Array(x.length), k = 1 / q;
  let s1 = 0, s2 = 0, g = 0, a1 = 0, a2 = 0;
  for (let i = 0; i < x.length; i++) {
    if (i % 16 === 0) { g = Math.tan((Math.PI * Math.min(RATE * 0.45, typeof freq === 'number' ? freq : freq(i / RATE))) / RATE); a1 = 1 / (1 + g * (g + k)); a2 = g * a1; }
    const v3 = x[i]! - s2, band = a1 * s1 + a2 * v3, low = s2 + a2 * s1 + g * a2 * v3;
    s1 = 2 * band - s1; s2 = 2 * low - s2;
    y[i] = kind === 'low' ? low : kind === 'band' ? band * k : x[i]! - k * band - low;
  }
  return y;
};
/** A tone whose pitch may slide. `partials` = strength of each multiple of the pitch. */
export const tone = (seconds: number, pitch: number | ((t: number) => number), partials: readonly number[] = [1], from = 0): Wave => {
  let phase = from;
  return make(seconds, (t) => {
    let v = 0;
    for (let h = 0; h < partials.length; h++) v += partials[h]! * Math.sin(TAU * phase * (h + 1));
    phase += (typeof pitch === 'number' ? pitch : pitch(t)) / RATE;
    return v;
  });
};
/** Adds `x` into `into` at a time. With `round` it runs on from the start again, for loops. A shorter piece ends softly, not in a click. */
export const add = (into: Wave, x: Wave, at = 0, gain = 1, round = false): Wave => {
  const from = Math.round(at * RATE), n = into.length, soft = x.length < n ? Math.min(x.length / 3, 0.006 * RATE) : 0;
  for (let i = 0; i < x.length; i++) {
    const j = round ? (((from + i) % n) + n) % n : from + i;
    if (j >= 0 && j < n) into[j]! += x[i]! * gain * (x.length - i < soft ? (x.length - i) / soft : 1);
  }
  return into;
};
export const shape = (x: Wave, f: (t: number) => number): Wave => { for (let i = 0; i < x.length; i++) x[i]! *= f(i / RATE); return x; };
/** Warm overdrive: also makes low tones audible on small speakers. */
export const warm = (x: Wave, drive: number): Wave => { for (let i = 0; i < x.length; i++) x[i] = Math.tanh(x[i]! * drive) / Math.tanh(drive); return x; };
/** Turns noise into a loop: its last `overlap` seconds fade into the beginning. */
export const seam = (x: Wave, overlap: number): Wave => {
  const m = Math.round(overlap * RATE), n = x.length - m, y = x.slice(0, n);
  for (let i = 0; i < m; i++) { const w = ((i / m) * Math.PI) / 2; y[i] = x[i]! * Math.sin(w) + x[n + i]! * Math.cos(w); }
  return y;
};
/** Loudness everything is brought to, so the numbers in levels.ts mean what they say. */
export const LOUDNESS = -20;
/** Brings a sound to LOUDNESS. A short sound also starts and ends at nothing. */
export const finish = (x: Wave, loop = false): Wave => {
  if (!loop) { const a = 0.002 * RATE, b = 0.02 * RATE; for (let i = 0; i < x.length; i++) x[i]! *= Math.min(1, i / a, (x.length - 1 - i) / b); }
  let mean = 0;
  for (const v of x) mean += v / x.length;
  if (loop) for (let i = 0; i < x.length; i++) x[i]! -= mean;
  const gain = 10 ** ((LOUDNESS - loudest([x], RATE)) / 20);
  for (let i = 0; i < x.length; i++) x[i]! *= gain;
  return x;
};
