// node tests/e2e/shapes.ts   Are the hand-drawn landmarks the same shape as what is solid? Builds each
// drawn mesh headless and compares it with the data's prisms, height by height.
import { addPeaceBridge, placeBuilding } from '../../src/render/mesh/landmarks.ts';
import { MeshWriter } from '../../src/render/mesh/writer.ts';
import { loadWorldFromDisk } from '../../src/world/disk.ts';

const world = await loadWorldFromDisk();
type P = [number, number, number];
const triangles = (w: MeshWriter): [P, P, P][] => {
  const m = w.finish()!;
  const at = (i: number): P => [m.position[i * 3]!, m.position[i * 3 + 1]!, m.position[i * 3 + 2]!];
  return Array.from({ length: m.index.length / 3 }, (_, k) => [at(m.index[k * 3]!), at(m.index[k * 3 + 1]!), at(m.index[k * 3 + 2]!)]);
};
/** Heights where a vertical line meets the drawn surface. */
const cuts = (tris: [P, P, P][], x: number, z: number): number[] => {
  const out: number[] = [];
  for (const [a, b, c] of tris) {
    const d = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
    if (Math.abs(d) < 1e-9) continue;
    const u = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / d;
    const v = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / d;
    if (u >= 0 && v >= 0 && u + v <= 1) out.push(u * a[1] + v * b[1] + (1 - u - v) * c[1]);
  }
  return out;
};
const insideRing = (r: number[], x: number, z: number) => {
  let c = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) if (r[i + 1]! > z !== r[j + 1]! > z && x < r[i]! + ((z - r[i + 1]!) / (r[j + 1]! - r[i + 1]!)) * (r[j]! - r[i]!)) c = !c;
  return c;
};

