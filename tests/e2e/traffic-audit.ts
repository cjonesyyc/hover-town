// node tests/e2e/traffic-audit.ts [minutes]   Watches the sim's cars and people headless, hovering over
// several places, and counts what would look wrong: wrong side, sliding, jumping, popping in, floating,
// stuck, overlapping, inside buildings. Also checks that the same seed and inputs give the same result.
import { CAR_STRIDE, PERSON_STRIDE, Surface, type Input } from '../../src/contracts/index.ts';
import { contains, createPrismFinder } from '../../src/sim/buildings.ts';
import { createSim } from '../../src/sim/index.ts';
import { loadWorldFromDisk } from '../../src/world/disk.ts';

const world = await loadWorldFromDisk();
const minutes = Number(process.argv[2] ?? 4);
const idle: Input = { pitch: 0, turn: 0, strafe: 0, lift: 0, tool: false, megaphone: false };
const find = createPrismFinder(world);
const { graph } = world;

// Road segments on a grid.
interface Seg { e: number; ax: number; az: number; bx: number; bz: number; ya: number | null; yb: number | null }
const cells = new Map<string, Seg[]>();
graph.edges.forEach((edge, e) => {
  if (edge.cls === 'path') return;
  for (let i = 0; i + 3 < edge.pts.length; i += 2) {
    const s: Seg = { e, ax: edge.pts[i]!, az: edge.pts[i + 1]!, bx: edge.pts[i + 2]!, bz: edge.pts[i + 3]!, ya: edge.deck?.[i / 2] ?? null, yb: edge.deck?.[i / 2 + 1] ?? null };
    for (let x = Math.floor((Math.min(s.ax, s.bx) - 15) / 50); x <= (Math.max(s.ax, s.bx) + 15) / 50; x++)
      for (let z = Math.floor((Math.min(s.az, s.bz) - 15) / 50); z <= (Math.max(s.az, s.bz) + 15) / 50; z++) {
        const k = `${x},${z}`;
        (cells.get(k) ?? cells.set(k, []).get(k)!).push(s);
      }
  }
});
/** Segments near a point with distance, lateral offset to the right of the given direction, and road height. */
const roadsAt = (x: number, z: number, fx: number, fz: number) => (cells.get(`${Math.floor(x / 50)},${Math.floor(z / 50)}`) ?? []).flatMap((s) => {
  const dx = s.bx - s.ax, dz = s.bz - s.az, l = Math.hypot(dx, dz);
  if (l < 0.5) return [];
  const t = Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / (l * l)));
  const px = s.ax + dx * t, pz = s.az + dz * t, d = Math.hypot(x - px, z - pz);
  if (d > 12) return [];
  const along = (fx * dx + fz * dz) / l;
  return [{ s, d, t, along, right: (x - px) * -fz + (z - pz) * fx, y: s.ya === null ? world.heightAt(x, z) : s.ya + (s.yb! - s.ya) * t }];
});
const nodeNear = (x: number, z: number, e: number, r: number) => {
  const edge = graph.edges[e]!;
  return [edge.a, edge.b].some((n) => Math.hypot(graph.nodes[n * 2]! - x, graph.nodes[n * 2 + 1]! - z) < r);
};

