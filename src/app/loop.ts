import type { GameEvent, Input, Sim } from '../contracts/index.ts';
import type { ViewFrame } from '../contracts/view.ts';

export const STEP = 1 / 60;
const MAX_STEPS = 5;

/** Runs the sim at a fixed 60 Hz whatever the display does. After a long pause it drops time instead of racing. */
export const createLoop = (sim: Sim, readInput: () => Input) => {
  let curr = sim.step(readInput());
  let prev = curr;
  let owed = 0;
  let waiting: GameEvent[] = [...curr.events];
  return (seconds: number): ViewFrame => {
    owed = Math.min(owed + Math.max(0, seconds), MAX_STEPS * STEP);
    // The small allowance stops rounding from skipping a step on a 60 Hz display.
    while (owed >= STEP - 1e-9) {
      prev = curr;
      curr = sim.step(readInput());
      waiting.push(...curr.events);
      owed = Math.max(0, owed - STEP);
    }
    const events = waiting;
    waiting = [];
    return { prev, curr, alpha: owed / STEP, events };
  };
};
