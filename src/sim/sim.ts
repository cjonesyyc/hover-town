import { Surface, type CreateSim, type GameEvent, type Heli, type Input } from '../contracts/index.ts';
import { createPrismFinder } from './buildings.ts';
import { ceilingOver, easeAtEdge, floorUnder, hitUnderside, hitWalls, slide, touchDown, type Contact, type WallHit } from './contact.ts';
import { createFlight, loadOf, stepFlight, type Surroundings } from './flight.ts';
import { axis, clamp, follow } from './math.ts';
import { BODY, CRASH, DAMAGE, DT, FUEL, GROUND, MAGPIE, ROTOR, SERVICE, START } from './tuning.ts';
import { createWind } from './wind.ts';

const NONE = new Float32Array();

/** Damage points for a speed: nothing when safe, Infinity when it is a crash. */
const cost = (speed: number, safe: number, crash: number, perUnit: number): number =>
  speed > crash ? Infinity : Math.max(0, speed - safe) * perUnit;

/** With an empty tank it always sinks, and the stick only helps to choose where. */
const withoutFuel = (input: Input): Input => ({
  ...input, lift: FUEL.emptyLift, pitch: axis(input.pitch) * FUEL.emptyStick, strafe: axis(input.strafe) * FUEL.emptyStick,
});

/** The save string is not used yet; G7 brings saving. */
export const createSim: CreateSim = (world, seed) => {
  const bases = world.places.filter((p) => p.kind === 'base');
  const home = bases[0];
  if (!home) throw new Error('The world has no base to start from');
  const model = MAGPIE;
  const findPrisms = createPrismFinder(world);
  const blow = createWind(seed, world.heightAt, findPrisms);
  const aboveBase = () => createFlight({
    x: home.pos.x, y: world.heightAt(home.pos.x, home.pos.z) + START.height, z: home.pos.z,
  });

  let s = aboveBase();
  let stock = { fuel: 1, damage: 0, water: 0, passengers: 0 };
  let tick = 0;
  /** Seconds until the wreck is replaced; 0 while flying. */
  let wreck = 0;
  let sinceTouch = 0;
  let sinceWall = Infinity;
  /** m/s of the hardest hit announced since it last got clear of walls. */
  let loudest = 0;
  /** Seconds spent down without fuel away from base. */
  let stranded = 0;

  /** Move, then settle walls and undersides before floors so the floor is judged where it really ends up. */
  const settle = (move: () => void): { wall: WallHit | null; contact: Contact | null } => {
    const from = { ...s.pos };
    const near = findPrisms(from.x, from.z, BODY.radius * 2);
    move();
    easeAtEdge(s, world.bounds);
    const side = hitWalls(s, near, from);
    const under = hitUnderside(s, world, near, from);
    const wall = side && under ? (side.speed > under.speed ? side : under) : side ?? under;
    const contact = touchDown(s, world, near, from);
    s.grounded = contact !== null && !contact.slip;
    if (contact?.slip) slide(s, contact.slip);
    return { wall, contact };
  };

  const respawn = (events: GameEvent[]) => {
    s = aboveBase();
    sinceTouch = 0;
    sinceWall = Infinity;
    stranded = 0;
    events.push({ t: 'respawn', at: { ...s.pos } });
  };

  const fly = (input: Input, around: Surroundings, events: GameEvent[]) => {
    const { wall, contact } = settle(() => stepFlight(s, stock.fuel > 0 ? input : withoutFuel(input), around, model, loadOf(stock.passengers, stock.water), DT));
    const at = { ...s.pos };
    let harm = wall ? cost(wall.speed, DAMAGE.safeWall, DAMAGE.crashWall, DAMAGE.perWall) : 0;
    // Damage always counts, but a long scrape is announced once, and again only when a hit is harder.
    sinceWall += DT;
    if (sinceWall > DAMAGE.newBump) loudest = 0;
    const bump = wall && harm > 0 && wall.speed > loudest ? wall : null;
    if (wall) sinceWall = 0;
    if (bump) loudest = bump.speed;
    if (contact) {
      let landing = cost(contact.down, DAMAGE.safeDown, DAMAGE.crashDown, DAMAGE.perDown);
      if (sinceTouch > DAMAGE.newTouch) landing += cost(contact.sideways, DAMAGE.safeSideways, DAMAGE.crashSideways, DAMAGE.perSideways);
      harm += landing;
      if (contact.kind === 'water') { events.push({ t: 'splash', at }); harm = Infinity; }
      else if (landing > 0 && stock.damage + harm < 100) events.push({ t: 'hardLanding', at });
      sinceTouch = 0;
    } else sinceTouch += DT;

    stock.damage = Math.min(100, stock.damage + harm);
    if (stock.damage >= 100) {
      events.push({ t: 'crash', at });
      wreck = CRASH.pause;
      return;
    }
    if (bump) events.push({ t: 'bump', at: bump.at });

    stock.fuel = Math.max(0, stock.fuel - (s.rotor / FUEL.effort) * (DT / FUEL.lasts));
    if (s.grounded && bases.some((b) => Math.hypot(b.pos.x - s.pos.x, b.pos.z - s.pos.z) <= b.radius)) {
      stock.fuel = Math.min(1, stock.fuel + DT / SERVICE.refuel);
      stock.damage = Math.max(0, stock.damage - SERVICE.repair * DT);
    }
    stranded = stock.fuel === 0 && contact ? stranded + DT : 0;
    if (stranded >= FUEL.towAfter) {
      events.push({ t: 'tow', at });
      stock = { ...stock, fuel: 1 };
      respawn(events);
    }
  };

  const fall = (events: GameEvent[]) => {
    settle(() => {
      s.vel.x -= s.vel.x * CRASH.drag * DT;
      s.vel.z -= s.vel.z * CRASH.drag * DT;
      s.vel.y -= CRASH.gravity * DT;
      if (s.grounded) s.vel = { x: 0, y: 0, z: 0 };
      s.rotor = follow(s.rotor, 0, ROTOR.lag, DT);
      s.pos.x += s.vel.x * DT;
      s.pos.y += s.vel.y * DT;
      s.pos.z += s.vel.z * DT;
    });
    wreck = clamp(wreck - DT, 0, CRASH.pause);
    if (wreck > 0) return;
    stock = { fuel: 1, damage: 0, water: 0, passengers: 0 };
    respawn(events);
  };

  return {
    step: (input) => {
      const events: GameEvent[] = [];
      const wind = blow(s.pos, DT);
      if (wreck > 0) fall(events);
      else {
        const { x, y, z } = s.pos;
        const near = findPrisms(x, z, BODY.radius);
        const floor = floorUnder(world, near, x, z, y - GROUND.skids);
        const canSit = floor.roof !== null || world.surfaceAt(x, z) !== Surface.water;
        fly(input, { below: floor.y, above: ceilingOver(near, x, z, y + BODY.head).y, canSit, wind, terrainAt: world.heightAt }, events);
      }
      const heli: Heli = {
        pos: { ...s.pos }, vel: { ...s.vel }, heading: s.heading, pitch: s.pitch, roll: s.roll, rotor: s.rotor,
        ...stock, grounded: s.grounded, wrecked: wreck > 0, model: model.name,
      };
      return {
        tick: ++tick, heli, missions: [], money: 0, reputation: 0, wind,
        cars: NONE, people: NONE, fires: [], events,
      };
    },
    save: () => '{}',
  };
};
