import type { Mission, Raft } from '../contracts/index.ts';
import { over } from './testCalls.ts';
import { flyTo, type pilot } from './testPilot.ts';

type Pilot = ReturnType<typeof pilot>;
export const callOf = (p: Pilot, id: number): Mission | undefined => p.last.missions.find((m) => m.id === id);
const running = (p: Pilot, id: number) => callOf(p, id)?.status === 'active';
export const raftOf = (p: Pilot, id: number): Raft | undefined => p.last.rafts.find((r) => r.id === id);

/** Flies to the raft wherever it is by now and stops a little above it. */
export const toRaft = (p: Pilot, id: number, height = 16, speed = 45): boolean => {
  const { pos } = raftOf(p, id)!;
  if (!over(p, pos, pos.y + height, speed)) return false;
  // It has moved on meanwhile, so the rest is a chase.
  for (let i = 0; i < 60 * 60 && running(p, id) && !p.heli.wrecked; i++) {
    const now = raftOf(p, id)!.pos;
    if (Math.hypot(now.x - p.heli.pos.x, now.z - p.heli.pos.z) < 6) return true;
    if (flyTo(p, { ...now, y: now.y + height, speed }, 1 / 60)) p.fly(1 / 60);
  }
  return false;
};
/** Plays a rescue like a careful beginner: over the raft, Shift held, wait, then to the bank. True when it is over. */
export const doRescue = (p: Pilot, { id }: Pick<Mission, 'id'>, speed = 45): boolean => {
  for (let trips = 0; trips < 4 && running(p, id); trips++) {
    for (let tries = 0; tries < 6 && running(p, id) && callOf(p, id)!.stage !== 'deliver'; tries++) {
      if (!toRaft(p, id, 16, speed)) break;
      for (let i = 0; i < 40 * 60 && running(p, id) && callOf(p, id)!.stage !== 'deliver'; i++) {
        const { pos } = raftOf(p, id)!, h = p.heli;
        if (Math.hypot(pos.x - h.pos.x, pos.z - h.pos.z) > 20) break;
        p.fly(1 / 60, { lift: i < 6 * 60 ? -1 : 0 });
      }
    }
    if (!running(p, id)) return true;
    const { target } = callOf(p, id)!;
    if (!over(p, target, target.y + 12, speed) || !flyTo(p, { ...target, land: true })) return false;
    for (let i = 0; i < 20 * 60 && running(p, id) && callOf(p, id)!.stage !== 'reach'; i++) p.fly(1 / 60);
  }
  return !running(p, id);
};
