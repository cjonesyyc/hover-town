import { it, vi } from 'vitest';
import { loadWorldFromDisk } from '../world/disk.ts';
import { auditPursuit } from './testChaseAudit.ts';

vi.setConfig({ testTimeout: 60_000 });
const world = await loadWorldFromDisk();

it.each([[100, 3], [70, 9]])('at reputation %i (seed %i) a chase is won with no car inside a building or another car, and the streets clear again', (reputation, seed) => {
  auditPursuit(world, reputation, seed);
});
