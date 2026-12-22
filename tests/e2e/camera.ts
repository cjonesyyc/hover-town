// node tests/e2e/camera.ts   Does the chase camera keep the helicopter? Runs the game's own camera
// code headless beside the real sim, the way view.ts drives it, on tight flights over the real map.
import { deckSpans, DECK_THICKNESS } from '../../src/contracts/index.ts';
import { createChase } from '../../src/render/chase.ts';
import { createObstacles } from '../../src/render/obstacles.ts';
import { createSim } from '../../src/sim/index.ts';
import { loadWorldFromDisk } from '../../src/world/disk.ts';
import { arrived, IDLE, steer, type Goal } from './pilot.ts';

const world = await loadWorldFromDisk();
const decks = [...world.tileData.values()].flatMap(deckSpans);
const ground = world.heightAt;

/** Is this point inside something solid? */
const solid = (x: number, y: number, z: number): 'building' | 'bridge' | null => {
  for (const { b, ox, oz } of world.buildingsNear(x, z, 1)) for (const p of b.parts) {
    if (y > p.top / 10 || y < (p.bottom ?? -100000) / 10) continue;
    let inside = false;
    for (const ring of [p.ring, ...(p.holes ?? [])]) for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
      const ax = ox + ring[j]! / 10, az = oz + ring[j + 1]! / 10, bx = ox + ring[i]! / 10, bz = oz + ring[i + 1]! / 10;
      if (az > z !== bz > z && x < ax + ((z - az) / (bz - az)) * (bx - ax)) inside = !inside;
    }
    if (inside) return 'building';
  }
  for (const { a, b, width } of world.decksNear(x, z, 1)) {
    const dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz) || 1;
    const along = ((x - a.x) * dx + (z - a.z) * dz) / l, across = Math.abs((x - a.x) * dz - (z - a.z) * dx) / l;
    const top = a.y + ((b.y - a.y) * along) / l;
    if (along >= 0 && along <= l && across <= width / 2 && y <= top && y >= top - DECK_THICKNESS) return 'bridge';
  }
  return null;
};

interface Tally { steps: number; hidden: number; longest: number; building: number; bridge: number; inside: number; close: number; jumps: number; where: string }
const blank = (): Tally => ({ steps: 0, hidden: 0, longest: 0, building: 0, bridge: 0, inside: 0, close: 0, jumps: 0, where: '' });

/** Flies from 30 m above `from` through the goals, watching the camera every step. */
const flight = (tally: Tally, from: { x: number; z: number }, goals: Goal[], settle = 0) => {
  const home = world.places.find((p) => p.kind === 'base')!;
  const sim = createSim({ ...world, places: [{ ...home, pos: { x: from.x, y: ground(from.x, from.z), z: from.z }, radius: 0, heading: 0 }] }, 1);
  const obstacles = createObstacles(world);
  const chase = createChase(world, obstacles);
  let s = sim.step(IDLE), next = 0, streak = 0, was: { x: number; y: number; z: number } | null = null;
  for (let i = 0; i < 60 * 60 && next < goals.length; i++) {
    const g = goals[next]!;
    const prev = s.heli.pos;
    s = sim.step(steer(s.heli, g));
    if (arrived(s.heli, g)) next++;
    const h = s.heli;
    if (h.wrecked) break;
    obstacles.gather(h.pos.x, h.pos.z);
    const above = Math.max(0, h.pos.y - 1.5 - obstacles.floor(h.pos.x, h.pos.z, h.pos.y - 1.5, 1.9));
    const c = chase.update({ ...h.pos, heading: h.heading, speed: Math.hypot(h.vel.x, h.vel.z), climb: h.vel.y, above }, 1 / 60);
    // The first seconds are the descent from the start height.
    if (next < settle) { was = null; continue; }
    tally.steps++;
    const dx = h.pos.x - c.x, dy = h.pos.y - c.y, dz = h.pos.z - c.z, d = Math.hypot(dx, dy, dz);
    let block: ReturnType<typeof solid> = null;
    for (let t = 0; t < d - 2 && !block; t += 0.4) block = solid(c.x + (dx * t) / d, c.y + (dy * t) / d, c.z + (dz * t) / d);
    if (solid(c.x, c.y, c.z)) tally.inside++;
    if (d < 6) tally.close++;
    // Camera movement beyond what the helicopter did in one step.
    if (was && Math.hypot(c.x - was.x - (h.pos.x - prev.x), c.y - was.y - (h.pos.y - prev.y), c.z - was.z - (h.pos.z - prev.z)) > 2) tally.jumps++;
    was = { x: c.x, y: c.y, z: c.z };
    if (block) {
      tally.hidden++;
      tally[block]++;
      if (++streak > tally.longest) { tally.longest = streak; tally.where = `${h.pos.x.toFixed(0)},${h.pos.y.toFixed(0)},${h.pos.z.toFixed(0)}`; }
    } else streak = 0;
  }
};

