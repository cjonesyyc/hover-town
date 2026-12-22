import { describe, expect, it } from 'vitest';
import { createFakeWorld } from '../contracts/fakeWorld.ts';
import type { Sim } from '../contracts/index.ts';
import { toInput } from './input.ts';
import { createLoop, STEP } from './loop.ts';
import { createSim } from '../sim/index.ts';
import { readOptions } from './scenes.ts';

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
    expect(readOptions('')).toMatchObject({ seed: 1, freeze: false, scene: undefined, world: 'calgary' });
  });
  it('rejects unknown scenes and bad seeds', () => {
    expect(() => readOptions('?scene=nope')).toThrow(/Unknown scene "nope".*fake/);
    expect(() => readOptions('?seed=abc')).toThrow(/seed/);
    expect(() => readOptions('?world=mars')).toThrow(/calgary, fake/);
  });
});
