import { describe, expect, it } from 'vitest';
import type { GameEvent, Mission } from '../contracts/index.ts';
import { advice, callInWords, clock, compass, createPicker, orders, showDistance, underBridge, waterFirst, whichCall, type Situation } from './call.ts';
import { HALF_H, HALF_W, isBehind, placePointer, type Bearing, type Place } from './pointer.ts';
import { createRadio, wrap } from './radio.ts';

const call: Mission = {
  id: 1, type: 'medevac', stage: 'reach', target: { x: 300, y: 0, z: -400 }, radius: 25, place: 'Beltline', timeLeft: 61.2, timeLimit: 180, reward: 1120, status: 'active', progress: 0,
};
const here = { x: 0, y: 50, z: 0 };
const now: Situation = { pos: here, water: 0, pouring: false, shouting: false, filling: false, overWater: false, blind: false, river: { x: -400, z: 0 } };

describe('call in words', () => {
  it('says what to do, where, how far and how long', () => {
    expect(callInWords(call, now)).toBe('LAND NEAR THE PATIENT. BELTLINE, 500 M. 1:02 LEFT');
    expect(callInWords({ ...call, status: 'won' }, now)).toMatch(/\+\$1,120/);
    expect(callInWords({ ...call, status: 'lost' }, now)).toMatch(/LOST.*NO PAY/);
    for (const type of ['medevac', 'fire', 'jam'] as const) for (const stage of ['reach', 'board', 'deliver', 'unload', 'work'] as const) expect(orders({ type, stage }).length).toBeLessThan(33);
  });
  it('shows clocks, distances and directions', () => {
    expect([0, 0.2, 59.9, 125].map(clock)).toEqual(['0:00', '0:01', '1:00', '2:05']);
    expect([3, 42, 123, 994, 996, 6120].map(showDistance)).toEqual(['HERE', '40 M', '120 M', '990 M', '1.0 KM', '6.1 KM']);
    expect([0, Math.PI / 2, -Math.PI / 2, 6.2].map(compass)).toEqual(['N', 'E', 'W', 'N']);
  });
  it('names the key and the river for fires and jams', () => {
    const fire = { ...call, type: 'fire' as const }, jam = { ...call, type: 'jam' as const };
    expect(advice(fire, now)).toEqual(['FILL THE BUCKET WITH WATER', 'FLY TO THE RIVER, THEN LOWER THE BUCKET']);
    // Over the bank it must not say to go down yet, however near the river is.
    expect(advice(fire, { ...now, river: { x: 5, z: 5 } })[1]).toMatch(/^MOVE OVER THE RIVER/);
    expect(advice(fire, { ...now, overWater: true, river: { x: 5, z: 5 } })).toEqual([expect.stringMatching(/^LOWER THE BUCKET/), expect.stringMatching(/HOLD SHIFT/)]);
    expect(advice(fire, { ...now, overWater: true, water: 0.4, filling: true })[0]).toMatch(/^HOLD STILL/);
    expect(advice({ ...fire, progress: 0.2 }, now)[0]).toBe('GET MORE WATER. FIRE 20% OUT');
    // From the cockpit, what is below can only be seen by looking down.
    for (const s of [{ ...now, overWater: true }, { ...now, filling: true }, { ...now, river: { x: 5, z: 5 } }]) expect(advice(fire, { ...s, blind: true })[1]).toMatch(/HOLD V TO LOOK DOWN/);
    expect(advice({ ...fire, stage: 'work', target: here }, { ...now, water: 1, blind: true })[1]).toMatch(/HOLD V TO LOOK DOWN/);
    expect(advice(fire, { ...now, water: 0.4, filling: true })[1]).toMatch(/^40% FULL/);
    expect(advice(fire, { ...now, water: 1 })).toEqual([expect.stringMatching(/TO THE FIRE/), expect.stringMatching(/HOLD F/)]);
    expect(advice({ ...fire, stage: 'work', target: here }, { ...now, water: 1 })[0]).toMatch(/HOLD F/);
    expect(advice(jam, now)[1]).toMatch(/HOLD M/);
    expect(advice({ ...jam, stage: 'work', target: here }, now)[0]).toMatch(/HOLD M/);
    // Both lines must fit the card.
    for (const m of [fire, jam]) for (const stage of ['reach', 'work'] as const) for (const water of [0, 0.5]) for (const filling of [true, false]) for (const x of [-400, 5, -4000]) for (const target of [here, call.target]) for (const overWater of [true, false]) for (const blind of [true, false]) {
      const [todo, how] = advice({ ...m, stage, target, progress: 1 }, { ...now, water, filling, overWater, blind, river: { x, z: 0 } });
      expect(todo.length).toBeLessThan(32);
      expect(how.length).toBeLessThan(42);
    }
  });
  it('leads to the water first while the bucket is empty, then to the fire', () => {
    const fire = { ...call, type: 'fire' as const };
    expect(waterFirst(now)).toBe(now.river);
    expect(waterFirst({ ...now, water: 0.3, filling: true })).toBe(now.river);
    expect(waterFirst({ ...now, water: 0.3 })).toBeNull();
    expect(callInWords(fire, now)).toMatch(/BELTLINE, WATER 400 M\./);
    expect(callInWords(fire, { ...now, water: 1 })).toMatch(/BELTLINE, 500 M\./);
  });
  it('stays with one call until N is pressed or it is gone, and shows how it ended', () => {
    const picker = createPicker();
    const list = [1, 2, 3].map((id) => ({ ...call, id }));
    expect(picker.current([])).toBeNull();
    expect(picker.current(list)!.id).toBe(1);
    const seen = [0, 0, 0].map(() => { picker.next(list); return picker.current(list)!.id; });
    expect(seen).toEqual([2, 3, 1]);
    picker.next(list);
    const won = list.map((m) => (m.id === 2 ? { ...m, status: 'won' as const } : m));
    expect(picker.current(won)).toMatchObject({ id: 2, status: 'won' });
    expect(whichCall(won, won[1]!)).toMatch(/N FOR YOUR OTHER CALLS/);
    expect(picker.current(won.filter((m) => m.id !== 2))!.id).toBe(1);
    expect(whichCall(list, list[1]!)).toMatch(/CALL 2 OF 3/);
    expect(whichCall([call], call)).toBe('');
    // A finished call never hides a running one from a pilot who has not chosen.
    expect(createPicker().current([{ ...call, id: 9, status: 'lost' }, call])!.id).toBe(1);
  });
});

