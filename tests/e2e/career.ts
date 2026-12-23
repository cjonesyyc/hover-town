// node tests/e2e/career.ts [seeds]   V3 headless: 15-minute careers on the real map at full speed. Saves every
// 20 s of game time (and at every event worth saving) and checks each save loads back to the same text; checks
// that a finished career continues the same way every time; reports what each kind of call pays per minute.
import { doRescue } from '../../src/sim/testRescue.ts';
import { doPursuit } from '../../src/sim/testPursuit.ts';
import { createSim } from '../../src/sim/index.ts';
import { active, ask, clearJam, doMedevac, fightFire, goHome } from '../../src/sim/testCalls.ts';
import { pilot } from '../../src/sim/testPilot.ts';
import { loadWorldFromDisk } from '../../src/world/disk.ts';

const world = await loadWorldFromDisk();
const seeds = (process.argv[2] ?? '2,3,5,7,11,13').split(',').map(Number);
const MINUTES = 15;
interface Done { id: number; type: string; status: string; pay: number; seconds: number; limit: number }
/** Game seconds the pilot spent on each call, without the time it waited in the queue. */
const busy: Record<string, number[]> = { medevac: [], fire: [], jam: [] , rescue: [], pursuit: [] };
const all: Done[] = [];

for (const seed of seeds) {
  const p = pilot(world, seed);
  const born = new Map<number, number>(), done: Done[] = [], ended = new Set<number>(), trouble: string[] = [];
  let saves = 0, midCall = 0, lastSave = 0;
  const step = p.fly;
  // Looks over every step the scripted pilot makes.
  p.fly = (seconds, controls, watch) => {
    let h = p.heli;
    for (let i = 0; i < Math.round(seconds * 60); i++) {
      h = step(1 / 60, controls, watch);
      const s = p.last;
      for (const m of s.missions) {
        if (!born.has(m.id)) born.set(m.id, s.tick);
        if (m.status !== 'active' && !ended.has(m.id)) {
          ended.add(m.id);
          done.push({ id: m.id, type: m.type, status: m.status, pay: m.status === 'won' ? m.reward : 0, seconds: (s.tick - born.get(m.id)!) / 60, limit: m.timeLimit });
        }
      }
      if (s.tick - lastSave >= 1200 || s.events.some((e) => e.t === 'missionEnd' || e.t === 'order' || e.t === 'bill' || e.t === 'respawn')) {
        lastSave = s.tick;
        const text = p.save();
        saves++;
        if (s.missions.some((m) => m.status === 'active')) midCall++;
        const loaded = createSim(world, 999, text).save();
        if (loaded !== text) trouble.push(`tick ${s.tick}: saved ${text} loaded ${loaded}`);
        const c = JSON.parse(text);
        if (c.money !== s.money || c.reputation !== s.reputation) trouble.push(`tick ${s.tick}: save says $${c.money} rep ${c.reputation}, snapshot $${s.money} rep ${s.reputation}`);
      }
    }
    return h;
  };
  const home = () => {
    if (!goHome(p)) { trouble.push(`tick ${p.last.tick}: did not get home`); return; }
    for (const o of p.last.shop!) if (o.state === 'open' && o.order.do !== 'fly') ask(p, o.order);
  };
  while (p.last.tick < MINUTES * 3600) {
    const m = active(p);
    // A wreck flies nowhere until it is back at base: wait, or nothing moves on.
    if (p.heli.wrecked) p.fly(1);
    else if (p.heli.fuel < 0.4 || p.heli.damage > 40) home();
    else if (!m) p.fly(0.5);
    else {
      const from = p.last.tick;
      if (m.type === 'medevac') doMedevac(p, m); else if (m.type === 'fire') fightFire(p, m); else if (m.type === 'rescue') doRescue(p, m); else if (m.type === 'pursuit') doPursuit(p, m); else clearJam(p, m);
      if (done.some((d) => d.id === m.id && d.status === 'won')) busy[m.type]!.push((p.last.tick - from) / 60);
    }
  }
  const text = p.save();
  const next = () => {
    const q = pilot(world, Math.floor(Math.random() * 1e6), text);
    q.fly(30, { pitch: 0.5, turn: 0.1 });
    q.fly(30);
    return JSON.stringify([q.last.heli, q.last.missions, [...q.last.cars], [...q.last.people], q.last.fires, q.last.wind, q.save()]);
  };
  const same = next() === next();
  const reloaded = pilot(world, 4, text);
  const ok = !trouble.length && same && done.length >= 3;
  if (!ok) process.exitCode = 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  seed ${seed}: ${(p.last.tick / 3600).toFixed(1)} min, ${done.filter((d) => d.status === 'won').length} won ${done.filter((d) => d.status === 'lost').length} lost, $${p.last.money}, reputation ${p.last.reputation}, ${p.events.filter((e) => e.t === 'crash').length} crashes; ${saves} saves (${midCall} mid-call) loaded back the same: ${!trouble.length}; same future twice: ${same}; after reload $${reloaded.last.money} rep ${reloaded.last.reputation}`);
  console.log(`      save ${text}`);
  console.log(`      ${done.map((d) => `${d.type} ${d.status} $${d.pay} ${d.seconds.toFixed(0)}/${d.limit}s`).join('; ')}`);
  trouble.slice(0, 5).forEach((t) => console.log(`      ${t}`));
  all.push(...done);
}
for (const type of ['medevac', 'fire', 'jam', 'rescue', 'pursuit']) {
  const d = all.filter((x) => x.type === type), won = d.filter((x) => x.status === 'won');
  const mean = (f: (x: Done) => number) => won.reduce((a, x) => a + f(x), 0) / (won.length || 1);
  console.log(`${type}: ${won.length}/${d.length} won, mean pay $${mean((x) => x.pay).toFixed(0)}, mean ${mean((x) => x.seconds).toFixed(0)} s from call to done, $${(mean((x) => x.pay) / (mean((x) => x.seconds) / 60 || 1)).toFixed(0)} per minute`);
}
for (const type of ['medevac', 'fire', 'jam', 'rescue', 'pursuit']) {
  const t = busy[type]!, pay = all.filter((x) => x.type === type && x.status === 'won');
  const secs = t.reduce((a, b) => a + b, 0) / (t.length || 1), money = pay.reduce((a, x) => a + x.pay, 0) / (pay.length || 1);
  console.log(`${type}: ${secs.toFixed(0)} s of flying each, about $${(money / (secs / 60 || 1)).toFixed(0)} per minute of work`);
}
