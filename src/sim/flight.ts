import type { Input, Vec3 } from '../contracts/index.ts';
import { axis, clamp, follow, mix, wrapAngle } from './math.ts';
import { BUCKET, CHINOOK, FLIGHT, BODY, GROUND, HEIGHT, HOVER, RESCUE, ROTOR, WIND, type HeliModel } from './tuning.ts';

/** Everything the flight model remembers between steps. Changed in place by `stepFlight`. */
export interface FlightState {
  pos: Vec3;
  vel: Vec3;
  heading: number;
  /** rad/s, clockwise. */
  turnRate: number;
  pitch: number;
  roll: number;
  rotor: number;
  /** m/s² along the nose, to the right, and up: controls act on these with a delay. */
  push: { forward: number; side: number; up: number };
  /** Height being held, or null while the pilot or a hill is changing it. */
  holdY: number | null;
  /** Place being held in a hands-off hover, or null. */
  spot: { x: number; z: number } | null;
  /** Skid clearance kept over rising ground. */
  clearance: number;
  grounded: boolean;
}

/** What the flight model may know about the world. */
export interface Surroundings {
  /** Height of the ground or roof directly beneath, world y. */
  below: number;
  /** Underside of the lowest thing overhead, world y; Infinity in the open. */
  above: number;
  /** False over water, where it must keep hovering instead of settling down. */
  canSit: boolean;
  /** m/s */
  wind: Vec3;
  /** 0…1: how strongly the Chinook blows, from the west. */
  chinook?: number;
  /** Natural ground, used to climb over hills ahead. */
  terrainAt(x: number, z: number): number;
  /** Set over water with the bucket or the ladder out: skid clearance at which descending stops, so the bucket can fill and the skids stay dry. */
  dip?: number;
  /** That holds at any speed. Otherwise a fast pass gets no help. */
  dry?: boolean;
  /** Set close above a drifting raft: hands off, the hover drifts along with it, m/s, and is drawn towards it. */
  carry?: { x: number; z: number; vel: { x: number; z: number } };
  /** The bridge surface at a point if it is no higher than `limit`, else −Infinity. Leave out when not above a bridge. */
  deckAt?(x: number, z: number, limit: number): number;
}

export const createFlight = (pos: Vec3, heading = 0): FlightState => ({
  pos: { ...pos }, vel: { x: 0, y: 0, z: 0 }, heading, turnRate: 0, pitch: 0, roll: 0, rotor: ROTOR.hover,
  push: { forward: 0, side: 0, up: 0 }, holdY: pos.y, spot: null, clearance: HEIGHT.hillClearance, grounded: false,
});

/** Inertia relative to the empty helicopter. */
export const loadOf = (passengers: number, water: number): number =>
  1 + passengers * FLIGHT.passengerLoad + water * FLIGHT.waterLoad;

/** Push wanted to get from one speed to another. Slowing down uses the brakes, which are stronger. */
const pushFor = (speed: number, wanted: number): number => {
  const braking = speed * wanted < 0 || Math.abs(wanted) < Math.abs(speed);
  const limit = braking ? FLIGHT.brake : FLIGHT.accel;
  return clamp((wanted - speed) * (braking ? FLIGHT.brakeEase : FLIGHT.accelEase), -limit, limit);
};

/** Slowest climb that clears the ground along the current path. Negative or −Infinity when nothing is in the way. */
const hillClimb = (s: FlightState, around: Surroundings): number => {
  let needed = -Infinity;
  const clearance = Math.max(s.clearance, Math.min(HEIGHT.hillClearance, Math.hypot(s.vel.x, s.vel.z) * HEIGHT.speedClearance));
  const above = s.pos.y - GROUND.skids - around.below;
  const deckClearance = Math.max(Math.min(clearance, above), Math.min(clearance, Math.hypot(s.vel.x, s.vel.z) * HEIGHT.speedClearance));
  const stride = Math.hypot(s.vel.x, s.vel.z) * HEIGHT.hillLookStep;
  let level = around.below;
  for (let t = HEIGHT.hillLookStep; t <= HEIGHT.hillLook; t += HEIGHT.hillLookStep) {
    const x = s.pos.x + s.vel.x * t, z = s.pos.z + s.vel.z * t;
    const ground = around.terrainAt(x, z);
    if (around.deckAt) {
      const deck = around.deckAt(x, z, level + HEIGHT.deckRise * stride + GROUND.step);
      if (deck > -Infinity) level = deck;
      // Along a bridge it keeps the height it has over the road, so arriving over one never throws it up.
      needed = Math.max(needed, (deck + GROUND.skids + deckClearance - s.pos.y) / t);
    }
    needed = Math.max(needed, (ground + GROUND.skids + clearance - s.pos.y) / t);
  }
  return Math.min(needed, HEIGHT.hillClimb);
};

