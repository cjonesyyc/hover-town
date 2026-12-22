import { LANDING } from '../contracts/index.ts';

/** Every tuning number of the simulation; landing sink rates are shared through contracts/landing.ts. Metres, seconds and radians unless a comment says otherwise. */
export const DT = 1 / 60;

const deg = Math.PI / 180;

export interface HeliModel {
  name: string;
  /** m/s flat out. Raise for a bigger thrill and a smaller city. */
  topSpeed: number;
  /** m/s flying backwards. Low, so turning round stays the better choice. */
  reverseSpeed: number;
  /** m/s sideways. Enough to line up a landing, not to travel. */
  strafeSpeed: number;
  /** m/s with Space held. */
  climbSpeed: number;
  /** m/s with Shift held, away from the ground. */
  descendSpeed: number;
  /** Passengers it can carry. */
  seats: number;
}

/** The starter helicopter. */
export const MAGPIE: HeliModel = {
  name: 'magpie', topSpeed: 60, reverseSpeed: 20, strafeSpeed: 18, climbSpeed: 12, descendSpeed: 8, seats: 2,
};

export const FLIGHT = {
  /** m/s². Hardest forward or sideways push. Higher feels lighter. */
  accel: 16,
  /** 1/s. How the push fades near the chosen speed. Lower gives a longer, lazier run up to top speed. */
  accelEase: 1.2,
  /** m/s². Hardest slowing when the controls are released or reversed. Lower makes stopping a skill. */
  brake: 26,
  /** 1/s. How the brakes ease off near a hover. Lower drifts longer before settling. */
  brakeEase: 2.5,
  /** s. Delay before a push is fully felt: the main source of weight. Above about 0.3 it wobbles at a stop. */
  pushLag: 0.15,

  /** rad/s when hovering. Quick enough to look around. */
  turnRate: 1.3,
  /** rad/s at top speed. Lower gives wide, heavy turns. */
  turnRateFast: 0.7,
  /** s. Delay before a turn starts and stops. */
  turnLag: 0.18,
  /** 0…1. How much the flight path follows the nose. 1 is on rails; lower skids like a car on snow. */
  turnGrip: 0.75,

  /** rad. Steepest nose angle. */
  maxPitch: 25 * deg,
  /** rad. Steepest bank. */
  maxRoll: 35 * deg,
  /** m/s² that gives full nose angle. Lower looks more dramatic. */
  pitchPush: 18,
  /** 0…1 of full nose angle kept while cruising at top speed. */
  cruisePitch: 0.35,
  /** m/s² sideways that gives full bank. Lower looks more dramatic. */
  rollPush: 36,
  /** s. How slowly the body tilts. */
  tiltLag: 0.18,

  /** m/s². Hardest push up or down from the pilot. */
  liftAccel: 12,
  /** 1/s. How crisply climbing starts and stops. */
  liftEase: 3.5,
  /** s. Delay before a lift change is felt. */
  liftLag: 0.12,

  /** Extra inertia per passenger, as a share of the empty helicopter. */
  passengerLoad: 0.12,
  /** Extra inertia of a full bucket, same unit. */
  waterLoad: 0.5,
} as const;

export const HOVER = {
  /** m/s. Slower than this with the stick released, the spot below is remembered. */
  lockBelow: 1.5,
  /** 1/s. How firmly it drifts back to that spot after a gust. */
  ease: 0.8,
  /** m/s. Fastest drift back. */
  speed: 1.5,
} as const;

