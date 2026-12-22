import type { PlacedBuilding, TileData } from '../../contracts/index.ts';
import { buildSkyline, buildTile, type TileMesh } from './build.ts';
import { paintGround, type GroundJob } from './paint.ts';
import type { MeshData } from './writer.ts';

export type Job =
  | { type: 'tile'; tile: TileData; ground: GroundJob; grid: Float32Array; size: number }
  | { type: 'paint'; ground: GroundJob; size: number }
  | { type: 'skyline'; skyline: readonly PlacedBuilding[] };
export interface Result {
  mesh?: TileMesh;
  ground?: Uint8Array<ArrayBuffer>;
  skyline?: MeshData[];
  /** Milliseconds of geometry and of painting. */
  build: number;
  paint: number;
}
export type Reply = { result: Result } | { error: string };

const run = (job: Job): Result => {
  const t0 = performance.now();
  if (job.type === 'skyline') return { skyline: buildSkyline(job.skyline), build: performance.now() - t0, paint: 0 };
  const mesh = job.type === 'tile' ? buildTile(job.tile, job.grid, job.ground.nearby) : undefined;
  const t1 = performance.now();
  const ground = paintGround(job.ground, job.size);
  return { ...(mesh && { mesh }), ground, build: t1 - t0, paint: performance.now() - t1 };
};

const buffersOf = ({ mesh, ground, skyline }: Result): ArrayBuffer[] =>
  [ground, mesh?.terrain.position, mesh?.terrain.shade, mesh?.trees, ...[mesh?.solid, ...(skyline ?? [])].flatMap((m) => (m ? [m.position, m.uv, m.tint, m.index] : []))]
    .flatMap((a) => (a ? [a.buffer] : []));

self.onmessage = ({ data }: MessageEvent<Job>) => {
  let reply: Reply;
  try { reply = { result: run(data) }; } catch (e) { reply = { error: e instanceof Error ? e.message : String(e) }; }
  self.postMessage(reply, { transfer: 'result' in reply ? buffersOf(reply.result) : [] });
};