/** Slowest climb that clears a river bank ahead with Shift held. Where it is flat there is nothing to clear. */
const bankClimb = (s: FlightState, around: Surroundings): number => {
  let needed = -Infinity;
  for (let t = HEIGHT.hillLookStep; t <= BUCKET.bankLook; t += HEIGHT.hillLookStep) {
    const ground = around.terrainAt(s.pos.x + s.vel.x * t, s.pos.z + s.vel.z * t);
    if (ground > around.below + BUCKET.bankRise) needed = Math.max(needed, (ground + GROUND.skids + BUCKET.bankClear - s.pos.y) / t);
  }
  return Math.min(needed, HEIGHT.hillClimb);
};

/** Chooses the vertical speed: pilot first, then hills, then the held height. */
const climbWanted = (s: FlightState, lift: number, stick: number, around: Surroundings, model: HeliModel): { speed: number; hill: boolean } => {
  const above = s.pos.y - GROUND.skids - around.below;
  let speed = 0;
  if (lift < 0) {
    const rush = clamp((Math.hypot(s.vel.x, s.vel.z) - HEIGHT.cushionSlow) / (HEIGHT.cushionFast - HEIGHT.cushionSlow), 0, 1);
    const cushion = mix(mix(HEIGHT.cushionSink, HEIGHT.cushionSinkFast, rush), 1, clamp(above / HEIGHT.cushion, 0, 1));
    speed = lift * model.descendSpeed * cushion;
    if (around.dip !== undefined) {
      const wild = around.dry ? 0 : clamp((Math.hypot(s.vel.x, s.vel.z) - BUCKET.dipCalm) / (BUCKET.dipWild - BUCKET.dipCalm), 0, 1);
      speed = mix(Math.max(speed, Math.min(1, (around.dip - above) * BUCKET.dipEase), bankClimb(s, around)), speed, wild);
    }
    s.clearance = clamp(above + Math.min(0, s.vel.y) * HEIGHT.settleTime, 0, HEIGHT.hillClearance);
    s.holdY = null;
    return { speed, hill: false };
  }
  if (lift > 0) {
    speed = lift * model.climbSpeed;
    // Only ever grows here, so climbing towards a hill never weakens the help.
    s.clearance = clamp(above, s.clearance, HEIGHT.hillClearance);
    s.holdY = null;
  } else if (stick === 0 && around.canSit && above < GROUND.sitHeight && Math.hypot(s.vel.x, s.vel.z) < GROUND.sitDrift) {
    s.holdY = null;
    s.clearance = 0;
    return { speed: -GROUND.sitSpeed, hill: false };
  } else {
    if (s.holdY === null && Math.abs(s.vel.y) < HEIGHT.lockBelow) s.holdY = s.pos.y;
    if (s.holdY !== null) speed = clamp((s.holdY - s.pos.y) * HEIGHT.holdEase, -HEIGHT.holdSpeed, HEIGHT.holdSpeed);
  }

  // The new height is kept after a hill: it follows the helicopter, not the ground.
  // Under a skywalk the help stops short of the underside.
  const headroom = (around.above - HEIGHT.headroom - BODY.head - s.pos.y) * HEIGHT.holdEase;
  const needed = Math.min(hillClimb(s, around), Math.max(0, headroom));
  if (needed > Math.max(speed, HEIGHT.hillNotice)) {
    s.holdY = null;
    return { speed: needed, hill: true };
  }
  const room = (HEIGHT.ceiling + around.terrainAt(s.pos.x, s.pos.z) + GROUND.skids - s.pos.y) * HEIGHT.ceilingEase;
  if (room < speed) {
    s.holdY = null;
    speed = Math.max(room, -HEIGHT.ceilingSink);
  }
  return { speed, hill: false };
};

/** Skids on the ground without lift: slide to a stop, level out, ignore the stick. */
const stepOnGround = (s: FlightState, dt: number) => {
  const speed = Math.hypot(s.vel.x, s.vel.z);
  const keep = speed > 0 ? Math.max(0, 1 - (GROUND.friction * dt) / speed) : 0;
  s.vel.x *= keep;
  s.vel.z *= keep;
  s.vel.y = Math.min(s.vel.y, 0);
  s.push = { forward: 0, side: 0, up: 0 };
  s.holdY = null;
  s.spot = null;
  s.clearance = 0;
  s.turnRate = follow(s.turnRate, 0, FLIGHT.turnLag, dt);
  s.pitch = follow(s.pitch, 0, FLIGHT.tiltLag, dt);
  s.roll = follow(s.roll, 0, FLIGHT.tiltLag, dt);
  s.rotor = follow(s.rotor, ROTOR.idle, ROTOR.lag, dt);
};