export const HEIGHT = {
  /** m/s. Climbing or sinking slower than this, the current height is locked in. */
  lockBelow: 0.5,
  /** 1/s. How firmly the locked height is held. */
  holdEase: 1.5,
  /** m/s. Fastest correction back to the locked height. */
  holdSpeed: 3,
  /** m. Skid clearance kept over rising ground while Shift is not held. Lower flight chosen by the pilot is respected. */
  hillClearance: 8,
  /** s. How far ahead rising ground is noticed. Longer lifts earlier and more gently. */
  hillLook: 3,
  /** s between looks along that path. */
  hillLookStep: 0.2,
  /** m/s. Gentlest climb worth making: gentle slopes count too, or slow low flight would settle into them. */
  hillNotice: 0.05,
  /** Rise per metre up to which a bridge ahead is followed like ground. Higher would hop onto bridges it should fly under. */
  deckRise: 0.15,
  /** 0…1. How closely it must fly along a bridge to follow it. Crossing one side-on never lifts it. */
  deckAlong: 0.8,
  /** m/s. Fastest automatic climb over a hill; well above the pilot's own, so a hill cannot be a trap. */
  hillClimb: 30,
  /** m/s². Push for that climb. */
  hillAccel: 35,
  /** s. Expected drift after Shift is released, so the clearance is not set too high. */
  settleTime: 0.35,

  /** m above ground. Height limit. */
  ceiling: 600,
  /** m kept between the rotor and something overhead when it climbs by itself. */
  headroom: 0.3,
  /** 1/s. How softly the climb fades out at the limit. */
  ceilingEase: 0.8,
  /** m/s. Fastest push back down after the ground drops away beneath the limit. */
  ceilingSink: 4,

  /** m above ground. Top of the ground-effect cushion. */
  cushion: 8,
  /** 0…1 of descend speed left at touchdown with Shift held and no drift. Low enough that this is always a safe landing. */
  cushionSink: 0.2,
  /** Same, when arriving fast: the cushion is left behind, so a rushed landing hurts. */
  cushionSinkFast: 0.8,
  /** m/s over the ground where the cushion starts to weaken. */
  cushionSlow: 4,
  /** m/s over the ground where it is weakest. */
  cushionFast: 20,
  /** m of skid clearance per m/s: fast flight just above the ground lifts itself a little instead of scraping. Must stay low enough to pass under a skywalk. */
  speedClearance: 0.02,
} as const;

export const GROUND = {
  /** m from the helicopter's position down to its skids. The model must match. */
  skids: 1.5,
  /** m. Counts as touching. */
  touch: 0.02,
  /** s. Slipping into a wall within this time of touching it counts as leaning on it: it stops there. */
  wedgeTime: 0.4,
  /** m. Below this, and slow, it sits down by itself, hands off, instead of hanging just above the ground. */
  sitHeight: 0.4,
  /** m/s sideways, at most, to sit down by itself. */
  sitDrift: 4,
  /** m/s. Speed of sitting down. */
  sitSpeed: 0.6,
  /** m/s². Skids sliding to a stop. */
  friction: 14,
  /** m. Half the distance over which the slope is measured. */
  slopeProbe: 2,
  /** rad. Steepest ground to rest on; steeper slopes slide it downhill. */
  maxSlope: 10 * deg,
  /** m. A ledge this much above the skids is stepped onto; higher is a wall. */
  step: 0.3,
  /** m. The same for bridges, which slope and are built from many short pieces. */
  deckStep: 0.5,
  /** m/s. Slipping off a roof edge or a steep slope: slow enough to save with Space. */
  slipSpeed: 2.5,
} as const;

export const BODY = {
  /** m. Collision radius of the cabin. The rotor is forgiven, so gaps feel fair. Must stay above one step at top speed. */
  radius: 2,
  /**
   * m from the helicopter's position up to the top of the rotor, for flying under things. With the skids
   * it needs 3.3 m; a +15 skywalk leaves about 5 m over the street, so passing under one is tight but fair.
   */
  head: 1.8,
  /** 0…1 of the speed into a wall that comes back. Higher feels like a pinball. */
  bounce: 0.4,
  /** How many walls one step can sort out before backing up. */
  wallRounds: 6,
  /** m. To rest on a roof, a ring of points around the centre must be held up: this wide one, to bridge a gap… */
  stance: 1.9,
  /** m. …or this narrow one, for roofs smaller than the helicopter. Smaller allows resting closer to an edge. */
  footing: 0.8,
  /** Points on each ring. Even. */
  stancePoints: 16,
} as const;

