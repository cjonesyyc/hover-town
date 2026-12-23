import { Person, type Mission } from '../../contracts/index.ts';
import { overlap } from '../buildings.ts';
import { clamp } from '../math.ts';
import { besideRoad, along } from '../roads.ts';
import { DT, JAM, ROAD, SITE, WALKERS } from '../tuning.ts';
import { allow, calming, flat, harder, picker, type Actor, type Call, type CallKind, type Setting } from './call.ts';
import { JAM_LINES as LINES } from './radio.ts';
import { canStand, placeName } from './site.ts';

const offer = (setting: Setting, id: number): Call | null => {
  const { world, roads, rng, heli, reputation, cause, findPrisms } = setting;
  const { minX, maxX, minZ, maxZ } = world.bounds, small = (maxX - minX) * 0.6;
  // Trouble elsewhere is met where it is; other jams keep a distance, so nobody sees them appear.
  const from = cause ?? heli.pos, furthest = cause ? JAM.cause : Math.min(harder(JAM.far, JAM.farHard, reputation), small);
  const nearest = cause ? 0 : Math.min(JAM.near, furthest / 2);
  const angle = rng() * 2 * Math.PI, r = Math.sqrt(nearest ** 2 + rng() * (furthest ** 2 - nearest ** 2));
  const spots = roads.spots(from.x + Math.cos(angle) * r, from.z + Math.sin(angle) * r);
  const spot = spots[Math.floor(rng() * spots.length)];
  if (!spot) return null;
  const edge = world.graph.edges[spot.edge]!, { x, z } = spot;
  if (edge.deck || (edge.cls !== 'major' && edge.cls !== 'minor')) return null;
  if (![0, 1, 2, 3].some((l) => roads.open(spot.edge * 4 + l))) return null;
  const middle = besideRoad(edge, false, 0, 0, 0), s = spot.share * middle.length;
  // On short city blocks the middle will do.
  if (Math.min(s, middle.length - s) < Math.min(JAM.junction, middle.length * 0.3) || middle.length < JAM.junction) return null;
  if (flat(from, spot) < nearest || flat(from, spot) > furthest) return null;
  if (x < minX + SITE.edge || x > maxX - SITE.edge || z < minZ + SITE.edge || z > maxZ - SITE.edge) return null;
  if (findPrisms(x, z, JAM.clear).some((p) => p.top > world.heightAt(x, z) + 1 && overlap(p, x, z, JAM.clear))) return null;

  const pick = picker(rng);
  // Two drivers beside the road, telling each other whose fault it is.
  const path = besideRoad(edge, rng() < 0.5, ROAD.width[edge.cls] / 2 + WALKERS.verge, 0, 0);
  const people = [-1.2, 1.2].flatMap((d): Actor[] => {
    const p = along(path, clamp(spot.share * path.length + d, 0, path.length));
    return canStand(world, findPrisms(p.x, p.z, 5), p.x, p.z) ? [{ x: p.x, y: world.heightAt(p.x, p.z), z: p.z, state: Person.wave }] : [];
  });
  const town = placeName(world, x, z), target = { x, y: world.heightAt(x, z), z };
  const { seconds, lowFuel, route } = allow(setting, target, 0, JAM.overhead);
  const limit = seconds + clamp(JAM.longest - seconds, 0, JAM.wait);
  const pay = JAM.pay * clamp(route / JAM.usual, JAM.easiest, JAM.hardest);
  const mission: Mission = {
    id, type: 'jam', stage: 'reach', target, radius: JAM.radius, place: town,
    timeLeft: limit, timeLimit: limit, reward: Math.round(pay), status: 'active', progress: 0,
  };
  const jam = { ...target, r: JAM.knot, hold: 1 }, shout = harder(JAM.shout, JAM.shoutHard, reputation);
  let elapsed = 0;
  /** 1…0 until the pay is at its smallest. It goes on while the clock waits for the shouting. */
  const early = () => clamp(1 - elapsed / seconds, 0, 1);
  const calm = calming();
  let sinceAnswer = JAM.answer / 2, told = false, tooHigh = false;

  return {
    mission, people, jam, lowFuel,
    opening: cause ? LINES.caused[cause.why](town) : pick(LINES.call)(town),
    bonus: early,
    after: () => calm(people),
    step: ({ heli: h, say }) => {
      const away = flat(h.pos, target), up = h.pos.y - target.y;
      const over = away <= mission.radius && !h.wrecked, near = over && up <= JAM.earshot;
      // Nobody drives off by themselves while they are being shouted at, so the work is never for nothing.
      elapsed += DT;
      if (!(h.shouting && near)) mission.timeLeft = Math.max(0, mission.timeLeft - DT);
      mission.reward = Math.round(pay * (JAM.least + (1 - JAM.least) * early()));
      mission.stage = near || (mission.stage === 'work' && away <= mission.radius * 2) ? 'work' : 'reach';
      if (over && !told) { told = true; if (!h.shouting) say(LINES.howTo); }
      if (h.shouting && over && !near) { if (!tooHigh) say(LINES.high); tooHigh = true; }
      else if (!h.shouting) tooHigh = false;
      if (h.shouting && near) {
        const loud = 1 - (1 - JAM.faint) * Math.max(away / mission.radius, up / JAM.earshot);
        jam.hold = Math.max(0, jam.hold - (loud * DT) / shout);
        mission.progress = 1 - jam.hold;
        if ((sinceAnswer += DT) > JAM.answer && jam.hold > 0.15) { sinceAnswer = 0; say(pick(LINES.answers)); }
      }
      if (jam.hold === 0) {
        for (const p of people) p.state = Person.cheer;
        return { result: 'won', text: pick(LINES.won) };
      }
      if (mission.timeLeft > 0) return null;
      for (const p of people) p.state = Person.stand;
      return { result: 'lost', text: pick(LINES.lost) };
    },
  };
};
export const jam: CallKind = { offer };
