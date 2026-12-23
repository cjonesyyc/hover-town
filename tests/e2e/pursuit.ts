// node tests/e2e/pursuit.ts [case…]   Getaway car in the real app with real key presses. The pilot knows only
// what the screen says while it searches (the circle), and follows the car once it is in sight.
// Also reports how long the car stands, and whether it can be seen on the screen while the game says it is.
// Pictures go to artifacts/v5-<case>-*.png.
import { careerWith, highest } from '../../src/sim/testCalls.ts';
import { launch, runCases, world, type Size } from './keys.ts';
import { app, chaseTo, onScreen, open, state, travel, until, type Ctl, type State } from './newkit.ts';

const WIDE = { width: 1512, height: 860 }, SMALL = { width: 800, height: 600 };
const saveFor = (seed: number) => careerWith(seed, { met: ['rescue'], calls: 5, reputation: 10 });
const plain = await app([], 'purs');
const quick = await app([['/src/sim/tuning.ts', 'overhead: 100,', 'overhead: 15,']], 'purs-quick');
const browser = await launch();

const start = async (name: string, seed: number, size: Size = WIDE, url = plain.url) => {
  const k = await open(browser, url, name, { save: saveFor(seed), size });
  await until(k.page, (s) => s.missions.length > 0, 40);
  await k.page.waitForTimeout(1200);
  await k.radio('call'); await k.shot('1-call');
  const m = (await state(k.page)).missions[0]!;
  k.say(m.type === 'pursuit', `call ${m.type}: ${m.clue} in ${m.place}, ${m.timeLimit.toFixed(0)} s, $${m.reward}, circle ${m.radius}`);
  return k;
};
const car = (s: State) => s.chasers.find((c) => c.kind === 'getaway');
interface Tally { followed: number; stood: number; longestStop: number; inSight: number; seen: number; unseenRun: number; worstUnseen: number; lost: number }
/**
 * Searches the circle, then follows, until the call ends, `stop` says so or time is up. Every half second of
 * following it notes whether the car stands and whether the screen shows it.
 */
