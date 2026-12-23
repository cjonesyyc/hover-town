import { createRng } from '../contracts/index.ts';
import { add, filter, finish, make, noise, pluck, RATE, seam, shape, swell, tone, warm, type Rng, type Wave } from './synth.ts';

/** Every sound of the game, made from nothing. Loops run on without a seam; the others are played once. */
const TAU = 2 * Math.PI;
const semitone = (n: number) => 2 ** (n / 12);
/** Notes count in semitones from this C. */
const C5 = 523.25;

/** One turn after the other of a rotor: each blade a soft thump with a breath of air, all a little different. */
const rotor = (rng: Rng, { passes, rate, thump, air, second }: { passes: number; rate: number; thump: number; air: number; second: number }): Wave => {
  const seconds = passes / rate, out = make(seconds, () => 0);
  const beat = (strong: number) => {
    const t0 = 0.2 / rate;
    const low = warm(shape(tone(0.16, (t) => thump * (1 + 0.7 * Math.exp(-t / 0.018)), [1, 0.6, 0.35, 0.15]), (t) => pluck(t, 0.012, t0 * 1.6)), 1.6);
    const puff = shape(filter(filter(noise(0.16, rng), 'band', air, 0.8), 'low', air * 2), (t) => pluck(t, 0.016, t0 * 1.9));
    return add(shape(low, () => strong * 0.8), puff, 0, strong * 2.3);
  };
  for (let i = 0; i < passes; i++) {
    const strong = [1, 0.88, 0.94, 0.85][i % 4]! * (0.94 + rng() * 0.12), at = (i + (rng() - 0.5) * 0.03) / rate;
    add(out, beat(strong), at, 1, true);
    if (second) add(out, beat(strong * second), at + 0.42 / rate, 1, true);
  }
  // Air moving all the time, swelling with each blade.
  const wash = seam(filter(filter(noise(seconds + 0.4, rng), 'low', air * 1.3), 'high', 90), 0.4);
  return add(out, shape(wash, (t) => 0.3 + 0.7 * (0.5 - 0.5 * Math.cos(TAU * rate * t)) ** 2), 0, 0.5);
};
/** Whole turns in the loop, so it closes. Pairs of tones beat slowly, which keeps them soft. */
const turbine = (rng: Rng, pitch: number): Wave => {
  const seconds = 5, whole = (f: number) => Math.round(f * seconds) / seconds;
  const hum = make(seconds, (t) => [[1, 1], [1.004, 0.8], [1.5, 0.3], [1.507, 0.25], [0.5, 0.7]].reduce((v, [f, g]) => v + g! * Math.sin(TAU * whole(pitch * f!) * t), 0));
  return add(hum, seam(filter(noise(seconds + 0.5, rng), 'band', pitch * 1.8, 1), 0.5), 0, 0.9);
};
/** Slow waves that come round again with the loop. */
const drift = (t: number, seconds: number, turns: number, phase: number) => Math.sin(TAU * ((t / seconds) * turns + phase));

/** Vowels as two resonances. No words, only the tune of talking. */
const VOWELS = [[700, 1150], [480, 1500], [350, 1900], [450, 850], [350, 750], [600, 1350]] as const;
const babble = (rng: Rng, seconds: number, pitch: number, pace: number, from = 0): Wave => {
  const out = make(seconds, () => 0);
  let t = from;
  while (t < seconds - 0.12) {
    const words = 2 + Math.floor(rng() * 3);
    for (let i = 0; i < words && t < seconds - 0.12; i++) {
      const long = Math.min((0.09 + rng() * 0.11) / pace, seconds - t), [f1, f2] = VOWELS[Math.floor(rng() * VOWELS.length)]!, base = pitch * (0.85 + rng() * 0.4) * (1 - 0.12 * (i / words)), bend = 0.8 + rng() * 0.45;
      const voice = tone(long, (s) => base * (1 + (bend - 1) * (s / long)), Array.from({ length: 12 }, (_, h) => 1 / (h + 1)));
      const mouth = add(filter(voice, 'band', f1, 5), filter(voice, 'band', f2, 7), 0, 0.7);
      // Some syllables begin with a puff of breath.
      if (rng() < 0.45) add(mouth, shape(filter(noise(0.035, rng), 'band', 1500 + rng() * 700, 1.2), (s) => pluck(s, 0.004, 0.012)), 0, 0.5);
      add(out, shape(mouth, (s) => swell(s, long, 0.02, 0.05)), t);
      t += long * (0.95 + rng() * 0.15);
    }
    t += (0.08 + rng() * 0.14) / pace;
  }
  return out;
};
/** Through a small, overdriven horn. */
const horn = (x: Wave, low: number, high: number, drive: number): Wave => filter(filter(warm(filter(x, 'high', low), drive), 'low', high), 'high', low);

