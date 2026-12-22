import type { Job, Reply, Result } from './worker.ts';

/** A few workers, one job each at a time, so the caller can always choose the most urgent job next. */
export class WorkerPool {
  private readonly idle: Worker[] = [];
  private readonly all: Worker[] = [];
  constructor(size = Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 2) - 2))) {
    for (let i = 0; i < size; i++) this.all.push(new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }));
    this.idle.push(...this.all);
  }
  get size(): number { return this.all.length; }
  /** Never start more jobs at once than `size`. */
  run(job: Job, transfer: Transferable[] = []): Promise<Result> {
    const worker = this.idle.pop();
    if (!worker) return Promise.reject(new Error('No idle tile worker'));
    return new Promise((resolve, reject) => {
      worker.onmessage = ({ data }: MessageEvent<Reply>) => {
        this.idle.push(worker);
        'result' in data ? resolve(data.result) : reject(new Error(`Tile build failed: ${data.error}`));
      };
      worker.onerror = (e) => reject(new Error(`Tile worker failed: ${e.message || 'could not start'}`));
      worker.postMessage(job, transfer);
    });
  }
  dispose(): void { for (const w of this.all) w.terminate(); this.idle.length = 0; }
}
