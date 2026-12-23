import { describe, expect, it } from 'vitest';
import { createFakeWorld } from '../contracts/fakeWorld.ts';
import type { Sim } from '../contracts/index.ts';
import { toInput } from './input.ts';
import { createKeeper } from './keeper.ts';
import { createLoop, STEP } from './loop.ts';
import { createSim } from '../sim/index.ts';
import { readOptions } from './scenes.ts';
import { createSettings } from './settings.ts';

const idle = toInput(new Set());
const world = createFakeWorld();

/** Every step emits one event, so lost events are easy to spot. */
const counting = (): Sim => {
  const real = createSim(world, 1);
  return { save: real.save, step: (i) => ({ ...real.step(i), events: [{ t: 'splash', at: { x: 0, y: 0, z: 0 } }] }) };
};

describe('loop', () => {
  it('runs 60 steps a second at 30, 60 and 144 Hz, and keeps every event', () => {
    for (const hz of [30, 60, 144]) {
      const advance = createLoop(counting(), () => idle);
      let frame = advance(0);
      const start = frame.curr.tick;
      let events = frame.events.length;
      for (let i = 0; i < hz * 2; i++) { frame = advance(1 / hz); events += frame.events.length; }
      expect(Math.abs(frame.curr.tick - start - 120)).toBeLessThanOrEqual(1);
      expect(events).toBe(frame.curr.tick);
    }
  });
  it('drops time after a long pause and keeps alpha in range', () => {
    const advance = createLoop(counting(), () => idle);
    const before = advance(0).curr.tick;
    const after = advance(60);
    expect(after.curr.tick - before).toBeLessThanOrEqual(5);
    const partial = advance(STEP / 2);
    expect(partial.alpha).toBeCloseTo(0.5);
    expect(partial.events).toHaveLength(0);
  });
});

describe('input', () => {
  it('maps keys to the documented directions', () => {
    expect(toInput(new Set(['KeyW', 'KeyD', 'KeyE', 'Space', 'KeyF']))).toEqual({ pitch: 1, turn: 1, strafe: 1, lift: 1, tool: true, megaphone: false });
    expect(toInput(new Set(['KeyW', 'KeyS'])).pitch).toBe(0);
  });
  it('reads a gamepad with a dead zone and never exceeds 1', () => {
    const pad = { axes: [0.1, -1, 0, 0], buttons: [] };
    expect(toInput(new Set(['KeyW']), pad)).toMatchObject({ pitch: 1, turn: 0 });
  });
});

describe('page options', () => {
  it('reads scene, seed and freeze', () => {
    expect(readOptions('?scene=fake-river&seed=7&freeze=1')).toMatchObject({ seed: 7, freeze: true, scene: { fixed: { fov: 60 } } });
    expect(readOptions('?scene=cockpit')).toMatchObject({ world: 'calgary', scene: { follow: 'cockpit' } });
    expect(readOptions('?scene=fake').world).toBe('fake');
    expect(readOptions('?world=fake').world).toBe('fake');
    expect(readOptions('')).toMatchObject({ seed: undefined, career: true, freeze: false, scene: undefined, world: 'calgary' });
  });
  it('keeps test pages away from the saved career', () => {
    for (const search of ['?seed=1', '?world=fake', '?scene=chase', '?freeze=1']) expect(readOptions(search)).toMatchObject({ career: false });
    expect(readOptions('?world=fake').seed).toBe(1);
  });
  it('opens with the title screen only for a career', () => {
    expect(readOptions('').title).toBe(true);
    for (const search of ['?play=1', '?seed=1', '?world=fake', '?scene=chase', '?freeze=1']) expect(readOptions(search).title).toBe(false);
  });
  it('rejects unknown scenes and bad seeds', () => {
    expect(() => readOptions('?scene=nope')).toThrow(/Unknown scene "nope".*fake/);
    expect(() => readOptions('?seed=abc')).toThrow(/seed/);
    expect(() => readOptions('?world=mars')).toThrow(/calgary, fake/);
  });
});

describe('keeper', () => {
  const memory = () => {
    const kept = new Map<string, string>();
    return { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); }, removeItem: (k: string) => { kept.delete(k); } };
  };
  const sim = { save: () => 'career' };
  it('saves on news and every ten seconds, and forgets when asked', () => {
    const keeper = createKeeper(memory);
    const store = memory(), same = createKeeper(() => store);
    expect(keeper.load()).toBeUndefined();
    same.watch(10, [], sim);
    expect(same.load()).toBeUndefined();
    same.watch(11, [{ t: 'order', ok: true, amount: 5, text: '' }], sim);
    expect(same.load()).toBe('career');
    same.forget();
    same.watch(300, [], sim);
    expect(same.load()).toBeUndefined();
    same.watch(620, [], sim);
    expect(same.load()).toBe('career');
  });
  it('lets only the newest tab save', () => {
    const store = memory(), old = createKeeper(() => store);
    old.store('early');
    const newer = createKeeper(() => store);
    expect(newer.load()).toBe('early');
    newer.store('late');
    old.store('stale');
    expect([newer.load(), old.replaced(), newer.replaced()]).toEqual(['late', true, false]);
  });
  it('plays on when the browser refuses storage', () => {
    const keeper = createKeeper(() => { throw new Error('blocked'); });
    expect(() => { keeper.watch(700, [], sim); keeper.forget(); keeper.store('x'); }).not.toThrow();
    expect(keeper.load()).toBeUndefined();
  });
});

describe('settings', () => {
  const memory = (kept: string | null = null) => ({ getItem: () => kept, setItem: (_: string, v: string) => { kept = v; } });
  it('steps, mutes and remembers', () => {
    const store = memory(), volume = createSettings(() => store);
    expect(volume.words()).toBe('SOUND 100%');
    volume.turn(true);
    for (let i = 0; i < 4; i++) volume.turn(false);
    expect([volume.loudness(), volume.words()]).toEqual([0.6, 'SOUND 60%']);
    volume.mute();
    const later = createSettings(() => store);
    expect([later.loudness(), later.words()]).toEqual([0, 'SOUND OFF']);
    later.mute();
    expect(later.loudness()).toBe(0.6);
    later.mute();
    later.turn(true);
    expect(later.loudness()).toBe(0.7);
  });
  it('keeps the shaking, and knows nothing of it in older settings', () => {
    const store = memory('{"level":0.4,"muted":false}'), settings = createSettings(() => store);
    expect(settings.now()).toEqual({ volume: 0.4, muted: false, shake: true });
    settings.change({ shake: false });
    settings.change({ volume: 7 });
    expect(createSettings(() => store).now()).toEqual({ volume: 1, muted: false, shake: false });
  });
  it('always finds a way back from silence', () => {
    const volume = createSettings(() => memory());
    for (let i = 0; i < 12; i++) volume.turn(false);
    expect(volume.loudness()).toBe(0);
    volume.mute();
    expect(volume.loudness()).toBe(0.5);
  });
  it('survives blocked or damaged storage', () => {
    for (const open of [() => { throw new Error('blocked'); }, () => memory('{"level":9}'), () => memory('nonsense')]) {
      const volume = createSettings(open);
      expect(volume.loudness()).toBe(1);
      expect(() => volume.mute()).not.toThrow();
    }
  });
});