export const DAMAGE = {
  /** m/s down. Up to this a landing is free. */
  safeDown: LANDING.safeDown,
  /** m/s down. Beyond this it is a crash. */
  crashDown: LANDING.crashDown,
  /** Points per m/s between the two: 60 at worst. */
  perDown: 15,
  /** m/s sideways at touchdown that is free. */
  safeSideways: 4,
  /** m/s sideways at touchdown that is a crash. */
  crashSideways: 25,
  /** Points per m/s between the two. */
  perSideways: 3,
  /** m/s into a wall that is free: a scrape. */
  safeWall: 2,
  /** m/s into a wall that is free while slipping off an edge, which is not the pilot's doing. */
  safeWallSlipping: 3.5,
  /** m/s into a wall that is a crash. */
  crashWall: 25,
  /** Points per m/s between the two. A 10 m/s bump costs 24. */
  perWall: 3,
  /** s in the air before sideways speed counts again, so one skid is not charged twice. */
  newTouch: 0.3,
  /** s clear of walls before an equal or softer hit is announced again. Longer keeps a scrape to one bump sound. */
  newBump: 0.6,
} as const;

export const CRASH = {
  /** s between the crash and hovering over base again. Long enough to laugh, short enough to retry. */
  pause: 3,
  /** m/s². How the wreck falls. */
  gravity: 9.8,
  /** 1/s. How fast the wreck loses its sideways speed. */
  drag: 1.5,
} as const;

export const FUEL = {
  /** s from full to empty in ordinary flight. */
  lasts: 720,
  /** Rotor effort of ordinary flight: working harder burns faster, idling slower. */
  effort: 0.7,
  /** −1…0. Forced descend control with an empty tank. */
  emptyLift: -0.7,
  /** 0…1 of stick left with an empty tank: enough to choose a landing spot. */
  emptyStick: 0.3,
  /** s down with an empty tank away from base before being towed back. */
  towAfter: 3,
} as const;

export const SERVICE = {
  /** s to fill an empty tank at base. */
  refuel: 15,
  /** Damage points repaired per second at base. */
  repair: 10,
} as const;

export const WIND = {
  /** m/s. Range of the steady wind; the seed picks one. */
  minSpeed: 1.5,
  maxSpeed: 4.5,
  /** rad either side of blowing due east. */
  spread: 60 * deg,
  /** m/s. Strongest gust in the open: a nudge. */
  gustOpen: 1.5,
  /** m/s. Strongest gust right beside a tower: you have to work. */
  gustTower: 9,
  /** s. Shortest and longest time between gusts. */
  gustShortest: 1.5,
  gustLongest: 4,
  /** s. How gradually a gust builds. */
  gustLag: 0.7,
  /** m. How far from a tower its gusts reach. */
  towerReach: 50,
  /** m above the ground that makes a building a tower. */
  towerHeight: 30,
  /** s between checks for towers. */
  lookEvery: 0.25,
  /** 1/s. How hard wind pushes. Higher makes hovering real work. */
  push: 0.35,
} as const;

export const EDGE = {
  /** 1/s. Outward speed allowed per metre left to the edge of the world. Lower starts slowing earlier. */
  ease: 0.6,
} as const;

export const ROTOR = {
  /** 0…1 effort on the ground. */
  idle: 0.3,
  /** 0…1 effort in a hover. */
  hover: 0.6,
  /** Extra effort at full climb; removed at full descent. */
  climb: 0.25,
  /** Extra effort at top speed. */
  cruise: 0.15,
  /** s. Spin-up and spin-down feel. */
  lag: 0.4,
} as const;

export const START = {
  /** m above the base pad at the start. */
  height: 30,
} as const;

