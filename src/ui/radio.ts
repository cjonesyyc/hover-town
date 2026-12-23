import type { GameEvent } from '../contracts/index.ts';
import { plain } from './font.ts';

const NEWS: Partial<Record<GameEvent['t'], string>> = {
  bump: 'BUMP! THAT LEFT A DENT', hardLanding: 'HARD LANDING! COME DOWN SLOWER', tow: 'OUT OF FUEL. TOWED BACK TO BASE', respawn: 'BACK AT BASE. READY TO FLY', crash: 'CRASH! A RESCUE CREW IS ON ITS WAY', splash: 'SPLASH! HELICOPTERS DO NOT FLOAT',
};
/** Ticks a line stays when others wait: a second and a half to notice it, then about 20 letters a second. */
const reading = (letters: number) => 90 + letters * 3;
/** Ticks a line stays when nothing follows. */
const LINGER = 540;
/** News about the helicopter is stale after this many ticks; the dispatcher never is. */
const STALE = 240;

/** Splits at words into lines of at most `cols` letters. A longer word is cut. */
export const wrap = (text: string, cols: number): string[] => {
  const lines: string[] = [];
  let line = '';
  for (let word of text.split(' ')) {
    if (line && line.length + 1 + word.length > cols) { lines.push(line); line = ''; }
    for (; word.length > cols; word = word.slice(cols)) lines.push(word.slice(0, cols));
    line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  return lines;
};

export interface RadioLine { lines: readonly string[]; dispatcher: boolean; heard: number; shown: number }

/** Queue for the message line. Dispatcher lines wait their turn and are always shown in full; news about the helicopter may be skipped. */
export const createRadio = () => {
  const waiting: RadioLine[] = [];
  let now: RadioLine | null = null;
  const letters = (l: RadioLine) => l.lines.reduce((n, s) => n + s.length, 0);
  return {
    /** `cols` and `rows` are the room on screen; longer lines are shown in parts. */
    /** `about` names the place a line is about, when several calls run; '' = no need. */
    hear(events: readonly GameEvent[], tick: number, cols: number, rows: number, about?: (mission: number) => string): void {
      for (const e of events) {
        // Falling into the river is also a crash, but the river is the better story.
        if (e.t === 'crash' && events.some((o) => o.t === 'splash')) continue;
        const dispatcher = 'text' in e;
        let words = dispatcher ? plain(e.text) : NEWS[e.t];
        if (!words) continue;
        const place = about && 'mission' in e ? plain(about(e.mission)) : '';
        // The first line of a call already starts with its place.
        if (place && !words.startsWith(`${place}:`)) words = `${place}: ${words}`;
        const all = wrap(words, cols);
        if (!dispatcher) {
          const news = { lines: all.slice(0, rows), dispatcher, heard: tick, shown: tick };
          // The newest news replaces older news and goes ahead of waiting radio lines, but never cuts one off.
          const old = waiting.findIndex((l) => !l.dispatcher);
          if (old >= 0) waiting.splice(old, 1);
          if (now && !now.dispatcher) now = news;
          else waiting.unshift(news);
        } else for (let i = 0; i < all.length; i += rows) waiting.push({ lines: all.slice(i, i + rows), dispatcher, heard: tick, shown: 0 });
      }
    },
    /** What to show now, or null. */
    at(tick: number): RadioLine | null {
      while (waiting[0] && !waiting[0].dispatcher && tick - waiting[0].heard > STALE) waiting.shift();
      if (now && tick - now.shown >= (waiting.length ? reading(letters(now)) : LINGER)) now = null;
      if (!now && waiting.length) { now = waiting.shift()!; now.shown = tick; }
      return now;
    },
  };
};
