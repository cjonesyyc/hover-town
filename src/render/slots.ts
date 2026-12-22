import { JUMP, mixHeading } from '../contracts/index.ts';

export interface Spot { x: number; y: number; z: number; heading: number }

/**
 * Where slot `at` (index of its x) is between two snapshots; false when it is empty. A slot that was empty before or
 * jumped holds somebody else now, so it is not blended. Both cars and people keep four numbers per slot.
 */
export const blendSlot = (prev: Float32Array, curr: Float32Array, at: number, alpha: number, out: Spot): boolean => {
  const x = curr[at]!, y = curr[at + 1]!, z = curr[at + 2]!, heading = curr[at + 3]!;
  if (!(x === x)) return false;
  out.x = x; out.y = y; out.z = z; out.heading = heading;
  // Past the end of a shorter array the old x is undefined, which fails the test below as NaN does.
  const px = prev[at]!, py = prev[at + 1]!, pz = prev[at + 2]!;
  const dx = x - px, dy = y - py, dz = z - pz;
  if (dx * dx + dy * dy + dz * dz <= JUMP * JUMP) {
    out.x = px + dx * alpha; out.y = py + dy * alpha; out.z = pz + dz * alpha;
    out.heading = mixHeading(prev[at + 3]!, heading, alpha);
  }
  return true;
};