const stepInAir = (s: FlightState, input: Input, around: Surroundings, model: HeliModel, load: number, dt: number) => {
  const lift = axis(input.lift);
  let ahead = axis(input.pitch);
  let side = axis(input.strafe);
  const stick = Math.hypot(ahead, side);
  if (stick > 1) { ahead /= stick; side /= stick; }

  // Turning: slower at speed, and the flight path follows the nose only partly.
  const pace = clamp(Math.hypot(s.vel.x, s.vel.z) / model.topSpeed, 0, 1);
  s.turnRate = follow(s.turnRate, axis(input.turn) * mix(FLIGHT.turnRate, FLIGHT.turnRateFast, pace), FLIGHT.turnLag * load, dt);
  const swing = s.turnRate * FLIGHT.turnGrip * dt;
  const vx = s.vel.x * Math.cos(swing) - s.vel.z * Math.sin(swing);
  const vz = s.vel.x * Math.sin(swing) + s.vel.z * Math.cos(swing);
  s.heading = wrapAngle(s.heading + s.turnRate * dt);

  const sin = Math.sin(s.heading), cos = Math.cos(s.heading);
  let forward = vx * sin - vz * cos;
  let right = vx * cos + vz * sin;
  let wantForward = ahead * (ahead > 0 ? model.topSpeed : model.reverseSpeed);
  let wantRight = side * model.strafeSpeed;
  const chinook = around.chinook ?? 0;
  if (chinook > 0 && stick > 0) {
    // The faster it flies, the more the moving air takes it along. Let go, it stops as always.
    const taken = chinook * CHINOOK.carries * clamp((Math.hypot(vx, vz) - CHINOOK.slow) / (CHINOOK.fast - CHINOOK.slow), 0, 1);
    wantForward += taken * sin;
    wantRight += taken * cos;
  }
  const { carry } = around, along = carry ? carry.vel.x * sin - carry.vel.z * cos : 0, across = carry ? carry.vel.x * cos + carry.vel.z * sin : 0;
  if (stick > 0) s.spot = null;
  else if (!s.spot && Math.hypot(forward - along, right - across) < HOVER.lockBelow) s.spot = { x: s.pos.x, z: s.pos.z };
  if (s.spot) {
    if (carry) {
      const x = carry.x - s.spot.x, z = carry.z - s.spot.z, draw = Math.min(1, RESCUE.pull / Math.max(1e-6, Math.hypot(x, z)));
      s.spot.x += (carry.vel.x + x * draw) * dt;
      s.spot.z += (carry.vel.z + z * draw) * dt;
    }
    const dx = s.spot.x - s.pos.x, dz = s.spot.z - s.pos.z;
    const back = Math.min(HOVER.ease + chinook * CHINOOK.hoverEase, (HOVER.speed + chinook * CHINOOK.hoverSpeed) / Math.max(1e-6, Math.hypot(dx, dz)));
    wantForward = (dx * sin - dz * cos) * back;
    wantRight = (dx * cos + dz * sin) * back;
  }
  if (carry) { wantForward += along; wantRight += across; }
  const lag = FLIGHT.pushLag * load;
  s.push.forward = follow(s.push.forward, pushFor(forward, wantForward) / load, lag, dt);
  s.push.side = follow(s.push.side, pushFor(right, wantRight) / load, lag, dt);
  forward += s.push.forward * dt;
  right += s.push.side * dt;
  const gust = (WIND.push / load) * dt;
  s.vel.x = forward * sin + right * cos + around.wind.x * gust;
  s.vel.z = right * sin - forward * cos + around.wind.z * gust;

  const climb = climbWanted(s, lift, stick, around, model);
  // Clearing a hill ignores the load: heavy should feel slow, not doomed.
  const limit = climb.hill ? HEIGHT.hillAccel : FLIGHT.liftAccel / load;
  const up = clamp((climb.speed - s.vel.y) * FLIGHT.liftEase, -limit, limit);
  s.push.up = follow(s.push.up, up, FLIGHT.liftLag, dt);
  s.vel.y += s.push.up * dt;

  const lean = chinook * CHINOOK.lean;
  const nose = s.push.forward / FLIGHT.pitchPush + (forward / model.topSpeed) * FLIGHT.cruisePitch - lean * sin;
  const bank = (s.push.side + s.turnRate * FLIGHT.turnGrip * forward) / FLIGHT.rollPush - lean * cos;
  s.pitch = follow(s.pitch, clamp(nose, -1, 1) * FLIGHT.maxPitch, FLIGHT.tiltLag, dt);
  s.roll = follow(s.roll, clamp(bank, -1, 1) * FLIGHT.maxRoll, FLIGHT.tiltLag, dt);
  const effort = ROTOR.hover + ROTOR.climb * clamp(s.vel.y / model.climbSpeed, -1, 1) + ROTOR.cruise * pace;
  s.rotor = follow(s.rotor, clamp(effort, 0, 1), ROTOR.lag, dt);
};

/** Moves the helicopter by one step. Contact with walls, roofs and ground is settled afterwards, in contact.ts. */
export const stepFlight = (s: FlightState, input: Input, around: Surroundings, model: HeliModel, load: number, dt: number): void => {
  if (s.grounded && axis(input.lift) <= 0) stepOnGround(s, dt);
  else stepInAir(s, input, around, model, load, dt);
  s.pos.x += s.vel.x * dt;
  s.pos.y += s.vel.y * dt;
  s.pos.z += s.vel.z * dt;
};