describe('rescue and chase in words', () => {
  const raft: Mission = { ...call, type: 'rescue', radius: 8, target: { x: 0, y: 0, z: -20 } }, low = { x: 0, y: 14, z: 0 };
  const car: Mission = { ...call, type: 'pursuit', radius: 300, clue: 'red van' };
  it('leads to the raft, then down to it, and counts who is aboard', () => {
    expect(advice({ ...raft, target: call.target }, now)[0]).toBe('FLY TO THE RAFT');
    expect(advice(raft, { ...now, pos: low, heading: 0 })).toEqual(['HOVER LOW, RIGHT ABOVE THE RAFT', 'RAFT IS 20 M AHEAD']);
    expect([Math.PI / 2, Math.PI, 4.71].map((heading) => advice(raft, { ...now, pos: low, heading })[1])).toEqual(['RAFT IS 20 M TO THE LEFT', 'RAFT IS 20 M BEHIND YOU', 'RAFT IS 20 M TO THE RIGHT']);
    expect(advice({ ...raft, target: here }, { ...now, gap: 5 })[0]).toMatch(/GO DOWN/);
    expect(advice({ ...raft, target: here }, { ...now, gap: 5, blind: true })[1]).toMatch(/HOLD V TO LOOK DOWN/);
    expect(advice({ ...raft, stage: 'board' }, { ...now, climbing: true, aboard: 1, waiting: 2 })[1]).toBe('1 ABOARD, 2 STILL TO COME');
    expect(advice({ ...raft, stage: 'deliver' }, { ...now, pos: low })[0]).toBe('LAND IN THE CIRCLE ON THE BANK');
  });
  it('says how to get back to the raft while boarding, when nobody is on the ladder', () => {
    const board: Mission = { ...raft, stage: 'board', target: here }, back = { ...now, aboard: 1, waiting: 2 };
    expect(advice(board, { ...back, climbing: true, gap: 5 })[0]).toBe('HOLD STILL! THEY ARE CLIMBING UP');
    expect(advice(board, { ...back, gap: 5 })).toEqual(advice({ ...board, stage: 'reach' }, { ...back, gap: 5 }));
    expect(advice(board, { ...back, gap: 5 })[0]).toMatch(/^GO DOWN/);
    expect(advice({ ...board, target: raft.target }, { ...back, pos: low, heading: 0, gap: 2 })).toEqual(['HOVER LOW, RIGHT ABOVE THE RAFT', 'RAFT IS 20 M AHEAD']);
    expect(advice(board, { ...back, gap: 0 })).toEqual(['HOLD STILL, RIGHT ABOVE THE RAFT', '1 ABOARD, 2 STILL TO COME']);
  });
  it('waits for a raft that is under a bridge', () => {
    const deck = [{ a: { x: -50, y: 12, z: 0 }, b: { x: 50, y: 12, z: 0 }, width: 20 }], water = { x: 5, y: 0, z: 6 };
    expect(underBridge(deck, water, here)).toBe(true);
    expect(underBridge(deck, water, { ...here, y: 8 })).toBe(false);
    // Too low to fly under, so waiting is right wherever the helicopter is.
    const low = deck.map((d) => ({ ...d, a: { ...d.a, y: 6 }, b: { ...d.b, y: 6 } }));
    expect(underBridge(low, water, { ...here, y: 4 })).toBe(true);
    expect(underBridge(deck, { ...water, z: 13 }, here)).toBe(false);
    expect(underBridge(deck, { ...water, x: 53 }, here)).toBe(false);
    for (const stage of ['reach', 'board'] as const) expect(advice({ ...raft, stage, target: here }, { ...now, covered: true, gap: 40 })).toEqual(['THE RAFT IS UNDER THE BRIDGE', 'WAIT FOR IT TO COME OUT']);
    expect(advice({ ...raft, target: call.target }, { ...now, covered: true })[0]).toBe('FLY TO THE RAFT');
  });
  it('tells a pilot in the cockpit to look down for a car close below', () => {
    const below: Mission = { ...car, stage: 'work', progress: 0.6, target: { x: 0, y: 0, z: -20 } };
    expect(advice(below, { ...now, blind: true })[1]).toBe('POLICE COMING: 60%. V LOOKS DOWN');
    expect(advice(below, now)[1]).toBe('POLICE ARE ON THEIR WAY: 60%');
    expect(advice({ ...below, target: { x: 0, y: 0, z: -200 } }, { ...now, blind: true })[1]).toBe('POLICE ARE ON THEIR WAY: 60%');
  });
  it('says what car to look for, and never where it is until it is seen', () => {
    expect(callInWords(car, now)).toMatch(/^LOOK FOR A RED VAN\. FLY TO THE BIG CIRCLE.*CIRCLE 200 M\./);
    expect(callInWords({ ...car, target: { x: 90, y: 0, z: 0 } }, now)).toMatch(/IN THIS CIRCLE\. WHITE STRIPE\. .*IN THE CIRCLE\./);
    expect(callInWords({ ...car, target: { x: 90, y: 0, z: 0 } }, now)).not.toMatch(/ \d+ M/);
    expect(advice({ ...car, clue: 'yellow car', target: here }, now)[1]).toMatch(/BLACK STRIPE/);
    expect(advice({ ...car, stage: 'work', progress: 0.6 }, now)).toEqual(['KEEP THE RED VAN IN SIGHT', 'POLICE ARE ON THEIR WAY: 60%']);
    expect(advice(car, { ...now, lost: true })).toEqual(['FIND THE RED VAN AGAIN', expect.stringMatching(/^LOST IT!/)]);
  });
  it('remembers that a car had been found', () => {
    const picker = createPicker();
    picker.current([car]);
    expect(picker.lost(car)).toBe(false);
    picker.current([{ ...car, stage: 'work' }]);
    expect([picker.lost({ ...car, stage: 'work' }), picker.lost(car), picker.lost({ ...car, id: 2 }), picker.lost({ ...car, id: 2, progress: 0.1 })]).toEqual([false, true, false, true]);
  });
  it('fits the card, whatever the clue', () => {
    for (const m of [raft, { ...car, clue: 'yellow pickup truck' }]) for (const stage of ['reach', 'board', 'deliver', 'unload', 'work'] as const) for (const target of [here, { x: 20, y: 0, z: 0 }, call.target]) for (const progress of [0, 1]) for (const blind of [true, false]) for (const gap of [0, 9]) {
      const [todo, how] = advice({ ...m, stage, target, progress }, { ...now, blind, gap, aboard: 4, waiting: 4 });
      expect(todo.length, todo).toBeLessThan(36);
      expect(how.length, how).toBeLessThan(42);
    }
  });
});

describe('radio', () => {
  const say = (text: string): GameEvent => ({ t: 'update', mission: 1, text });
  const bump: GameEvent = { t: 'bump', at: here };
  it('leaves somebody falling off the ladder to the mission', () => {
    const radio = createRadio();
    radio.hear([{ t: 'overboard', at: here }], 1, 40, 2);
    expect(radio.at(1)).toBeNull();
  });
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
  it('names the place when several calls run, but never twice', () => {
    const radio = createRadio(), heard: string[] = [];
    radio.hear([say('Road is clear!'), say('Beltline: hurt knee.'), { t: 'order', ok: true, amount: 0, text: 'Tank is full.' }], 0, 60, 1, () => 'Beltline');
    for (let tick = 0; tick < 2000; tick++) { const line = radio.at(tick)?.lines[0]; if (line && line !== heard.at(-1)) heard.push(line); }
    expect(heard).toEqual(['BELTLINE: ROAD IS CLEAR!', 'BELTLINE: HURT KNEE.', 'TANK IS FULL.']);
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