const report = (name: string, t: Tally) => {
  const share = (n: number) => `${((100 * n) / Math.max(1, t.steps)).toFixed(1)}%`;
  console.log(`${name}: ${(t.steps / 60).toFixed(0)} s flown; hidden ${share(t.hidden)} (buildings ${share(t.building)}, bridges ${share(t.bridge)}), longest ${(t.longest / 60).toFixed(1)} s${t.longest ? ` at ${t.where}` : ''}; camera inside solid ${share(t.inside)}; nearer than 6 m ${share(t.close)}; jumps over 2 m in a step ${t.jumps}`);
};

const hover = (x: number, z: number, h: number, more: Partial<Goal> = {}): Goal => ({ x, z, y: ground(x, z) + h, crab: true, ...more });
const clear = (x: number, z: number) => [-3, 0, 3].every((i) => [-3, 0, 3].every((k) => [2, 8, 20, 35].every((h) => !solid(x + i, ground(x, z) + h, z + k))));

// Downtown streets at 8 m: along each, then turn round and come back.
{
  const t = blank();
  const edges = world.graph.edges.filter((e) => !e.deck && (e.cls === 'minor' || e.cls === 'major'))
    .map((e) => ({ ax: e.pts[0]!, az: e.pts[1]!, bx: e.pts[e.pts.length - 2]!, bz: e.pts[e.pts.length - 1]! }))
    .filter((e) => Math.hypot(e.ax + 500, e.az + 250) < 700 && Math.hypot(e.bx - e.ax, e.bz - e.az) > 60 && clear(e.ax, e.az))
    .filter((_, i) => i % 6 === 0);
  for (const e of edges) flight(t, { x: e.ax, z: e.az }, [
    hover(e.ax, e.az, 8, { within: 1.5 }), hover(e.bx, e.bz, 8, { crab: false, speed: 20 }), hover(e.ax, e.az, 8, { crab: false, speed: 20 }),
  ], 1);
  report(`downtown streets at 8 m (${edges.length} streets, there and back)`, t);
}

// Turning on the spot 6 m from a tower wall.
{
  const t = blank();
  let spots = 0;
  for (const { b, ox, oz } of world.buildings) {
    if (spots >= 20 || Math.max(...b.parts.map((p) => p.top)) - b.base < 800) continue;
    const ring = b.parts[0]!.ring;
    const xs = ring.filter((_, i) => i % 2 === 0), zs = ring.filter((_, i) => i % 2 === 1);
    const x = ox + Math.max(...xs) / 10 + 6, z = oz + (Math.min(...zs) + Math.max(...zs)) / 20;
    if (!clear(x, z)) continue;
    spots++;
    // Aim points on each side in turn make the nose swing all the way round.
    flight(t, { x, z }, [hover(x, z, 20, { within: 1.5 }), ...[[50, 0], [0, 50], [-50, 0], [0, -50]].map(([dx, dz]) => hover(x + dx! / 1000, z + dz! / 1000, 20))], 1);
    // The scripted goals above finish at once, so also swing by hand: turn for five seconds.
    const sim = createSim({ ...world, places: [{ ...world.places.find((p) => p.kind === 'base')!, pos: { x, y: ground(x, z), z }, radius: 0, heading: 0 }] }, 1);
    const obstacles = createObstacles(world);
    const chase = createChase(world, obstacles);
    let streak = 0;
    for (let i = 0; i < 300; i++) {
      const s = sim.step({ ...IDLE, turn: 1 });
      const h = s.heli;
      obstacles.gather(h.pos.x, h.pos.z);
      const c = chase.update({ ...h.pos, heading: h.heading, speed: 0, climb: 0, above: 20 }, 1 / 60);
      t.steps++;
      const dx = h.pos.x - c.x, dy = h.pos.y - c.y, dz = h.pos.z - c.z, d = Math.hypot(dx, dy, dz);
      let block: ReturnType<typeof solid> = null;
      for (let u = 0; u < d - 2 && !block; u += 0.4) block = solid(c.x + (dx * u) / d, c.y + (dy * u) / d, c.z + (dz * u) / d);
      if (solid(c.x, c.y, c.z)) t.inside++;
      if (d < 6) t.close++;
      if (block) { t.hidden++; t[block]++; if (++streak > t.longest) { t.longest = streak; t.where = `${x.toFixed(0)},${z.toFixed(0)}`; } } else streak = 0;
    }
  }
  report(`turning beside towers (${spots} spots)`, t);
}

// Under Centre Street bridge: along it, and straight across.
{
  const t = blank();
  const at = (x: number, z: number): Goal => ({ x, z, y: 4.3, crab: true, speed: 8 });
  flight(t, { x: 70, z: -895 }, [{ ...at(70, -895), within: 1.5 }, at(114.5, -895), at(114.5, -975)], 1);
  report('under Centre Street bridge, lengthwise', t);
  const u = blank();
  for (const z of [-895, -910, -925, -940]) flight(u, { x: 70, z }, [{ ...at(70, z), within: 1.5 }, at(160, z), at(70, z)], 1);
  report('under Centre Street bridge, across', u);
  console.log(`      (${decks.length} bridge spans on the map)`);
}
