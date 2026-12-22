import { createRng, Person, Surface, type PersonState, type World } from '../contracts/index.ts';
import { contains, type Prism } from './buildings.ts';
import { along, besideRoad, roadsOf, type Path } from './roads.ts';
import { clamp } from './math.ts';
import { DT, ROAD, WALKERS } from './tuning.ts';
import type { Viewer } from './traffic.ts';
import type { Slots } from './slots.ts';

interface Walker { slot: number; path: Path; s: number; way: 1 | -1; x: number; y: number; z: number; state: PersonState; untilLook: number; stuck: boolean }

/** Ordinary people walking beside the streets near the player, only while the player is low enough to see them. */
export const createWalkers = (world: World, seed: number, findPrisms: (x: number, z: number, r: number) => Prism[], slots: Slots) => {
  const roads = roadsOf(world);
  const rng = createRng(seed ^ 0x3a1ce);
  let walkers: Walker[] = [];
  let wanted = 0, untilCount = 0;

  const free = (x: number, z: number) => {
    const { minX, maxX, minZ, maxZ } = world.bounds, ground = world.surfaceAt(x, z);
    return x > minX && x < maxX && z > minZ && z < maxZ && ground !== Surface.water && ground !== Surface.rail
      && !findPrisms(x, z, 0).some((p) => contains(p, x, z));
  };

  const spawn = ({ pos }: Viewer, near: number) => {
    const angle = rng() * 2 * Math.PI, r = near + rng() * (WALKERS.appearFar - near);
    const spots = roads.spots(pos.x + Math.cos(angle) * r, pos.z + Math.sin(angle) * r);
    const spot = spots[Math.floor(rng() * spots.length)];
    if (!spot) return;
    const edge = world.graph.edges[spot.edge]!;
    if (edge.deck || (edge.cls !== 'major' && edge.cls !== 'minor')) return;
    const path = besideRoad(edge, rng() < 0.5, ROAD.width[edge.cls] / 2 + WALKERS.verge, 8, 8);
    const s = rng() * path.length, { x, z } = along(path, s), y = world.heightAt(x, z);
    const away = Math.hypot(x - pos.x, y - pos.y, z - pos.z);
    if (away < near || away > WALKERS.vanish - 5 || !free(x, z)) return;
    const slot = slots.take(x, z);
    if (slot >= 0) walkers.push({ slot, path, s, way: 1, x, y, z, state: Person.walk, untilLook: 0, stuck: false });
  };

  const walk = (w: Walker, { pos }: Viewer) => {
    const away = Math.hypot(w.x - pos.x, w.z - pos.z), low = pos.y - w.y < WALKERS.low;
    w.state = low && away < WALKERS.scare ? Person.run : low && away < WALKERS.cheer ? Person.cheer : Person.walk;
    if (w.state === Person.cheer) return;
    const speed = w.state === Person.run ? WALKERS.run : WALKERS.walk;
    const blocked = () => {
      const s = w.s + w.way * speed * WALKERS.lookEvery * 1.5;
      if (s < 0 || s > w.path.length) return true;
      const p = along(w.path, s);
      return !free(p.x, p.z);
    };
    w.untilLook -= DT;
    if (w.untilLook <= 0) {
      w.untilLook = WALKERS.lookEvery;
      if (w.state === Person.run) {
        const p = along(w.path, w.s);
        w.way = (p.x - pos.x) * p.ux + (p.z - pos.z) * p.uz >= 0 ? 1 : -1;
      }
      w.stuck = false;
      if (blocked()) {
        w.way = w.way === 1 ? -1 : 1;
        // Somebody boxed in between two walls just waits.
        w.stuck = blocked();
      }
    }
    if (w.stuck) { w.state = Person.stand; return; }
    w.s = clamp(w.s + w.way * speed * DT, 0, w.path.length);
    const p = along(w.path, w.s);
    w.x = p.x;
    w.z = p.z;
    w.y = world.heightAt(p.x, p.z);
  };

  return (viewer: Viewer) => {
    const { pos, jumped } = viewer;
    walkers = walkers.filter((w) => {
      walk(w, viewer);
      const stays = Math.hypot(w.x - pos.x, w.y - pos.y, w.z - pos.z) < WALKERS.vanish;
      if (!stays) slots.free(w.slot);
      return stays;
    });
    untilCount -= DT;
    if (jumped || untilCount <= 0) {
      untilCount = 1;
      wanted = Math.min(WALKERS.most, Math.floor(roads.measure(pos.x, pos.z, WALKERS.appearFar).street * WALKERS.density));
    }
    for (let i = jumped ? wanted * 20 : WALKERS.tries; i > 0 && walkers.length < wanted; i--) spawn(viewer, jumped ? 15 : WALKERS.appearNear);
    for (const w of walkers) slots.put(w.slot, w.x, w.y, w.z, w.state);
  };
};
