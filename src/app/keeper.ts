import type { GameEvent, Sim } from '../contracts/index.ts';

const KEY = 'chinook-career';
/** Holds the name of the tab that may save: the one opened last. */
const TAB = 'chinook-tab';
const EVERY = 600;
const WORTH_SAVING = new Set<GameEvent['t']>(['missionEnd', 'order', 'bill', 'respawn']);
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/**
 * Keeps the career in the browser. A browser that refuses storage just plays without saving.
 * Only the newest tab saves, so an old one can never put back an earlier career.
 */
export const createKeeper = (open: (() => Store) | null) => {
  let store: Store | null = null;
  try { store = open?.() ?? null; } catch { /* storage is blocked */ }
  const attempt = <T>(run: (s: Store) => T): T | undefined => { try { return store ? run(store) : undefined; } catch { return undefined; } };
  const me = `${Date.now()}-${Math.random()}`;
  attempt((s) => s.setItem(TAB, me));
  let saved = 0;
  const replaced = () => { const tab = attempt((s) => s.getItem(TAB)); return !!tab && tab !== me; };
  const write = (text: string) => { if (!replaced()) attempt((s) => s.setItem(KEY, text)); };
  return {
    /** A new career gets its own calls and weather. */
    seed: () => (store ? 1 + Math.floor(Math.random() * 2 ** 31) : 1),
    load: () => attempt((s) => s.getItem(KEY)) ?? undefined,
    store: write,
    /** True once the game was opened in a newer tab. */
    replaced,
    forget: () => { attempt((s) => s.removeItem(KEY)); },
    /** Saves every ten seconds and whenever something worth keeping happened. */
    watch(tick: number, events: readonly GameEvent[], sim: Pick<Sim, 'save'>): void {
      if (!store || (tick - saved < EVERY && !events.some((e) => WORTH_SAVING.has(e.t)))) return;
      saved = tick;
      write(sim.save());
    },
  };
};
