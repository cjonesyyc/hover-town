import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

/** The sim must be repeatable and run without a browser. The headless type check catches DOM use; this catches the rest. */
export const impurities = (code: string): string[] =>
  code.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '').match(/\bMath\.random\b|\bDate\b|\bperformance\b|from ['"]three|from ['"][./]*\/(?:render|ui|audio|app)\//g) ?? [];

it('recognizes forbidden code', () => {
  expect(impurities("import * as T from 'three'; Math.random(); Date.now(); import '../sim/a.ts'; // Date")).toHaveLength(3);
  expect(impurities("import { x } from '../render/x.ts'")).toHaveLength(1);
});

it('src/sim and src/contracts are pure', () => {
  for (const dir of ['src/sim', 'src/contracts']) {
    for (const file of readdirSync(dir, { recursive: true, encoding: 'utf8' })) {
      if (!file.endsWith('.ts') || file.endsWith('.test.ts')) continue;
      expect(impurities(readFileSync(`${dir}/${file}`, 'utf8')), `${dir}/${file}`).toEqual([]);
    }
  }
});
