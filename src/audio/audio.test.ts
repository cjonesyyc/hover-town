import { describe, expect, it, vi } from 'vitest';
import { createFakeWorld } from '../contracts/fakeWorld.ts';
import type { Chaser, GameEvent, Mission, Snapshot } from '../contracts/index.ts';
import type { ViewFrame } from '../contracts/view.ts';
import { createSim } from '../sim/index.ts';
import { createCues } from './cues.ts';
import { createHearing, doppler, nearness, side, strength } from './hearing.ts';
import { createSound } from './index.ts';
import { LEVELS, REACH } from './levels.ts';
import { loudest, peak } from './loudness.ts';
import { bake, isLoop, NAMES } from './sounds.ts';
import { LOUDNESS, make, RATE } from './synth.ts';

const world = createFakeWorld();
const first = createSim(world, 1).step({ pitch: 0, turn: 0, strafe: 0, lift: 0, tool: false, megaphone: false });
const here = { x: 0, y: 40, z: 0 };
type Change = Partial<Omit<Snapshot, 'heli'>> & { heli?: Partial<Snapshot['heli']> };
let tick = 0;
const snap = ({ heli, ...rest }: Change = {}): Snapshot => ({ ...first, tick: ++tick, missions: [], cars: new Float32Array(0), events: [], ...rest, heli: { ...first.heli, pos: here, vel: { x: 0, y: 0, z: 0 }, heading: 0, rotor: 0.6, ...heli } });
const frame = (curr: Snapshot, prev = curr): ViewFrame => ({ prev, curr, alpha: 1, events: curr.events });
const mission = (status: Mission['status'], type: Mission['type'] = 'fire'): Mission => ({ id: 4, type, status, stage: 'work', target: here, radius: 9, place: 'X', timeLeft: 9, timeLimit: 90, reward: 9, progress: 0 });
/** Sounds of one frame, after a first quiet one. */
const heard = (change: Change, before: Change = {}) => { const cues = createCues(); cues.hear(frame(snap(before)), 0); return cues.hear(frame(snap(change)), 1).map((c) => c.sound); };
const at = { x: 0, y: 0, z: 0 };

describe('the sounds themselves', () => {
  it('are clean, equally loud and close without a seam', () => {
    for (const name of NAMES) {
      const x = bake(name);
      expect(x.every(Number.isFinite), name).toBe(true);
      expect(loudest([x], RATE), name).toBeCloseTo(LOUDNESS, 0);
      let step = 0;
      for (let i = 1; i < x.length; i++) step = Math.max(step, Math.abs(x[i]! - x[i - 1]!));
      if (isLoop(name)) expect(Math.abs(x[0]! - x.at(-1)!), name).toBeLessThanOrEqual(step);
      else expect(Math.max(Math.abs(x[0]!), Math.abs(x.at(-1)!)), name).toBeLessThan(0.002);
      const key = name.replace(/\d$/, '').replace(/^(rotor|turbine).*/, '$1') as keyof typeof LEVELS;
      expect(peak([x]) * strength(LEVELS[key]), name).toBeLessThan(1);
    }
  });
  it('are measured as the standard says: a full 1 kHz tone is about −3 LUFS', () => {
    expect(loudest([make(1, (t) => Math.sin(2 * Math.PI * 997 * t))], RATE)).toBeCloseTo(-3.01, 1);
  });
  it('leave the rotor well under everything that has something to say', () => {
    for (const loud of ['crash', 'win', 'lose', 'dispatch', 'spotted', 'splash', 'orderOk'] as const) expect(LEVELS[loud] - LEVELS.rotor).toBeGreaterThanOrEqual(6);
    // Held for seconds at a time, so clearly there but never loud.
    expect(LEVELS.megaphone - LEVELS.rotor).toBeGreaterThanOrEqual(3);
    expect(LEVELS.megaphone - LEVELS.rotor).toBeLessThan(6);
  });
});

