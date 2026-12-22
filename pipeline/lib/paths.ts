import { join } from 'node:path';

const root = join(import.meta.dirname, '..', '..');
export const RAW_DIR = join(root, 'data', 'raw');
export const WORLD_DIR = join(root, 'public', 'world');
