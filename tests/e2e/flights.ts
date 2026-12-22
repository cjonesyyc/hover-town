// node tests/e2e/flights.ts   The real sim on the real map, headless, flown by scripted input.
// Every step of every flight is audited: the body must never be inside a solid part, and damage
// must only appear when something is within reach.
import type { Heli, Snapshot, World } from '../../src/contracts/index.ts';
import { createSim } from '../../src/sim/index.ts';
import { arrived, IDLE, steer, type Goal } from './pilot.ts';
import { loadWorldFromDisk } from '../../src/world/disk.ts';
import type { LoadedWorld } from '../../src/world/load.ts';

/** From src/sim/tuning.ts: body radius, rotor height above and skid depth below the position. */
const RADIUS = 2, HEAD = 1.8, SKIDS = 1.5;

const world = await loadWorldFromDisk();

interface Solid { bottom: number; top: number; inside: boolean; distance: number; id: number }
/** Every building part within reach of a point, seen from above. */
export const around = (w: World, x: number, z: number, reach: number): Solid[] => {
  const out: Solid[] = [];
  for (const { b, ox, oz } of w.buildingsNear(x, z, reach + 1)) for (const p of b.parts) {
    let inside = false, distance = Infinity;
    for (const ring of [p.ring, ...(p.holes ?? [])]) for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
      const ax = ox + ring[j]! / 10, az = oz + ring[j + 1]! / 10, bx = ox + ring[i]! / 10, bz = oz + ring[i + 1]! / 10;
      if (az > z !== bz > z && x < ax + ((z - az) / (bz - az)) * (bx - ax)) inside = !inside;
      const dx = bx - ax, dz = bz - az, l = dx * dx + dz * dz;
      const t = l ? Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / l)) : 0;
      distance = Math.min(distance, Math.hypot(ax + dx * t - x, az + dz * t - z));
    }
    if (inside || distance < reach) out.push({ bottom: (p.bottom ?? -10000) / 10, top: p.top / 10, inside, distance, id: b.id });
  }
  return out;
};

interface Audit { inside: string[]; phantom: string[]; events: string[]; maxDamage: number }
/** A flight that starts 30 m above `from` (the sim's start over a base), with an audit of every step. */
const flight = (from?: { x: number; z: number; y: number }, seed = 1) => {
  const home = world.places.find((p) => p.kind === 'base')!;
  const w: LoadedWorld = from ? { ...world, places: [{ ...home, pos: from, radius: 0 }] } : world;
  const sim = createSim(w, seed);
  let last: Snapshot = sim.step(IDLE);
  const audit: Audit = { inside: [], phantom: [], events: [], maxDamage: 0 };
  const check = (before: Heli) => {
    const h = last.heli;
    for (const e of last.events) audit.events.push(e.t);
    audit.maxDamage = Math.max(audit.maxDamage, h.damage);
    if (h.wrecked || last.events.some((e) => e.t === 'respawn')) return;
    const { x, y, z } = h.pos;
    const near = around(w, x, z, RADIUS + 1.5);
    const stuck = near.find((s) => s.inside && y - SKIDS < s.top - 0.4 && y + HEAD > s.bottom + 0.4);
    if (stuck && audit.inside.length < 5) audit.inside.push(`building ${stuck.id} at ${x.toFixed(1)},${y.toFixed(1)},${z.toFixed(1)}`);
    if (h.damage > before.damage + 1e-6 || last.events.some((e) => e.t === 'crash' || e.t === 'bump')) {
      const touching = near.some((s) => (s.inside || s.distance < RADIUS + 1.2) && y - SKIDS < s.top + 1 && y + HEAD > s.bottom - 1)
        || y - SKIDS - w.heightAt(x, z) < 1;
      if (!touching && audit.phantom.length < 5) audit.phantom.push(`at ${x.toFixed(1)},${y.toFixed(1)},${z.toFixed(1)}`);
    }
  };
  const step = (input = IDLE) => {
    const before = last.heli;
    last = sim.step(input);
    check(before);
    return last.heli;
  };
  return {
    audit,
    step,
    get heli() { return last.heli; },
    /** Flies the goals in turn. Stops at a wreck or when a goal takes longer than `patience`. */
    fly: (goals: Goal[], patience = 400): { reached: number; seconds: number; why?: string } => {
      let steps = 0;
      for (const [n, g] of goals.entries()) {
        for (let i = 0; !arrived(last.heli, g); i++, steps++) {
          const h = step(steer(last.heli, g));
          const where = `${h.pos.x.toFixed(1)},${h.pos.y.toFixed(1)},${h.pos.z.toFixed(1)} heading for ${g.x.toFixed(0)},${g.y.toFixed(0)},${g.z.toFixed(0)}`;
          if (h.wrecked) return { reached: n, seconds: steps / 60, why: `wrecked at ${where}` };
          if (i > patience * 60) return { reached: n, seconds: steps / 60, why: `stuck at ${where}` };
        }
      }
      return { reached: goals.length, seconds: steps / 60 };
    },
  };
};

