import { bake, NAMES } from './sounds.ts';

/** Makes all sounds away from the game, so the picture never waits for them. */
const post = postMessage as (message: unknown, transfer: Transferable[]) => void;
for (const name of NAMES) { const wave = bake(name); post({ name, wave }, [wave.buffer]); }
