// node tests/e2e/descents.ts   Runs the real chase camera over many descents (no browser) and asks whether
// the spot being landed on is in the picture, clear of panel, call card and buildings; and whether it jumps.
import * as THREE from 'three';
import { Surface } from '../../src/contracts/index.ts';
import { createChase, type ChaseTarget } from '../../src/render/chase.ts';
import { createObstacles } from '../../src/render/obstacles.ts';
import { loadWorldFromDisk } from '../../src/world/disk.ts';

const world = await loadWorldFromDisk();
const obstacles = createObstacles(world);
// The 1280x720 window: the instruments stand in the corners, 95 px high; the call card takes 80 px.
const W = 1280, H = 720, PANEL = 0, CORNER = 95, CARD = 80;
const cam = new THREE.PerspectiveCamera(60, W / H, 1, 14000);
const p = new THREE.Vector3();

type Spot = { x: number; z: number; floor: number; kind: string };
let seed = 5;
const rnd = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
const pick: Record<string, Spot[]> = { 'open ground': [], 'between towers': [], 'roof': [] };
for (let i = 0; i < 400000 && Object.values(pick).some((l) => l.length < 40); i++) {
  const x = -1500 + rnd() * 2400, z = -900 + rnd() * 1600;
  obstacles.gather(x, z);
  const ground = world.heightAt(x, z), floor = obstacles.floor(x, z, 2000, 1.9);
  const roof = floor > ground + 6;
  if (world.surfaceAt(x, z) === Surface.water) continue;
  // A flat spot: the floor is the same across the skids and nothing sticks up within the rotor.
  if ([[5, 0], [-5, 0], [0, 5], [0, -5]].some(([dx, dz]) => Math.abs(obstacles.floor(x + dx!, z + dz!, 2000, 0) - floor) > 0.6)) continue;
  let towers = 0;
  for (let a = 0; a < 8; a++) if (obstacles.blocked(x + 30 * Math.cos(a * 0.785), ground + 35, z + 30 * Math.sin(a * 0.785), 1)) towers++;
  const kind = roof ? 'roof' : towers >= 2 && world.surfaceAt(x, z) === Surface.paved ? 'between towers' : towers === 0 ? 'open ground' : null;
  if (kind && pick[kind]!.length < 40) pick[kind]!.push({ x, z, floor, kind });
}

const project = (x: number, y: number, z: number, c: { x: number; y: number; z: number }) => {
  p.set(x, y, z).applyMatrix4(cam.matrixWorldInverse);
  if (p.z >= -cam.near) return null;
  p.applyMatrix4(cam.projectionMatrix);
  const sx = ((p.x + 1) / 2) * W, sy = ((1 - p.y) / 2) * H - PANEL / 2;
  if (sx < 0 || sx > W || sy < CARD || (sy > H - CORNER && (sx < 345 || sx > W - 240))) return false;
  const dx = x - c.x, dy = y - c.y, dz = z - c.z, l = Math.hypot(dx, dy, dz);
  for (let d = 1; d < l - 1.5; d += 0.75) if (obstacles.blocked(c.x + (dx * d) / l, c.y + (dy * d) / l, c.z + (dz * d) / l, 0.1)) return false;
  return true;
};

