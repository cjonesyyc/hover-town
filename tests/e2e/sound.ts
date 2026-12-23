// node tests/e2e/sound.ts [case…]   Sound in the real game page, played with real keys in a hidden Chrome.
// What is measured is the signal that goes to the speakers, tapped right before them. Recordings: artifacts/sound/game-*.wav.
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import type { Browser, Page } from '@playwright/test';
import { chromium } from '@playwright/test';
import { careerWith } from '../../src/sim/testCalls.ts';
import { bake, NAMES } from '../../src/audio/sounds.ts';
import { RATE } from '../../src/audio/synth.ts';
import { root } from './harness.ts';
import { game, go, hold, ready, runCases, sayer, serveApp, snap, waitFor, world } from './keys.ts';

const app = await serveApp([], 'sound');
// Chrome's normal rule: no sound before a key or a click.
const browser = await chromium.launch({ channel: 'chrome', args: ['--autoplay-policy=document-user-activation-required'] });
await mkdir(`${root}artifacts/sound`, { recursive: true });

interface Tap { contexts: AudioContext[]; levels: [at: number, db: number, peak: number][]; starts: [at: number, seconds: number, loop: boolean, soon: number][]; seen: [at: number, name: string][]; recorder?: MediaRecorder; chunks: Blob[] }
type Page_ = typeof globalThis & { __tap: Tap; __events?: { t: string }[] };
/** Runs in the page before the game: listens in on whatever is connected to the speakers. */
const listenIn = () => {
  const g = globalThis as Page_, tap: Tap = (g.__tap = { contexts: [], levels: [], starts: [], seen: [], chunks: [] });
  const Real = g.AudioContext, connect = AudioNode.prototype.connect as (this: AudioNode, to: AudioNode | AudioParam, ...rest: number[]) => AudioNode, start = AudioBufferSourceNode.prototype.start;
  g.AudioContext = class extends Real { constructor(o?: AudioContextOptions) { super(o); tap.contexts.push(this); } };
  AudioNode.prototype.connect = function (this: AudioNode, to: AudioNode | AudioParam, ...rest: number[]) {
    if (to instanceof AudioDestinationNode && this.context === tap.contexts[0]) {
      const ear = this.context.createAnalyser(), data = new Float32Array((ear.fftSize = 8192)), copy = (this.context as AudioContext).createMediaStreamDestination();
      connect.call(this, ear); connect.call(this, copy);
      tap.recorder = new MediaRecorder(copy.stream, { audioBitsPerSecond: 256_000 });
      tap.recorder.ondataavailable = (e) => tap.chunks.push(e.data);
      setInterval(() => {
        // A paused context gives the same old samples again: that is silence.
        let sum = 0, peak = 0;
        if (tap.contexts[0]!.state === 'running') { ear.getFloatTimeDomainData(data); for (const v of data) { sum += v * v; peak = Math.max(peak, Math.abs(v)); } }
        tap.levels.push([performance.now(), 10 * Math.log10(sum / data.length + 1e-14), peak]);
      }, 100);
    }
    return connect.call(this, to, ...rest);
  } as typeof connect;
  AudioBufferSourceNode.prototype.start = function (this: AudioBufferSourceNode, ...a: number[]) { tap.starts.push([performance.now(), this.buffer!.duration, this.loop, Math.max(0, (a[0] ?? 0) - this.context.currentTime)]); start.apply(this, a as [number]); };
  let told = 0;
  setInterval(() => { const all = g.__events ?? []; for (; told < all.length; told++) tap.seen.push([performance.now(), all[told]!.t]); }, 20);
};
const open = async (b: Browser, options: Parameters<typeof game>[2] = {}) => {
  const context = await b.newContext({ viewport: { width: 1280, height: 720 } });
  await context.addInitScript(`globalThis.__name ??= (f) => f; (${listenIn.toString()})()`);
  return game(b, app.url, { ...options, context });
};
const now = (page: Page) => page.evaluate(() => performance.now());
/** Average level and highest value over the coming `ms`. */
const listen = async (page: Page, ms: number): Promise<{ db: number; peak: number; looks: number }> => {
  const from = await now(page);
  await page.waitForTimeout(ms);
  return page.evaluate((t) => {
    const l = (globalThis as Page_).__tap.levels.filter(([at]) => at > t + 180);
    return { db: 10 * Math.log10(l.reduce((s, [, d]) => s + 10 ** (d / 10), 0) / Math.max(1, l.length) + 1e-14), peak: Math.max(0, ...l.map(([, , p]) => p)), looks: l.length };
  }, from);
};
const record = (page: Page) => page.evaluate(() => { (globalThis as Page_).__tap.recorder!.start(); return performance.now(); });
const save = async (page: Page, name: string) => {
  const data = await page.evaluate(async () => {
    const { recorder, chunks } = (globalThis as Page_).__tap;
    await new Promise((r) => { recorder!.onstop = r; recorder!.stop(); });
    const bytes = new Uint8Array(await new Blob(chunks).arrayBuffer());
    let s = '';
    for (let i = 0; i < bytes.length; i += 32_768) s += String.fromCharCode(...bytes.subarray(i, i + 32_768));
    return btoa(s);
  });
  const file = `${root}artifacts/sound/${name}`;
  await writeFile(`${file}.webm`, Buffer.from(data, 'base64'));
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', `${file}.webm`, `${file}.wav`]);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', `${file}.wav`, '-lavfi', 'aformat=channel_layouts=mono,showspectrumpic=s=1600x360:scale=log:fscale=log:drange=90:stop=12000', `${file}.png`]);
};
const NAMED = NAMES.map((n) => [n, bake(n).length / RATE] as const);
const names = (seconds: number) => NAMED.filter(([, s]) => Math.abs(s - seconds) < 0.002).map(([n]) => n).join('/');
const f1 = (n: number) => n.toFixed(1);

