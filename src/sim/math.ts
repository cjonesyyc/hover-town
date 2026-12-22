export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
export const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
/** Moves `from` towards `to`, closing about 63% of the gap every `lag` seconds. */
export const follow = (from: number, to: number, lag: number, dt: number): number => mix(to, from, Math.exp(-dt / lag));
/** Any angle to 0…2π, never 2π itself. */
export const wrapAngle = (a: number): number => {
  const turn = 2 * Math.PI;
  return ((a % turn) + turn) % turn;
};
/** Control axis to −1…1; bad numbers count as released. */
export const axis = (v: number): number => (Number.isFinite(v) ? clamp(v, -1, 1) : 0);
