import { readFile } from 'node:fs/promises';
import { loadWorld } from './load.ts';

/** The real map read from public/world/. Node only: for tests and tools. */
export const loadWorldFromDisk = () => {
  const dir = new URL('../../public/world/', import.meta.url);
  return loadWorld(async (name) => {
    const b = await readFile(new URL(name, dir));
    return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
  });
};
