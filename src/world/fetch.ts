import type { World } from '../contracts/index.ts';
import { loadWorld } from './load.ts';

/** Downloads the real map. `onProgress` gets the share of files received, 0…1. */
export const fetchWorld = async (onProgress: (share: number) => void): Promise<World> => {
  const base = new URL('world/', document.baseURI);
  let asked = 0;
  let received = 0;
  return loadWorld(async (name, hash) => {
    asked++;
    const url = new URL(name, base);
    if (hash) url.searchParams.set('v', hash);
    // Everything but the manifest has its hash in the address, so an old copy can never be mistaken for a new one.
    const res = await fetch(url, { cache: hash ? 'force-cache' : 'no-cache' });
    // Development servers answer a missing file with the game's own page.
    if (!res.ok || res.headers.get('content-type')?.includes('text/html')) {
      throw new Error(`The map could not be loaded (${name}, HTTP ${res.status}). To rebuild it, run: npm run pipeline`);
    }
    const body = await res.arrayBuffer();
    onProgress(++received / asked);
    return body;
  });
};