await runCases({
  first: async () => {
    const say = sayer('first'), k = await open(browser), { page } = k;
    await page.waitForTimeout(2500);
    const before = await page.evaluate(() => { const t = (globalThis as Page_).__tap; return [t.contexts.length, t.starts.length]; });
    say(before[0] === 0 && before[1] === 0 && !k.problems.length, `before any key: ${before[0]} audio contexts, ${before[1]} sounds, problems: ${k.problems.join(' | ') || 'none'}`);
    const t0 = await now(page);
    await page.keyboard.press('KeyN');
    await page.waitForTimeout(1500);
    const first = await page.evaluate((t) => (globalThis as Page_).__tap.levels.find(([at, db]) => at > t && db > -70)?.[0], t0);
    const hover = await listen(page, 2000);
    say(!!first && hover.db > -60, `after one key: heard after ${first ? Math.round(first - t0) : '-'} ms; hover ${f1(hover.db)} dB, peak ${hover.peak.toFixed(3)}`);

    // Steps of the volume, against what they should do to the level: loudness is the square of the setting.
    for (let i = 0; i < 5; i++) await page.keyboard.press('Minus');
    await page.waitForTimeout(500);
    const half = await listen(page, 2000);
    say(Math.abs(hover.db - half.db - 12) < 1.5, `five times "-": ${f1(half.db - hover.db)} dB (expected -12)`);
    await page.keyboard.press('Equal'); await page.keyboard.press('Equal'); await page.waitForTimeout(500);
    const more = await listen(page, 2000);
    say(Math.abs(more.db - half.db - 40 * Math.log10(0.7 / 0.5)) < 1.5, `twice "=": ${f1(more.db - half.db)} dB up (expected ${f1(40 * Math.log10(1.4))})`);
    await page.keyboard.press('Digit0'); await page.waitForTimeout(800);
    const off = await listen(page, 1500);
    say(off.peak === 0 && off.looks > 5, `"0": highest value ${off.peak} in ${off.looks} looks`);

    await page.reload(); await ready(page);
    await page.keyboard.press('KeyN'); await page.waitForTimeout(1500);
    const still = await page.evaluate(() => Math.max(0, ...(globalThis as Page_).__tap.levels.map(([, , p]) => p)));
    say(still === 0, `muted, then reloaded and a key: highest value ${still}`);
    await page.keyboard.press('Digit0'); await page.waitForTimeout(1500);
    const again = await listen(page, 2000);
    say(Math.abs(again.db - more.db) < 2, `"0" again: ${f1(again.db)} dB, before the reload ${f1(more.db)}`);
    await page.reload(); await ready(page);
    await page.keyboard.press('KeyN'); await page.waitForTimeout(1500);
    const kept = await listen(page, 2000);
    say(Math.abs(kept.db - more.db) < 2, `reloaded at 70%: ${f1(kept.db)} dB`);
    say(!k.problems.length, `problems: ${k.problems.join(' | ') || 'none'}`);
    await k.context.close();
  },
  flown: async () => {
    // A traffic jam from the first radio line to the reward, then a bucket of water, then a crash.
    const say = sayer('flown'), k = await open(browser, { save: careerWith(1, { reputation: 10, calls: 2, heard: 1, money: 3000 }) }), { page } = k;
    await page.keyboard.press('KeyN'); await page.waitForTimeout(1000);
    const began = await record(page);
    await waitFor(page, (s) => s.missions.length > 0, 40);
    const m = (await snap(page)).missions[0]!;
    const hover = await listen(page, 1500);
    await go(page, m.target, m.target.y + 18);
    await page.waitForTimeout(1500);
    const quiet = await listen(page, 1500);
    await page.keyboard.down('KeyM'); await page.waitForTimeout(500);
    const shout = await listen(page, 2500);
    const won = await waitFor(page, (s) => s.missions.find((q) => q.id === m.id)?.status === 'won', 60);
    await page.keyboard.up('KeyM');
    await page.waitForTimeout(4000);
    say(won, `jam ${won ? 'won' : 'not won'}; hover ${f1(hover.db)} dB, over the cars ${f1(quiet.db)}, with the megaphone ${f1(shout.db)}`);
    const h = (await snap(page)).heli.pos;
    await go(page, h, world.heightAt(h.x, h.z) + 120);
    await page.keyboard.down('KeyW'); await page.waitForTimeout(3500);
    const fast = await listen(page, 1500);
    await page.keyboard.down('ShiftLeft');
    const down = await waitFor(page, (s) => s.heli.wrecked, 60);
    await page.keyboard.up('KeyW'); await page.keyboard.up('ShiftLeft');
    await waitFor(page, (s) => !s.heli.wrecked, 20);
    await page.waitForTimeout(3000);
    say(down, `${down ? 'crashed' : 'no crash'}; fast flight ${f1(fast.db)} dB`);
    await save(page, 'game-flown');
    const tap = await page.evaluate(() => { const { starts, seen, levels } = (globalThis as Page_).__tap; return { starts, seen, levels }; });
    const shots = tap.starts.filter(([, , loop]) => !loop);
    for (const [at, t] of tap.seen.filter(([, t]) => t !== 'update')) {
      const mine = shots.filter(([s]) => s > at - 60 && s < at + 90).map(([, d, , wait]) => `${names(d)}${wait > 0.02 ? ` in ${f1(wait)} s` : ''}`);
      const level = (a: number, b: number) => 10 * Math.log10(tap.levels.filter(([x]) => x > at + a && x < at + b).reduce((s, [, d]) => Math.max(s, 10 ** (d / 10)), 1e-14));
      console.log(`[flown]   ${f1((at - began) / 1000)} s ${t}: started ${mine.join(', ') || 'nothing'}; level ${f1(level(-700, -50))} before, ${f1(level(100, 2200))} dB after`);
    }
    const need = ['dispatch', 'missionEnd', 'crash', 'respawn'];
    say(need.every((t) => tap.seen.some(([, x]) => x === t)), `events seen: ${need.filter((t) => tap.seen.some(([, x]) => x === t)).join(', ')}; ${shots.length} short sounds, ${tap.starts.length - shots.length} loops started`);
    const top = Math.max(...tap.levels.map(([, , p]) => p));
    say(top < 0.89, `highest value of the whole session ${f1(20 * Math.log10(top))} dBFS`);
    say(!k.problems.length, `problems: ${k.problems.join(' | ') || 'none'}`);
    await k.context.close();
  },
  hidden: async () => {
    const say = sayer('hidden'), k = await open(browser, { save: careerWith(1, { reputation: 10, calls: 2, heard: 1 }) }), { page } = k;
    await page.keyboard.press('KeyN'); await page.waitForTimeout(2000);
    const before = await listen(page, 2000);
    // A tab in the background: Chrome says so and draws no frames. Headless Chrome keeps tabs visible, so when a second tab does not do it, it is acted out.
    const other = await k.context.newPage();
    await other.bringToFront(); await page.waitForTimeout(500);
    const real = await page.evaluate(() => document.hidden);
    if (!real) await page.evaluate(() => {
      const g = globalThis as unknown as { raf: typeof requestAnimationFrame; held: FrameRequestCallback[] };
      g.raf = requestAnimationFrame; g.held = [];
      globalThis.requestAnimationFrame = (f) => { g.held.push(f); return 0; };
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    const from = await now(page), tick = (await snap(page)).tick;
    await page.waitForTimeout(1200);
    const quiet = await listen(page, 5000);
    await page.evaluate(() => (globalThis as Page_).__events!.push({ t: 'marker' }));
    say(quiet.peak === 0 && quiet.looks > 1, `${real ? 'really hidden' : 'hidden, acted out'}: highest value ${quiet.peak} in ${quiet.looks} looks; ${(await snap(page)).tick - tick} steps ran`);
    if (real) await page.bringToFront();
    else await page.evaluate(() => {
      const g = globalThis as unknown as { raf: typeof requestAnimationFrame; held: FrameRequestCallback[] };
      delete (document as unknown as { hidden?: boolean }).hidden;
      document.dispatchEvent(new Event('visibilitychange'));
      globalThis.requestAnimationFrame = g.raf;
      for (const f of g.held) requestAnimationFrame(f);
    });
    const back = await now(page);
    await page.waitForTimeout(1500);
    const after = await listen(page, 1500);
    const { late, loud, seen } = await page.evaluate(([a, b]) => { const t = (globalThis as Page_).__tap; return { late: t.starts.filter(([at, , loop]) => at > a! && at < b! + 1000 && !loop).length, loud: Math.max(...t.levels.filter(([at]) => at > b! && at < b! + 1500).map(([, db]) => db)), seen: t.seen.filter(([at]) => at > b! && at < b! + 1000).map(([, n]) => n) }; }, [from, back]);
    say(Math.abs(after.db - before.db) < 3 && loud < before.db + 4 && (late === 0 || seen.length > 0), `back: ${f1(after.db)} dB (before ${f1(before.db)}), loudest moment of the return ${f1(loud)}; ${late} short sounds in the first second, events then: ${seen.join(' ') || 'none'}`);
    say(!k.problems.length, `problems: ${k.problems.join(' | ') || 'none'}`);
    await k.context.close();
  },
});

// Alone and at the end: frames with the sound on and off, without any of the listening above.
if (!process.argv[2] || process.argv.includes('frames')) {
  const say = sayer('frames');
  for (const [label, args] of [['60 Hz', []], ['uncapped', ['--disable-frame-rate-limit', '--disable-gpu-vsync']]] as const) {
    const b = await chromium.launch({ channel: 'chrome', args: [...args] });
    const all: Record<string, number[]> = { on: [], off: [] };
    for (let round = 0; round < 3; round++) for (const mode of round % 2 ? ['on', 'off'] : ['off', 'on']) {
      const context = await b.newContext({ viewport: { width: 1280, height: 720 } });
      await context.addInitScript(`localStorage.setItem('chinook-sound', '${JSON.stringify({ level: 1, muted: mode === 'off' })}')`);
      const { page } = await game(b, app.url, { save: careerWith(1, { reputation: 10, calls: 2, heard: 1 }), context });
      await hold(page, 'Space', 4000);
      await page.keyboard.down('KeyD');
      all[mode]!.push(...(await page.evaluate(async () => { const gaps: number[] = []; let last = await new Promise<number>(requestAnimationFrame); const end = last + 6000; while (last < end) { const t = await new Promise<number>(requestAnimationFrame); gaps.push(t - last); last = t; } return gaps; })));
      await context.close();
    }
    const [on, off] = [all.on!, all.off!].map((g) => { g.sort((a, b_) => a - b_); return { mean: g.reduce((a, v) => a + v, 0) / g.length, p99: g[Math.floor(g.length * 0.99)]!, slow: g.filter((v) => v > 20).length, frames: g.length }; }) as [{ mean: number; p99: number; slow: number; frames: number }, { mean: number; p99: number; slow: number; frames: number }];
    const show = (s: typeof on) => `mean ${s.mean.toFixed(2)} ms, 99% under ${s.p99.toFixed(1)}, ${s.slow} over 20 ms of ${s.frames}`;
    say(on.mean < off.mean * 1.1 + 0.1, `${label}: sound on ${show(on)} | off ${show(off)}`);
    await b.close();
  }
}
await browser.close();
await app.close();
