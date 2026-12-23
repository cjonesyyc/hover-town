// Road lines for the tiles, the driving graph, and where the ground is paved.
import { TILE_SIZE, TILES_X, TILES_Z, tileOrigin, WORLD_BOUNDS } from '../src/contracts/coords.ts';
import type { RoadClass, RoadGraph, TileData } from '../src/contracts/types.ts';
import { deriveDecks, readBridges, separateGrades, type Terrain } from './decks.ts';
import type { Polygon } from './lib/geo.ts';
import type { Span } from './footbridges.ts';
import { joinSidewalks } from './sidewalks.ts';
import { Grid } from './lib/spatial.ts';
import { buildNetwork, clipSegment, readLines, snapEnds, SPEED, WIDTH, type Piece, type Point } from './network.ts';
import type { BridgeRow, RoadRow } from './sources.ts';
import { tileIndex } from './tiles.ts';

/** A stretch of road that is all on the ground or all on a deck. `h` is world y per point. */
export interface Run { cls: RoadClass; name: string; pts: Point[]; h?: number[]; width?: number; landmark?: string }
export interface Roads { runs: Run[]; graph: RoadGraph; report: string[] }

/** Lines the City stops short: the end at `end` is carried on to `to`. */
const EXTENDED: { end: Point; to: Point; why: string }[] = [
  { end: [1122, 688], to: [1158, 693], why: 'Agriculture Trail\'s Elbow bridge (383.214) ends on the lip of the east bank with no road '
    + 'mapped beyond; 36 m more lets the deck come down to the ground' },
];

const round = (v: number) => Math.round(v * 10) / 10 || 0;

/**
 * Derives the network. Call `finish` once the buildings are known: unnamed driveways that run inside
 * one (parkade ramps and the like) are left out.
 */