/** A soft struck note, as from a wooden bar. */
const bar = (note: number, long = 0.35): Wave => {
  const f = C5 * semitone(note);
  return add(shape(tone(long * 3, f), (t) => pluck(t, 0.004, long)), shape(tone(0.12, f * 3.9), (t) => pluck(t, 0.002, 0.025)), 0, 0.25);
};
/** A small, friendly brass section. */
const brass = (note: number, long: number): Wave => {
  const f = (C5 / 2) * semitone(note), play = (d: number) => tone(long + 0.12, (t) => f * d * (1 - 0.02 * Math.exp(-t / 0.03)) * (1 + 0.004 * Math.sin(TAU * 5.2 * t) * Math.min(1, t * 3)), [1, 0.75, 0.55, 0.35, 0.22, 0.13, 0.07]);
  return shape(filter(add(play(1), play(1.004), 0, 0.8), 'low', (t) => 700 + 1500 * pluck(t, 0.05, 0.25)), (t) => swell(t, long + 0.12, 0.025, 0.12));
};
type Score = readonly (readonly [note: number, at: number, long: number, gain?: number])[];
const tune = (seconds: number, play: (note: number, long: number) => Wave, score: Score): Wave => {
  const out = make(seconds, () => 0);
  for (const [note, at, long, gain = 1] of score) add(out, play(note, long), at, gain);
  return out;
};
/** Water thrown up: a slap, a wide spray and drops falling back. */
const splash = (rng: Rng, seconds: number, size: number): Wave => {
  const out = shape(filter(noise(seconds, rng), 'low', (t) => (500 + 3400 * Math.exp(-t / (0.16 * size))) / Math.sqrt(size)), (t) => pluck(t, 0.012 * size, 0.2 * size));
  add(out, shape(tone(0.3, (t) => (120 / Math.sqrt(size)) * (1 + Math.exp(-t / 0.03))), (t) => pluck(t, 0.005, 0.07 * size)), 0, 0.5);
  for (let i = 0; i < 16 * size; i++) add(out, drop(rng), 0.12 + rng() * (seconds - 0.25), 0.16 * (1 - i / (22 * size)));
  return out;
};
const drop = (rng: Rng): Wave => { const f = 380 + rng() * 700, up = 1.2 + rng() * 0.8; return shape(tone(0.05, (t) => f * (1 + (up - 1) * (t / 0.05))), (t) => pluck(t, 0.004, 0.012)); };
const steam = (rng: Rng, seconds: number, decay: number): Wave => shape(filter(filter(noise(seconds, rng), 'high', 500), 'low', (t) => 1000 + 1700 * Math.exp(-t / (decay * 0.8))), (t) => pluck(t, 0.03, decay));
/** Something hollow and heavy being hit. */
const thud = (rng: Rng, pitch: number, decay: number, dull: number): Wave =>
  add(warm(shape(tone(decay * 5, (t) => pitch * (1 + 1.2 * Math.exp(-t / 0.02)), [1, 0.4, 0.2]), (t) => pluck(t, 0.003, decay)), 2), shape(filter(noise(decay * 3, rng), 'low', dull), (t) => pluck(t, 0.002, decay * 0.4)), 0, 0.9);
