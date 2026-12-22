// Reads single entries out of a large zip on the server, using byte ranges.
import { inflateRawSync } from 'node:zlib';
import { cached } from './download.ts';

export interface ZipEntry { name: string; method: number; packed: number; size: number; offset: number; crc: number }

/** Parses the central directory from the last bytes of a zip (no zip64). */
export const readDirectory = (tail: Buffer, totalSize: number): ZipEntry[] => {
  const end = tail.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'));
  if (end < 0) throw new Error('No zip end record');
  const count = tail.readUInt16LE(end + 10);
  let at = tail.readUInt32LE(end + 16) - (totalSize - tail.length);
  if (at < 0) throw new Error('Zip directory is larger than the downloaded tail');
  const entries: ZipEntry[] = [];
  for (let i = 0; i < count; i++) {
    if (tail.readUInt32LE(at) !== 0x02014b50) throw new Error('Bad zip directory entry');
    const nameLength = tail.readUInt16LE(at + 28);
    entries.push({
      name: tail.toString('utf8', at + 46, at + 46 + nameLength),
      method: tail.readUInt16LE(at + 10), crc: tail.readUInt32LE(at + 16),
      packed: tail.readUInt32LE(at + 20), size: tail.readUInt32LE(at + 24), offset: tail.readUInt32LE(at + 42),
    });
    at += 46 + nameLength + tail.readUInt16LE(at + 30) + tail.readUInt16LE(at + 32);
  }
  return entries;
};

export const readEntry = async (url: string, entry: ZipEntry, cacheName: string): Promise<Buffer> => {
  // The local header's name and extra fields can differ in length from the directory's.
  const slack = 30 + 1024;
  const chunk = await cached(cacheName, url, `${entry.offset}-${entry.offset + slack + entry.packed - 1}`);
  if (chunk.readUInt32LE(0) !== 0x04034b50) throw new Error(`Bad local header for ${entry.name}`);
  const start = 30 + chunk.readUInt16LE(26) + chunk.readUInt16LE(28);
  const data = chunk.subarray(start, start + entry.packed);
  const out = entry.method === 8 ? inflateRawSync(data) : data;
  if (out.length !== entry.size) throw new Error(`Short zip entry ${entry.name}`);
  return out;
};
