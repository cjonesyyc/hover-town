import type { CreateMenu } from '../contracts/menu.ts';
import { GLYPH, glyphRows, LINE, plain, textWidth } from './font.ts';
import { callsInWords, CONTROLS, dollars, fileName, LICENCE, LICENCE_URL, loss, nextFocus, NO_KEYS, starsInWords, TIP, type Career } from './menuText.ts';
import { STYLE } from './menuStyle.ts';
import { NAME } from './name.ts';
import { AMBER, EDGE, GREEN, INK, LIGHT, PALE, SOFT, STAR } from './pen.ts';

type Page = 'main' | 'controls' | 'settings' | 'credits' | 'restart' | 'load';
type Child = Node | string;
/** Largest file read as a career. A real one is a few hundred bytes. */
const MOST_BYTES = 100_000;

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, name = '', ...inside: Child[]): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (name) e.className = name;
  e.append(...inside);
  return e;
};
/** A picture of `w` × `h` interface pixels, scaled with the menu. */
const picture = (w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] => {
  const c = el('canvas');
  c.width = Math.max(1, w);
  c.height = h;
  c.style.width = `calc(var(--s) * ${c.width}px)`;
  c.style.height = `calc(var(--s) * ${h}px)`;
  c.setAttribute('aria-hidden', 'true');
  return [c, c.getContext('2d')!];
};
/** `gap` = width of a space in letter pixels. */
const letters = (c: CanvasRenderingContext2D, text: string, x0: number, y0: number, size: number, color: (row: number) => string, gap = GLYPH + 1): void => {
  let at = x0;
  for (const char of text) {
    glyphRows(char).forEach((bits, y) => {
      c.fillStyle = color(y);
      for (let x = 0; x < GLYPH; x++) if (bits & (16 >> x)) c.fillRect(at + x * size, y0 + y * size, size, size);
    });
    at += (char === ' ' ? gap : GLYPH + 1) * size;
  }
};
/** The same for the big name: a full space would tear it apart. */
const NARROW = 3;
/** One line in the pixel letters, with the same words for screen readers. */
const pix = (text: string, color = INK): HTMLSpanElement => {
  const say = plain(text), [c, ctx] = picture(textWidth(say), LINE);
  letters(ctx, say, 0, 0, 1, () => color);
  return el('span', 'px', c, el('span', 'sr', text));
};
/** Words that wrap: every word is a picture of its own, a number together with what it counts. */
const words = (text: string, color = INK): HTMLParagraphElement => {
  const p = el('p', 'words', el('span', 'sr', text));
  for (const w of text.split(/(?<!(?:^| )\d+) /)) { const s = pix(w, color); s.lastChild!.remove(); p.append(s); }
  return p;
};
const link = (text: string, href: string): HTMLAnchorElement => Object.assign(el('a', '', text), { href, target: '_blank', rel: 'noopener' });

