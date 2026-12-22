import type { GameEvent } from '../contracts/index.ts';

/**
 * Chooses the blend between two snapshots. A respawn jumps to base in one step, so that pair is cut, not blended,
 * in every frame that shows it: the event itself arrives only once.
 */
export const createCut = () => {
  let cutTick = -1;
  return (tick: number, alpha: number, events: readonly GameEvent[]): number => {
    for (const e of events) if (e.t === 'respawn') cutTick = tick;
    return tick === cutTick ? 1 : alpha;
  };
};
