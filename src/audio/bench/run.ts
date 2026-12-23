// node src/audio/bench/run.ts [each|live|session|through|<film>…]   Renders sounds to artifacts/sound/, draws and measures them.
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';
import { LEVELS } from '../levels.ts';
import { average, loudest, peak } from '../loudness.ts';
import { bake, isLoop, NAMES } from '../sounds.ts';
import { filter, LOUDNESS, RATE, type Wave } from '../synth.ts';
import type { Bench } from './page.ts';

const OUT = 'artifacts/sound';
await mkdir(OUT, { recursive: true });
const db = (v: number) => 20 * Math.log10(v);
const wav = (channels: readonly Float32Array[], rate: number): Buffer => {
  const n = channels[0]!.length, c = channels.length, b = Buffer.alloc(44 + n * c * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * c * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(c, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * c * 2, 28); b.writeUInt16LE(c * 2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * c * 2, 40);
  for (let i = 0; i < n; i++) for (let k = 0; k < c; k++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, channels[k]![i]!)) * 32_767), 44 + (i * c + k) * 2);
  return b;
};
/** Share of the energy between two frequencies, from many short pieces. */
const share = (x: Float32Array, rate: number, low: number, high: number): number => {
  const n = 1024;
  let inside = 0, all = 1e-30;
  for (let from = 0; from + n <= x.length; from += Math.max(n, Math.floor(x.length / 60))) for (let k = 1; k < n / 2; k += 1) {
    let re = 0, im = 0;
    for (let i = 0; i < n; i++) { const v = x[from + i]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n)), a = (2 * Math.PI * k * i) / n; re += v * Math.cos(a); im -= v * Math.sin(a); }
    const p = re * re + im * im, f = (k * rate) / n;
    all += p; if (f >= low && f < high) inside += p;
  }
  return inside / all;
};
const mono = (c: readonly Float32Array[]) => (c.length > 1 ? c[0]!.map((v, i) => (v + c[1]![i]!) / 2) : c[0]!);
/** Seconds where something far too sudden happens: the sharpest corner within 10 ms against what is usual around it. */
const clicks = (x: Float32Array, rate: number): string[] => {
  const n = Math.round(rate / 100), sharp: number[] = [];
  for (let from = 3; from + n < x.length; from += n) { let m = 0; for (let i = from; i < from + n; i++) m = Math.max(m, Math.abs(x[i]! - 3 * x[i - 1]! + 3 * x[i - 2]! - x[i - 3]!)); sharp.push(m); }
  return sharp.flatMap((v, i) => { const around = sharp.slice(Math.max(0, i - 40), i + 41).sort((a, b) => a - b); return v > 0.004 && v > 12 * around[Math.floor(around.length * 0.8)]! ? [`${(i / 100).toFixed(2)}s`] : []; });
};
const save = async (name: string, channels: readonly Float32Array[], rate: number, height = 256): Promise<void> => {
  await writeFile(`${OUT}/${name}.wav`, wav(channels, rate));
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', `${OUT}/${name}.wav`, '-lavfi', `aformat=channel_layouts=mono,showspectrumpic=s=620x${height}:legend=1:scale=log:fscale=log:drange=90:stop=12000`, `${OUT}/${name}.png`]);
};
/** Loudness on a small speaker, which gives nothing below 200 Hz. */
const small = (channels: readonly Float32Array[], rate: number) => loudest(channels.map((c) => filter(filter(c as Wave, 'high', (200 * RATE) / rate), 'high', (200 * RATE) / rate)), rate);
const report = (name: string, channels: readonly Float32Array[], rate: number, extra = '') => {
  const p = peak(channels), bad = channels.some((c) => c.some((v) => !Number.isFinite(v))), m = mono(channels), ok = !bad && db(p) < -1;
  if (!ok) process.exitCode = 1;
  console.log(ok ? 'OK  ' : 'FAIL', name.padEnd(16), `peak ${db(p).toFixed(1)} dBFS  loudest ${loudest(channels, rate).toFixed(1)}  average ${average(channels, rate).toFixed(1)} LUFS  small speaker ${small(channels, rate).toFixed(1)}  2-5 kHz ${(100 * share(m, rate, 2000, 5000)).toFixed(1)}%${bad ? '  NaN' : ''}  clicks ${clicks(m, rate).join(' ') || 'none'} ${extra}`);
};

const wanted = process.argv.slice(2), want = (n: string) => !wanted.length || wanted.includes(n);
if (want('each')) for (const name of NAMES) {
  const x = bake(name), key = name.replace(/\d$/, '').replace(/^(rotor|turbine).*/, '$1') as keyof typeof LEVELS, g = 10 ** ((LEVELS[key] - LOUDNESS) / 20);
  // Loops three times round, so the seam can be heard and measured.
  const y = isLoop(name) ? new Float32Array(x.length * 3).map((_, i) => x[i % x.length]! * g) : x.map((v) => v * g);
  await save(`each-${name}`, [y], RATE, 200);
  report(`each-${name}`, [y], RATE);
}
const server = await createServer({ server: { port: 0, host: '127.0.0.1', hmr: false }, logLevel: 'warn' });
await server.listen();
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage(), problems: string[] = [];
page.on('pageerror', (e) => problems.push(e.message));
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()); });
await page.goto(`${server.resolvedUrls!.local[0]!}src/audio/bench/index.html`);
await page.waitForSelector('html[data-state="ready"]', { state: 'attached', timeout: 60_000 });
const call = <A, R>(f: (b: Bench, a: A) => Promise<R>, a: A): Promise<R> => page.evaluate(`(${f.toString()})(globalThis.bench, ${JSON.stringify(a)})`) as Promise<R>;

if (want('through')) console.log('gain of the whole chain', db(await call((b) => b.through(), 0)).toFixed(2), 'dB');
for (const name of await page.evaluate(() => (globalThis as unknown as { bench: Bench }).bench.films)) if (want(name)) {
  const { channels, most, left, perFrame, counts, played } = await call((b, n) => b.film(n), name);
  const x = channels.map((c) => { const b = Buffer.from(c, 'base64'); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); });
  await save(`mix-${name}`, x, 48_000);
  report(`mix-${name}`, x, 48_000, `| sources ${most} most, ${left} at the end, play() ${perFrame.toFixed(3)} ms ${name.startsWith('real') ? `events ${JSON.stringify(counts)} heard ${JSON.stringify(played)}` : ''}`);
  if (name === 'swap-and-mute') console.log('     muted, 6.5 to 9 s: highest value', peak(x.map((c) => c.subarray(6.5 * 48_000, 9 * 48_000 - 256))));
}
if (want('live')) { await page.mouse.click(5, 5); console.log('live', JSON.stringify(await call((b, s) => b.live(s), 20))); }
if (want('session')) console.log('session', JSON.stringify(await call((b, s) => b.session(s), 1800)));
console.log(problems.length ? `FAIL page problems: ${[...new Set(problems)].join(' | ')}` : 'OK   no page errors or warnings');
if (problems.length) process.exitCode = 1;
await browser.close();
await server.close();
