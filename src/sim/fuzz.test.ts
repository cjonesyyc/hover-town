import { expect, it } from 'vitest';
import { wildFlight } from './testFuzz.ts';

// Split over two files so they run at the same time.
it('long wild flights with broken input never give bad numbers or leave the world', () => {
  expect([1, 2, 3].reduce((crashes, seed) => crashes + wildFlight(seed), 0)).toBeGreaterThan(2);
}, 20_000);
