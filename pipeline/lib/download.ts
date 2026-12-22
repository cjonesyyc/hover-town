// Cached, polite downloads. Every response is kept in data/raw/, so a re-run needs no network.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { RAW_DIR } from './paths.ts';

export const BASE_URL = 'https://data.calgary.ca';
const MAX_AT_ONCE = 4;
const ATTEMPTS = 5;

let running = 0;
const waiting: (() => void)[] = [];
export const stats = { requests: 0, bytes: 0, cacheHits: 0 };

const withSlot = async <T>(job: () => Promise<T>): Promise<T> => {
  while (running >= MAX_AT_ONCE) await new Promise<void>((resolve) => waiting.push(resolve));
  running++;
  try {
    return await job();
  } finally {
    running--;
    waiting.shift()?.();
  }
};

const request = (url: string, range?: string): Promise<Buffer> => withSlot(async () => {
  for (let attempt = 1; ; attempt++) {
    try {
      const headers: Record<string, string> = range ? { Range: `bytes=${range}`, 'Accept-Encoding': 'identity' } : {};
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(180_000) });
      if (res.status !== (range ? 206 : 200)) throw new Error(`HTTP ${res.status}`);
      const body = Buffer.from(await res.arrayBuffer());
      stats.requests++;
      stats.bytes += body.length;
      return body;
    } catch (error) {
      if (attempt >= ATTEMPTS) throw new Error(`Download failed: ${url}`, { cause: error });
      await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** attempt));
    }
  }
});

/** Writes through a temporary file, so an interrupted run never leaves half a file in the cache. */
export const writeAtomic = async (path: string, data: Buffer | string) => {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(`${path}.tmp`, data);
  await rename(`${path}.tmp`, path);
};

export const cached = async (name: string, url: string, range?: string): Promise<Buffer> => {
  const path = join(RAW_DIR, name);
  try {
    const data = await readFile(path);
    stats.cacheHits++;
    return data;
  } catch {
    const data = await request(url, range);
    await writeAtomic(path, data);
    return data;
  }
};

export const soqlUrl = (dataset: string, query: string) =>
  `${BASE_URL}/resource/${dataset}.json?$query=${encodeURIComponent(query)}`;

export const cachedJson = async <T>(name: string, url: string): Promise<T> =>
  JSON.parse((await cached(name, url)).toString('utf8')) as T;

/** All rows of a query, paged by a stable key. `key` is a column or `:id`. */
export const cachedPages = async <T extends object>(
  name: string, dataset: string, select: string, where: string, key: string, size = 10000,
): Promise<T[]> => {
  const rows: T[] = [];
  let last: string | undefined;
  for (let page = 0; ; page++) {
    const after = last === undefined ? '' : ` and ${key} > ${key.startsWith(':') ? `'${last}'` : last}`;
    const query = `select ${select} where (${where})${after} order by ${key} limit ${size}`;
    const batch = await cachedJson<T[]>(`${name}/page-${String(page).padStart(3, '0')}.json`, soqlUrl(dataset, query));
    rows.push(...batch);
    if (batch.length < size) return rows;
    last = (batch.at(-1) as Record<string, string>)[key];
  }
};