export const ROAD = {
  /** m. Road width by class, as in the tile files; the graph does not carry it. */
  width: { highway: 14, major: 12, minor: 9, lane: 5, path: 4 },
  /** m from the middle of the road to the middle of the lane. */
  laneOffset: { highway: 3.5, major: 3, minor: 2.2, lane: 1.1, path: 0 },
  /** Share of the traffic each class attracts. Higher on big roads keeps back lanes quiet. */
  busy: { highway: 1, major: 1, minor: 0.35, lane: 0.05, path: 0 },
  /** m. Road pieces shorter than this are crossed in one curve as part of the junction: a car waiting on one would block others. */
  tiny: 13,
  /** m that cars stop short of the edge of the crossing road. */
  setback: 2,
  /** m. Turning circle there is always room for where a road bends. */
  tightest: 4,
  /** rad. Sharpest turn drivers take at a junction. */
  sharpest: 2.3,
  /** m. Half the width of a car, for fitting past walls. */
  bodyHalf: 0.9,
  /** m above the road. What is higher up is overhead; a skywalk or a bridge is no obstacle. */
  headroom: 1.8,
  /** m above the road. Lower things are driven over. */
  kerb: 0.5,
  /** m. A bridge surface up to this much above a road that overlaps it is the same road; higher it is a wall. */
  cover: 1.2,
  /** Shares of the lane offset tried to get past a wall. The smallest still leaves room for a car the other way. */
  squeeze: [0.8, 0.6, 0.5],
  /** m. Oncoming lanes closer together than this cannot both be used. */
  meeting: 2.4,
  /** m from a waiting car to the way of others through the junction. */
  waiting: 2.2,
  /** m. Furthest a car stops before the end of its road for that. */
  furthestBack: 15,
  /** m around a junction in which buildings may cut off a turn. */
  corner: 14,
  /** m. The same where a road just continues, or ends. */
  setbackPlain: 1.5,
  /** m between the points at which cars and walkers may appear. */
  spotEvery: 20,
  /** m/s². Sideways push drivers accept. Lower makes them crawl round corners. */
  cornering: 3,
  /** m/s. Slowest corner. */
  crawl: 2.5,
} as const;

export const TRAFFIC = {
  /** Most cars at once. */
  most: 300,
  /** Cars per busy-weighted metre of road in reach. Higher feels like rush hour; `most` is the cap downtown. */
  density: 1 / 45,
  /** m from the player, seen from above. New cars appear between these two; at the nearer one a car is about 2 pixels. */
  appearNear: 420,
  appearFar: 640,
  /** m. Cars further away than this are taken out. */
  vanish: 700,
  /** Places tried for new cars per step. Enough to keep up with full speed. */
  tries: 8,
  /** 0…1. How strongly new cars favour the side the player flies towards, at top speed. */
  ahead: 0.8,
  /** m. Bumper to bumper. */
  length: 4.6,
  /** m left to the car in front when standing. */
  gap: 2,
  /** m/s². */
  accel: 2.5,
  /** m/s². Planned braking. */
  brake: 3.5,
  /** m/s². Hardest braking, for a helicopter dropping out of the sky. */
  brakeHard: 9,
  /** Each driver keeps to this share of the speed limit, from slow to fast. */
  slowest: 0.8,
  fastest: 1.1,
  /** s waiting at a junction before others must let this car go first. */
  patience: 3,
  /** s waiting before a driver tries another way. */
  reroute: 8,
  /** s standing still before a car may be taken out, if it is far enough away. */
  giveUp: 45,
  /** m between two paths through a junction below which cars take turns. */
  crossing: 2.6,
  /** m between the middles of two cars side by side below which one waits. */
  width: 1.9,
  /** Steps between a driver's looks at crossing cars. */
  glance: 3,
  /** s standing before a driver squeezes past another car in the way, so nobody waits for ever. */
  pushAfter: 10,
  /** m ahead on the road that drivers steer for, and s of driving on top. Longer cuts corners, shorter wobbles. */
  aim: 2.5,
  aimTime: 0.25,
  /** m. Tightest circle a car can drive. */
  circle: 4,
  /** m per metre driven when a car is raised onto a bridge that overlaps its road. */
  climb: 0.25,

  /** m around the middle of the helicopter that cars will not enter. */
  heliRoom: 5,
  /** m around the people of a call. Small enough to pass somebody lying beside the road. */
  personRoom: 2,
  /** m between the skids and the road below which cars stop. Higher makes low flight stop the city. */
  heliLow: 6,
  /** m ahead that drivers look for it. */
  look: 45,
} as const;

