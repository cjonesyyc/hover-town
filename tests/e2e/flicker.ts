// node tests/e2e/flicker.ts   Draws views twice with the camera moved 3 cm. Surfaces that fight
// for the same depth swap wholesale; ordinary pixel edges change only as thin lines.
// artifacts/flicker-<name>.png shows the view with every changed pixel in magenta.
import { writeFile } from 'node:fs/promises';
import { launch, open, root, serve } from './harness.ts';
import { loadWorldFromDisk } from '../../src/world/disk.ts';

const world = await loadWorldFromDisk();
type V = [number, number, number];
const at = (x: number, h: number, z: number): V => [x, world.heightAt(x, z) + h, z];
const base = world.places.find((p) => p.kind === 'base')!.pos;
const VIEWS: Record<string, [V, V]> = {
  'base-pad': [at(base.x, 45, base.z + 30), at(base.x, 0, base.z)],
  tower: [at(-20, 180, 130), at(74, 160, 50)],
  'tower-foot': [at(-10, 45, 130), at(74, 10, 50)],
  saddledome: [at(760, 90, 900), at(856, 25, 816)],
  'the-bow': [at(250, 150, -230), at(135, 110, -345)],
  'peace-bridge': [at(-990, 14, -1030), at(-1032, 5, -1022)],
  'centre-bridge': [at(150, 45, -870), at(114, 10, -930)],
  'downtown-high': [at(-200, 350, 300), at(-500, 0, -300)],
  'street-level': [at(-661, 6, -650), at(-661, 6, -718)],
};
const server = await serve();
const browser = await launch();
try {
  await Promise.all(Object.entries(VIEWS).map(async ([name, [cam, look]]) => {
    const shots: string[] = [];
    for (const nudge of [0, 0.03]) {
      const { page, problems } = await open(browser, server.url, { cam: [cam[0] + nudge, cam[1] + nudge, cam[2] + nudge].join(), look: look.join() });
      await page.evaluate(() => (globalThis as unknown as { game: { settle(n: number): Promise<unknown> } }).game.settle(60));
      shots.push((await page.screenshot()).toString('base64'));
      if (problems.length) console.log(`FAIL  ${name}: ${problems.join(' | ')}`);
      await page.close();
    }
    const page = await browser.newPage();
    const result = await page.evaluate(async ([a, b]) => {
      const load = async (data: string) => createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
      const [x, y] = [await load(a!), await load(b!)];
      const canvas = new OffscreenCanvas(x.width, x.height);
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(y, 0, 0);
      const q = ctx.getImageData(0, 0, x.width, x.height).data;
      ctx.drawImage(x, 0, 0);
      const image = ctx.getImageData(0, 0, x.width, x.height);
      const p = image.data;
      const changed = new Uint8Array(x.width * x.height);
      for (let i = 0; i < changed.length; i++) if ([0, 1, 2].some((c) => Math.abs(p[i * 4 + c]! - q[i * 4 + c]!) > 40)) changed[i] = 1;
      // Picture pixels are blocks of screen pixels; a solid patch of 24 × 24 is at least 6 × 6 of them.
      let count = 0, patches = 0;
      for (let row = 0; row + 24 <= x.height; row += 24) for (let col = 0; col + 24 <= x.width; col += 24) {
        let n = 0;
        for (let j = 0; j < 24; j++) for (let k = 0; k < 24; k++) n += changed[(row + j) * x.width + col + k]!;
        if (n > 24 * 24 * 0.5) patches++;
      }
      changed.forEach((v, i) => { if (v) { count++; p.set([255, 0, 255, 255], i * 4); } });
      ctx.putImageData(image, 0, 0);
      const bytes = new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer());
      let text = '';
      for (const byte of bytes) text += String.fromCharCode(byte);
      return { share: count / changed.length, patches, png: btoa(text) };
    }, shots);
    await page.close();
    await writeFile(`${root}artifacts/flicker-${name}.png`, Buffer.from(result.png, 'base64'));
    console.log(`${name}: ${(100 * result.share).toFixed(2)}% of pixels changed, ${result.patches} solid patches`);
  }));
} finally {
  await browser.close();
  await server.close();
}
