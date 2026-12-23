// The production build behind a plain static host that sends what netlify.toml says: its headers, gzip for
// text and nothing for .bin, "check first" with an ETag elsewhere. Optionally a slow line. For M6 checks.
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { build } from 'vite';
import { root } from './harness.ts';

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.bin': 'application/octet-stream', '.css': 'text/css', '.txt': 'text/plain; charset=utf-8' };

const rules = async () => {
  const text = await readFile(`${root}netlify.toml`, 'utf8');
  return text.split('[[headers]]').slice(1).map((block) => ({
    match: /for = "([^"]+)"/.exec(block)![1]!.replace(/\*$/, ''),
    headers: [...block.split('[headers.values]')[1]!.matchAll(/^\s*([\w-]+) = "(.*)"\s*$/gm)].map((m) => [m[1]!, m[2]!] as const),
  }));
};

export const buildSite = async () => {
  const dir = await mkdtemp(join(tmpdir(), 'hover-static-'));
  await build({ root, logLevel: 'error', build: { outDir: dir, emptyOutDir: true } });
  return { dir, remove: () => rm(dir, { recursive: true, force: true }) };
};

export interface Sent { path: string; status: number; bytes: number }
/** `rate` in bytes per second shared by all requests, with 40 ms before each first byte. */
export const host = async (dir: string, rate = 0) => {
  const headerRules = await rules(), sent: Sent[] = [];
  let free = 0;
  const server = createServer(async (req, res) => {
    const path = decodeURIComponent(new URL(req.url!, 'http://x').pathname);
    let body: Buffer;
    try {
      if (path.includes('..')) throw new Error('outside');
      body = await readFile(join(dir, path === '/' ? 'index.html' : path));
    } catch {
      sent.push({ path, status: 404, bytes: 0 });
      res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
      return;
    }
    const ext = extname(path === '/' ? 'index.html' : path);
    const headers: Record<string, string> = { 'content-type': TYPES[ext] ?? 'application/octet-stream', 'cache-control': 'public, max-age=0, must-revalidate', etag: `"${createHash('sha1').update(body).digest('hex').slice(0, 16)}"` };
    for (const rule of headerRules) if (path.startsWith(rule.match)) for (const [k, v] of rule.headers) headers[k.toLowerCase()] = v;
    if (req.headers['if-none-match'] === headers.etag) {
      sent.push({ path, status: 304, bytes: 0 });
      res.writeHead(304, headers).end();
      return;
    }
    if (ext !== '.bin' && /gzip/.test(String(req.headers['accept-encoding']))) { body = gzipSync(body); headers['content-encoding'] = 'gzip'; }
    headers['content-length'] = String(body.length);
    sent.push({ path, status: 200, bytes: body.length });
    res.writeHead(200, headers);
    if (!rate) { res.end(body); return; }
    await new Promise((done) => setTimeout(done, 40));
    for (let at = 0; at < body.length; at += 16_384) {
      const piece = body.subarray(at, at + 16_384);
      free = Math.max(performance.now(), free) + (piece.length / rate) * 1000;
      await new Promise((done) => setTimeout(done, free - performance.now()));
      res.write(piece);
    }
    res.end();
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, sent, close: () => { server.closeAllConnections(); server.close(); } };
};
