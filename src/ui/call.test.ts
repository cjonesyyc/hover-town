import { describe, expect, it } from 'vitest';
import type { GameEvent, Mission } from '../contracts/index.ts';
import { callInWords, clock, compass, currentCall, orders, showDistance } from './call.ts';
import { HALF_H, HALF_W, isBehind, placePointer, type Bearing, type Place } from './pointer.ts';
import { createRadio, wrap } from './radio.ts';

const call: Mission = {
  id: 1, type: 'medevac', stage: 'reach', target: { x: 300, y: 0, z: -400 }, radius: 25, place: 'Beltline', timeLeft: 61.2, timeLimit: 180, reward: 1120, status: 'active', progress: 0,
};
const here = { x: 0, y: 50, z: 0 };

describe('call in words', () => {
  it('says what to do, where, how far and how long', () => {
    expect(callInWords(call, here)).toBe('LAND NEAR THE PATIENT. BELTLINE, 500 M. 1:02 LEFT');
    expect(callInWords({ ...call, status: 'won' }, here)).toMatch(/\+\$1,120/);
    expect(callInWords({ ...call, status: 'lost' }, here)).toMatch(/LOST.*NO PAY/);
    for (const type of ['medevac', 'fire', 'jam'] as const) for (const stage of ['reach', 'board', 'deliver', 'unload', 'work'] as const) expect(orders({ type, stage }).length).toBeLessThan(33);
  });
  it('shows clocks, distances and directions', () => {
    expect([0, 0.2, 59.9, 125].map(clock)).toEqual(['0:00', '0:01', '1:00', '2:05']);
    expect([3, 42, 123, 994, 996, 6120].map(showDistance)).toEqual(['HERE', '40 M', '120 M', '990 M', '1.0 KM', '6.1 KM']);
    expect([0, Math.PI / 2, -Math.PI / 2, 6.2].map(compass)).toEqual(['N', 'E', 'W', 'N']);
  });
  it('prefers an active call to one that has ended', () => {
    const won = { ...call, id: 2, status: 'won' as const };
    expect([currentCall([]), currentCall([won]), currentCall([won, call])]).toEqual([null, won, call]);
  });
});

describe('radio', () => {
  const say = (text: string): GameEvent => ({ t: 'update', mission: 1, text });
  const bump: GameEvent = { t: 'bump', at: here };
  it('shows every dispatcher line in full, in order and long enough, whatever else happens', () => {
    const radio = createRadio();
    const said = ['Bridgeland: he raced a goose. Goose won.', 'Close! They cannot hobble that far.', 'Coming! Keep it on the ground, please.', 'Delivered! He wants to fly again tomorrow.'];
    const seen = new Map<string, number>();
    for (let tick = 0; tick < 4000; tick++) {
      const events = tick === 5 ? said.map(say) : tick % 50 === 0 && tick < 600 ? [bump] : [];
      radio.hear(events, tick, 26, 1);
      const words = radio.at(tick)?.lines.join(' ');
      if (words) seen.set(words, (seen.get(words) ?? 0) + 1);
    }
    expect([...seen.keys()].filter((s) => !s.startsWith('BUMP')).join(' ')).toBe(said.join(' ').toUpperCase());
    for (const [words, ticks] of seen) if (!words.startsWith('BUMP')) expect(ticks).toBeGreaterThanOrEqual(90 + (words.length - 1) * 3);
  });
  it('wraps at words and cuts only what cannot fit', () => {
    expect(wrap('LAND CLOSE BY AND WAIT', 10)).toEqual(['LAND CLOSE', 'BY AND', 'WAIT']);
    expect(wrap('ABCDEFGH I', 4)).toEqual(['ABCD', 'EFGH', 'I']);
  });
});

describe('pointer', () => {
  const W = 427, H = 240, area = { left: 4, top: 42, right: 423, bottom: 184 };
  const at = (b: Partial<Bearing>): Place =>
    placePointer({ on: true, x: 0, y: 0, ahead: true, right: 0, up: 0, back: 0, distance: 500, drop: 0, dash: 0, ...b }, W, H, W / 2, 94, area, { x: 0, y: 0, turn: 0, seen: false });
  it('sits over a target in the picture and at the edge otherwise', () => {
    expect(at({ x: 0, y: 0 })).toMatchObject({ seen: true, turn: 8 });
    expect(at({ x: 3 })).toMatchObject({ seen: false, x: area.right - HALF_W });
    // Hidden by the panel counts as out of the picture.
    expect(at({ x: 0, y: -0.8 })).toMatchObject({ seen: false, y: area.bottom - HALF_H, turn: 8 });
  });
  it('points down for something behind and to the side for something beside', () => {
    expect(at({ ahead: false, right: 1, up: 30, back: 900 })).toMatchObject({ turn: 8, y: area.bottom - HALF_H });
    expect(at({ ahead: false, right: -500, up: 0, back: 1 })).toMatchObject({ turn: 12, x: area.left + HALF_W });
  });
  it('works for a camera looking straight down', () => {
    // Up in the picture is ahead. Something ahead and higher than the camera is a little behind its lens.
    const view = { ahead: false, right: 0, up: 1000, back: 30 };
    expect(at(view)).toMatchObject({ turn: 0, y: area.top + HALF_H });
    expect(at({ ...view, up: -1000 })).toMatchObject({ turn: 8, y: area.bottom - HALF_H });
    const bearing: Bearing = { on: true, x: 0, y: 0, distance: 1000, drop: -30, dash: 0, ...view };
    expect([isBehind(bearing), isBehind({ ...bearing, up: -40, back: 900 })]).toEqual([false, true]);
  });
  it('stays above the cockpit instruments', () => {
    const p = at({ ahead: false, right: 1, up: 0, back: 900, dash: 0.5 });
    expect(p.y + HALF_H).toBeLessThanOrEqual(94 + 0.25 * H);
  });
  it('never leaves its area', () => {
    for (let a = 0; a < 6.3; a += 0.05) for (const up of [-300, 0, 300]) {
      const p = at({ ahead: false, right: Math.sin(a) * 500, up, back: Math.abs(Math.cos(a)) * 500 });
      expect(p.x >= area.left + HALF_W && p.x <= area.right - HALF_W && p.y >= area.top + HALF_H && p.y <= area.bottom - HALF_H).toBe(true);
    }
  });
});