export const buildRoads = (rows: readonly RoadRow[], bridgeRows: readonly BridgeRow[], terrain: Terrain) => {
  const { lines, unknown, outside } = readLines(rows);
  for (const { end, to } of EXTENDED) {
    for (const line of lines) if (Math.hypot(line.pts.at(-1)![0] - end[0], line.pts.at(-1)![1] - end[1]) < 2 && line.cls !== 'path') line.pts.push([...to]);
  }
  const snapped = snapEnds(lines);
  const bridges = readBridges(bridgeRows);
  const grades = separateGrades(lines, bridges);
  const net = buildNetwork(lines, grades.separated);
  const { h, deck, why, stats, hanging, feet } = deriveDecks(net, bridges, terrain);
  const { x, z } = net;
  const point = (i: number): Point => [x[i]!, z[i]!];
  const distance = (a: number, b: number) => Math.hypot(x[b]! - x[a]!, z[b]! - z[a]!);

  /** Runs for tiles and ground painting: stretches all on the ground or all on a deck. */
  const runsOf = (pieces: readonly Piece[]) => {
  const runs: Run[] = [];
  for (const { cls, name, ids, original } of pieces) {
    const onDeck = (at: number) => deck[ids[at - 1]!] === 1 || deck[ids[at]!] === 1;
    for (let start = 1; start < ids.length;) {
      let end = start;
      while (end + 1 < ids.length && onDeck(end + 1) === onDeck(start)) end++;
      const range = Array.from({ length: end - start + 2 }, (_, k) => start - 1 + k);
      if (onDeck(start)) runs.push({ cls, name, pts: range.map((k) => point(ids[k]!)), h: range.map((k) => h[ids[k]!]!) });
      else runs.push({ cls, name, pts: range.filter((k, n) => original[k] || n === 0 || n === range.length - 1).map((k) => point(ids[k]!)) });
      start = end + 1;
    }
  }
  return runs;
  };

  const finish = (inside: (x: number, z: number) => boolean): Roads => {
  let hidden = 0, hiddenLength = 0;
  let bits = 0;
  const kept = net.pieces.filter((piece) => {
    if (hanging.has(piece) || feet.hidden.has(piece)) return false;
    // A line that goes out and straight back (the City has a few, a metre or two long).
    const loop = piece.ids[0] === piece.ids.at(-1) && piece.ids.reduce((sum, id, i) => (i ? sum + distance(piece.ids[i - 1]!, id) : 0), 0) < 10;
    if (loop) bits++;
    return !loop;
  });
  const pieces = kept.filter(({ name, cls, ids }) => {
    if (name || cls === 'path' || ids.some((i) => deck[i])) return true;
    let total = 0, within = 0;
    for (let i = 1; i < ids.length; i++) {
      const a = ids[i - 1]!, b = ids[i]!;
      const length = distance(a, b);
      for (let s = 0.5; s < length; s++) {
        total++;
        if (inside(x[a]! + ((x[b]! - x[a]!) * s) / length, z[a]! + ((z[b]! - z[a]!) * s) / length)) within++;
      }
    }
    if (within <= total / 2) return true;
    hidden++;
    hiddenLength += total;
    return false;
  });
  const { runs: once, covered } = withoutCopies(runsOf(pieces));
  // Drawing only: the graph is made from the pieces, not from these runs.
  const { runs, moved, links } = joinSidewalks(once, terrain);
  const spans = feet.spans.map((span) => endBeforeBuildings(span, inside));
  runs.push(...spans.map(({ run }): Run => run));

  // The driving graph: every piece but pedestrian bridges, keeping the largest connected part.
  const drivable = pieces.filter((p) => p.cls !== 'path');
  const parent = new Map<number, number>();
  const root = (i: number): number => {
    const up = parent.get(i) ?? i;
    if (up === i) return i;
    const top = root(up);
    parent.set(i, top);
    return top;
  };
  for (const { ids } of drivable) parent.set(root(ids[0]!), root(ids.at(-1)!));
  const lengths = drivable.map(({ ids }) => ids.reduce((sum, id, i) => (i ? sum + distance(ids[i - 1]!, id) : 0), 0));
  const size = new Map<number, number>();
  drivable.forEach(({ ids }, i) => size.set(root(ids[0]!), (size.get(root(ids[0]!)) ?? 0) + lengths[i]!));
  const total = lengths.reduce((a, b) => a + b, 0);
  const [main, mainLength] = [...size].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]!;

  const graph: RoadGraph = { nodes: [], edges: [] };
  const nodes = new Map<number, number>();
  const node = (i: number) => {
    let id = nodes.get(i);
    if (id === undefined) {
      nodes.set(i, (id = graph.nodes.length / 2));
      graph.nodes.push(round(x[i]!), round(z[i]!));
    }
    return id;
  };
  for (const { cls, oneWay, ids, original } of drivable) {
    if (root(ids[0]!) !== main) continue;
    const bridge = ids.some((i) => deck[i]);
    const kept = bridge ? ids : ids.filter((_, k) => original[k]);
    graph.edges.push({
      a: node(ids[0]!), b: node(ids.at(-1)!), cls, oneWay, speed: SPEED[cls],
      pts: kept.flatMap((i) => [round(x[i]!), round(z[i]!)]),
      ...(bridge ? { deck: kept.map((i) => round(h[i]!)) } : {}),
    });
  }

  // What the decks are, and what they rest on.
  const byReason: Record<string, number> = {};
  const byName = new Map<string, { length: number; reason: string }>();
  for (const { name, cls, ids } of pieces) {
    for (let i = 1; i < ids.length; i++) {
      const a = ids[i - 1]!, b = ids[i]!;
      if (!deck[a] || !deck[b]) continue;
      const reason = why.get(a) === 'City bridge outline' || why.get(b) === 'City bridge outline' ? 'City bridge outline' : why.get(a)!;
      byReason[reason] = (byReason[reason] ?? 0) + distance(a, b);
      if (reason !== 'City bridge outline' && cls !== 'path') {
        const key = name || `unnamed ${cls}`;
        const entry = byName.get(key) ?? { length: 0, reason };
        entry.length += distance(a, b);
        byName.set(key, entry);
      }
    }
  }
  const km = (m: number) => (m / 1000).toFixed(1);
  const dropped = [...size].filter(([id]) => id !== main);
  const report = [
    `roads: ${rows.length} records read, ${lines.length} lines inside the map (${outside} lines outside it, skipped`
      + `${Object.keys(unknown).length ? `; unknown classes skipped: ${JSON.stringify(unknown)}` : ''})`,
    `roads: ${hidden} unnamed pieces mostly inside a building (${hiddenLength} m, parkade ramps and the like) left out`,
    `roads: ${moved} sidewalk points brought in to meet their bridge's deck; ${links} short links across or between sidewalks left out`,
    `roads: ${feet.spans.length} footbridges over roads rebuilt from ${[...feet.hidden].filter((p) => p.cls === 'path').length - feet.crosswalks} path pieces `
      + `(${spans.filter((s) => s.cut).length} ends stopped short of a building); ${feet.crosswalks} crossings between a bridge's sidewalks left out`,
    `roads: ${hanging.size} pieces of short footpath or unnamed road that end in mid-air left out; ${bits} loops under 10 m left out`,
    `roads: ${Math.round(covered)} m of deck drawn under another deck at the same height left out of the tiles (still in graph.json)`,
    `roads: ${snapped} loose ends within 5 m of another road joined to it; ${pieces.length} pieces between junctions`,
    `roads: ${(100 * mainLength / total).toFixed(2)}% of ${km(total)} km drivable is one network; `
      + `${dropped.length} disconnected groups (${km(total - mainLength)} km, longest ${km(Math.max(0, ...dropped.map((d) => d[1])))} km) left out of graph.json but still drawn`,
    `roads: ${grades.nodes} shared vertices split where a City bridge says one road passes over the other (other shared vertices stay junctions)`,
    `roads: ${stats.crossings} grade-separated crossings: upper road from pedestrian class ${stats.byClass}, `
      + `bridge location name ${stats.byName}, bridge outline direction ${stats.byPolygon}, higher approaches ${stats.byApproach} (guessed); ${stats.atGrade} left at grade`,
    `roads: deck length by evidence (km): ${Object.entries(byReason).sort().map(([k, v]) => `${k} ${km(v)}`).join(', ')}`,
    `roads: guessed decks, without a City bridge outline (${byName.size} road names): `
      + [...byName].sort((a, b) => b[1].length - a[1].length || (a[0] < b[0] ? -1 : 1))
        .map(([name, { length, reason }]) => `${name} ${Math.round(length)} m (${reason})`).join('; '),
  ];
  return { runs, graph, report };
  };
  return { streets: runsOf(net.pieces), finish };
};

