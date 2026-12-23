import * as THREE from 'three';
import { mixHeading, Surface, type Mission, type Snapshot, type Vec3 } from '../contracts/index.ts';
import type { CameraMode, CreateView, View } from '../contracts/view.ts';
import { createPicker, isSearch } from '../ui/call.ts';
import { createHud } from '../ui/hud.ts';
import type { Bearing } from '../ui/pointer.ts';
import { createBucket } from './bucket.ts';
import { createCars } from './cars.ts';
import { createChasers } from './chasers.ts';
import { createChase, type ChaseTarget } from './chase.ts';
import { createCut } from './cut.ts';
import { createEffects, type EffectState } from './effects.ts';
import { createFires } from './fires.ts';
import { createCockpit, createHelicopter, HOOD_TOP, SKIDS } from './helicopter.ts';
import { createLadder } from './ladder.ts';
import { createLookDown } from './lookDown.ts';
import { blendTarget, createMarkers } from './markers.ts';
import { CLEAR_END, CLEAR_START, FOG_END, FOG_START } from './look.ts';
import { AIR } from './materials.ts';
import { createObstacles } from './obstacles.ts';
import { createPeople } from './people.ts';
import { createRafts } from './rafts.ts';
import { createRetroPass } from './retro.ts';
import { createShout } from './shout.ts';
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
  const fires = createFires(world, waterTime);
  const bucket = createBucket();
  const shout = createShout(waterTime);
  const obstacles = createObstacles(world);
  /** Where falling water lands may be far ahead of the helicopter. */
  const under = createObstacles(world);
  const cars = createCars(world);
  const people = createPeople(waterTime);
  const chasers = createChasers(world, waterTime);
  const rafts = createRafts();
  const ladder = createLadder();
  const markers = createMarkers(world);
  const chase = createChase(world, obstacles);
  chase.open();
  const lookDown = createLookDown(obstacles);
  const picker = createPicker();
  /** The calls in the last frame, for the key that picks the next one. */
  let calls: Snapshot['missions'] = [];
  /** Share of the width the shop covers, eased, and the snapshot before the last change of water. */
  let cover = 0, shifted = -1, water = 0, fillFor = 0;
  let wantDown = false, shaking = true;
  const hud = createHud(hudRoot, world);
  const scene = new THREE.Scene();
  scene.add(sky.mesh, tiles.group, heli.shadow, heli.group, effects.mesh, fires.mesh, bucket.group, shout.mesh, cars.group, chasers.group, rafts.group, ladder.mesh, people.mesh, markers.group);
  /** Out of sight at first, but sent to the graphics card while loading. */
  const hidden = [effects.mesh, fires.mesh, bucket.group, shout.mesh, ladder.mesh, ...rafts.group.children, ...chasers.meshes];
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
  /** Picture size in its own pixels. */
  let w = 1, h = 1;
  /** Centres the view in the part of the picture that the shop leaves free. */
  const shift = () => {
    shifted = cover;
    for (const c of [camera, inside]) c.setViewOffset(w, h, (-cover * w) / 2, 0, w, h);
  };
  const lens = (c: THREE.PerspectiveCamera, fov: number, near: number) => {
    if (c.fov === fov && c.near === near) return;
    c.fov = fov;
    c.near = near;
    c.updateProjectionMatrix();
  };
  /** Reused every frame. */
  const target: ChaseTarget = { x: 0, y: 0, z: 0, heading: 0, speed: 0, climb: 0, above: 0 };
  const effect: EffectState = { x: 0, y: 0, z: 0, above: 0, floor: 0, surface: 0, rotor: 0, damage: 0, wrecked: false, wind: { x: 0, y: 0, z: 0 }, vx: 0, vy: 0, vz: 0, bucketX: 0, bucketY: 0, bucketZ: 0, pouring: false, filling: false,
    land: (px, pz, from) => { under.gather(px, pz); return under.floor(px, pz, from); } };
  const bearing: Bearing = { on: false, x: 0, y: 0, ahead: false, right: 0, up: 0, back: 0, distance: 0, drop: 0, dash: 0, moving: false };
  const point = new THREE.Vector3();
  /** Finds the current target in the picture. Over any open water the bucket can fill right there, so nothing points elsewhere. Call once the camera is in place. */
  const aimed: Vec3 = { x: 0, y: 0, z: 0 };
  const aim = (call: Mission | null, first: Vec3 | null, x: number, y: number, z: number) => {
    bearing.on = call !== null && call.status === 'active' && call.stage !== 'board' && call.stage !== 'unload' && !(first && effect.surface === Surface.water);
    if (!call) return;
    const t = first ?? aimed, search = isSearch(call);
    bearing.moving = call.type === 'pursuit' && !search;
    // An area to search counts from its edge, and inside there is nothing to point at.
    bearing.distance = Math.max(0, Math.hypot(t.x - x, t.z - z) - (search ? call.radius : 0));
    if (search && bearing.distance === 0) bearing.on = false;
    bearing.drop = y - t.y;
    camera.updateMatrixWorld();
    point.set(t.x, t.y + 1, t.z).applyMatrix4(camera.matrixWorldInverse);
    bearing.right = point.x;
    bearing.up = point.y;
    bearing.back = Math.max(0, point.z);
    bearing.ahead = point.z < -camera.near;
    if (!bearing.ahead) return;
    point.applyMatrix4(camera.projectionMatrix);
    bearing.x = point.x;
    bearing.y = point.y;
  };
  let glassFor = 0;
  /** Is the current target behind the helicopter's body or tail, as the camera sees it? */
  const hides = (x: number, y: number, z: number): boolean => {
    camera.updateMatrixWorld();
    const far = Math.hypot(camera.position.x - x, camera.position.y - y, camera.position.z - z);
    if (far > Math.hypot(camera.position.x - aimed.x, camera.position.y - aimed.y, camera.position.z - aimed.z)) return false;
    point.set(x, y, z).project(camera);
    const px = point.x, py = point.y, metre = 1 / (far * Math.tan((camera.fov * Math.PI) / 360));
    point.set(aimed.x, aimed.y + 1, aimed.z).project(camera);
    return point.z < 1 && Math.abs(point.x - px) * camera.aspect < 2.6 * metre && Math.abs(point.y - py) < 4.2 * metre;
  };
  const turnDown = new THREE.Quaternion(), facing = new THREE.Euler(0, 0, 0, 'YXZ'), place = new THREE.Vector3();
  let feet = 0;
  const floorAt = (x: number, z: number) => obstacles.floor(x, z, feet);

  return {
    times: tiles.times,
    memory: () => ({ ...renderer.info.memory }),
    ready: async () => {
      hud.prepare();
      await tiles.load(camera.position.x, camera.position.z);
      // One unseen frame sends everything to the graphics card, including what is hidden at first.
      for (const o of hidden) o.visible = true;
      retro.render(scene, camera, cockpit.scene, inside);
      for (const o of hidden) o.visible = false;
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
      for (const e of events) if (e.t === 'respawn') { chase.cut(); chase.open(); lookDown.cut(); effects.clear(); bucket.cut(); ladder.cut(); }

      obstacles.gather(x, z);
      feet = y - SKIDS;
      const floor = obstacles.floor(x, z, feet, 1.9);
      const above = Math.max(0, feet - floor);
      calls = curr.missions;
      const call = picker.current(calls);
      if (call) blendTarget(prev.missions, call, alpha, aimed);
      // Known since the last time the panel was drawn, a twentieth of a second ago at most.
      const goal = call?.status === 'active' ? hud.goal : null;
      heli.setModel(b.model);
      heli.group.position.set(x, y, z);
      heli.group.rotation.set(-pitch, -heading, -roll);
      heli.animate(b.rotor, b.wrecked, dt);
      heli.placeShadow(x, z, above, floorAt);
      const flying = !fixed && mode === 'cockpit';
      // A wreck is only worth seeing from outside.
      const pilot = flying && !b.wrecked;
      waterTime.value = now % 3600;

      bucket.update(x, y, z, b.vel.x, b.vel.z, b.bucket && !b.wrecked, mix(a.water, b.water, alpha), b.model === 'magpie' ? 1 : 1.2, dt);
      ladder.update(x, y, z, heading, b.vel.x * Math.sin(heading) - b.vel.z * Math.cos(heading), b.ladder && !b.wrecked, dt);
      fillFor = b.water > water + 1e-6 ? 0.2 : Math.max(0, fillFor - dt);
      water = b.water;
      effect.vx = b.vel.x; effect.vy = b.vel.y; effect.vz = b.vel.z;
      effect.bucketX = bucket.rim.x; effect.bucketY = bucket.rim.y; effect.bucketZ = bucket.rim.z;
      effect.pouring = b.pouring; effect.filling = fillFor > 0;
      shout.update(x, y, z, above, b.shouting, dt);
      fires.update(curr.fires, events, curr.wind, dt);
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
        target.hang = Math.max(bucket.out, ladder.out);
        target.goal = call?.status === 'active' && !isSearch(call) ? Math.hypot((goal ?? aimed).x - x, (goal ?? aimed).z - z) : Infinity;
        target.follow = call?.type === 'pursuit' && call.stage === 'work' && call.status === 'active';
        const c = chase.update(target, dt);
        camera.position.set(c.x, c.y, c.z);
        camera.lookAt(c.lookX, c.lookY, c.lookZ);
        lens(camera, c.fov, c.close ? 0.4 : 1);
      }
      let look: Parameters<typeof heli.setLook>[0] = pilot ? 'cockpit' : 'outside';
      const looking = !fixed && wantDown;
      if (!fixed) {
        const vx = b.vel.x, vz = b.vel.z;
        const d = lookDown.update({ x, y, z, vx, vz, above }, looking, pilot, dt);
        if (d.share > 0) {
          place.copy(camera.position);
          camera.position.lerp(point.set(x, y + d.up, z), d.share);
          if (d.share < 1 && obstacles.blocked(camera.position.x, camera.position.y, camera.position.z, 0.6)) {
            lookDown.finish(looking);
            camera.position.lerpVectors(place, point, d.share);
          }
        }
        if (d.share > 0) {
          // Straight down with the nose up the screen.
          turnDown.setFromEuler(facing.set(-Math.PI / 2, -heading, 0));
          camera.quaternion.slerp(turnDown, d.share);
          lens(camera, mix(camera.fov, 62, d.share), d.floor || camera.near < 1 ? 0.4 : 1);
          if (!pilot || d.share > 0.35) look = d.floor ? 'floor' : d.share > 0.5 ? 'above' : 'outside';
        }
      }
      if (look === 'outside' && !fixed) {
        // The raft or car to watch may be right behind the helicopter: then look through it, a moment longer than needed.
        const watch = call?.status === 'active' && ((call.type === 'rescue' && b.ladder && call.stage === 'reach') || (call.type === 'pursuit' && call.stage === 'work'));
        glassFor = watch && hides(x, y, z) ? 0.6 : Math.max(0, glassFor - dt);
        if (glassFor > 0) look = 'glass';
      } else glassFor = 0;
      heli.setLook(look);
      // Top of the instrument hood below the middle of the view, as a share of half the picture's height.
      bearing.dash = look === 'cockpit' ? HOOD_TOP / Math.tan((COCKPIT_FOV * Math.PI) / 360) : 0;
      if (!fixed && shaking && effects.shake > 0) {
        // Turning only, so shaking never pushes the camera into a wall.
        const k = effects.shake * effects.shake * 0.05;
        camera.rotation.x += k * Math.sin(now * 61);
        camera.rotation.y += k * Math.sin(now * 47 + 1);
        camera.rotation.z += k * Math.sin(now * 53 + 2);
      }
      inside.position.copy(cockpit.group.position);
      inside.rotation.copy(cockpit.group.rotation);

      // The sky and the light follow the wind at once; the view opens up as the city out there gets built.
      const chinook = mix(prev.chinook, curr.chinook, alpha), fogEnd = tiles.clear(chinook, dt);
      AIR.value.set(chinook, mix(FOG_START, CLEAR_START, (fogEnd - FOG_END) / (CLEAR_END - FOG_END)), fogEnd);
      // A wrecked or empty helicopter soon appears at the base, so have the city around it ready.
      tiles.update(camera.position.x, camera.position.z, !fixed && (b.wrecked || b.fuel <= 0) ? home : null);
      const respawned = events.some((e) => e.t === 'respawn');
      cars.update(prev.cars, curr.cars, alpha, dt, camera.position, respawned);
      chasers.update(prev.chasers, curr.chasers, alpha, dt, camera.position, respawned);
      rafts.update(prev.rafts, curr.rafts, alpha, now % 3600, camera.position);
      people.update(prev.people, curr.people, alpha, dt, camera.position, x, z, heading, rafts, respawned);
      const lost = !!call && picker.lost(call);
      markers.update(prev.missions, calls, alpha, now, x, z, camera.position, call ? call.id : NaN, goal, lost);
      aim(call, goal, x, y, z);
      hud.update(curr, above, events, bearing, call, looking, effect.surface === Surface.water, pilot, lost);
      cover += (hud.cover - cover) * (1 - Math.exp(-dt / 0.25));
      if (Math.abs(cover - hud.cover) < 0.002) cover = hud.cover;
      if (!fixed && cover !== shifted) shift();
      renderer.info.reset();
      retro.render(scene, camera, look === 'cockpit' ? cockpit.scene : undefined, inside);
    },
    resize: (width, height) => {
      const size = retro.resize(width, height);
      w = size.w;
      h = size.h;
      hud.resize(width, height);
      for (const c of [camera, inside]) {
        c.aspect = w / h;
        if (fixed) c.updateProjectionMatrix();
      }
      if (!fixed) shift();
    },
    setLookDown: (on) => { wantDown = on; },
    setCamera: (m) => { if (m !== mode) chase.cut(); mode = m; },
    nextCall: () => picker.next(calls),
    toggleMap: () => hud.toggleMap(),
    note: (text) => hud.note(text),
    setShake: (on) => { shaking = on; },
    stats: () => ({ drawCalls: renderer.info.render.calls, triangles: renderer.info.render.triangles }),
    dispose: () => {
      hud.dispose();
      tiles.dispose();
      for (const part of [sky, heli, fires, bucket, shout, cockpit, effects, cars, chasers, rafts, ladder, people, markers, retro, renderer]) part.dispose();
    },
  };
};
