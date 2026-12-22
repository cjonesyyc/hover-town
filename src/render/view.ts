import * as THREE from 'three';
import { mixHeading } from '../contracts/index.ts';
import type { CameraMode, CreateView, View } from '../contracts/view.ts';
import { createHud } from '../ui/hud.ts';
import { createChase, type ChaseTarget } from './chase.ts';
import { createCut } from './cut.ts';
import { createEffects, type EffectState } from './effects.ts';
import { createCockpit, createHelicopter, SKIDS } from './helicopter.ts';
import { createObstacles } from './obstacles.ts';
import { createRetroPass } from './retro.ts';
import { createSky } from './sky.ts';
import { Tiles, type BuildTimes } from './tiles.ts';

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const COCKPIT_FOV = 65;
/** Pilot's eye above and in front of the body centre, metres. */
const EYE = { up: 0.55, ahead: 0.7 };
/** The cockpit tilts less than the helicopter, or hard flying would point it at the ground. */
const EASY_PITCH = 0.55;
const EASY_ROLL = 0.8;

/** `times` and `memory` are for the benchmark. */
export const createGameView = (...[canvas, hudRoot, world, fixed]: Parameters<CreateView>): View & { times: BuildTimes; memory(): { geometries: number; textures: number } } => {
  // Colours are handled as display values from texture to screen, as games did then.
  THREE.ColorManagement.enabled = false;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.info.autoReset = false;
  const retro = createRetroPass(renderer);
  const waterTime = { value: 0 };
  const tiles = new Tiles(world, waterTime);
  const sky = createSky();
  const heli = createHelicopter();
  const cockpit = createCockpit();
  const effects = createEffects();
  const obstacles = createObstacles(world);
  const chase = createChase(world, obstacles);
  chase.open();
  const hud = createHud(hudRoot, world);
  const scene = new THREE.Scene();
  scene.add(sky.mesh, tiles.group, heli.shadow, heli.group, effects.mesh);
  const home = world.places.find((p) => p.kind === 'base')?.pos ?? null;
  const camera = new THREE.PerspectiveCamera(fixed?.fov ?? 60, 1, 1, 14000);
  camera.rotation.order = 'YXZ';
  const inside = new THREE.PerspectiveCamera(COCKPIT_FOV, 1, 0.1, 10);
  inside.rotation.order = 'YXZ';
  /** Read every frame, so a test can move the fixed camera. */
  const placeFixed = ({ pos, lookAt }: NonNullable<typeof fixed>) => {
    camera.position.set(pos.x, pos.y, pos.z);
    camera.lookAt(lookAt.x, lookAt.y, lookAt.z);
  };
  if (fixed) placeFixed(fixed);
  else {
    // The helicopter starts at the base; until the first frame that is the best guess.
    camera.position.set(home?.x ?? 0, (home?.y ?? 0) + 5, home?.z ?? 0);
  }

  let mode: CameraMode = 'chase';
  const cut = createCut();
  let last = -1;
  /** Picture size in its own pixels, and how much of it the panel covers. */
  let w = 1, h = 1, covered = 0;
  const lens = (c: THREE.PerspectiveCamera, fov: number, near: number) => {
    if (c.fov === fov && c.near === near) return;
    c.fov = fov;
    c.near = near;
    c.updateProjectionMatrix();
  };
  /** Reused every frame. */
  const target: ChaseTarget = { x: 0, y: 0, z: 0, heading: 0, speed: 0, climb: 0, above: 0 };
  const effect: EffectState = { x: 0, y: 0, z: 0, above: 0, floor: 0, surface: 0, rotor: 0, damage: 0, wrecked: false, wind: { x: 0, y: 0, z: 0 } };
  let feet = 0;
  const floorAt = (x: number, z: number) => obstacles.floor(x, z, feet);

  return {
    times: tiles.times,
    memory: () => ({ ...renderer.info.memory }),
    ready: async () => {
      hud.prepare();
      await tiles.load(camera.position.x, camera.position.z);
      // One unseen frame sends everything to the graphics card, including what is hidden at first.
      effects.mesh.visible = true;
      retro.render(scene, camera, cockpit.scene, inside);
      effects.mesh.visible = false;
      tiles.settle();
    },
    render: ({ prev, curr, alpha: blend, events }) => {
      const alpha = cut(curr.tick, blend, events);
      const now = (curr.tick + alpha) / 60;
      const dt = last < 0 ? 0 : Math.min(0.1, Math.max(0, now - last));
      last = now;
      const a = prev.heli, b = curr.heli;
      const x = mix(a.pos.x, b.pos.x, alpha), y = mix(a.pos.y, b.pos.y, alpha), z = mix(a.pos.z, b.pos.z, alpha);
      const heading = mixHeading(a.heading, b.heading, alpha);
      const pitch = mix(a.pitch, b.pitch, alpha), roll = mix(a.roll, b.roll, alpha);
      for (const e of events) if (e.t === 'respawn') { chase.cut(); chase.open(); effects.clear(); }

      obstacles.gather(x, z);
      feet = y - SKIDS;
      const floor = obstacles.floor(x, z, feet, 1.9);
      const above = Math.max(0, feet - floor);
      heli.group.position.set(x, y, z);
      heli.group.rotation.set(-pitch, -heading, -roll);
      heli.animate(b.rotor, b.wrecked, dt);
      heli.placeShadow(x, z, above, floorAt);
      const flying = !fixed && mode === 'cockpit';
      // A wreck is only worth seeing from outside.
      const pilot = flying && !b.wrecked;
      heli.setInside(pilot);
      waterTime.value = now % 3600;

      Object.assign(effect, { x, y, z, above, floor, rotor: b.rotor, damage: b.damage, wrecked: b.wrecked, wind: curr.wind });
      effect.surface = floor > world.heightAt(x, z) + 0.5 ? 3 : world.surfaceAt(x, z);
      effects.update(effect, events, dt);

      if (pilot) {
        const sin = Math.sin(heading), cos = Math.cos(heading);
        camera.position.set(x + sin * EYE.ahead, y + EYE.up, z - cos * EYE.ahead);
        camera.rotation.set(-pitch * EASY_PITCH, -heading, -roll * EASY_ROLL);
        cockpit.group.position.copy(camera.position);
        cockpit.group.rotation.copy(camera.rotation);
        cockpit.setTilt(pitch, roll);
        lens(camera, COCKPIT_FOV, 0.4);
      } else if (fixed) placeFixed(fixed);
      else {
        target.x = x; target.y = y; target.z = z; target.heading = heading; target.above = above;
        target.speed = Math.hypot(b.vel.x, b.vel.z);
        target.climb = b.vel.y;
        const c = chase.update(target, dt);
        camera.position.set(c.x, c.y, c.z);
        camera.lookAt(c.lookX, c.lookY, c.lookZ);
        lens(camera, c.fov, c.close ? 0.4 : 1);
      }
      if (!fixed && effects.shake > 0) {
        // Turning only, so shaking never pushes the camera into a wall.
        const k = effects.shake * effects.shake * 0.05;
        camera.rotation.x += k * Math.sin(now * 61);
        camera.rotation.y += k * Math.sin(now * 47 + 1);
        camera.rotation.z += k * Math.sin(now * 53 + 2);
      }
      inside.position.copy(cockpit.group.position);
      inside.rotation.copy(cockpit.group.rotation);

      // A wrecked or empty helicopter soon appears at the base, so have the city around it ready.
      tiles.update(camera.position.x, camera.position.z, !fixed && (b.wrecked || b.fuel <= 0) ? home : null);
      hud.update(curr, above, events);
      renderer.info.reset();
      retro.render(scene, camera, pilot ? cockpit.scene : undefined, inside);
    },
    resize: (width, height) => {
      const size = retro.resize(width, height);
      w = size.w;
      h = size.h;
      covered = Math.min(h / 3, hud.resize(width, height, size.scale) / size.scale);
      for (const c of [camera, inside]) {
        c.aspect = w / h;
        // Centre the view in the part of the picture above the panel.
        if (fixed) c.updateProjectionMatrix();
        else c.setViewOffset(w, h, 0, covered / 2, w, h);
      }
    },
    setCamera: (m) => { if (m !== mode) chase.cut(); mode = m; },
    toggleMap: () => hud.toggleMap(),
    stats: () => ({ drawCalls: renderer.info.render.calls, triangles: renderer.info.render.triangles }),
    dispose: () => {
      hud.dispose();
      tiles.dispose();
      for (const part of [sky, heli, cockpit, effects, retro, renderer]) part.dispose();
    },
  };
};