const clank = (pitch: number, decay: number): Wave => make(decay * 5, (t) => [1, 1.51, 2.27, 2.92].reduce((v, f, i) => v + Math.sin(TAU * pitch * f * t) * Math.exp(-t / (decay / (1 + i * 0.7))) * (0.6 / (i + 1)), 0));
/** People being glad, or falling in: a few voices sliding up or down. */
const shout = (rng: Rng, long: number, from: number, to: number, [f1, f2]: readonly [number, number]): Wave => {
  const shake = 4.5 + rng();
  const voice = tone(long, (t) => (from + (to - from) * Math.sin((Math.min(1, t / long) * Math.PI) / 2)) * (1 + 0.012 * Math.sin(TAU * shake * t)), Array.from({ length: 10 }, (_, h) => 1 / (h + 1)));
  return shape(add(filter(voice, 'band', f1, 4), filter(voice, 'band', f2, 6), 0, 0.6), (t) => swell(t, long, 0.04, long * 0.4));
};
const ladder = (rng: Rng, down: boolean): Wave => {
  const out = make(0.95, () => 0);
  for (let i = 0; i < 8; i++) { const k = down ? i : 7 - i; add(out, shape(filter(add(clank(420 - k * 18, 0.02), filter(noise(0.1, rng), 'band', 900), 0, 0.6), 'low', 2200), (t) => pluck(t, 0.002, 0.025)), i * (down ? 0.085 + i * 0.004 : 0.11 - i * 0.004), 0.6 + rng() * 0.4); }
  return down ? add(out, thud(rng, 120, 0.05, 700), 0.78, 0.7) : out;
};
/** Radio: a click, a short tone, then somebody talking who cannot be understood. */
const radio = (rng: Rng, seconds: number, tones: readonly number[], voice: number): Wave => {
  const out = make(seconds, () => 0);
  tones.forEach((f, i) => add(out, shape(tone(0.07, f, [1, 0.2]), (t) => swell(t, 0.07, 0.008, 0.02)), 0.02 + i * 0.09, 0.55));
  const from = 0.05 + tones.length * 0.09;
  const talk = babble(rng, seconds - from - 0.05, voice, 1.25);
  add(out, horn(add(talk, filter(noise(talk.length / RATE, rng), 'band', 1200), 0, 0.03), 380, 1900, 2), from, 0.9);
  // The key being let go.
  return add(out, shape(filter(noise(0.05, rng), 'band', 1300), (t) => pluck(t, 0.003, 0.012)), seconds - 0.06, 0.4);
};

export const LOOPS = {
  rotorMagpie: (r: Rng) => rotor(r, { passes: 48, rate: 12.5, thump: 88, air: 420, second: 0 }),
  /** Bigger, slower and deeper, with a second beat close behind each blade. */
  rotorArch: (r: Rng) => rotor(r, { passes: 36, rate: 9, thump: 68, air: 330, second: 0.45 }),
  turbineMagpie: (r: Rng) => turbine(r, 470),
  turbineArch: (r: Rng) => turbine(r, 330),
  wind: (r: Rng) => shape(seam(filter(filter(noise(9, r), 'low', 750), 'high', 160), 1), (t) => 1 + 0.22 * drift(t, 8, 2, 0.1) + 0.16 * drift(t, 8, 5, 0.6)),
  river: (r: Rng) => {
    const out = shape(seam(filter(filter(noise(8, r), 'low', 1100), 'high', 260), 1), (t) => 1 + 0.2 * drift(t, 7, 3, 0) + 0.15 * drift(t, 7, 8, 0.3));
    for (let i = 0; i < 90; i++) add(out, drop(r), r() * 7, 0.06 + r() * 0.1, true);
    return out;
  },
  fire: (r: Rng) => {
    const out = shape(seam(filter(noise(7, r), 'low', 260), 1), (t) => 2.4 * (1 + 0.25 * drift(t, 6, 4, 0) + 0.2 * drift(t, 6, 11, 0.4)));
    for (let i = 0; i < 130; i++) add(out, shape(filter(noise(0.05, r), 'band', 500 + r() * 1100, 1.5), (t) => pluck(t, 0.001, 0.008)), r() * 6, 0.3 + r() ** 3 * 1.6, true);
    return out;
  },
  traffic: (r: Rng) => add(shape(seam(filter(noise(9, r), 'low', 210), 1), (t) => 2.5 + 0.7 * drift(t, 8, 1, 0.2)), shape(seam(filter(noise(9, r), 'band', 520, 0.8), 1), (t) => 0.5 * (1 + 0.6 * drift(t, 8, 3, 0) + 0.3 * drift(t, 8, 7, 0.5)))),
  siren: () => {
    const seconds = 3.6, pitch = (t: number) => 640 + 190 * Math.sin(TAU * (t / seconds)) + 25 * Math.sin(TAU * 2 * (t / seconds));
    // Whole waves only, so that the loop closes.
    const waves = 640 * seconds, k = Math.round(waves) / waves;
    return filter(tone(seconds * 2, (t) => pitch(t) * k, [1, 0.32, 0.18, 0.06]), 'low', 1800).slice(seconds * RATE, seconds * 2 * RATE);
  },
  /** Two rounds, of which the second is kept: by then the filter has settled and the loop closes. */
  getaway: () => filter(make(4, (t) => { let v = 0; for (let h = 1; h <= 14; h++) v += (Math.sin(TAU * 58 * h * t + h * h) / h ** 0.9) * (h % 2 ? 1 : 0.8); return v * (1 + 0.2 * Math.sin(TAU * 29 * t)); }), 'low', 650).slice(2 * RATE),
  pour: (r: Rng) => {
    const out = shape(seam(filter(filter(noise(4.4, r), 'low', 1250), 'high', 300), 0.4), (t) => 1 + 0.25 * drift(t, 4, 9, 0) + 0.2 * drift(t, 4, 23, 0.3));
    for (let i = 0; i < 80; i++) add(out, drop(r), r() * 4, 0.15, true);
    return out;
  },
  /** Two soft whoops and a rest. A voice was here before, but nobody wants to hear that for long. */
  megaphone: () => {
    const whoop = () => shape(filter(tone(0.3, (t) => 290 + 210 * Math.sin((Math.min(1, t / 0.3) * Math.PI) / 2), [1, 0.3, 0.12]), 'low', 1200), (t) => swell(t, 0.3, 0.05, 0.14));
    return add(add(make(2.2, () => 0), whoop(), 0.02), whoop(), 0.4);
  },
} satisfies Record<string, (r: Rng) => Wave>;

