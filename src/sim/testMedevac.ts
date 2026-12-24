import type { Mission, World } from '../contracts/index.ts';
import { createDeckFinder, createPrismFinder } from './buildings.ts';
import { landingSpots } from './missions/site.ts';
import { flyTo, type pilot } from './testPilot.ts';

type Pilot = ReturnType<typeof pilot>;
export const call = (p: Pilot): Mission | undefined => p.last.missions[0];
/** Radio lines so far of one kind. */
export const lines = (p: Pilot, t: 'dispatch' | 'update' | 'missionEnd') => p.events.flatMap((e) => (e.t === t ? [e.text] : []));

export const waitForCall = (p: Pilot): Mission => {
  for (let i = 0; i < 90 * 60 && call(p)?.status !== 'active'; i++) p.fly(1 / 60);
  return call(p)!;
};
/** Holds the controls until the call reaches a stage or ends. */
export const until = (p: Pilot, stage: Mission['stage'] | 'over', seconds = 30): boolean => {
  const there = () => (stage === 'over' ? call(p)?.status !== 'active' : call(p)?.stage === stage);
  for (let i = 0; i < seconds * 60 && !there(); i++) p.fly(1 / 60);
  return there();
};
/** The landing spot nearest to the patient. */
export const spotFor = (p: { world: World }, { target }: Mission) => {
  const parts = createPrismFinder(p.world), decks = createDeckFinder(p.world);
  const spots = landingSpots({ world: p.world, findPrisms: (x, z, r) => [...parts(x, z, r), ...decks(x, z, r)] }, target.x, target.z);
  const far = (s: { x: number; z: number }) => Math.hypot(s.x - target.x, s.z - target.z);
  return spots.reduce((a, b) => (far(a) <= far(b) ? a : b));
};
/** Up, across at a safe height, and down onto a spot, which is on a roof when its `y` says so. */
export const hop = (p: Pilot, to: { x: number; y?: number; z: number }, height: number, speed?: number): boolean => {
  const { x, z } = p.heli.pos;
  const cruise = Math.max(p.world.heightAt(x, z), p.world.heightAt(to.x, to.z)) + height, ground = Math.max(p.world.heightAt(to.x, to.z), to.y ?? -Infinity);
  return flyTo(p, { x, z, y: cruise }) && flyTo(p, { ...to, y: cruise, ...(speed ? { speed } : {}) }, 600)
    && flyTo(p, { ...to, y: ground + 12 }) && flyTo(p, { ...to, y: ground, land: true });
};