/** A footbridge ends with a wall where it would otherwise run into a building. */
const endBeforeBuildings = ({ pts, h, from, to }: Span, inside: (x: number, z: number) => boolean) => {
  const keep: [Point, number][] = pts.map((p, i) => [p, h[i]!]);
  let cut = 0;
  /** Walks outwards from the road and returns the last points before a wall. */
  const out = (start: number, step: 1 | -1) => {
    const list: [Point, number][] = [];
    for (let i = start; i + step >= 0 && i + step < keep.length; i += step) {
      const [a, ha] = keep[i]!, [b, hb] = keep[i + step]!;
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      for (let d = 1; d <= length; d++) {
        const t = d / length;
        if (!inside(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)) continue;
        cut++;
        const s = Math.max(0, d - 1.5) / length;
        if (s > 0) list.push([[a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s], ha + (hb - ha) * s]);
        return list;
      }
      list.push(keep[i + step]!);
    }
    return list;
  };
  const all = [...out(from, -1).reverse(), ...keep.slice(from, to + 1), ...out(to, 1)];
  const run: Run = { cls: 'path', name: '', pts: all.map(([p]) => p), h: all.map(([, v]) => v) };
  return { run, cut };
};

/**
 * Where two road decks lie on one line at one height (a bridge's two levels, a ramp leaving a highway),
 * only the wider is drawn: two would flicker through each other.
 */
const withoutCopies = (runs: readonly Run[]) => {
  interface Seg { run: number; a: Point; b: Point; ha: number; hb: number; width: number }
  const grid = new Grid<Seg>(30);
  runs.forEach(({ pts, h, cls, width = WIDTH[cls] }, run) => {
    if (!h || cls === 'path') return;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1]!, b = pts[i]!;
      grid.add({ minX: Math.min(a[0], b[0]), maxX: Math.max(a[0], b[0]), minZ: Math.min(a[1], b[1]), maxZ: Math.max(a[1], b[1]) },
        { run, a, b, ha: h[i - 1]!, hb: h[i]!, width });
    }
  });
  const rank = (width: number, run: number) => width * 1e6 - run;
  const gone = runs.map(() => new Set<number>());
  const under = (run: number, width: number, [px, pz]: Point, height: number) =>
    grid.near({ minX: px - 2, maxX: px + 2, minZ: pz - 2, maxZ: pz + 2 }).some((s) => {
      if (s.run === run || rank(s.width, s.run) <= rank(width, run)) return false;
      const dx = s.b[0] - s.a[0], dz = s.b[1] - s.a[1];
      const t = Math.max(0, Math.min(1, ((px - s.a[0]) * dx + (pz - s.a[1]) * dz) / (dx * dx + dz * dz || 1)));
      return Math.hypot(s.a[0] + dx * t - px, s.a[1] + dz * t - pz) < 1.5 && Math.abs(s.ha + (s.hb - s.ha) * t - height) < 0.3;
    });
  let covered = 0;
  const out = runs.flatMap((r, run): Run[] => {
    const { pts, h, cls, width = WIDTH[cls] } = r;
    if (!h || cls === 'path') return [r];
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1]!, b = pts[i]!;
      const all = [0, 0.25, 0.5, 0.75, 1].every((t) =>
        under(run, width, [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], h[i - 1]! + (h[i]! - h[i - 1]!) * t));
      if (all) { gone[run]!.add(i); covered += Math.hypot(b[0] - a[0], b[1] - a[1]); }
    }
    if (!gone[run]!.size) return [r];
    const parts: Run[] = [];
    let from = 0;
    for (let i = 1; i <= pts.length; i++) {
      if (i < pts.length && !gone[run]!.has(i)) continue;
      if (i - from > 1) parts.push({ ...r, pts: pts.slice(from, i), h: h.slice(from, i) });
      from = i;
    }
    return parts;
  });
  return { runs: out, covered };
};

