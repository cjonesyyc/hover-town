import type { Settings } from '../contracts/menu.ts';

const KEY = 'chinook-sound';
const STEP = 0.1;
type Store = Pick<Storage, 'getItem' | 'setItem'>;

/** The player's settings, kept in the browser. A browser that refuses storage starts with the usual ones each time. */
export const createSettings = (open: () => Store) => {
  let level = 1, muted = false, shake = true;
  try {
    const kept: unknown = JSON.parse(open().getItem(KEY) ?? 'null');
    if (kept && typeof kept === 'object') {
      if ('level' in kept && typeof kept.level === 'number' && kept.level >= 0 && kept.level <= 1) level = kept.level;
      if ('muted' in kept) muted = kept.muted === true;
      if ('shake' in kept) shake = kept.shake !== false;
    }
  } catch { /* storage is blocked or unreadable */ }
  const keep = () => { try { open().setItem(KEY, JSON.stringify({ level, muted, shake })); } catch { /* plays on without keeping it */ } };
  return {
    now: (): Settings => ({ volume: level, muted, shake }),
    change(to: Partial<Settings>): void {
      if (to.volume !== undefined && Number.isFinite(to.volume)) level = Math.min(1, Math.max(0, Math.round(to.volume * 10) / 10));
      muted = to.muted ?? muted;
      shake = to.shake ?? shake;
      keep();
    },
    /** 0…1, 0 while muted. */
    loudness: () => (muted ? 0 : level),
    mute(): void { if (level === 0) level = 0.5; else muted = !muted; keep(); },
    /** Any change of volume also ends the mute. */
    turn(up: boolean): void { this.change({ volume: level + (up ? STEP : -STEP), muted: false }); },
    /** For the note on screen. */
    words(): string { const v = this.loudness(); return v === 0 ? 'SOUND OFF' : `SOUND ${Math.round(v * 100)}%`; },
  };
};
