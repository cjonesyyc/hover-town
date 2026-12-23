import { createRng } from '../contracts/index.ts';
import { clamp, mix } from './math.ts';
import { CHINOOK } from './tuning.ts';

/** What the weather does in one step. */
export interface Weather {
  /** 0…1 */
  level: number;
  /** What calls won now are paid, as a multiple: more from the line that says so to the one that ends it. */
  pays: number;
  /** What the radio says about it. */
  text: string | null;
}

export const CHINOOK_LINES = {
  soon: ['Chinook on the way! Hold on to your hat.', 'Warm wind coming from the west. Tie down the barbecue!', 'See that arch in the west? A Chinook is coming!'],
  here: (percent: number) => [`Chinook! Calls pay ${percent}% extra until it is gone.`, `Here it blows! ${percent}% extra for every call till it ends.`],
  over: ['The Chinook is gone. So are three lawn chairs.', 'That was the Chinook. Normal pay, normal hair.', 'Wind is down. Somebody wants their trampoline back.'],
} as const;

/** Decides when the Chinook comes and goes. Fully decided by the seed and by how long the pilot has been flying. */
export const createChinook = (seed: number) => {
  const rng = createRng(seed ^ 0xc417);
  const pick = (list: readonly string[]) => list[Math.floor(rng() * list.length)]!;
  let phase: 'calm' | 'soon' | 'here' = 'calm';
  let left = mix(CHINOOK.firstSoonest, CHINOOK.firstLatest, rng());
  let since = 0, lasts = 0, silent = 0, paying = false, late = 0;

  /** `ready`: the first calls of a career are behind the pilot. `talking`: the radio said something in this step. */
  return (ready: boolean, talking: boolean, dt: number): Weather => {
    let text: string | null = null, level = 0;
    silent = talking ? 0 : silent + dt;
    /** Waits for a pause, but not for ever. */
    const say = (line: () => string): boolean => {
      late += dt;
      if (silent < CHINOOK.pause && late < CHINOOK.pauseMost) return false;
      text = line();
      silent = late = 0;
      return true;
    };
    left -= dt;
    if (phase === 'calm') {
      if (left <= 0 && ready && say(() => pick(CHINOOK_LINES.soon))) { phase = 'soon'; left = CHINOOK.warning; }
    } else if (phase === 'soon') {
      if (left <= 0) { phase = 'here'; since = 0; lasts = mix(CHINOOK.shortest, CHINOOK.longest, rng()); }
    } else {
      since += dt;
      const t = clamp(Math.min(since, lasts - since) / CHINOOK.rise, 0, 1);
      level = t * t * (3 - 2 * t);
      if (since < lasts / 2 ? !paying && level > 0.5 : paying && level < 0.5) {
        if (say(() => pick(paying ? CHINOOK_LINES.over : CHINOOK_LINES.here(Math.round(CHINOOK.bonus * 100))))) paying = !paying;
      }
      if (since >= lasts && !paying) { phase = 'calm'; left = mix(CHINOOK.nextSoonest, CHINOOK.nextLatest, rng()); }
    }
    return { level, pays: paying ? 1 + CHINOOK.bonus : 1, text };
  };
};
