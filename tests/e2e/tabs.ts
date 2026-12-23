// node tests/e2e/tabs.ts   Saving in the real app: `?new=1` counts once, and an old tab never overwrites a newer one.
import { launch, serve } from './harness.ts';
const server = await serve(), browser = await launch();
const context = await browser.newContext({ viewport: { width: 800, height: 600 } });
const ready = 'html[data-state="ready"]', at = new URL('/', server.url).href;
const KEY = 'chinook-career';
let bad = 0;
const check = (what: string, ok: boolean, seen: unknown) => { if (!ok) bad++; console.log(ok ? 'PASS' : 'FAIL', what, seen); };
try {
  const a = await context.newPage();
  const errors: string[] = [];
  context.on('page', (p) => p.on('pageerror', (e) => errors.push(e.message)));
  a.on('pageerror', (e) => errors.push(e.message));
  const open = async (page: typeof a, url: string) => { await page.goto(url); await page.waitForSelector(ready, { state: 'attached' }); };
  const money = (page: typeof a) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? '{}').money as number | undefined, KEY);
  const rich = (page: typeof a, dollars: number) => page.evaluate(([k, d]) => localStorage.setItem(k as string, JSON.stringify({ ...JSON.parse(localStorage.getItem(k as string)!), money: d })), [KEY, dollars] as const);
  await open(a, `${at}?new=1&play=1`);
  check('?new=1 leaves the address', !a.url().includes('new'), a.url());
  await a.goto('about:blank');
  // Written from a page of the same address that runs no game.
  const quiet = await context.newPage();
  await context.route('**/quiet', (r) => r.fulfill({ contentType: 'text/html', body: 'quiet' }));
  await quiet.goto(`${at}quiet`);
  await rich(quiet, 5000);
  await open(a, `${at}?play=1`);
  await a.reload(); await a.waitForSelector(ready, { state: 'attached' });
  check('a reload keeps the career', await money(quiet) === 5000, await money(quiet));
  const b = await context.newPage();
  await open(b, `${at}?play=1`);
  await a.waitForSelector('#error:not([hidden])');
  check('the old tab says it stopped', true, await a.textContent('#error'));
  await rich(quiet, 7000);
  await a.close();
  check('closing the old tab changes nothing', await money(quiet) === 7000, await money(quiet));
  check('no errors', !errors.length, errors);
} finally { await browser.close(); await server.close(); }
process.exitCode = bad ? 1 : 0;