const basePad = world.places.find((p) => p.kind === 'base')!;
const hospital = world.places.find((p) => p.kind === 'hospital')!;
const over = (p: { x: number; z: number }, y: number): Goal => ({ x: p.x, z: p.z, y, crab: true });

let failed = false;
const report = (name: string, ok: boolean, note: string, a?: Audit) => {
  const problems = a ? [...a.inside.map((s) => `INSIDE ${s}`), ...a.phantom.map((s) => `DAMAGE WITHOUT CONTACT ${s}`)] : [];
  const pass = ok && problems.length === 0;
  failed ||= !pass;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}  ${note}${a ? `  damage ${a.maxDamage.toFixed(0)}, events ${[...new Set(a.events)].join() || 'none'}` : ''}${problems.length ? `\n      ${problems.join('\n      ')}` : ''}`);
};

// 1. Base, across downtown, hospital pad, back to base.
{
  const f = flight();
  const down = f.fly([{ ...over(basePad.pos, basePad.pos.y + 1.5), land: true }]);
  const there = down.why ? down : f.fly([
    over(basePad.pos, 330),
    { x: -1500, z: -100, y: 330 }, over(hospital.pos, 330), over(hospital.pos, hospital.pos.y + 20),
    { ...over(hospital.pos, hospital.pos.y + 1.5), land: true },
  ]);
  const onPad = f.heli.grounded;
  const padMiss = Math.hypot(f.heli.pos.x - hospital.pos.x, f.heli.pos.z - hospital.pos.z);
  for (let i = 0; i < 180; i++) f.step();
  const back = there.why ? there : f.fly([
    over(hospital.pos, 330), over(basePad.pos, 330), over(basePad.pos, basePad.pos.y + 20),
    { ...over(basePad.pos, basePad.pos.y + 1.5), land: true },
  ]);
  report('base, over downtown, hospital pad, base', !back.why && onPad && f.heli.grounded,
    back.why ?? `pad miss ${padMiss.toFixed(1)} m, ${(there.seconds + back.seconds).toFixed(0)} s, fuel ${(100 * f.heli.fuel).toFixed(0)}%`, f.audit);
}

// 2. Every raised part that spans a street: come down beside it and fly through underneath.
{
  const roads: [number, number, number, number][] = [];
  const { graph } = world;
  for (const e of graph.edges) if (!e.deck && e.cls !== 'path' && e.cls !== 'lane') {
    for (let i = 2; i < e.pts.length; i += 2) roads.push([e.pts[i - 2]!, e.pts[i - 1]!, e.pts[i]!, e.pts[i + 1]!]);
  }
  interface Crossing { id: number; x: number; z: number; ux: number; uz: number; gap: number }
  const crossings: Crossing[] = [];
  for (const [ax, az, bx, bz] of roads) {
    const l = Math.hypot(bx - ax, bz - az);
    for (let d = 0; d < l; d += 1) {
      const x = ax + ((bx - ax) * d) / l, z = az + ((bz - az) * d) / l;
      const raised = around(world, x, z, 0.01).find((s) => s.inside && s.bottom > world.heightAt(x, z) && s.bottom - world.heightAt(x, z) < 8);
      if (raised && !crossings.some((c) => c.id === raised.id && Math.hypot(c.x - x, c.z - z) < 25)) {
        crossings.push({ id: raised.id, x, z, ux: (bx - ax) / l, uz: (bz - az) / l, gap: raised.bottom - world.heightAt(x, z) });
      }
    }
  }
  const outcome = { through: 0, tooLow: 0, noRoom: 0 };
  const blocked: string[] = [];
  const audits: Audit = { inside: [], phantom: [], events: [], maxDamage: 0 };
  for (const c of crossings) {
    // The body needs 3.3 m; leave a little for flying accuracy.
    if (c.gap < 3.9) { outcome.tooLow++; continue; }
    let done = false, why = 'no clear place to come down';
    for (const [way, lead] of [[1, 25], [-1, 25], [1, 15], [-1, 15], [1, 40], [-1, 40]] as const) {
      const sx = c.x - c.ux * lead * way, sz = c.z - c.uz * lead * way;
      const ex = c.x + c.ux * 15 * way, ez = c.z + c.uz * 15 * way;
      const y = (x: number, z: number) => world.heightAt(x, z) + SKIDS + Math.min(0.6, (c.gap - SKIDS - HEAD) / 2);
      if (around(world, sx, sz, RADIUS + 0.5).some((s) => s.bottom < y(sx, sz) + 30)) continue;
      const f = flight({ x: sx, z: sz, y: world.heightAt(sx, sz) });
      const down = f.fly([{ x: sx, z: sz, y: y(sx, sz), crab: true, within: 1 }], 30);
      if (down.why) { why = down.why; continue; }
      const r = f.fly([{ x: c.x, z: c.z, y: y(c.x, c.z), crab: true, speed: 8, within: 2 }, { x: ex, z: ez, y: y(ex, ez), crab: true, speed: 8 }], 30);
      audits.inside.push(...f.audit.inside);
      audits.phantom.push(...f.audit.phantom);
      if (!r.why && f.audit.maxDamage === 0) { done = true; break; }
      const h = f.heli, g = world.heightAt(h.pos.x, h.pos.z);
      const near = around(world, h.pos.x, h.pos.z, RADIUS + 0.6).filter((s) => s.top > h.pos.y - SKIDS && s.bottom < h.pos.y + HEAD)
        .map((s) => `${s.id}[${s.bottom < -999 ? 'ground' : (s.bottom - g).toFixed(1)}..${(s.top - g).toFixed(1)}]`);
      why = (r.why ? r.why.split(' heading')[0]! : `through, but took ${f.audit.maxDamage.toFixed(0)} damage`) + ` against ${[...new Set(near)].join(' ') || 'nothing'}`;
    }
    if (done) outcome.through++;
    else { outcome.noRoom++; blocked.push(`building ${c.id} at ${c.x.toFixed(0)},${c.z.toFixed(0)} gap ${c.gap.toFixed(1)} m: ${why}`); }
  }
  audits.inside.splice(5);
  audits.phantom.splice(5);
  report('under skywalks over streets', outcome.through > 0,
    `${crossings.length} crossings: ${outcome.through} flown clean, ${outcome.noRoom} not (the scripted pilot may be at fault), ${outcome.tooLow} under 3.9 m of air`, audits);
  for (const line of blocked.slice(0, 12)) console.log(`      ${line}`);
}

// 3. Land on the highest roof of the tallest buildings.
{
  const tall = world.buildings.filter(({ b }) => !b.landmark)
    .map((p) => ({ ...p, h: Math.max(...p.b.parts.map((q) => q.top)) - p.b.base })).sort((a, b) => b.h - a.h).slice(0, 30);
  let landed = 0;
  const trouble: string[] = [];
  const audits: Audit = { inside: [], phantom: [], events: [], maxDamage: 0 };
  for (const { b, ox, oz } of tall) {
    // The widest roof among the top three: the middle of its box, if that is on it.
    const roofs = [...b.parts].sort((p, q) => q.top - p.top).map((p) => {
      const xs = p.ring.filter((_, i) => i % 2 === 0), zs = p.ring.filter((_, i) => i % 2 === 1);
      return { x: ox + (Math.min(...xs) + Math.max(...xs)) / 20, z: oz + (Math.min(...zs) + Math.max(...zs)) / 20, top: p.top / 10 };
    });
    const roof = roofs.find((r) => {
      const near = around(world, r.x, r.z, RADIUS);
      return near.some((s) => s.inside && Math.abs(s.top - r.top) < 0.1) && !near.some((s) => s.top > r.top + 0.3);
    });
    if (!roof) { trouble.push(`building ${b.id}: no open spot found by the script`); continue; }
    // The sim always starts 30 m above the ground, so start in an open spot nearby, climb, then cross.
    let start: { x: number; z: number } | undefined;
    for (let d = 30; d <= 200 && !start; d += 10) for (let a = 0; a < 16 && !start; a++) {
      const x = roof.x + d * Math.cos((a * Math.PI) / 8), z = roof.z + d * Math.sin((a * Math.PI) / 8);
      if (!around(world, x, z, RADIUS + 2).length) start = { x, z };
    }
    if (!start) { trouble.push(`building ${b.id}: no open spot to start from`); continue; }
    const f = flight({ ...start, y: world.heightAt(start.x, start.z) });
    const high = Math.max(...world.buildingsNear(roof.x, roof.z, 250).flatMap((p) => p.b.parts.map((q) => q.top / 10))) + 10;
    const r = f.fly([
      { ...start, y: high, crab: true }, { x: roof.x, z: roof.z, y: high, crab: true, speed: 20 },
      { x: roof.x, z: roof.z, y: roof.top + 8, crab: true, within: 1.5 }, { x: roof.x, z: roof.z, y: roof.top + SKIDS, crab: true, land: true },
    ], 90);
    for (let i = 0; i < 300; i++) f.step();
    audits.inside.push(...f.audit.inside);
    audits.phantom.push(...f.audit.phantom);
    audits.maxDamage = Math.max(audits.maxDamage, f.audit.maxDamage);
    if (!r.why && f.heli.grounded && f.audit.maxDamage === 0 && f.heli.pos.y > roof.top) landed++;
    else trouble.push(`building ${b.id} at ${roof.x.toFixed(0)},${roof.z.toFixed(0)} roof ${roof.top.toFixed(1)}: ${r.why ?? `grounded ${f.heli.grounded}, ${(f.heli.pos.y - SKIDS - roof.top).toFixed(1)} m from roof, damage ${f.audit.maxDamage.toFixed(0)}`}`);
  }
  report('land and stay on tall roofs', landed >= tall.length * 0.6, `${landed} of ${tall.length}`, audits);
  for (const line of trouble.slice(0, 10)) console.log(`      ${line}`);
}

// 4. Full speed into buildings from four sides: the body must stop at the wall.
{
  const audits: Audit = { inside: [], phantom: [], events: [], maxDamage: 0 };
  let runs = 0, hits = 0;
  const targets = world.buildings.filter(({ b }) => Math.max(...b.parts.map((q) => q.top)) - b.base > 150).filter((_, i) => i % 25 === 0);
  for (const { b, ox, oz } of targets) {
    const ring = b.parts[0]!.ring;
    const cx = ox + ring.filter((_, i) => i % 2 === 0).reduce((a, v) => a + v, 0) / (ring.length / 2) / 10;
    const cz = oz + ring.filter((_, i) => i % 2 === 1).reduce((a, v) => a + v, 0) / (ring.length / 2) / 10;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const sx = cx + dx * 80, sz = cz + dz * 80;
      if (around(world, sx, sz, RADIUS + 1).length) continue;
      const f = flight({ x: sx, z: sz, y: world.heightAt(sx, sz) });
      f.fly([{ x: sx, z: sz, y: world.heightAt(sx, sz) + 9, crab: true }], 20);
      for (let i = 0; i < 360 && !f.heli.wrecked; i++) f.step(steer(f.heli, { x: cx - dx * 80, z: cz - dz * 80, y: f.heli.pos.y, speed: 60, crab: false }));
      runs++;
      if (f.audit.events.some((e) => e === 'bump' || e === 'crash')) hits++;
      audits.inside.push(...f.audit.inside);
      audits.phantom.push(...f.audit.phantom);
    }
  }
  audits.inside.splice(5);
  audits.phantom.splice(5);
  report('full speed into buildings', hits > 0, `${runs} runs, ${hits} hit something; none may end inside`, audits);
}

process.exitCode = failed ? 1 : 0;