const PLACES: [string, number, number][] = [
  ['base', 554, 150], ['downtown-oneway', -300, -150], ['downtown-west', -1000, -200], ['centre-bridge', 120, -900],
  ['hospital', -4892, -2615], ['east', 2000, 300], ['beltline', -600, 600], ['north', -1800, -1600],
];
const only = process.argv[3];
for (const [name, px, pz] of PLACES.filter((p) => !only || p[0] === only)) {
  const places = world.places.map((p) => (p.kind === 'base' ? { ...p, pos: { x: px, y: world.heightAt(px, pz), z: pz } } : p));
  const sim = createSim({ ...world, places }, 1);
  const n: Record<string, number> = {};
  const worst: Record<string, string> = {};
  const note = (key: string, what: string) => { n[key] = (n[key] ?? 0) + 1; worst[key] ??= what; };
  let prev = sim.step(idle);
  const still: number[] = [], flagged = new Set<string>();
  let cars = 0, people = 0, samples = 0;
  const hits = new Map<string, { n: number; at: string; id: number | undefined; roofAbove: number; bottom: number }>();
  const runs: Record<string, number> = {}, longest: Record<string, { s: number; at: string }> = {};
  const last: Record<string, number> = {};
  for (let tick = 1; tick < minutes * 3600; tick++) {
    const s = sim.step(idle);
    const h = s.heli.pos;
    for (let i = 0; i < Math.max(s.cars.length, prev.cars.length); i += CAR_STRIDE) {
      const x = s.cars[i] ?? NaN, y = s.cars[i + 1]!, z = s.cars[i + 2]!, heading = s.cars[i + 3]!;
      const wx = prev.cars[i] ?? NaN, wz = prev.cars[i + 2]!, moved = Math.hypot(x - wx, z - wz);
      const born = x === x && (wx !== wx || moved > 10), died = wx === wx && (x !== x || moved > 10);
      if (born && tick > 2 && Math.hypot(x - h.x, z - h.z) < 415) note('popIn', `tick ${tick} at ${x.toFixed(0)},${z.toFixed(0)}`);
      if (died && Math.hypot(wx - h.x, wz - h.z) < 415) note('popOut', `tick ${tick} at ${wx.toFixed(0)},${wz.toFixed(0)}`);
      if (born || x !== x) { still[i] = 0; continue; }
      {
        const fx = Math.sin(heading), fz = -Math.cos(heading);
        const slip = moved > 0.02 ? Math.acos(Math.max(-1, Math.min(1, ((x - wx) * fx + (z - wz) * fz) / moved))) : 0;
        for (const [k, on] of [['slide45', slip > 0.8], ['back', slip > 2]] as const) {
          const key = `${k}:${i}`;
          if (!on) { last[key] = 0; continue; }
          last[key] = (last[key] ?? 0) + 1;
          if (last[key] === 20) runs[k] = (runs[k] ?? 0) + 1;
          const sec = last[key]! / 60;
          if (sec > (longest[k]?.s ?? 0)) longest[k] = { s: sec, at: `tick ${tick} car ${i / 4} ${x.toFixed(0)},${z.toFixed(0)} speed ${(moved * 60).toFixed(1)}` };
        }
      }
      if (moved > 0.8) note('jump', `tick ${tick} ${moved.toFixed(1)} m at ${x.toFixed(0)},${z.toFixed(0)}`);
      still[i] = moved < 0.002 ? (still[i] ?? 0) + 1 : 0;
      if (still[i] === 90 * 60) note('stuck90s', `at ${x.toFixed(0)},${z.toFixed(0)}`);
      if (tick % 15) continue;
      samples++; cars++;
      const fx = Math.sin(heading), fz = -Math.cos(heading);
      if (moved > 0.05) {
        const slip = Math.acos(Math.max(-1, Math.min(1, ((x - wx) * fx + (z - wz) * fz) / moved)));
        if (slip > 0.6) note(slip > 2 ? 'reversing' : 'sliding', `tick ${tick} ${(slip * 57).toFixed(0)} deg at ${x.toFixed(0)},${z.toFixed(0)}`);
      }
      const near = roadsAt(x, z, fx, fz);
      const aligned = near.filter((r) => Math.abs(r.along) > 0.9).sort((a, b) => a.d - b.d)[0];
      const anyY = near.length ? Math.min(...near.map((r) => Math.abs(y - Math.max(r.y, world.heightAt(x, z))))) : Math.abs(y - world.heightAt(x, z));
      if (anyY > 1) note('height', `tick ${tick} off by ${anyY.toFixed(1)} m at ${x.toFixed(0)},${z.toFixed(0)}`);
      if (aligned && !nodeNear(x, z, aligned.s.e, 20)) {
        const edge = graph.edges[aligned.s.e]!;
        // Another road within reach may be the one it is really on.
        const ok = near.some((r) => Math.abs(r.along) > 0.9 && r.d < 5 && (graph.edges[r.s.e]!.oneWay ? r.along > 0 : r.right > 0.3));
        if (!ok && aligned.d < 5) note(edge.oneWay ? (aligned.along < 0 ? 'wrongWayOneWay' : 'offLaneOneWay') : (aligned.right < 0 ? 'wrongSide' : 'onMiddleLine'),
          `tick ${tick} at ${x.toFixed(0)},${z.toFixed(0)} edge ${aligned.s.e} right ${aligned.right.toFixed(1)}`);
      }
      for (const p of find(x, z, 0)) if (contains(p, x, z) && p.bottom < y + 1.5 && p.top > y + 0.8) {
        note('inBuilding', `at ${x.toFixed(0)},${y.toFixed(1)},${z.toFixed(0)}`);
        const k = `${Math.round(p.minX)},${Math.round(p.minZ)}`;
        const e = hits.get(k) ?? { n: 0, at: `${x.toFixed(0)},${y.toFixed(1)},${z.toFixed(0)}`, id: (p as { id?: number }).id, roofAbove: p.top - y, bottom: p.bottom - y };
        e.n++; hits.set(k, e);
        break;
      }
      for (let j = i + CAR_STRIDE; j < s.cars.length; j += CAR_STRIDE) {
        if (Math.hypot(s.cars[j]! - x, s.cars[j + 2]! - z) < 1.6 && Math.abs(s.cars[j + 1]! - y) < 1.5 && !flagged.has(`${i},${j},${Math.round(x / 8)},${Math.round(z / 8)}`)) {
          flagged.add(`${i},${j},${Math.round(x / 8)},${Math.round(z / 8)}`);
          note('overlap', `tick ${tick} at ${x.toFixed(0)},${z.toFixed(0)}`);
        }
      }
    }
    if (tick % 60 === 0) for (let i = 0; i < s.people.length; i += PERSON_STRIDE) {
      const x = s.people[i]!, y = s.people[i + 1]!, z = s.people[i + 2]!;
      if (x !== x) continue;
      people++;
      if (world.surfaceAt(x, z) === Surface.water) note('personWater', `at ${x.toFixed(0)},${z.toFixed(0)}`);
      if (find(x, z, 0).some((p) => contains(p, x, z) && p.bottom < y + 1.5 && p.top > y + 0.5)) note('personInWall', `at ${x.toFixed(0)},${z.toFixed(0)}`);
      if (Math.abs(y - world.heightAt(x, z)) > 0.3) note('personHeight', `at ${x.toFixed(0)},${z.toFixed(0)}`);
    }
    prev = s;
  }
  let moving = 0, total = 0;
  for (let i = 0; i < prev.cars.length; i += CAR_STRIDE) if (prev.cars[i] === prev.cars[i]) { total++; if (!((still[i] ?? 0) > 1800)) moving++; }
  console.log(`${name}: ${total} cars at the end (${total - moving} standing over 30 s), car samples ${samples}, person samples ${people}`);
  console.log('   runs over 0.33 s', JSON.stringify(runs), 'longest', JSON.stringify(longest));
  console.log('   buildings driven into:', hits.size, JSON.stringify([...hits.values()].sort((a, b) => b.n - a.n).slice(0, 6).map((h) => [h.id, h.at, h.n, +h.bottom.toFixed(1), +h.roofAbove.toFixed(1)])));
  for (const [k, v] of Object.entries(n)) console.log(`   ${k} ${v}  e.g. ${worst[k]}`);
}

// Same seed, same inputs, same result.
if (!only) {
  const run = () => {
    const sim = createSim(world, 7);
    const out: string[] = [];
    for (let i = 0; i < 60 * 150; i++) {
      const s = sim.step({ ...idle, lift: i < 300 ? 1 : 0, pitch: i > 300 && i < 2000 ? 1 : 0, turn: i % 900 < 100 ? 1 : 0 });
      if (i % 300 === 299) out.push(JSON.stringify([s.heli, s.missions, s.money, Array.from(s.cars), Array.from(s.people), s.wind]));
    }
    return out;
  };
  const a = run(), b = run();
  console.log(a.every((v, i) => v === b[i]) ? `repeatable: ${a.length} checkpoints identical over 150 s` : `NOT repeatable from checkpoint ${a.findIndex((v, i) => v !== b[i])}`);
}