/** The name under an arch of cloud. */
const logo = (): HTMLHeadingElement => {
  const name = plain(NAME), long = textWidth(name) - (name.split(' ').length - 1) * (GLYPH + 1 - NARROW);
  const size = Math.max(2, Math.min(5, Math.floor(290 / long))), w = long * size + 16, rise = 17;
  const [c, ctx] = picture(w, rise + LINE * size + 7);
  for (let x = 0; x < w; x++) {
    const u = (x + 0.5 - w / 2) / (w / 2), top = Math.round(rise * 1.5 * (1 - Math.sqrt(1 - u * u)));
    [[LIGHT, 4], ['#f2b63c', 2], ['#cf6a2c', 2]].reduce((y, [color, tall]) => {
      ctx.fillStyle = EDGE; ctx.fillRect(x, y, 1, Number(tall) + 2);
      ctx.fillStyle = String(color); ctx.fillRect(x, y, 1, Number(tall));
      return y + Number(tall);
    }, top);
  }
  const at = rise + 3;
  ctx.fillStyle = EDGE;
  for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [0, 0], [1, 1], [2, 2], [3, 3]] as const) letters(ctx, name, 8 + dx, at + dy, size, () => EDGE, NARROW);
  const bands = ['#fff3cf', '#ffe49a', '#ffd062', '#ffbb3e', '#f79c30', '#e87d2a', '#cf6126'];
  letters(ctx, name, 8, at, size, (row) => bands[row]!, NARROW);
  return el('h1', '', c, el('span', 'sr', NAME));
};
const stars = (reputation: number): HTMLSpanElement => {
  const [c, ctx] = picture(43, 7);
  for (let s = 0; s < 5; s++) {
    const filled = Math.round(Math.min(1, Math.max(0, reputation / 20 - s)) * 7);
    STAR.forEach((bits, y) => { for (let x = 0; x < 7; x++) if (bits & (64 >> x)) { ctx.fillStyle = x < filled ? '#ffd24a' : '#76857a'; ctx.fillRect(s * 9 + x, y, 1, 1); } });
  }
  return el('span', 'px', c, el('span', 'sr', starsInWords(reputation)));
};
/** A phone or tablet with nothing but a touch screen. */
const onlyTouch = (): boolean => matchMedia('(hover: none) and (pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches;

export const createMenu: CreateMenu = (root, host) => {
  document.head.append(el('style', '', STYLE));
  const html = document.documentElement;
  let kind: 'title' | 'pause' = 'title', page: Page = 'main', showing = false;
  const files = Object.assign(el('input'), { type: 'file', accept: '.json,application/json,text/plain', hidden: true });

  /** One line under the page for what just happened. */
  const news = el('div', 'news');
  news.setAttribute('role', 'status');
  const say = (text: string, bad = false) => { news.replaceChildren(...(text ? [words(text, bad ? AMBER : GREEN)] : [])); };

  const button = (label: Child, act: () => void, name = ''): HTMLButtonElement => {
    const b = el('button', name, typeof label === 'string' ? pix(label) : label);
    b.type = 'button';
    b.addEventListener('click', act);
    return b;
  };
  const go = (to: Page) => button({ controls: 'CONTROLS', settings: 'SETTINGS', credits: 'CREDITS', restart: 'NEW CAREER', load: 'LOAD A CAREER', main: 'BACK' }[to], () => show(to));
  /** ON or OFF, the whole line being the switch. */
  const toggle = (label: string, now: () => boolean, set: (on: boolean) => void): HTMLButtonElement => {
    const value = el('span'), b = button(el('span', 'row', pix(label), value), () => { set(!now()); fresh(); });
    b.setAttribute('role', 'switch');
    b.setAttribute('aria-label', label.toLowerCase());
    const fresh = () => { value.replaceChildren(pix(now() ? 'ON' : 'OFF')); b.setAttribute('aria-checked', String(now())); };
    b.addEventListener('fresh', fresh);
    fresh();
    return b;
  };
  const refresh = () => { for (const e of root.querySelectorAll('[role=switch], input[type=range]')) e.dispatchEvent(new Event('fresh')); };
  document.addEventListener('fullscreenchange', refresh);

  const volume = (): HTMLElement => {
    const bar = Object.assign(el('input'), { type: 'range', min: '0', max: '100', step: '10' }), value = el('span', 'value');
    bar.setAttribute('aria-label', 'volume');
    const fresh = () => {
      const v = Math.round(host.settings().volume * 100);
      bar.value = String(v);
      bar.style.setProperty('--v', `${v}%`);
      bar.setAttribute('aria-valuetext', `${v}%`);
      value.replaceChildren(pix(`${v}%`));
    };
    bar.addEventListener('input', () => { host.change({ volume: Number(bar.value) / 100, muted: false }); refresh(); });
    bar.addEventListener('fresh', fresh);
    fresh();
    return el('label', 'row line', pix('VOLUME'), bar, value);
  };
  const fullScreen = (): HTMLButtonElement[] => (document.fullscreenEnabled ? [toggle('FULL SCREEN', () => !!document.fullscreenElement, (on) => {
    (on ? html.requestFullscreen() : document.exitFullscreen()).catch(() => say('FULL SCREEN DOES NOT WORK HERE.', true));
  })] : []);
  const store = () => {
    const name = fileName(new Date()), url = URL.createObjectURL(new Blob([host.exportCareer()], { type: 'application/json' }));
    Object.assign(el('a'), { href: url, download: name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    // The browser decides where it goes, and may add a number to the name.
    say(`SAVED. THE FILE'S NAME STARTS WITH ${name.replace(/-\d.*/, '').toUpperCase()}.`);
  };
  files.addEventListener('change', async () => {
    const file = files.files?.[0];
    if (!file) return;
    let text = '';
    try { text = file.size > MOST_BYTES ? '' : await file.text(); } catch { /* cannot be read, so it is not a career */ }
    files.value = '';
    if (text && host.importCareer(text)) say('CAREER LOADED.');
    else say('THAT FILE IS NOT A SAVED CAREER. NOTHING HAS CHANGED.', true);
  });
  const summary = ({ money, reputation, calls }: Career) => el('div', 'career', pix(dollars(money), money < 0 ? AMBER : GREEN), stars(reputation), pix(callsInWords(calls), PALE));

  const pages: Record<Page, () => { title: string; body: Node[]; foot: Node[] }> = {
    main: () => {
      const career = host.career(), pause = kind === 'pause';
      return { title: pause ? 'PAUSED' : '', foot: [], body: [
        ...(!pause && onlyTouch() ? [el('p', 'notice', NO_KEYS)] : []),
        ...(career ? [summary(career)] : []),
        button(pause ? 'RESUME' : career ? 'CONTINUE' : 'PLAY', () => host.play(), 'big'),
        go('controls'), go('settings'), go('credits'),
        ...(pause && career ? [go('restart')] : []),
      ] };
    },
    controls: () => ({ title: 'CONTROLS', foot: [go('main')], body: [
      el('div', 'keys', ...CONTROLS.map(({ title, lines, wide }) => el('section', wide ? 'wide' : '', el('h3', '', pix(title)), ...lines.map(([keys, does]) =>
        el('div', 'key', el('span', 'caps', ...keys.map((k) => el('kbd', '', pix(k)))), pix(does)))))),
      words(TIP),
    ] }),
    settings: () => ({ title: 'SETTINGS', foot: [go('main')], body: [
      volume(),
      toggle('SOUND', () => !host.settings().muted, (on) => { host.change({ muted: !on }); }),
      toggle('CAMERA SHAKE', () => host.settings().shake, (on) => { host.change({ shake: on }); }),
      ...fullScreen(),
      ...(host.career() ? [button('SAVE CAREER TO A FILE', store)] : []),
      button('LOAD CAREER FROM A FILE', () => { if (host.career()) show('load'); else files.click(); }),
    ] }),
    credits: () => ({ title: 'CREDITS', foot: [go('main')], body: [el('div', 'prose',
      el('p', '', LICENCE), el('p', '', link('Read the licence', LICENCE_URL)),
      el('p', '', 'Not made or endorsed by the City of Calgary.'),
      el('p', '', 'Built with Three.js and earcut. ', link('Their licences', 'licenses.txt')),
      el('p', '', 'All pictures and sounds are made by the game itself.'),
    )] }),
    restart: () => {
      const career = host.career();
      return { title: 'NEW CAREER?', foot: [], body: [
        words(`${career ? `YOU WILL LOSE ${loss(career)}. ` : ''}THIS CANNOT BE UNDONE.`),
        button('KEEP MY CAREER', () => show('main')), button('START OVER', () => host.restart(), 'danger'),
      ] };
    },
    load: () => {
      const career = host.career();
      return { title: 'LOAD A CAREER?', foot: [], body: [
        words(`THE FILE TAKES THE PLACE OF THIS CAREER${career ? `: ${loss(career)}` : ''}.`),
        button('KEEP MY CAREER', () => show('settings')), button('CHOOSE A FILE', () => files.click()),
      ] };
    },
  };
  /** Where Escape leads. */
  const parent: Record<Page, Page> = { main: 'main', controls: 'main', settings: 'main', credits: 'main', restart: 'main', load: 'settings' };

  const stops = () => [...root.querySelectorAll<HTMLElement>('button, a, input:not([hidden])')];
  const show = (to: Page) => {
    const from = page;
    page = to;
    say('');
    const { title, body, foot } = pages[to]();
    const head = title ? [el('h2', '', pix(title))] : [], inside = el('div', 'body', ...body);
    const panel = el('div', `panel ${to}`, ...head, inside, ...(foot.length ? [el('div', 'foot', ...foot)] : []), news);
    const hint = el('div', 'hint', pix(to === 'main' && kind === 'title' ? '↑↓ CHOOSE   ENTER OK' : '↑↓ CHOOSE   ENTER OK   ESC BACK', SOFT));
    root.replaceChildren(...(to === 'main' && kind === 'title' ? [logo()] : []), panel, hint, files);
    // Coming back, the line that led there has the focus again.
    const label = { controls: 'CONTROLS', settings: 'SETTINGS', credits: 'CREDITS', restart: 'NEW CAREER', load: 'LOAD CAREER FROM A FILE', main: '' }[from];
    const back = parent[from] === to && from !== to ? stops().find((e) => e.textContent === label) : undefined;
    (back ?? (to === 'credits' ? stops().at(-1) : stops()[0]))?.focus({ preventScroll: true });
  };

  // Escape and the moving keys end here. Enter and Space go on to the page, whose first key press switches the sound on.
  addEventListener('keydown', (e) => {
    if (!showing || e.metaKey || e.ctrlKey || e.altKey) return;
    const own = () => { e.preventDefault(); e.stopImmediatePropagation(); };
    if (e.code === 'Escape') {
      own();
      if (e.repeat) return;
      if (page !== 'main') show(parent[page]);
      else if (kind === 'pause') host.play();
      return;
    }
    const list = stops(), at = list.indexOf(document.activeElement as HTMLElement);
    if (e.code === 'Enter' || e.code === 'Space' || e.code === 'NumpadEnter') {
      // A key held down must not run through several pages.
      // Space also climbs, so it must not end a pause by accident.
      if (e.repeat || (e.code === 'Space' && kind === 'pause' && page === 'main' && at === 0)) own();
      else if (at < 0) { own(); list[0]?.focus(); }
      return;
    }
    const up = e.code === 'ArrowUp', down = e.code === 'ArrowDown';
    if (!up && !down && e.code !== 'Tab') return;
    own();
    const body = root.querySelector('.body');
    // Pages to read scroll when they do not fit.
    if (body && (up || down) && (page === 'controls' || page === 'credits') && body.scrollHeight > body.clientHeight + 1) { body.scrollBy(0, up ? -48 : 48); return; }
    list[nextFocus(at, list.length, up || (e.code === 'Tab' && e.shiftKey))]?.focus();
  }, true);

  const fit = () => {
    const s = Math.max(1, Math.min(Math.max(2, Math.floor(innerHeight / 520)), Math.floor(innerWidth / 170)));
    root.style.setProperty('--s', String(s));
  };
  addEventListener('resize', fit);
  fit();

  return {
    open: (as) => {
      kind = as;
      showing = true;
      page = 'main';
      root.className = as;
      root.setAttribute('role', 'dialog');
      root.setAttribute('aria-modal', 'true');
      root.setAttribute('aria-label', as === 'title' ? NAME : 'Paused');
      html.dataset.menu = as;
      show('main');
    },
    close: () => {
      showing = false;
      root.replaceChildren();
      root.className = '';
      for (const a of ['role', 'aria-modal', 'aria-label']) root.removeAttribute(a);
      delete html.dataset.menu;
    },
    get showing() { return showing; },
  };
};
