// A square-cell index over boxes, so lookups touch only what is nearby.
import type { Box } from './geo.ts';

export class Grid<T> {
  private readonly cells = new Map<number, T[]>();
  private readonly size: number;
  constructor(size: number) { this.size = size; }

  private each(box: Box, visit: (key: number) => void) {
    for (let a = Math.floor(box.minX / this.size); a <= Math.floor(box.maxX / this.size); a++) {
      for (let b = Math.floor(box.minZ / this.size); b <= Math.floor(box.maxZ / this.size); b++) visit(a * 100_000 + b);
    }
  }

  add(box: Box, item: T) {
    this.each(box, (key) => {
      const list = this.cells.get(key);
      if (list) list.push(item);
      else this.cells.set(key, [item]);
    });
  }

  /** Items whose cells touch the box, each once, in a repeatable order. */
  near(box: Box): T[] {
    const found = new Set<T>();
    this.each(box, (key) => this.cells.get(key)?.forEach((item) => found.add(item)));
    return [...found];
  }
}
