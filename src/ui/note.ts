/** Real milliseconds a note stays, also while the game stands still. */
export const NOTE_STAYS = 2000;

/** A few words shown for a moment. A newer note takes the place of an older one. */
export const createNote = () => {
  let words = '', until = -Infinity;
  return {
    say(text: string, now: number): void { words = text; until = now + NOTE_STAYS; },
    /** What to show now, or ''. */
    at(now: number): string { if (now >= until) words = ''; return words; },
  };
};
