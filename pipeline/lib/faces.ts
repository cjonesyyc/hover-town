// The 3D dataset's `polygon` text: a GEOMETRYCOLLECTION Z with one (MULTI)LINESTRING Z per face.
import { area, inRing } from './geo.ts';

/** A closed loop of [lon, lat, z] points, first point not repeated. */
export type Loop = [number, number, number][];
export interface Face { loops: Loop[]; open: number }

/** Joins the segments of one face back into closed loops. `open` counts chains that never closed. */
const chain = (lines: string[][]): Face => {
  const next = new Map<string, string[]>();
  const link = (a: string, b: string) => {
    const list = next.get(a);
    if (list) list.push(b);
    else next.set(a, [b]);
  };
  for (const line of lines) {
    for (let i = 1; i < line.length; i++) {
      if (line[i - 1] === line[i]) continue;
      link(line[i - 1]!, line[i]!);
      link(line[i]!, line[i - 1]!);
    }
  }
  const take = (from: string): string | undefined => {
    const to = next.get(from)?.shift();
    if (to === undefined) return undefined;
    const back = next.get(to)!;
    back.splice(back.indexOf(from), 1);
    return to;
  };
  const point = (text: string) => text.split(' ').map(Number) as [number, number, number];
  const face: Face = { loops: [], open: 0 };
  for (const [start, list] of next) {
    while (list.length) {
      const loop = [start];
      let at = take(start);
      while (at !== undefined && at !== start) {
        loop.push(at);
        at = take(at);
      }
      if (at === start && loop.length > 2) face.loops.push(loop.map(point));
      else if (at === undefined) face.open++;
    }
  }
  return face;
};

export const parseFaces = (text: string): Face[] =>
  text.split(/(?:MULTILINESTRING|LINESTRING|POLYGON) Z/).slice(1).map((chunk) =>
    chain([...chunk.matchAll(/\(([^()]+)\)/g)].map((m) => m[1]!.split(',').map((p) => p.trim()))));

/** Area seen from above (in degrees², for comparing only), with loops inside loops counted as holes. */
const netArea = (loops: readonly Loop[]): number => {
  const [ox, oy] = loops[0]?.[0] ?? [0, 0];
  const rings = loops.map((loop) => loop.flatMap(([x, y]) => [x - ox, y - oy]));
  return rings.reduce((sum, ring, i) => {
    const mx = (ring[0]! + ring[2]!) / 2, my = (ring[1]! + ring[3]!) / 2;
    const depth = rings.filter((other, j) => j !== i && inRing(other, mx, my)).length;
    return sum + (depth % 2 ? -area(ring) : area(ring));
  }, 0);
};

/**
 * Curved and sloped roofs come as many small triangles. Joins faces that share an edge and are in the
 * same group (`groupOf`; undefined leaves a face alone) into their common outline.
 */
export const mergeFaces = (input: readonly Face[], groupOf: (face: Face) => number | undefined): Face[] => {
  const edgesOf = (face: Face) => face.loops.flatMap((loop) => loop.map((p, i) => {
    const a = p.join(' '), b = loop[(i + 1) % loop.length]!.join(' ');
    return { key: a < b ? `${a},${b}` : `${b},${a}`, line: [a, b] };
  }));
  // A face listed twice would cancel all of its own edges below, so keep one.
  const unique = new Map(input.map((face) => [edgesOf(face).map((e) => e.key).sort().join(';'), face]));
  const faces = [...unique.values()];
  const groups = faces.map(groupOf);
  const parent = faces.map((_, i) => i);
  const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i]!)));
  const owner = new Map<string, number>();
  const edges = faces.map(edgesOf);
  edges.forEach((list, i) => {
    if (groups[i] === undefined) return;
    for (const { key } of list) {
      const other = owner.get(key);
      if (other === undefined) owner.set(key, i);
      else if (groups[other] === groups[i]) parent[root(i)] = root(other);
    }
  });
  const members = new Map<number, number[]>();
  faces.forEach((_, i) => {
    const r = root(i);
    const list = members.get(r);
    if (list) list.push(i);
    else members.set(r, [i]);
  });
  return [...members.values()].map((list) => {
    if (list.length === 1) return [faces[list[0]!]!];
    const uses = new Map<string, number>();
    for (const i of list) for (const { key } of edges[i]!) uses.set(key, (uses.get(key) ?? 0) + 1);
    const outline = list.flatMap((i) => edges[i]!.filter(({ key }) => uses.get(key) === 1).map((e) => e.line));
    const merged = chain(outline);
    // Faces that overlap (not just touch) would cancel each other out. Leave those as they are.
    const separate = list.reduce((sum, i) => sum + netArea(faces[i]!.loops), 0);
    if (Math.abs(netArea(merged.loops) - separate) > 0.02 * separate) return list.map((i) => faces[i]!);
    return [{ loops: merged.loops, open: merged.open + list.reduce((sum, i) => sum + faces[i]!.open, 0) }];
  }).flat();
};
