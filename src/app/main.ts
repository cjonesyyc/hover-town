import { createFakeWorld } from '../contracts/fakeWorld.ts';
import { listenForInput, toInput } from './input.ts';
import { createLoop } from './loop.ts';
import { readOptions } from './scenes.ts';
import { createKeeper } from './keeper.ts';
import { createSettings } from './settings.ts';
import type { Order, Snapshot } from '../contracts/index.ts';
import type { Menu } from '../contracts/menu.ts';
import type { CameraMode } from '../contracts/view.ts';
import { createSound } from '../audio/index.ts';
import { createView } from '../render/index.ts';
import { createMenu } from '../ui/menu.ts';
import { createSim, isSave } from '../sim/index.ts';
import { fetchWorld } from '../world/fetch.ts';

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const page = document.documentElement;

const fail = (reason: unknown) => {
  const box = byId('error');
  byId('loading').hidden = true;
  box.hidden = false;
  box.textContent = reason instanceof Error ? reason.message : String(reason);
  page.dataset.state = 'error';
};
addEventListener('error', (e) => fail(e.error ?? e.message));
addEventListener('unhandledrejection', (e) => fail(e.reason));

const start = async () => {
  const { scene, seed, freeze, world: name, career, fresh, title } = readOptions(location.search);
  const progress = byId('progress');
  const world = name === 'fake' ? createFakeWorld() : await fetchWorld((share) => { progress.style.width = `${share * 100}%`; });
  const view = createView(byId('view'), byId('hud'), world, scene && 'fixed' in scene ? scene.fixed : undefined);
  let shop: Snapshot['shop'] = null;
  let order: Order | undefined;
  let camera: CameraMode = scene && 'follow' in scene ? scene.follow : 'chase';
  view.setCamera(camera);
  const fit = () => view.resize(innerWidth, innerHeight);
  addEventListener('resize', fit);
  fit();

  const sound = createSound(world), settings = createSettings(() => localStorage);
  const apply = () => { sound.setVolume(settings.loudness()); view.setShake?.(settings.now().shake); };
  apply();
  /** Made last, as it shows the career. */
  let menu: Menu | undefined, stopped = false;
  const quieten = () => sound.hush(document.hidden || stopped || !!menu?.showing);
  // Browsers allow sound only after a key or a click.
  for (const type of ['keydown', 'pointerdown'] as const) addEventListener(type, () => sound.wake());
  document.addEventListener('visibilitychange', quieten);
  quieten();

  const input = freeze ? { read: () => toInput(new Set()), lookingDown: () => false } : listenForInput((action) => {
    if (typeof action === 'number') { order = shop?.[action]?.order; return; }
    if (action === 'menu') { menu?.open('pause'); return quieten(); }
    if (action === 'map') return view.toggleMap();
    if (action === 'next') return view.nextCall();
    if (action === 'mute' || action === 'louder' || action === 'quieter') {
      if (action === 'mute') settings.mute(); else settings.turn(action === 'louder');
      apply();
      return view.note?.(settings.words());
    }
    camera = camera === 'chase' ? 'cockpit' : 'chase';
    view.setCamera(camera);
  }, () => !!menu?.showing);
  // Test scenes, chosen seeds and the small city never touch the player's career.
  const keeper = createKeeper(career ? () => localStorage : null);
  if (fresh) {
    keeper.forget();
    // Otherwise a reload would throw the new career away as well.
    const url = new URL(location.href);
    url.searchParams.delete('new');
    url.searchParams.delete('play');
    history.replaceState(null, '', url);
  }
  const sim = createSim(world, seed ?? keeper.seed(), keeper.load());
  const advance = createLoop(sim, () => {
    const read = order ? { ...input.read(), order } : input.read();
    order = undefined;
    return read;
  });
  /** Set when this career must not be written over what comes next. */
  let leaving = false;
  addEventListener('pagehide', () => { if (!leaving) keeper.store(sim.save()); });
  /** Loads the page again, with the given options in its address. */
  const reopen = (search: string) => {
    leaving = stopped = true;
    if (location.search === search) location.reload();
    else location.search = search;
  };
  menu = createMenu(byId('menu'), {
    career: () => { const { calls, money, reputation } = JSON.parse(sim.save()) as Record<'calls' | 'money' | 'reputation', number>; return calls || money || reputation ? { calls, money, reputation } : null; },
    settings: settings.now,
    change: (to) => { settings.change(to); apply(); },
    play: () => { menu?.close(); quieten(); },
    restart: () => reopen(career ? '?new=1&play=1' : location.search),
    exportCareer: () => sim.save(),
    importCareer: (text) => {
      if (!career || stopped || !isSave(text)) return false;
      keeper.store(text);
      reopen('');
      return true;
    },
  });
  await view.ready();
  byId('loading').hidden = true;
  if (title) menu.open('title');
  quieten();

  addEventListener('storage', () => {
    if (stopped || !keeper.replaced()) return;
    stopped = true;
    quieten();
    const box = byId('error');
    box.hidden = false;
    box.textContent = 'You opened the game in another tab, so this one has stopped. Reload this page to play here instead.';
  });

  let last = performance.now();
  const draw = (now: number) => {
    if (stopped) return;
    view.setLookDown(input.lookingDown());
    const frame = advance(freeze || menu?.showing ? 0 : (now - last) / 1000);
    shop = frame.curr.shop;
    keeper.watch(frame.curr.tick, frame.events, sim);
    view.render(frame);
    sound.play(frame, camera);
    last = now;
    page.dataset.stats = JSON.stringify(view.stats());
    page.dataset.state = 'ready';
    requestAnimationFrame(draw);
  };
  requestAnimationFrame(draw);
};
start().catch(fail);
