import { createFakeWorld } from '../contracts/fakeWorld.ts';
import { listenForInput, toInput } from './input.ts';
import { createLoop } from './loop.ts';
import { readOptions } from './scenes.ts';
import type { CameraMode } from '../contracts/view.ts';
import { createView } from '../render/index.ts';
import { createSim } from '../sim/index.ts';

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const page = document.documentElement;

const fail = (reason: unknown) => {
  const box = byId('error');
  box.hidden = false;
  box.textContent = reason instanceof Error ? reason.message : String(reason);
  page.dataset.state = 'error';
};
addEventListener('error', (e) => fail(e.error ?? e.message));
addEventListener('unhandledrejection', (e) => fail(e.reason));

const start = async () => {
  const { scene, seed, freeze } = readOptions(location.search);
  const world = createFakeWorld();
  const view = createView(byId('view'), byId('hud'), world, scene && 'fixed' in scene ? scene.fixed : undefined);
  let camera: CameraMode = scene && 'follow' in scene ? scene.follow : 'chase';
  view.setCamera(camera);
  const fit = () => view.resize(innerWidth, innerHeight);
  addEventListener('resize', fit);
  fit();

  const readInput = freeze ? () => toInput(new Set()) : listenForInput((action) => {
    if (action === 'map') return view.toggleMap();
    camera = camera === 'chase' ? 'cockpit' : 'chase';
    view.setCamera(camera);
  });
  const advance = createLoop(createSim(world, seed), readInput);
  await view.ready();

  let last = performance.now();
  const draw = (now: number) => {
    view.render(advance(freeze ? 0 : (now - last) / 1000));
    last = now;
    page.dataset.stats = JSON.stringify(view.stats());
    page.dataset.state = 'ready';
    requestAnimationFrame(draw);
  };
  requestAnimationFrame(draw);
};
start().catch(fail);