/** A heading whose slanting flight path the helicopter could really fly, or null. */
const clearHeading = (s: Spot): number | null => {
  for (let k = 0; k < 16; k++) {
    const h = rnd() * 6.283;
    let ok = true;
    for (let d = 8; d <= 110 && ok; d += 2) {
      const x = s.x - Math.sin(h) * d, z = s.z + Math.cos(h) * d;
      obstacles.gather(x, z);
      // Height on the way in, as flown below (about 0.3 m down per metre).
      ok = !obstacles.blocked(x, s.floor + 1.5 + Math.min(45, d * 0.45 + 2), z, 1.5);
    }
    if (ok) return h;
  }
  return null;
};
const run = (s: Spot, approach: boolean, heading: number) => {
  const chase = createChase(world, obstacles);
  const top = approach ? 45 : 70;
  const speed0 = approach ? 16 : 0;
  // Metres short of the spot at the start of a slanting approach.
  let short = approach ? 110 : 0, above = top;
  const dt = 1 / 60;
  let t = 0, seen = 0, frames = 0, jump = 0, tilt = 0, worstHidden = 0, hidden = 0, done = 0;
  const cuts: string[] = [];
  let last: { c: THREE.Vector3; h: THREE.Vector3; pitch: number } | null = null;
  while (done < 1.5 && t < 40) {
    const speed = short > 0 ? Math.min(speed0, Math.max(1.5, short * 0.45)) : 0;
    const climb = t > 2 && above > 0 ? -Math.max(1.6, Math.min(approach ? 4.5 : 8, above * 1.2)) : 0;
    if (t > 2) { short = Math.max(0, short - speed * dt); above = Math.max(0, above + climb * dt); }
    const x = s.x - Math.sin(heading) * short, z = s.z + Math.cos(heading) * short;
    const y = s.floor + 1.5 + above;
    obstacles.gather(x, z);
    const target: ChaseTarget = { x, y, z, heading, speed: t > 2 ? speed : speed0, climb, above, goal: short };
    const c = chase.update(target, dt);
    cam.fov = c.fov;
    cam.setViewOffset(W, H, 0, PANEL / 2, W, H);
    cam.clearViewOffset();
    cam.position.set(c.x, c.y, c.z);
    cam.lookAt(c.lookX, c.lookY, c.lookZ);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    const h = new THREE.Vector3(x, y, z), at = cam.position.clone(), pitch = Math.asin(cam.getWorldDirection(p).y);
    if (last && t > 0.5) {
      const step = at.clone().sub(last.c).sub(h.clone().sub(last.h)).length();
      if (step > 3) cuts.push(`t ${t.toFixed(2)} up ${above.toFixed(0)} ${step.toFixed(0)} m`);
      jump = Math.max(jump, step);
      tilt = Math.max(tilt, Math.abs(pitch - last.pitch) * 57.3);
    }
    last = { c: at, h, pitch };
    // From half way down: can the spot (middle and a 4 m ring) be seen?
    if (t > 2 && above < 35) {
      const points = [[0, 0], [4, 0], [-4, 0], [0, 4], [0, -4]];
      const n = points.filter(([dx, dz]) => project(s.x + dx!, s.floor + 0.2, s.z + dz!, c) === true).length;
      frames++;
      if (n >= 2) { seen++; hidden = 0; } else { hidden += dt; worstHidden = Math.max(worstHidden, hidden); }
    }
    if (above <= 0) done += dt;
    t += dt;
  }
  return { share: seen / Math.max(1, frames), worstHidden, jump, tilt, cuts };
};

for (const approach of [false, true]) for (const [kind, list] of Object.entries(pick)) {
  const r = list.flatMap((s) => { const h = approach ? clearHeading(s) : rnd() * 6.283; return h === null ? [] : [{ s, ...run(s, approach, h) }]; });
  const bad = r.filter((v) => v.share < 0.8 || v.worstHidden > 1.5).sort((a, b) => a.share - b.share);
  console.log(`${approach ? 'slanting approach' : 'straight down   '} ${kind.padEnd(15)} ${r.length} spots: spot in view ${(100 * r.reduce((a, v) => a + v.share, 0) / r.length).toFixed(0)}% of frames on average; ${bad.length} poor (<80% or >1.5 s hidden); biggest camera step ${Math.max(...r.map((v) => v.jump)).toFixed(2)} m/frame, tilt ${Math.max(...r.map((v) => v.tilt)).toFixed(1)} deg/frame`);
  const cutting = r.filter((v) => v.cuts.length);
  console.log(`      ${cutting.length} descents with a sudden camera move over 3 m in one frame${cutting.length ? `, e.g. ${cutting[0]!.s.x.toFixed(0)},${cutting[0]!.s.z.toFixed(0)}: ${cutting[0]!.cuts.slice(0, 3).join('; ')}` : ''}`);
  for (const v of bad.slice(0, 3)) console.log(`      ${v.s.x.toFixed(0)},${v.s.z.toFixed(0)} floor ${v.s.floor.toFixed(1)}: ${(100 * v.share).toFixed(0)}%, hidden up to ${v.worstHidden.toFixed(1)} s`);
}

// Level flight and low hovering: how far the view looks down (degrees below level).
for (const [speed, above] of [[40, 80], [20, 40], [12, 25], [0, 25], [0, 10], [8, 8], [20, 8], [40, 8], [0, 60]] as const) {
  const chase = createChase(world, obstacles);
  let c!: ReturnType<typeof chase.update>;
  for (let i = 0; i < 180; i++) { obstacles.gather(-4000, 1500); c = chase.update({ x: -4000, y: world.heightAt(-4000, 1500) + 200, z: 1500, heading: 0, speed, climb: 0, above, goal: Infinity }, 1 / 60); }
  console.log(`level, ${speed} m/s, ${above} m up: camera looks ${(Math.atan2(c.y - c.lookY, Math.hypot(c.x - c.lookX, c.z - c.lookZ)) * 57.3).toFixed(0)} deg down`);
}