const play = async (k: Ctl, { height = 65, back = 0, seconds = 420, pictures = true, stop }: { height?: number; back?: number; seconds?: number; pictures?: boolean; stop?: (s: State, t: Tally) => boolean } = {}) => {
  const t: Tally = { followed: 0, stood: 0, longestStop: 0, inSight: 0, seen: 0, unseenRun: 0, worstUnseen: 0, lost: 0 };
  const began = Date.now(), first = await state(k.page);
  let safe = 0, y = 0, sampled = 0, prev: { tick: number; x: number; z: number } | null = null, stopped = 0, found = false, was = 'reach', police = false, shots = 0, lastShot = 0;
  if (first.missions[0]!.stage === 'reach') await travel(k, (s) => ({ ...s.missions[0]!.target, y: s.missions[0]!.target.y + 80 }), first.missions[0]!.radius);
  while (Date.now() - began < seconds * 1000) {
    const s = await state(k.page);
    const m = s.missions.find((q) => q.type === 'pursuit');
    if (!m || m.status !== 'active' || s.heli.wrecked || stop?.(s, t)) break;
    const c = car(s), h = s.heli.pos;
    if (m.stage !== was) {
      if (m.stage === 'work') {
        k.note(`spotted after ${((s.tick - first.tick) / 60).toFixed(0)} s; car ${c ? Math.hypot(c.pos.x - h.x, c.pos.z - h.z).toFixed(0) : '?'} m off, on screen ${c ? onScreen(s, c.pos) : '?'}`);
        if (pictures && !found) await k.shot('3-spotted');
        found = true;
      } else {
        t.lost++;
        if (pictures && t.lost < 4) { await k.shot(`lost-${t.lost}`); await k.radio('lost sight'); }
      }
      was = m.stage;
    }
    if (!police && s.chasers.some((q) => q.kind === 'police')) { police = true; k.note('police on the map'); if (pictures) { await k.shot('4-police'); await k.radio('police'); } }
    // Where to fly: round the circle, or a little behind the car.
    const a = (Date.now() - began) / 7000, r = m.stage === 'work' ? 0 : m.radius * 0.55;
    let to = { x: m.target.x + Math.cos(a) * r, z: m.target.z + Math.sin(a) * r }, vx = 0, vz = 0;
    if (c && prev && s.tick > prev.tick) { vx = ((c.pos.x - prev.x) * 60) / (s.tick - prev.tick); vz = ((c.pos.z - prev.z) * 60) / (s.tick - prev.tick); }
    if (m.stage === 'work' && c) to = { x: c.pos.x - Math.sin(c.heading) * back, z: c.pos.z + Math.cos(c.heading) * back };
    if (--safe < 0) { safe = 8; const ahead = { x: h.x + s.heli.vel.x * 3, z: h.z + s.heli.vel.z * 3 }; y = Math.max(highest(world, h, ahead) + 12, world.heightAt(h.x, h.z) + height); }
    await k.keys.steer(s, { ...to, y, max: 30, ...(m.stage === 'work' ? { vx, vz } : {}) });
    if (c && s.tick - sampled >= 30) {
      if (prev && found) {
        const dt = (s.tick - prev.tick) / 60, speed = Math.hypot(c.pos.x - prev.x, c.pos.z - prev.z) / dt;
        t.followed += dt;
        if (speed < 0.6 && s.chasers.length >= 1) { t.stood += dt; stopped += dt; t.longestStop = Math.max(t.longestStop, stopped); } else stopped = 0;
        if (m.stage === 'work') {
          t.inSight += dt;
          if (onScreen(s, c.pos)) { t.seen += dt; t.unseenRun = 0; } else { t.unseenRun += dt; t.worstUnseen = Math.max(t.worstUnseen, t.unseenRun); if (t.unseenRun > 3 && pictures && shots < 3 && s.tick - lastShot > 600) { lastShot = s.tick; await k.shot(`unseen-${shots++}`); } }
        }
      }
      prev = { tick: s.tick, x: c.pos.x, z: c.pos.z };
      sampled = s.tick;
      if (pictures && m.stage === 'work' && Math.floor(t.inSight / 12) !== Math.floor((t.inSight - 0.5) / 12)) await k.shot(`follow-${Math.floor(t.inSight / 12)}`);
    }
    await k.page.waitForTimeout(25);
  }
  await k.keys.release();
  const s = await state(k.page);
  k.note(`followed ${t.followed.toFixed(0)} s: car stood ${(100 * t.stood / (t.followed || 1)).toFixed(0)}% (longest ${t.longestStop.toFixed(0)} s), in sight ${t.inSight.toFixed(0)} s of which on screen ${(100 * t.seen / (t.inSight || 1)).toFixed(0)}% (longest off screen ${t.worstUnseen.toFixed(0)} s), lost ${t.lost} times, progress ${((s.missions[0]?.progress ?? 0) * 100).toFixed(0)}%`);
  return t;
};
const ending = async (k: Ctl, wanted: 'won' | 'lost') => {
  await k.page.waitForTimeout(700);
  await k.radio('end'); await k.shot('8-end');
  const s = await state(k.page);
  k.say(s.missions[0]?.status === wanted && (wanted === 'lost' ? s.money === 0 : s.money > 0), `result ${s.missions[0]?.status}, money $${s.money}, reputation ${s.reputation}, damage ${s.heli.damage.toFixed(0)}`);
  await k.page.waitForTimeout(3000);
  await k.shot('9-after');
};