export const SHOTS = {
  crash: (r: Rng) => {
    const out = shape(filter(noise(2, r), 'low', (t) => 420 + 2000 * Math.exp(-t / 0.14)), (t) => pluck(t, 0.004, 0.34));
    add(out, warm(thud(r, 58, 0.3, 700), 1.8), 0, 0.42);
    // Bits and pieces, one after the other, and a last hubcap.
    for (let i = 0; i < 9; i++) add(out, filter(clank(260 + r() * 420, 0.05 + r() * 0.06), 'low', 2400), 0.1 + i * 0.1 + r() * 0.06, 0.3 * (1 - i / 12));
    return out;
  },
  bump: (r: Rng) => add(add(make(0.5, () => 0), thud(r, 85, 0.07, 900)), filter(clank(330, 0.05), 'low', 2200), 0.01, 1.3),
  hardLanding: (r: Rng) => add(add(add(make(0.7, () => 0), thud(r, 92, 0.09, 1000)), thud(r, 110, 0.05, 900), 0.13, 0.45), shape(filter(tone(0.25, (t) => 240 + 90 * Math.sin(TAU * 9 * t), [1, 0.5, 0.3]), 'low', 1300), (t) => pluck(t, 0.02, 0.08)), 0.05, 0.8),
  splash: (r: Rng) => splash(r, 1.7, 1.7),
  /** A small splash and somebody who did not expect it. */
  overboard: (r: Rng) => add(add(make(1.3, () => 0), shout(r, 0.34, 520, 300, [800, 1300])), splash(r, 0.95, 0.8), 0.28, 1.6),
  scoop: (r: Rng) => {
    const out = splash(r, 1.2, 0.9);
    for (let i = 0; i < 7; i++) add(out, shape(tone(0.12, (t) => (170 + i * 26) * (1 + t * 5)), (t) => pluck(t, 0.01, 0.035)), 0.25 + i * 0.1, 0.4);
    return out;
  },
  drench: (r: Rng) => steam(r, 0.8, 0.17),
  quench: (r: Rng) => add(steam(r, 2.3, 0.55), thud(r, 70, 0.12, 300), 0, 0.35),
  ignite: (r: Rng) => shape(filter(noise(1.3, r), 'low', (t) => 200 + 1300 * swell(t, 1.2, 0.16, 0.9)), (t) => swell(t, 1.25, 0.14, 1)),
  burnt: (r: Rng) => { const out = add(shape(filter(noise(1.8, r), 'low', (t) => 300 + 700 * Math.exp(-t / 0.2)), (t) => pluck(t, 0.02, 0.35)), warm(thud(r, 60, 0.26, 500), 1.6), 0, 0.4); for (let i = 0; i < 12; i++) add(out, thud(r, 130 + r() * 110, 0.04, 900), 0.15 + r() * 1.2, 0.5 * r()); return out; },
  board: () => tune(0.6, bar, [[-5, 0, 0.1], [0, 0.1, 0.14]]),
  unboard: () => tune(0.6, bar, [[0, 0, 0.1], [-5, 0.1, 0.14]]),
  cheer: (r: Rng) => { const out = make(1.5, () => 0); for (let i = 0; i < 6; i++) { const f = 210 + r() * 190; add(out, shout(r, 0.55 + r() * 0.4, f, f * 1.5, [650, 1250]), r() * 0.35, 0.7); } return out; },
  ladderDown: (r: Rng) => ladder(r, true),
  ladderUp: (r: Rng) => ladder(r, false),
  squeal: (r: Rng) => {
    const wobble = filter(noise(0.75, r), 'low', 18);
    return shape(filter(add(tone(0.75, (t) => 830 + 60 * Math.sin(TAU * 7 * t) - 120 * t + 900 * wobble[Math.min(wobble.length - 1, Math.floor(t * RATE))]!, [1, 0.5, 0.2]), filter(noise(0.75, r), 'band', 950, 3), 0, 0.8), 'low', 1700), (t) => swell(t, 0.75, 0.06, 0.35));
  },
  spotted: () => tune(0.9, bar, [[4, 0, 0.09], [9, 0.09, 0.09], [16, 0.18, 0.2]]),
  lostSight: () => tune(1, bar, [[9, 0, 0.12], [3, 0.16, 0.24]]),
  /** Brakes, a door, and two notes that say "got you". */
  caught: (r: Rng) => add(add(add(make(1, () => 0), shape(filter(tone(0.3, (t) => 700 - 500 * t, [1, 0.4]), 'low', 1500), (t) => swell(t, 0.3, 0.03, 0.15)), 0, 0.35), thud(r, 95, 0.05, 700), 0.32, 0.9), tune(0.6, bar, [[0, 0, 0.1], [12, 0.11, 0.16]]), 0.42, 0.7),
  /** A till: a drawer and a bell. */
  orderOk: (r: Rng) => add(add(make(1, () => 0), thud(r, 130, 0.03, 900), 0, 0.5), tune(0.9, bar, [[14, 0, 0.12], [19, 0.07, 0.22]]), 0.08),
  orderNo: () => tune(0.6, (n, l) => shape(tone(l, C5 * semitone(n), [1, 0.4, 0.15]), (t) => swell(t, l, 0.012, 0.05)), [[-17, 0, 0.12], [-17, 0.17, 0.18]]),
  /** Coins going the wrong way. */
  bill: () => tune(1, bar, [[17, 0, 0.05], [14, 0.08, 0.05], [10, 0.16, 0.05], [5, 0.24, 0.12]]),
  /** A tired winch. */
  tow: (r: Rng) => { const out = tune(1.7, brass, [[-7, 0.05, 0.28, 0.8], [-8, 0.4, 0.28, 0.8], [-9, 0.75, 0.6, 0.8]]); for (let i = 0; i < 12; i++) add(out, shape(filter(noise(0.04, r), 'band', 700), (t) => pluck(t, 0.002, 0.01)), i * 0.12, 0.6); return out; },
  respawn: () => tune(1.6, bar, [[-12, 0, 0.3], [-5, 0.12, 0.3], [0, 0.24, 0.3], [4, 0.36, 0.45]]),
  win: () => add(tune(2, brass, [[0, 0, 0.13], [5, 0.15, 0.13], [9, 0.3, 0.13], [7, 0.45, 0.2], [12, 0.72, 0.75], [9, 0.72, 0.75, 0.6], [5, 0.72, 0.75, 0.6]]), tune(2, bar, [[12, 0.72, 0.4], [17, 0.84, 0.4], [21, 0.96, 0.5]]), 0, 0.35),
  lose: () => tune(1.8, brass, [[5, 0, 0.24], [3, 0.3, 0.24], [0, 0.6, 0.24], [-4, 0.9, 0.7]]),
  star: () => tune(1.6, bar, [[7, 0, 0.2], [11, 0.09, 0.2], [14, 0.18, 0.2], [19, 0.27, 0.4]]),
  lowFuel: () => tune(1, bar, [[-3, 0, 0.18], [-8, 0.24, 0.24]]),
  dispatch0: (r: Rng) => radio(r, 1.35, [880, 1175], 150),
  dispatch1: (r: Rng) => radio(r, 1.25, [880, 1175], 205),
  dispatch2: (r: Rng) => radio(r, 1.45, [880, 1175], 125),
  dispatch3: (r: Rng) => radio(r, 1.3, [880, 1175], 180),
  update0: (r: Rng) => radio(r, 0.6, [780], 160),
  update1: (r: Rng) => radio(r, 0.7, [780], 195),
  update2: (r: Rng) => radio(r, 0.55, [780], 135),
} satisfies Record<string, (r: Rng) => Wave>;

export type LoopName = keyof typeof LOOPS;
export type ShotName = keyof typeof SHOTS;
export const isLoop = (name: string): name is LoopName => name in LOOPS;
/** Short ones first: they are the first that can be needed. */
export const NAMES = [...Object.keys(SHOTS), ...Object.keys(LOOPS)] as (LoopName | ShotName)[];
/** Makes one sound. The same every time. */
export const bake = (name: LoopName | ShotName): Wave => {
  const rng = createRng(name.length * 977 + name.charCodeAt(0) * 31 + name.charCodeAt(name.length - 1));
  return isLoop(name) ? finish(LOOPS[name](rng), true) : finish(SHOTS[name](rng));
};