describe('what brings which sound', () => {
  it('plays each event once', () => {
    const plain = ['crash', 'bump', 'hardLanding', 'splash', 'overboard', 'scoop', 'drench', 'quench', 'ignite', 'burnt', 'board', 'unboard', 'spotted', 'lostSight', 'caught', 'tow', 'respawn'] as const;
    for (const t of plain) expect(heard({ events: [{ t, at }] }), t).toEqual([t]);
    expect(heard({ events: [{ t: 'order', ok: true, amount: 1, text: '' }] })).toEqual(['orderOk']);
    expect(heard({ events: [{ t: 'order', ok: false, amount: 0, text: '' }] })).toEqual(['orderNo']);
    expect(heard({ events: [{ t: 'bill', amount: 1, text: '' }] })).toEqual(['bill']);
    expect(heard({ events: [{ t: 'dispatch', mission: 4, text: '' }] })).toEqual(['dispatch0']);
    expect(heard({ events: [{ t: 'update', mission: 4, text: '' }] })).toEqual(['update0']);
  });
  it('tells a win from a loss, and cheers for people only', () => {
    const events: GameEvent[] = [{ t: 'missionEnd', mission: 4, text: '' }];
    expect(heard({ missions: [mission('won')], events })).toEqual(['win']);
    expect(heard({ missions: [mission('won', 'rescue')], events })).toEqual(['win', 'cheer']);
    expect(heard({ missions: [mission('lost')], events })).toEqual(['lose']);
    expect(heard({ missions: [], events })).toEqual([]);
  });
  it('lets the main thing speak: no bump in a crash, no blip on top of news', () => {
    expect(heard({ events: [{ t: 'bump', at }, { t: 'crash', at }] })).toEqual(['crash']);
    expect(heard({ events: [{ t: 'spotted', at }, { t: 'update', mission: 4, text: '' }] })).toEqual(['spotted']);
  });
  it('does not pile up when the same thing happens again at once', () => {
    const drench: GameEvent = { t: 'drench', at };
    expect(heard({ events: [drench, drench, drench] })).toEqual(['drench']);
  });
  it('keeps quiet about what happened while nobody was listening', () => {
    const cues = createCues();
    cues.hear(frame(snap()), 0);
    expect(cues.hear(frame(snap({ events: [{ t: 'crash', at }] })), 50, true)).toHaveLength(0);
    expect(cues.hear(frame(snap()), 51)).toHaveLength(0);
  });
  it('hears the ladder, a new star and a low tank, sparingly', () => {
    expect(heard({ heli: { ladder: true } })).toEqual(['ladderDown']);
    expect(heard({ heli: { ladder: false } }, { heli: { ladder: true } })).toEqual(['ladderUp']);
    expect(heard({ reputation: 41 }, { reputation: 39 })).toEqual(['star']);
    expect(heard({ reputation: 39 }, { reputation: 41 })).toEqual([]);
    const cues = createCues();
    let alerts = 0;
    for (let t = 0; t < 60; t += 0.1) alerts += cues.hear(frame(snap({ heli: { fuel: 0.15, grounded: false } })), t).length;
    expect(alerts).toBe(3);
    expect(heard({ heli: { fuel: 0.15, grounded: true } })).toEqual([]);
  });
  it('squeals when the getaway car takes a sharp bend nearby, not on a straight road', () => {
    const run = (turn: number, away: number) => {
      const cues = createCues(), out: string[] = [];
      let before = snap();
      for (let i = 0; i < 60; i++) {
        const car: Chaser = { id: 1, kind: 'getaway', body: 'car', color: 'red', pos: { x: away, y: 0, z: -i * 0.3 }, heading: (i * turn) / 60 };
        const now = snap({ chasers: [car] });
        out.push(...cues.hear(frame(now, before), i / 60).map((c) => c.sound));
        before = now;
      }
      return out;
    };
    expect(run(1.2, 20)).toEqual(['squeal']);
    expect(run(0.1, 20)).toEqual([]);
    expect(run(1.2, 900)).toEqual([]);
  });
  it('makes far things faint and near things come from their side', () => {
    const cues = createCues();
    cues.hear(frame(snap()), 0);
    const [near] = cues.hear(frame(snap({ events: [{ t: 'quench', at: { x: 40, y: 40, z: 0 } }] })), 1).slice();
    const [far] = cues.hear(frame(snap({ events: [{ t: 'quench', at: { x: -400, y: 40, z: 0 } }] })), 5).slice();
    expect(near!.gain).toBeGreaterThan(far!.gain * 8);
    expect(near!.pan).toBeGreaterThan(0.4);
    expect(far!.pan).toBeLessThan(-0.4);
  });
});

