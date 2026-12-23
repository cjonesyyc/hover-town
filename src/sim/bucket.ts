import { BUCKET_BELOW, type GameEvent, type Vec3 } from '../contracts/index.ts';
import { BUCKET, DT, GROUND } from './tuning.ts';

/** Water reaching the ground or a roof in this step. */
export interface Splash {
  x: number;
  z: number;
  /** World y it fell from. */
  from: number;
  /** Shares of a full Magpie bucket. */
  amount: number;
}
export interface Hang {
  pos: Vec3;
  vel: Vec3;
  /** World y of what is below, and whether that is open water. */
  floor: number;
  overWater: boolean;
  /** Not standing and not wrecked. */
  flying: boolean;
  /** Holding the bucket open. */
  open: boolean;
  /** A fire is burning somewhere, so the bucket is needed. */
  needed: boolean;
  /** The ladder hangs there instead, unless the pilot asks for the bucket. */
  away: boolean;
  water: number;
  /** Size of the bucket, relative to the Magpie's. */
  size: number;
}

/** The bucket fills by itself under water and pours while held open. It hangs out only when there is a use for it. */
export const createBucket = () => {
  let out = false, dipping = false;
  let falling: (Splash & { left: number })[] = [];
  return {
    empty: () => { out = dipping = false; falling = []; },
    step: (h: Hang, events: GameEvent[]): { out: boolean; pouring: boolean; water: number; landed: Splash[] } => {
      const above = h.pos.y - GROUND.skids - h.floor, bottom = h.pos.y - BUCKET_BELOW;
      out = h.flying && (h.open || (!h.away && (h.needed || h.water > 0))) && (h.overWater || h.open || above > (out ? BUCKET.stow : BUCKET.unstow));
      let { water } = h, pouring = false;
      const under = out && h.overWater && bottom <= h.floor;
      if (under) {
        if (!dipping && water < 0.95) events.push({ t: 'scoop', at: { x: h.pos.x, y: h.floor, z: h.pos.z } });
        water = Math.min(1, water + DT / BUCKET.fill);
      } else if (out && h.open && water > 0) {
        pouring = true;
        const share = Math.min(water, DT / BUCKET.pour);
        water -= share;
        if (water < 1e-9) water = 0;
        const left = Math.sqrt((2 * Math.max(0, bottom - h.floor)) / BUCKET.gravity);
        falling.push({ x: h.pos.x + h.vel.x * left * BUCKET.carry, z: h.pos.z + h.vel.z * left * BUCKET.carry, from: bottom, amount: share * h.size, left });
      }
      dipping = under;
      const landed: Splash[] = [];
      falling = falling.filter((f) => { f.left -= DT; if (f.left <= 0) landed.push(f); return f.left > 0; });
      return { out, pouring, water, landed };
    },
  };
};
