const KEY = 'chinook-sound';
const STEP = 0.1;
type Store = Pick<Storage, 'getItem' | 'setItem'>;

/** The player's sound setting, kept in the browser. A browser that refuses storage starts at full volume each time. */
export const createVolume = (open: () => Store) => {
  let level = 1, muted = false;
  try {
    const kept: unknown = JSON.parse(open().getItem(KEY) ?? 'null');
    if (kept && typeof kept === 'object') {
      if ('level' in kept && typeof kept.level === 'number' && kept.level >= 0 && kept.level <= 1) level = kept.level;
      if ('muted' in kept) muted = kept.muted === true;
    }
  } catch { /* storage is blocked or unreadable */ }
  const keep = () => { try { open().setItem(KEY, JSON.stringify({ level, muted })); } catch { /* plays on without keeping it */ } };
  return {
    /** 0…1, 0 while muted. */
    now: () => (muted ? 0 : level),
    mute(): void { if (level === 0) level = 0.5; else muted = !muted; keep(); },
    /** Any change of volume also ends the mute. */
    turn(up: boolean): void {
      level = Math.min(1, Math.max(0, Math.round((level + (up ? STEP : -STEP)) * 10) / 10));
      muted = false;
      keep();
    },
    /** For the note on screen. */
    words(): string { const v = this.now(); return v === 0 ? 'SOUND OFF' : `SOUND ${Math.round(v * 100)}%`; },
  };
};