describe('the world around', () => {
  const levels = (curr: Snapshot, camera: 'chase' | 'cockpit' = 'chase', prev = curr) => {
    const h = createHearing(world);
    for (let i = 0; i < 60; i++) h.listen(frame(curr, prev), camera, 0.1);
    return (sound: string) => h.channels.filter((c) => c.sound === sound).reduce((n, c) => n + c.level, 0);
  };
  it('falls off with distance and ends', () => {
    const near = [0, 20, 60, 200, 640].map((m) => nearness(m, REACH.siren));
    expect(near[0]).toBe(1);
    for (let i = 1; i < near.length; i++) expect(near[i]).toBeLessThan(near[i - 1]!);
    expect(nearness(700, REACH.siren)).toBe(0);
    expect(side(here, 0, { x: 90, z: 0 })).toBeGreaterThan(0.5);
    expect(side(here, Math.PI, { x: 90, z: 0 })).toBeLessThan(-0.5);
    expect(Math.abs(side(here, 0, { x: 2, z: 0 }))).toBeLessThan(0.1);
    expect(doppler(40)).toBeGreaterThan(1);
    expect(doppler(-900)).toBeGreaterThan(0.85);
  });
  it('plays the rotor of the helicopter that flies, softer inside, silent on a wreck', () => {
    const hover = levels(snap());
    expect(hover('rotorMagpie')).toBeCloseTo(strength(LEVELS.rotor), 3);
    expect(hover('rotorArch')).toBe(0);
    expect(levels(snap({ heli: { model: 'chinook-arch' } }))('rotorArch')).toBeGreaterThan(0);
    expect(levels(snap(), 'cockpit')('rotorMagpie')).toBeLessThan(hover('rotorMagpie') * 0.7);
    expect(levels(snap({ heli: { wrecked: true, rotor: 0 } }))('rotorMagpie')).toBe(0);
    expect(levels(snap({ heli: { vel: { x: 0, y: 0, z: -60 } } }))('wind')).toBeGreaterThan(hover('wind') * 5);
  });
  it('the Chinook is a soft wind at a hover, well below that of fast flight', () => {
    const calm = levels(snap())('wind'), warm = levels(snap({ chinook: 1 }))('wind'), fast = levels(snap({ heli: { vel: { x: 0, y: 0, z: -60 } } }))('wind');
    expect(warm).toBeGreaterThan(calm + fast * 0.08);
    expect(warm).toBeLessThan(fast * 0.35);
  });
  it('hears water, cars, fires and sirens only near them, and sirens only in a chase', () => {
    const cars = new Float32Array(400).fill(NaN);
    for (let i = 0; i < 20; i++) cars.set([i * 4, 0, 0, 0], i * 4);
    expect(levels(snap({ cars }))('traffic')).toBeGreaterThan(0.01);
    expect(levels(snap({ cars, heli: { pos: { x: 0, y: 400, z: 0 } } }))('traffic')).toBe(0);
    const fires = [{ building: 1, at, radius: 9, heat: 1 }];
    expect(levels(snap({ fires }))('fire')).toBeGreaterThan(levels(snap({ fires, heli: { pos: { x: 0, y: 200, z: 0 } } }))('fire') * 3);
    const chasers: Chaser[] = [1, 2, 3].map((id) => ({ id, kind: 'police', body: 'car', color: 'white', pos: { x: id * 20, y: 0, z: 0 }, heading: 0 }));
    expect(levels(snap({ chasers }))('siren')).toBe(0);
    expect(levels(snap({ chasers, missions: [mission('active', 'pursuit')] }))('siren')).toBeGreaterThan(0.05);
    let wet: { x: number; z: number } | null = null;
    for (let x = -900; x < 900 && !wet; x += 20) for (let z = -900; z < 900 && !wet; z += 20) if (world.surfaceAt(x, z) === 1 && world.surfaceAt(x + 40, z) === 1) wet = { x, z };
    const y = world.heightAt(wet!.x, wet!.z);
    expect(levels(snap({ heli: { pos: { ...wet!, y: y + 8 } } }))('river')).toBeGreaterThan(0.05);
    expect(levels(snap({ heli: { pos: { ...wet!, y: y + 300 } } }))('river')).toBe(0);
  });
  it('gives finite numbers whatever comes', () => {
    const odd = snap({ cars: new Float32Array(40).fill(NaN), heli: { rotor: 1, vel: { x: 90, y: -30, z: 90 } }, chasers: [{ id: 1, kind: 'police', body: 'car', color: 'white', pos: here, heading: 0 }], missions: [mission('active', 'pursuit')] });
    const h = createHearing(world);
    for (let i = 0; i < 30; i++) h.listen(frame(odd), 'chase', 0.1);
    for (const c of h.channels) expect([c.level, c.rate, c.tone, c.pan].every(Number.isFinite), c.sound).toBe(true);
  });
});

describe('without WebAudio', () => {
  it('stays silent and never throws', () => {
    vi.stubGlobal('AudioContext', undefined);
    const sound = createSound(world);
    expect(() => { sound.wake(); sound.setVolume(0.5); sound.play(frame(snap({ events: [{ t: 'crash', at }] })), 'chase'); sound.hush(true); sound.hush(false); }).not.toThrow();
  });
  it('gives up quietly when the browser refuses', () => {
    vi.stubGlobal('AudioContext', class { constructor() { throw new Error('no device'); } });
    const sound = createSound(world);
    expect(() => { sound.wake(); sound.wake(); sound.setVolume(1); sound.play(frame(snap()), 'chase'); sound.hush(true); }).not.toThrow();
    vi.unstubAllGlobals();
  });
});
