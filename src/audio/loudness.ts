/** Loudness the way ears weigh it (the K-weighting of ITU-R BS.1770), and other figures about a sound. */
type Coefficients = readonly [number, number, number, number, number];
const shelf = (rate: number): Coefficients => {
  const k = Math.tan((Math.PI * 1681.974450955533) / rate), v = 10 ** (3.999843853973347 / 20), q = 0.7071752369554196, b = v ** 0.4996667741545416, a = 1 + k / q + k * k;
  return [(v + (b * k) / q + k * k) / a, (2 * (k * k - v)) / a, (v - (b * k) / q + k * k) / a, (2 * (k * k - 1)) / a, (1 - k / q + k * k) / a];
};
const highPass = (rate: number): Coefficients => {
  const k = Math.tan((Math.PI * 38.13547087602444) / rate), q = 0.5003270373238773, a = 1 + k / q + k * k;
  return [1, -2, 1, (2 * (k * k - 1)) / a, (1 - k / q + k * k) / a];
};
const run = (x: Float32Array, [b0, b1, b2, a1, a2]: Coefficients): Float32Array => {
  const y = new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i]!, w = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = v; y2 = y1; y1 = w; y[i] = w;
  }
  return y;
};
/** LUFS of the loudest 0.4 s, all channels together. A shorter sound counts as 0.4 s, as short sounds seem softer. */
export const loudest = (channels: readonly Float32Array[], rate: number): number => {
  const n = Math.round(rate * 0.4), hop = Math.round(rate * 0.1), weighted = channels.map((c) => run(run(c, shelf(rate)), highPass(rate)));
  let best = 0;
  for (let from = 0; from === 0 || from + n <= weighted[0]!.length; from += hop) {
    let sum = 0;
    for (const w of weighted) for (let i = from; i < Math.min(w.length, from + n); i++) sum += w[i]! ** 2;
    best = Math.max(best, sum / n);
  }
  return best > 0 ? -0.691 + 10 * Math.log10(best) : -Infinity;
};
/** LUFS over the whole length, without leaving out quiet parts. */
export const average = (channels: readonly Float32Array[], rate: number): number => {
  let sum = 0;
  for (const c of channels) for (const v of run(run(c, shelf(rate)), highPass(rate))) sum += v * v;
  return sum > 0 ? -0.691 + 10 * Math.log10(sum / channels[0]!.length) : -Infinity;
};
export const peak = (channels: readonly Float32Array[]): number => channels.reduce((m, c) => c.reduce((p, v) => Math.max(p, Math.abs(v)), m), 0);
