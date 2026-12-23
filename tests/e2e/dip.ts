// node tests/e2e/dip.ts [case…]   Holds Shift over the river with the bucket out, in both helicopters and both
// cameras, from several heights, hovering and moving: it must stop sinking, stay dry and fill.
import { BUCKET_BELOW } from '../../src/contracts/index.ts';
import { careerWith } from '../../src/sim/testCalls.ts';
import { game, go, launch, NARROW, panel, runCases, sayer, serveApp, shot, snap, waitFor, WIDE, world, type Size } from './keys.ts';

const hangar = { magpie: { fuel: 1, damage: 0 }, 'chinook-arch': { fuel: 1, damage: 0 } };
const WATER = { x: 2079, z: -60 };
const level = world.heightAt(WATER.x, WATER.z);
const app = await serveApp([], 'dip');
const browser = await launch();

const run = async (tag: string, model: 'magpie' | 'chinook-arch', cockpit: boolean, size: Size) => {
  const say = sayer(tag);
  const k = await game(browser, app.url, { size, save: careerWith(1, { reputation: 10, calls: 1, heard: 1, flying: model, hangar }) });
  const { page } = k;
  if (cockpit) await page.keyboard.press('KeyC');
  await waitFor(page, (s) => s.missions.length > 0, 40);
  await go(page, WATER, level + 25);

  /** Shift held for `seconds`, with `more` keys pulsed in turn; watches height, speed, damage and water. */
  const sink = async (name: string, seconds: number, more: string[] = [], pulse = 900) => {
    const from = (await snap(page)).heli;
    await page.keyboard.down('ShiftLeft');
    const began = Date.now();
    let low = Infinity, fast = 0, fullAt = 0, harm = 0, dry = false, i = -1, held = '', end = from, pictured = false;
    while (Date.now() - began < seconds * 1000) {
      const h = (await snap(page)).heli;
      end = h;
      const t = (Date.now() - began) / 1000;
      low = Math.min(low, h.pos.y - 1.5 - level);
      fast = Math.max(fast, Math.hypot(h.vel.x, h.vel.z));
      if (h.damage > harm) console.log(`[${tag}] ${name}: damage ${h.damage.toFixed(0)} at ${h.pos.x.toFixed(0)},${h.pos.z.toFixed(0)} t ${t.toFixed(1)} s, surface ${world.surfaceAt(h.pos.x, h.pos.z)} (1 = water), skids ${(h.pos.y - 1.5 - world.heightAt(h.pos.x, h.pos.z)).toFixed(1)} m over it, ${Math.hypot(h.vel.x, h.vel.z).toFixed(0)} m/s, bridge near ${world.decksNear(h.pos.x, h.pos.z, 8).length}`);
      harm = Math.max(harm, h.damage);
      if (h.grounded || h.wrecked) dry = true;
      if (!fullAt && h.water >= 0.999) fullAt = t;
      if (!pictured && h.water > 0.15) { pictured = true; await shot(page, `dip-${tag}-${name}`); }
      const n = Math.floor((Date.now() - began) / pulse);
      if (more.length && n !== i) {
        i = n;
        if (held) await page.keyboard.up(held);
        held = more[n % more.length]!;
        if (held) await page.keyboard.down(held);
      }
      if (h.wrecked) break;
      await page.waitForTimeout(40);
    }
    if (held) await page.keyboard.up(held);
    await page.keyboard.up('ShiftLeft');
    const over = world.surfaceAt(end.pos.x, end.pos.z) === 1;
    say(!harm && !dry && end.water >= 0.999, `${name}: from ${(from.pos.y - 1.5 - level).toFixed(0)} m, top ${fast.toFixed(0)} m/s, lowest skids ${low.toFixed(1)} m over water, end ${(end.pos.y - 1.5 - level).toFixed(1)} m, damage ${harm}, bucket ${Math.round(end.water * 100)}%${fullAt ? ` full after ${fullAt.toFixed(1)} s` : ''}${over ? '' : ' (ended over land)'}`);
    return end;
  };
  /** Climbs out, empties the bucket and returns over the water. */
  const reset = async (height: number) => {
    if ((await snap(page)).heli.wrecked) await waitFor(page, (s) => !s.heli.wrecked, 15);
    const h = (await snap(page)).heli;
    await page.keyboard.down('Space'); await page.waitForTimeout(1500); await page.keyboard.up('Space');
    await page.keyboard.down('KeyF'); await page.waitForTimeout(3000); await page.keyboard.up('KeyF');
    void h;
    await go(page, WATER, level + height);
    await page.waitForTimeout(800);
  };

  await sink('hover-25', 8);
  console.log(`[${tag}] panel while full: ${(await panel(page)).slice(0, 260)}`);
  await reset(8); await sink('hover-8', 6);
  await reset(90); await sink('hover-90', 17);
  await reset(25); await sink('rocking', 12, ['KeyW', 'KeyS', 'KeyS', 'KeyW'], 500);
  await reset(25); await sink('sideways', 12, ['KeyE', 'KeyQ', 'KeyQ', 'KeyE'], 900);
  await reset(25); await sink('turning', 11, ['KeyA', 'KeyW', 'KeyD', 'KeyS'], 600);
  // Already down: keep holding Shift a long time.
  await sink('held-on', 8);
  say(!k.problems.length, `console ${k.problems.join(' | ') || 'clean'}`);
  await k.context.close();
};

await runCases({
  'magpie-chase': () => run('magpie-chase', 'magpie', false, WIDE),
  'magpie-cockpit': () => run('magpie-cockpit', 'magpie', true, NARROW),
  'arch-chase': () => run('arch-chase', 'chinook-arch', false, WIDE),
  'arch-cockpit': () => run('arch-cockpit', 'chinook-arch', true, NARROW),
});
void BUCKET_BELOW;
await browser.close();
await app.close();