await runCases({
  'p-wide': async () => { const k = await start('p-wide', 29); await play(k); await ending(k, 'won'); await k.close(); },
  'p-small': async () => { const k = await start('p-small', 7, SMALL); await play(k); await ending(k, 'won'); await k.close(); },
  'p-cockpit': async () => { const k = await start('p-cockpit', 30); await k.page.keyboard.press('KeyC'); await play(k); await ending(k, 'won'); await k.close(); },
  's-26': async () => { const k = await start('s-26', 26); await play(k, { pictures: false }); await ending(k, 'won'); await k.close(); },
  's-12': async () => { const k = await start('s-12', 12); await play(k, { pictures: false }); await ending(k, 'won'); await k.close(); },
  's-15': async () => { const k = await start('s-15', 15); await play(k, { pictures: false }); await ending(k, 'won'); await k.close(); },
  's-21': async () => { const k = await start('s-21', 21); await play(k, { pictures: false }); await ending(k, 'won'); await k.close(); },

  // Lose it on purpose by dropping into the streets well away, then find it again.
  again: async () => {
    const k = await start('again', 29);
    await play(k, { stop: (_, t) => t.inSight > 8 });
    const s = await state(k.page), c = car(s)!;
    const away = { x: c.pos.x + 90, z: c.pos.z + 90 };
    await chaseTo(k, () => ({ ...away, y: world.heightAt(away.x, away.z) + 14, max: 20 }), (q) => q.missions[0]!.stage === 'reach', 25);
    const lost = (await state(k.page)).missions[0]!;
    k.say(lost.stage === 'reach', `lost it: stage ${lost.stage}, progress kept ${(lost.progress * 100).toFixed(0)}%, ${lost.timeLeft.toFixed(0)} s to find it`);
    await k.page.waitForTimeout(500);
    await k.radio('lost'); await k.shot('lost');
    await play(k);
    await ending(k, 'won');
    await k.close();
  },
  // Never goes there.
  never: async () => {
    const k = await start('never', 29, WIDE, quick.url);
    await until(k.page, (s) => (s.missions[0]?.timeLeft ?? 99) < 11, 120);
    await k.radio('hurry'); await k.shot('2-hurry');
    await until(k.page, (s) => s.missions[0]?.status !== 'active', 60);
    await ending(k, 'lost');
    await k.close();
  },
  // Very high and very low over the car.
  high: async () => {
    const k = await start('high', 29);
    await play(k, { stop: (_, t) => t.inSight > 5 });
    for (const height of [150, 230]) {
      await play(k, { height, pictures: false, seconds: 14 });
      await k.shot(`at-${height}`);
      const s = await state(k.page);
      k.note(`at ${height} m: stage ${s.missions[0]?.stage}, straight line ${car(s) ? Math.hypot(car(s)!.pos.x - s.heli.pos.x, car(s)!.pos.y - s.heli.pos.y, car(s)!.pos.z - s.heli.pos.z).toFixed(0) : '?'} m`);
      await k.radio(`at ${height}`);
    }
    await play(k, { height: 70, pictures: false, seconds: 20 });
    await play(k, { height: 9, pictures: false, seconds: 20 });
    await k.shot('at-9');
    await k.radio('very low');
    await k.close();
  },
  // Lands on the road in front of it.
  block: async () => {
    const k = await start('block', 7);
    await play(k, { stop: (_, t) => t.inSight > 6 });
    let done = false;
    for (let tries = 0; tries < 4 && !done; tries++) {
      // A place it will pass shortly: ahead of it, on the road it is on.
      let s = await state(k.page);
      let c = car(s);
      if (!c) break;
      const spot = { x: c.pos.x + Math.sin(c.heading) * 60, z: c.pos.z - Math.cos(c.heading) * 60 };
      const g = world.heightAt(spot.x, spot.z);
      await chaseTo(k, () => ({ ...spot, y: g + 25 }), (q) => Math.hypot(spot.x - q.heli.pos.x, spot.z - q.heli.pos.z) < 4, 20);
      await chaseTo(k, () => ({ ...spot, y: g + 1.5, max: 4 }), (q) => q.heli.grounded, 14, () => -1);
      s = await state(k.page);
      await k.radio(`landed ahead (${tries})`); await k.shot(`landed-${tries}`);
      await k.page.waitForTimeout(3000);
      s = await state(k.page);
      c = car(s);
      const d = c ? Math.hypot(c.pos.x - s.heli.pos.x, c.pos.z - s.heli.pos.z) : 999;
      k.note(`try ${tries}: grounded ${s.heli.grounded}, car ${d.toFixed(0)} m away, damage ${s.heli.damage.toFixed(0)}, stage ${s.missions[0]?.stage}, progress ${((s.missions[0]?.progress ?? 0) * 100).toFixed(0)}%`);
      if (d < 20) { done = true; await k.shot('stopped'); await k.page.waitForTimeout(5000); await k.shot('stopped-later'); }
      await k.page.keyboard.down('Space'); await k.page.waitForTimeout(2500); await k.page.keyboard.up('Space');
      await play(k, { pictures: false, seconds: 8 });
    }
    await k.close();
  },
  pcrash: async () => {
    const k = await start('pcrash', 29);
    await play(k, { stop: (_, t) => t.inSight > 6 });
    for (let i = 0; i < 4 && !(await state(k.page)).heli.wrecked; i++) {
      await k.page.keyboard.down('Space'); await k.page.waitForTimeout(3000); await k.page.keyboard.up('Space');
      await k.page.keyboard.down('ShiftLeft'); await k.page.keyboard.down('KeyW');
      await until(k.page, (s) => s.heli.wrecked, 12);
      await k.page.keyboard.up('ShiftLeft'); await k.page.keyboard.up('KeyW');
    }
    await k.radio('crashed'); await k.shot('crashed');
    await k.page.waitForTimeout(4000);
    await k.radio('at base'); await k.shot('base');
    const s = await state(k.page);
    k.note(`after the crash: ${s.missions.map((m) => `${m.type} ${m.status} ${m.stage} ${m.timeLeft.toFixed(0)}s`).join()}, chasers ${s.chasers.length}`);
    await k.close();
  },
});
await browser.close();
await plain.close();
await quick.close();
