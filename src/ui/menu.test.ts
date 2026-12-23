import { describe, expect, test } from 'vitest';
import { glyphRows, plain, textWidth } from './font.ts';
import { callsInWords, CONTROLS, dollars, fileName, LICENCE, loss, nextFocus, starsInWords, TIP } from './menuText.ts';
import { NAME } from './name.ts';

describe('menu', () => {
  test('the licence line is the required one, letter by letter', () => {
    expect(LICENCE).toBe('Contains information licensed under the Open Government Licence – City of Calgary.');
  });
  test('every key of the game is explained', () => {
    const keys = CONTROLS.flatMap((s) => s.lines.flatMap(([k]) => k));
    for (const k of ['W', 'A', 'S', 'D', 'Q', 'E', 'SPACE', 'SHIFT', 'F', 'M', 'C', 'V', 'N', 'TAB', 'ESC', '0', '-', '=', '1', '9']) expect(keys).toContain(k);
  });
  test('all pixel words can be drawn, and the lines fit half a page', () => {
    for (const text of [NAME, TIP, ...CONTROLS.flatMap((s) => [s.title, ...s.lines.flatMap(([k, does]) => [...k, does])])]) {
      for (const c of plain(text)) expect(c === ' ' || glyphRows(c).length === 7, text).toBe(true);
      expect(plain(text)).not.toContain('?');
    }
    for (const s of CONTROLS) for (const [keys, does] of s.lines) if (!does.includes('LOOK')) expect(keys.reduce((w, k) => w + textWidth(k) + 10, 0) + 5 + textWidth(does), does).toBeLessThanOrEqual(168);
  });
  test('a career in words', () => {
    expect(loss({ money: 12400, reputation: 64, calls: 17 })).toBe('$12,400, 3 STARS AND 17 CALLS');
    expect([callsInWords(1), starsInWords(20), starsInWords(19), dollars(-250)]).toEqual(['1 CALL', '1 STAR', '0 STARS', '-$250']);
  });
  test('the file is named after the game and the day', () => {
    expect(fileName(new Date(2026, 0, 5))).toBe('hover-town-career-2026-01-05.json');
  });
  test('the focus goes round', () => {
    expect([nextFocus(2, 3, false), nextFocus(0, 3, true), nextFocus(-1, 3, false), nextFocus(-1, 3, true), nextFocus(0, 3, false)]).toEqual([0, 2, 0, 2, 1]);
  });
});
