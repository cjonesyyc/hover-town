import { JUMP, type GameEvent, type Mission, type Snapshot, type Vec3 } from '../contracts/index.ts';
import type { ViewFrame } from '../contracts/view.ts';
import { nearness, side, strength } from './hearing.ts';
import { FUEL_ALERT, LEVELS, REACH } from './levels.ts';
import type { ShotName } from './sounds.ts';

/** One short sound to play: how strong, from which side, how many seconds from now. A higher `rank` matters more. */
export interface Cue { sound: ShotName; gain: number; pan: number; wait: number; rank: number }
type Kind = keyof typeof LEVELS & (ShotName | 'dispatch' | 'update');

/** Importance, and seconds before the same sound may come again. */
const RULES: Partial<Record<Kind, readonly [rank: number, gap: number]>> = {
  crash: [10, 1], win: [9, 1.5], lose: [9, 1.5], splash: [8, 1], caught: [7, 1], star: [7, 1], respawn: [6, 1], tow: [6, 1], dispatch: [6, 1.5],
  spotted: [6, 1], lostSight: [6, 1], hardLanding: [6, 0.4], bump: [5, 0.25], quench: [5, 0.6], burnt: [5, 1], ignite: [4, 1], overboard: [5, 0.6], orderOk: [6, 0.15], orderNo: [6, 0.15], bill: [5, 1],
  scoop: [4, 1], board: [4, 0.2], unboard: [4, 0.2], cheer: [4, 1.5], lowFuel: [5, 3], ladderDown: [3, 0.8], ladderUp: [3, 0.8], squeal: [2, 1.3], drench: [2, 0.4], update: [1, 0.8],
};
/** From this rank on, a sound leaves no room for the blip of a radio line. */
const NEWSWORTHY = 4;
/** Things that happen at a place. The others are heard the same everywhere. */
const HERE = new Set<Kind>(['splash', 'overboard', 'drench', 'quench', 'ignite', 'burnt', 'squeal']);
/** m/s² to the side from which tyres squeal. */
const GRIP = 4.5;
/** Points of reputation in a star. */
const STAR = 20;

/**
 * Decides which short sounds a frame brings, once each. Knows nothing of WebAudio. `time` is any clock in seconds.
 */
export const createCues = () => {
  let last: Snapshot | null = null, fuelAt = -Infinity, dispatches = 0, updates = 0, news = -Infinity, turned = 0;
  const heard = new Map<Kind, number>();
  const out: Cue[] = [];
  const cue = (kind: Kind, time: number, heli: { pos: Vec3; heading: number }, at: Vec3 | null = null, wait = 0, share = 1): void => {
    const [rank, gap] = RULES[kind]!;
    if (time + wait - (heard.get(kind) ?? -Infinity) < gap) return;
    const near = at && HERE.has(kind) ? nearness(Math.hypot(at.x - heli.pos.x, at.y - heli.pos.y, at.z - heli.pos.z), kind === 'squeal' ? REACH.getaway : REACH.event) : 1;
    if (near < 0.01) return;
    heard.set(kind, time + wait);
    const sound: ShotName = kind === 'dispatch' ? (['dispatch0', 'dispatch1', 'dispatch2', 'dispatch3'] as const)[dispatches++ % 4]! : kind === 'update' ? (['update0', 'update1', 'update2'] as const)[updates++ % 3]! : kind;
    out.push({ sound, gain: strength(LEVELS[kind]) * near * share, pan: at && HERE.has(kind) ? side(heli.pos, heli.heading, at) : 0, wait, rank });
    if (rank >= NEWSWORTHY) news = time + wait;
  };
  const about = (missions: readonly Mission[], id: number) => missions.find((m) => m.id === id);

  const event = (e: GameEvent, { curr, events }: ViewFrame, time: number): void => {
    const { heli } = curr;
    const crashed = () => events.some((o) => o.t === 'crash');
    switch (e.t) {
      case 'missionEnd': {
        const m = about(curr.missions, e.mission);
        // After a crash the bang comes first.
        if (!m || m.status === 'active') return;
        const wait = crashed() ? 1.2 : 0.25;
        cue(m.status === 'won' ? 'win' : 'lose', time, heli, null, wait);
        if (m.status === 'won' && (m.type === 'rescue' || m.type === 'medevac')) cue('cheer', time, heli, null, wait + 1.5);
        return;
      }
      case 'bump': case 'hardLanding': if (!crashed()) cue(e.t, time, heli, e.at); return;
      // In the river the splash is the story.
      case 'crash': cue('crash', time, heli, e.at, 0, events.some((o) => o.t === 'splash') ? 0.35 : 1); return;
      case 'bill': cue('bill', time, heli, null, 1.8); return;
      case 'order': cue(e.ok ? 'orderOk' : 'orderNo', time, heli); return;
      case 'dispatch': cue('dispatch', time, heli, null, 0.1); return;
      case 'update': return;
      default: cue(e.t, time, heli, e.at);
    }
  };

  return {
    /** The sounds of this frame. The list is used again the next time. `fresh` = nothing was heard for a while: take note, but keep quiet. */
    hear(frame: ViewFrame, time: number, fresh = false): readonly Cue[] {
      const { prev, curr, events } = frame, { heli } = curr;
      out.length = 0;
      if (fresh || !last) { last = curr; return out; }
      for (const e of events) event(e, frame, time);
      // Radio news only when nothing else has just told the same.
      if (events.some((e) => e.t === 'update') && time - news > 0.5) cue('update', time, heli, null, 0.05);
      if (heli.ladder !== last.heli.ladder && !heli.wrecked) cue(heli.ladder ? 'ladderDown' : 'ladderUp', time, heli);
      if (Math.floor(curr.reputation / STAR) > Math.floor(last.reputation / STAR)) cue('star', time, heli, null, events.some((e) => e.t === 'missionEnd') ? 2.4 : 0.2);
      if (heli.fuel < FUEL_ALERT.low && !heli.grounded && !heli.wrecked) {
        if (time - fuelAt > (heli.fuel < FUEL_ALERT.dregs ? FUEL_ALERT.often : FUEL_ALERT.every)) { fuelAt = time; cue('lowFuel', time, heli, null, 0.4); }
      } else if (heli.fuel > FUEL_ALERT.low + 0.02) fuelAt = -Infinity;
      if (curr.tick !== last.tick) for (const c of curr.chasers) if (c.kind === 'getaway') for (const b of prev.chasers) if (b.id === c.id) {
        const v = Math.hypot(c.pos.x - b.pos.x, c.pos.z - b.pos.z) * 60;
        if (v > JUMP * 60) continue;
        const bend = Math.abs(Math.atan2(Math.sin(c.heading - b.heading), Math.cos(c.heading - b.heading))) * 60;
        turned += (v * bend - turned) * 0.2;
        if (turned > GRIP) cue('squeal', time, heli, c.pos, 0, Math.min(1.2, turned / GRIP / 1.2));
      }
      last = curr;
      return out;
    },
  };
};
