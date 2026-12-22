// Runs every check at the same time and prints each result as one block.
import { spawn } from 'node:child_process';

const jobs: [string, string[]][] = [
  ['types', ['tsc', '-p', 'tsconfig.json']],
  ['headless types', ['tsc', '-p', 'tsconfig.headless.json']],
  ['tests', ['vitest', 'run']],
];
const results = await Promise.all(jobs.map(([name, [bin, ...args]]) => new Promise<boolean>((resolve) => {
  const began = performance.now();
  const child = spawn(`node_modules/.bin/${bin}`, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  child.on('error', (e) => { out += e.message; });
  child.on('close', (code) => {
    console.log(`${code === 0 ? 'PASS' : 'FAIL'}  ${name}  ${((performance.now() - began) / 1000).toFixed(1)}s`);
    if (code !== 0 || name === 'tests') console.log(out.trim());
    resolve(code === 0);
  });
})));
process.exitCode = results.every(Boolean) ? 0 : 1;
