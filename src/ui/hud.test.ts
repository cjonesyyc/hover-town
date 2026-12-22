import { expect, it } from 'vitest';
import { fit, glyphRows, plain, textWidth } from './font.ts';
import { landingWord, showHeight, warnings } from './hud.ts';

it('has seven rows for every letter it can draw', () => {
  for (const c of "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.,:;-+/!?%$'\"()&#=<>↓↑") {
    const rows = glyphRows(c);
    expect(rows, c).toHaveLength(7);
    expect(rows.every((r) => r >= 0 && r < 32), c).toBe(true);
  }
});
it('prepares text for the panel', () => {
  expect(plain('Café Beltline – 9th ~')).toBe('CAFE BELTLINE - 9TH ?');
  expect(textWidth('AB')).toBe(11);
  expect(fit('DELIVER THE PATIENT NOW', 100)).toBe('DELIVER THE..');
  expect(fit('SHORT', 100)).toBe('SHORT');
});
it('warns in words', () => {
  const ok = { fuel: 1, damage: 0, wrecked: false };
  expect(warnings(ok)).toEqual([]);
  expect(warnings({ ...ok, fuel: 0.1, damage: 80 })).toHaveLength(2);
  expect(warnings({ ...ok, fuel: 0 })[0]).toMatch(/NO FUEL/);
  expect(warnings({ fuel: 0, damage: 100, wrecked: true })).toEqual([expect.stringMatching(/CRASHED/)]);
  expect([1, 5, 8].map(landingWord)).toEqual(['GENTLE', 'HARD', 'DANGER']);
  expect([4.24, 9.97, 132.4].map(showHeight)).toEqual(['4.2', '10', '132']);
});
