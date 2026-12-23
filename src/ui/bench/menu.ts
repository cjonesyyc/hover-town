// node src/ui/bench/menu.ts   The menu in the real app: every page at three window sizes (artifacts/menu-*.png), then all of it by keyboard.
import { readFile } from 'node:fs/promises';
import type { Browser, Page } from '@playwright/test';
import { careerWith } from '../../sim/testCalls.ts';
import { launch, root } from '../../../tests/e2e/harness.ts';
import { game, KEY, serveApp, snap, stored } from '../../../tests/e2e/keys.ts';
import { LICENCE, LICENCE_URL } from '../menuText.ts';

const SIZES = [[700, 600], [1280, 720], [1920, 1080]] as const;
const save = careerWith(1, { reputation: 64, calls: 17, money: 12400 });
let failed = 0;
const check = (name: string, ok: boolean, more = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${more ? `: ${more}` : ''}`); };
const focus = (page: Page) => page.evaluate(() => { const e = document.activeElement as HTMLElement; return e.getAttribute('aria-label') ?? e.textContent ?? ''; });
const press = async (page: Page, ...keys: string[]) => { for (const k of keys) await page.keyboard.press(k); };
/** Moves down until the line with these words has the focus, then presses Enter. */
const choose = async (page: Page, words: string) => {
  for (let i = 0; i < 12; i++) { if ((await focus(page)) === words) { await press(page, 'Enter'); return; } await press(page, 'ArrowDown'); }
  check(`reach "${words}"`, false, await focus(page));
};
const title = (page: Page) => page.evaluate(() => document.querySelector('#menu h2')?.textContent ?? document.querySelector('#menu h1')?.textContent ?? 'closed');
/** What is cut off, or does not fit the window. */
const cut = (page: Page) => page.evaluate(() => {
  const bad: string[] = [];
  for (const e of document.querySelectorAll<HTMLElement>('#menu .panel, #menu button, #menu .key, #menu canvas, #menu .prose p')) {
    const r = e.getBoundingClientRect();
    if (r.left < 0 || r.top < 0 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5) bad.push(`outside: ${e.className} ${e.textContent}`);
    const p = e.closest('button, .key, .panel')?.getBoundingClientRect();
    if (p && (r.right > p.right + 0.5 || r.left < p.left - 0.5)) bad.push(`cut: ${e.parentElement?.textContent}`);
  }
  const b = document.querySelector('#menu .body');
  if (b && b.scrollHeight > b.clientHeight + 1) bad.push(`scrolls ${b.scrollHeight} > ${b.clientHeight}`);
  return bad;
});

const pictures = async (browser: Browser, url: string) => {
  for (const [width, height] of SIZES) {
    const { page, problems, context } = await game(browser, url, { save, query: '?', size: { width, height } });
    const snapTo = async (name: string) => {
      await page.waitForTimeout(150);
      const bad = await cut(page);
      check(`${name} ${width}x${height} fits`, bad.length === 0, bad.join(' | '));
      await page.screenshot({ path: `${root}artifacts/menu-${name}-${width}.png` });
    };
    await snapTo('title');
    for (const [name, words] of [['controls', 'CONTROLS'], ['settings', 'SETTINGS'], ['credits', 'CREDITS']] as const) {
      await choose(page, words);
      await snapTo(name);
      if (name === 'settings') { await choose(page, 'LOAD CAREER FROM A FILE'); await snapTo('load'); await press(page, 'Escape'); }
      await press(page, 'Escape');
    }
    await choose(page, 'CONTINUE');
    await page.waitForTimeout(300);
    await press(page, 'Escape');
    await snapTo('pause');
    await choose(page, 'NEW CAREER');
    await snapTo('restart');
    check(`no page problems ${width}`, problems.length === 0, problems.join(' | '));
    await context.close();
  }
  const { page, context } = await game(browser, url, { query: '?' });
  await page.screenshot({ path: `${root}artifacts/menu-first-1280.png` });
  check('first visit offers PLAY', (await focus(page)) === 'PLAY', await focus(page));
  await context.close();
  const phone = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
  const p = await game(browser, url, { query: '?', context: phone });
  await p.page.screenshot({ path: `${root}artifacts/menu-phone.png` });
  check('touch only says so', (await p.page.textContent('#menu'))!.includes('needs a keyboard'));
  await phone.close();
};

const byKeyboard = async (browser: Browser, url: string) => {
  const { page, problems, context } = await game(browser, url, { save, query: '?' });
  const tick = async () => (await snap(page) as unknown as { tick: number }).tick;
  check('title is open', (await focus(page)) === 'CONTINUE', await focus(page));
  check('HUD hidden on the title', await page.evaluate(() => getComputedStyle(document.getElementById('hud')!).visibility === 'hidden'));
  const before = await tick();
  await press(page, 'Escape'); await page.keyboard.down('Space'); await page.waitForTimeout(50); await page.keyboard.up('Space');
  await page.waitForTimeout(300);
  check('Escape does nothing on the title; Space plays', (await title(page)) === 'closed');
  check('time stood still on the title', (await tick()) - before < 60, `${before} -> ${await tick()}`);
  await press(page, 'Escape');
  check('Escape pauses', (await title(page)) === 'PAUSED');
  const paused = await tick();
  await page.waitForTimeout(400);
  check('time stands still', (await tick()) === paused);
  const seen: string[] = [];
  for (let i = 0; i < 6; i++) { seen.push(await focus(page)); await press(page, 'Tab'); }
  check('Tab goes round inside', seen[5] === seen[0] && new Set(seen).size === 5, seen.join(', '));
  await press(page, 'Shift+Tab', 'Shift+Tab');
  check('Shift+Tab goes back', (await focus(page)) === 'NEW CAREER', await focus(page));
  await press(page, 'Escape');
  check('Escape resumes', (await title(page)) === 'closed');
  await page.waitForTimeout(200);
  check('time goes on', (await tick()) > paused);
  // The key that closed it must not open it again.
  check('and stays closed', (await title(page)) === 'closed');

  await press(page, 'Escape');
  await choose(page, 'SETTINGS');
  await press(page, 'ArrowLeft', 'ArrowLeft');
  const kept = () => page.evaluate(() => JSON.parse(localStorage.getItem('chinook-sound') ?? '{}') as { level: number; muted: boolean; shake: boolean });
  check('volume by arrow', (await kept()).level === 0.8, JSON.stringify(await kept()));
  await choose(page, 'sound'); await choose(page, 'camera shake');
  check('switches', (await kept()).muted && !(await kept()).shake, JSON.stringify(await kept()));
  check('switches say so', (await page.evaluate(() => [...document.querySelectorAll('[role=switch]')].map((e) => e.getAttribute('aria-checked')).join())).startsWith('false,false'));
  await choose(page, 'full screen');
  await page.waitForTimeout(600);
  check('full screen on', await page.evaluate(() => !!document.fullscreenElement && document.querySelector('[aria-label="full screen"]')?.getAttribute('aria-checked') === 'true'));
  await choose(page, 'full screen');
  await page.waitForTimeout(600);
  check('full screen off', await page.evaluate(() => !document.fullscreenElement));

  const coming = page.waitForEvent('download');
  await choose(page, 'SAVE CAREER TO A FILE');
  const got = await coming, text = await readFile((await got.path())!, 'utf8');
  check('career file', /^hover-town-career-\d{4}-\d\d-\d\d\.json$/.test(got.suggestedFilename()) && JSON.parse(text).money === 12400, got.suggestedFilename());
  check('its message fits', (await cut(page)).length === 0, (await cut(page)).join(' | '));
  await page.screenshot({ path: `${root}artifacts/menu-saved-1280.png` });
  const pick = async (body: string) => {
    const chooser = page.waitForEvent('filechooser');
    await choose(page, 'CHOOSE A FILE');
    await (await chooser).setFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from(body) });
    await page.waitForTimeout(400);
  };
  await choose(page, 'LOAD CAREER FROM A FILE');
  check('loading asks first', (await title(page)) === 'LOAD A CAREER?' && (await focus(page)) === 'KEEP MY CAREER');
  await pick('{"hello":1}');
  check('wrong file is refused', (await page.textContent('#menu .news'))!.includes('NOT A SAVED CAREER') && (await title(page)) === 'LOAD A CAREER?');
  await page.screenshot({ path: `${root}artifacts/menu-refused-1280.png` });
  const loaded = page.waitForEvent('load');
  await pick(text.replace('12400', '555'));
  await loaded;
  await page.waitForSelector('#menu .career');
  check('right file is taken over', (await page.textContent('#menu .career'))!.includes('$555'));

  await choose(page, 'CREDITS');
  const credits = await page.evaluate(() => [...document.querySelectorAll('#menu .prose p')].map((e) => e.textContent));
  check('exact licence line', credits.includes(LICENCE));
  const links = await page.evaluate(() => [...document.querySelectorAll('#menu a')].map((e) => (e as HTMLAnchorElement).href));
  check('licence link', links.includes(LICENCE_URL), links.join(' '));
  check('licenses.txt is there', (await page.request.get(links.find((l) => l.endsWith('licenses.txt'))!)).ok());
  await press(page, 'Escape');
  check('focus returns to its line', (await focus(page)) === 'CREDITS', await focus(page));
  await choose(page, 'CONTINUE');
  await page.waitForTimeout(200);
  await press(page, 'Escape');
  await choose(page, 'NEW CAREER');
  check('asks first, safe choice has the focus', (await focus(page)) === 'KEEP MY CAREER', (await page.textContent('#menu .words')) ?? '');
  await press(page, 'Enter');
  check('kept', (await title(page)) === 'PAUSED' && (await stored(page)) !== null);
  await choose(page, 'NEW CAREER');
  const again = page.waitForEvent('load');
  await choose(page, 'START OVER');
  await again;
  await page.waitForSelector('html[data-state="ready"]', { state: 'attached' });
  const money = (await snap(page) as unknown as { money: number }).money;
  check('started over', money !== 555 && (await title(page)) === 'closed', `$${money}`);
  // By mouse.
  await press(page, 'Escape');
  await page.getByRole('button', { name: 'CONTROLS' }).click();
  await page.getByRole('button', { name: 'BACK' }).click();
  await page.getByRole('button', { name: 'RESUME' }).click();
  check('by mouse', (await title(page)) === 'closed');
  check('no page problems', problems.length === 0, problems.join(' | '));
  await context.close();
};

const app = await serveApp([], 'menu');
const browser = await launch();
try {
  await pictures(browser, app.url);
  await byKeyboard(browser, app.url);
  console.log(`career key ${KEY}: ${failed ? `${failed} FAILED` : 'all passed'}`);
} finally {
  await browser.close();
  await app.close();
}
process.exitCode = failed ? 1 : 0;