for (const name of ['calgary-tower', 'saddledome', 'the-bow'] as const) {
  const { b, ox, oz } = world.buildings.find((p) => p.b.landmark === name)!;
  const writer = new MeshWriter();
  placeBuilding(writer, b, ox, oz, ox, oz, undefined);
  const tris = triangles(writer);
  const xs = tris.flatMap((t) => t.map((p) => p[0])), zs = tris.flatMap((t) => t.map((p) => p[2]));
  const solidTop = (x: number, z: number) => b.parts.reduce((top, p) => (insideRing(p.ring, (x - ox) * 10, (z - oz) * 10) ? Math.max(top, p.top / 10) : top), -Infinity);
  const ringOff: string[] = [], podiumOff: string[] = [], dome: number[] = [];
  let n = 0, sinks = 0, floats = 0, worstSink = 0, worstFloat = 0, ghost = 0, unseen = 0;
  for (let x = Math.min(...xs) + 0.37; x < Math.max(...xs); x += 1.5) for (let z = Math.min(...zs) + 0.41; z < Math.max(...zs); z += 1.5) {
    const drawn = Math.max(-Infinity, ...cuts(tris, x, z)), solid = solidTop(x, z);
    if (drawn === -Infinity && solid === -Infinity) continue;
    n++;
    if (drawn === -Infinity) { unseen++; continue; }
    if (solid === -Infinity) { ghost++; continue; }
    // Positive: the drawn roof is above the solid one, so a landing helicopter sinks into it.
    const d = drawn - solid;
    const r = Math.hypot(x - 74, z - 50.1);
    if (name === 'calgary-tower' && Math.abs(d) > 1.5) (r < 16.5 ? ringOff : podiumOff).push(`${r.toFixed(0)}m out: drawn ${drawn.toFixed(0)}, solid ${solid.toFixed(0)}`);
    if (name === 'saddledome' && Math.hypot(x - 856, z - 816) < 64) dome.push(d);
    if (d > 1.5) { sinks++; worstSink = Math.max(worstSink, d); }
    if (d < -1.5) { floats++; worstFloat = Math.max(worstFloat, -d); }
  }
  const pc = (v: number) => `${((100 * v) / n).toFixed(0)}%`;
  console.log(`${name}, seen from above: drawn roof over the solid one by more than 1.5 m on ${pc(sinks)} (worst ${worstSink.toFixed(1)} m); under it on ${pc(floats)} (worst ${worstFloat.toFixed(1)} m); drawn but not solid ${pc(ghost)}; solid but not drawn ${pc(unseen)}`);
  if (name === 'saddledome') {
    dome.sort((a, b) => a - b);
    const q = (f: number) => dome[Math.floor(f * (dome.length - 1))]!.toFixed(1);
    console.log(`      over the roof itself (64 m), drawn minus solid: worst under ${q(0)}, 5th ${q(0.05)}, median ${q(0.5)}, 95th ${q(0.95)}, worst over ${q(1)} m`);
  }
  if (name === 'calgary-tower') {
    for (const [label, list] of [['within the pod radius', ringOff], ['further out', podiumOff]] as const) console.log(`      ${list.length} of ${n} samples differ ${label}, e.g. ${list.filter((_, i) => i % Math.ceil(list.length / 4) === 0).join('; ')}`);
    const y0 = b.base / 10;
    for (const h of [20, 60, 100, 140, 150, 155, 162, 170, 180, 190]) {
      // Widest radius about the shaft's axis at this height, drawn and solid.
      const pod = b.parts.find((p) => p.bottom !== undefined && p.ring.length > 40)!.ring;
      const px = pod.filter((_, i) => i % 2 === 0), pz = pod.filter((_, i) => i % 2 === 1);
      const cx = ox + (Math.min(...px) + Math.max(...px)) / 20, cz = oz + (Math.min(...pz) + Math.max(...pz)) / 20;
      let drawn = 0, solid = 0;
      for (let a = 0; a < 16; a++) for (let r = 0.25; r < 20; r += 0.25) {
        const x = cx + r * Math.cos((a * Math.PI) / 8), z = cz + r * Math.sin((a * Math.PI) / 8), y = y0 + h;
        if (b.parts.some((p) => y <= p.top / 10 && y >= (p.bottom ?? b.base) / 10 && insideRing(p.ring, (x - ox) * 10, (z - oz) * 10))) solid = Math.max(solid, r);
      }
      // Where drawn triangles cross this height, near the axis.
      for (const t of tris) for (let i = 0; i < 3; i++) {
        const p = t[i]!, q = t[(i + 1) % 3]!, y = y0 + h;
        if (p[1] > y === q[1] > y) continue;
        const k = (y - p[1]) / (q[1] - p[1]);
        const r = Math.hypot(p[0] + (q[0] - p[0]) * k - cx, p[2] + (q[2] - p[2]) * k - cz);
        if (r < 17) drawn = Math.max(drawn, r);
      }
      console.log(`      ${h} m: drawn radius ${drawn.toFixed(1)}, solid ${solid.toFixed(1)}`);
    }
  }
}

// The Peace Bridge: the tube is drawn from its road deck; a building makes it solid.
{
  const { b, ox, oz } = world.buildings.find((p) => p.b.landmark === 'peace-bridge')!;
  const writer = new MeshWriter();
  for (const t of world.tileData.values()) for (const road of t.roads) if (road.landmark === 'peace-bridge') {
    const w = new MeshWriter();
    const tx = -5500 + t.ix * 500, tz = -3000 + t.iz * 500;
    addPeaceBridge(w, road, tx, tz);
    for (const tri of triangles(w)) {
      const ids = tri.map(([x, y, z]) => writer.vert(x + tx, y, z + tz, 0, 0, [0, 0, 0], 1, 0)) as [number, number, number];
      writer.tri(...ids);
    }
  }
  const tris = triangles(writer);
  const span = (values: number[]) => `${Math.min(...values).toFixed(1)}…${Math.max(...values).toFixed(1)}`;
  const drawn = tris.flat();
  const solid = b.parts.flatMap((p) => p.ring.flatMap((v, i) => (i % 2 ? [] : [[ox + v / 10, p.top / 10, oz + p.ring[i + 1]! / 10] as P])));
  console.log(`peace-bridge: drawn x ${span(drawn.map((p) => p[0]))}, z ${span(drawn.map((p) => p[2]))}, top ${Math.max(...drawn.map((p) => p[1])).toFixed(1)}; solid x ${span(solid.map((p) => p[0]))}, z ${span(solid.map((p) => p[2]))}, top ${Math.max(...solid.map((p) => p[1])).toFixed(1)}`);
}
