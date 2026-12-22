// Serves tests/e2e/real.html with the real world and opens it in installed Chrome. Always call close().
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from '@playwright/test';
import { build, createServer, preview } from 'vite';

export const root = fileURLToPath(new URL('../../', import.meta.url));

/** `built` serves a production build (compressed, bundled) for measuring; otherwise the dev server. */
export const serve = async (built = false) => {
  await mkdir(join(root, 'artifacts'), { recursive: true });
  if (!built) {
    const server = await createServer({ root, logLevel: 'warn', server: { port: 0, host: '127.0.0.1', hmr: false } });
    await server.listen();
    return { url: `${server.resolvedUrls!.local[0]!}tests/e2e/real.html`, outDir: '', close: () => server.close() };
  }
  const outDir = await mkdtemp(join(tmpdir(), 'chinook-e2e-'));
  await build({ root, logLevel: 'error', build: { outDir, emptyOutDir: true, rolldownOptions: { input: join(root, 'tests/e2e/real.html') } } });
  const server = await preview({ root, logLevel: 'warn', build: { outDir }, preview: { port: 0, host: '127.0.0.1' } });
  return {
    url: `${server.resolvedUrls!.local[0]!}tests/e2e/real.html?world=../../world/`,
    outDir,
    close: async () => { await server.close(); await rm(outDir, { recursive: true, force: true }); },
  };
};

export const launch = (args: string[] = []) => chromium.launch({ channel: 'chrome', args });

/** A page on the real map, ready. `problems` collects page and console errors. */
export const open = async (browser: Browser, url: string, query: Record<string, string>, size = { width: 1280, height: 720 }): Promise<{ page: Page; problems: string[] }> => {
  const page = await browser.newPage({ viewport: size });
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()); });
  const target = new URL(url);
  for (const [k, v] of Object.entries(query)) target.searchParams.set(k, v);
  await page.goto(target.href);
  try {
    await page.waitForSelector('html[data-state="ready"]', { state: 'attached', timeout: 45_000 });
  } catch (e) {
    throw new Error(`Page not ready: ${problems.join(' | ') || (e as Error).message}`);
  }
  return { page, problems };
};
