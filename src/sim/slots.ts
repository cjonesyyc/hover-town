import { JUMP } from '../contracts/index.ts';

const STRIDE = 4;

/** Hands out places in `Snapshot.cars` and `Snapshot.people`, so that a place never seems to slide from one thing to another. */
export const createSlots = (size: number) => {
  const taken = new Uint8Array(size);
  let shown = new Float32Array(size * STRIDE).fill(NaN);
  let next = new Float32Array(size * STRIDE).fill(NaN);
  return {
    /** A free slot for something appearing here, or −1. */
    take: (x: number, z: number): number => {
      for (let i = 0; i < size; i++) {
        if (taken[i]) continue;
        const at = i * STRIDE;
        if (Number.isNaN(shown[at]!) || Math.hypot(shown[at]! - x, shown[at + 2]! - z) > JUMP * 2) { taken[i] = 1; return i; }
      }
      return -1;
    },
    free: (slot: number) => { taken[slot] = 0; },
    put: (slot: number, x: number, y: number, z: number, w: number) => { next.set([x, y, z, w], slot * STRIDE); },
    /** Everything put since the last call. The result is never touched again. */
    flush: (): Float32Array => {
      shown = next;
      next = new Float32Array(size * STRIDE).fill(NaN);
      return shown;
    },
  };
};
export type Slots = ReturnType<typeof createSlots>;