export const WALKERS = {
  /** Most ordinary people at once. */
  most: 40,
  /** People per metre of street in reach. */
  density: 1 / 250,
  /** m from the player in a straight line. A person is about 2 pixels tall at the nearer one. */
  appearNear: 170,
  appearFar: 260,
  vanish: 290,
  /** Places tried per step. */
  tries: 2,
  /** m from the road's edge to where people walk. */
  verge: 1.6,
  /** m/s. */
  walk: 1.4,
  run: 4,
  /** s between looks for a wall or water ahead. */
  lookEvery: 0.5,
  /** m. They stop and cheer at a helicopter this close… */
  cheer: 45,
  /** m. …run from one this close… */
  scare: 14,
  /** m above them. …unless it is higher than this. */
  low: 25,
} as const;

export const CALLS = {
  /** s from the start to the first call: time to take off and look around. */
  first: 20,
  /** s from the end of a call to the next. */
  pauseShortest: 20,
  pauseLongest: 40,
  /** Calls at the same time. */
  most: 1,
  /** Places kept for the people of calls, on top of the ordinary ones. */
  slots: 8,
  /** s a finished call stays on the panel. */
  linger: 6,
  /** m from the player at which people left behind by a call are taken away. */
  forget: 300,
  /** Places tried per step while looking for a spot for a call. */
  tries: 4,
  /** Time bonus: paid on top for a call finished instantly, as a share of the reward. */
  bonus: 0.5,
  /** $. Pay is rounded to this. */
  round: 10,
} as const;

export const SITE = {
  /** m inside the edge of the world. */
  edge: 80,
  /** m kept free around the middle of a landing spot. The rotor looks about 5 m long. */
  clear: 8,
  /** rad. Steepest landing spot; the skids hold to 10 degrees. */
  slope: 6 * deg,
  /** m from the patient to a landing spot. */
  nearest: 6,
  furthest: 20,
  /** Directions and distances tried around the patient. */
  directions: 12,
  rings: 3,
  /** Landing spots needed, out of directions × rings. Higher gives more forgiving places. */
  needed: 4,
  /** m kept between people and walls. */
  wall: 1.5,
} as const;

export const MEDEVAC = {
  /** $ */
  pay: 800,
  /** m. Landing this close to the patient counts. */
  radius: 25,
  /** m between the patient's height and the skids, so a roof next door does not count. */
  level: 5,
  /** m from the player to the patient: the first call, and later ones. */
  firstNear: 500,
  firstFar: 1500,
  near: 700,
  far: 3500,
  /** m kept to the hospital, so there is always a flight. */
  hospital: 1200,
  /** s allowed for take-off, two landings, boarding and unloading. */
  overhead: 130,
  /** m/s in a straight line that the rest of the time limit allows. Higher is stricter. Relaxed cruising is 40. */
  pace: 28,
  /** s extra when the fuel will not last and base has to come first. */
  refuel: 30,
  /** 0…1 of the tank kept as a margin when judging that. */
  reserve: 0.15,
  /** m of flying that counts as difficulty 1, and the limits. */
  usual: 7000,
  easiest: 0.7,
  hardest: 1.6,
  /** s of the patient's health lost per point of damage while aboard. A 10 m/s bump costs 36 s. */
  jolt: 1.5,
  /** s between complaints about it. */
  complain: 12,
  /** m/s. The patient limps with help. Slower makes landing close worth more. */
  limp: 2.5,
  /** m/s. Back to safety when the helicopter leaves early. */
  back: 4,
  /** m from the middle of the helicopter where people climb in. */
  door: 2.8,
  /** s to climb in. */
  climbIn: 2,
  /** s to help the patient out at the hospital. */
  unload: 3,
  /** m the patient walks away from the helicopter there. */
  walkOff: 7,
  /** m/s. How fast: about 5 s of walking to watch. */
  stroll: 1.5,
  /** m/s. Slower than this counts as still. */
  still: 0.5,
  /** s off the ground before people decide it is leaving. */
  leaving: 0.3,
  /** m. Landing this close, but too far to count, gets a hint. */
  almost: 80,
} as const;