/** Adds each run to the tiles it passes through, cut at their borders. */
export const addRoads = (tiles: TileData[], runs: readonly Run[]) => {
  for (const { cls, pts, h, width = WIDTH[cls], landmark } of runs) {
    const open = new Map<number, { pts: number[]; deck: number[] }>();
    const finish = (index: number) => {
      const line = open.get(index);
      open.delete(index);
      if (!line || line.pts.length < 4) return;
      tiles[index]!.roads.push({ pts: line.pts, cls, width, ...(h ? { deck: line.deck } : {}), ...(landmark ? { landmark } : {}) });
    };
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1]!, b = pts[i]!;
      const column = (v: number) => Math.max(0, Math.min(TILES_X - 1, Math.floor((v - WORLD_BOUNDS.minX) / TILE_SIZE)));
      const row = (v: number) => Math.max(0, Math.min(TILES_Z - 1, Math.floor((v - WORLD_BOUNDS.minZ) / TILE_SIZE)));
      for (let ix = column(Math.min(a[0], b[0])); ix <= column(Math.max(a[0], b[0])); ix++) {
        for (let iz = row(Math.min(a[1], b[1])); iz <= row(Math.max(a[1], b[1])); iz++) {
          const { ox, oz } = tileOrigin(ix, iz);
          const cut = clipSegment(a, b, { minX: ox, maxX: ox + TILE_SIZE, minZ: oz, maxZ: oz + TILE_SIZE });
          if (!cut) continue;
          const index = tileIndex(ix, iz);
          const at = (t: number): [number, number, number] => [
            Math.round((a[0] + (b[0] - a[0]) * t - ox) * 10) || 0, Math.round((a[1] + (b[1] - a[1]) * t - oz) * 10) || 0,
            h ? Math.round((h[i - 1]! + (h[i]! - h[i - 1]!) * t) * 10) || 0 : 0,
          ];
          // A line that left this tile and came back starts again.
          if (cut[0] > 0) finish(index);
          let line = open.get(index);
          if (!line) {
            const [px, pz, py] = at(cut[0]);
            open.set(index, (line = { pts: [px, pz], deck: [py] }));
          }
          const [px, pz, py] = at(cut[1]);
          if (line.pts.at(-2) !== px || line.pts.at(-1) !== pz) { line.pts.push(px, pz); line.deck.push(py); }
          if (cut[1] < 1) finish(index);
        }
      }
    }
    for (const index of [...open.keys()]) finish(index);
  }
};

/** The paved strips of road that lie on the ground, as polygons. */
export const pavedStrips = (runs: readonly Run[]): Polygon[] => runs.filter((r) => !r.h && r.cls !== 'path').flatMap(({ cls, pts }) =>
  pts.slice(1).map((b, i) => {
    const a = pts[i]!;
    const half = WIDTH[cls] / 2;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const ux = ((b[0] - a[0]) / length) * half, uz = ((b[1] - a[1]) / length) * half;
    return {
      outer: [a[0] - ux - uz, a[1] - uz + ux, b[0] + ux - uz, b[1] + uz + ux, b[0] + ux + uz, b[1] + uz - ux, a[0] - ux + uz, a[1] - uz - ux],
      holes: [],
    };
  }));
