import type { ModelId } from '../contracts/index.ts';
import { LANDING } from '../contracts/index.ts';

/** Every tuning number of the simulation; landing sink rates are shared through contracts/landing.ts. Metres, seconds and radians unless a comment says otherwise. */
export const DT = 1 / 60;

const deg = Math.PI / 180;

export interface HeliModel {
  name: ModelId;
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
  /** Water a full bucket holds, relative to the Magpie's. */
  bucket: number;
  /** $. 0 for the one every pilot starts with. */
  price: number;
}

/** The starter helicopter. */
export const MAGPIE: HeliModel = {
  name: 'magpie', topSpeed: 60, reverseSpeed: 20, strafeSpeed: 18, climbSpeed: 12, descendSpeed: 8, seats: 2, bucket: 1, price: 0,
};
/** The big one: a quarter faster, and two buckets in one. About an hour of good calls away. */
export const CHINOOK_ARCH: HeliModel = {
  name: 'chinook-arch', topSpeed: 75, reverseSpeed: 24, strafeSpeed: 21, climbSpeed: 15, descendSpeed: 9.5, seats: 4, bucket: 1.9, price: 15000,
};
/** Everything there is to fly, in the order of the shop. */
export const MODELS: Record<ModelId, HeliModel> = { magpie: MAGPIE, 'chinook-arch': CHINOOK_ARCH };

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
  /** m. The map's water reaches a few metres up the bank; ground this much higher than the water beside it, within so many m, is the bank. */
  bankRise: 0.25,
  bankProbe: 6,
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
  /** $ for the new helicopter; insurance pays the rest. It should sting, not ruin. It comes repaired and with a full tank, so it must cost more than 100 points of damage and a tank. */
  price: 1300,
  /** Reputation lost. */
  reputation: 2,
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
  /** $ for the tow, with a full tank at the end of it. More than a full tank, so running dry is never the cheap way. */
  towPrice: 400,
} as const;

export const SHOP = {
  /** $ for a full tank. A usual call burns a third to a half of one. */
  tank: 300,
  /** $ per point of damage. The worst one plus a full tank stays below the price of a crash. */
  repair: 10,
  /** 0…1. A repair never takes more than this share of the money. Below `mostBill`, so a poor pilot does better at base than in the ground too. */
  mostRepair: 0.4,
  /** 0…1 of the tank missing, and points of damage, too little to be worth selling. */
  leastFuel: 0.01,
  leastDamage: 0.5,
  /** 0…1. A crash or a tow never takes more than this share of the money. Higher makes the early career harsh. */
  mostBill: 0.5,
} as const;

export const BUCKET = {
  /** s under water to fill it. Longer makes the dip a real hover. */
  fill: 2.5,
  /** s to pour all of it. Longer asks for a steadier hover over the fire. */
  pour: 2.5,
  /** 0…1. How much of the helicopter's speed the falling water keeps. Higher means aiming further ahead. */
  carry: 0.6,
  /** m/s². */
  gravity: 9.8,
  /** m of skid clearance over land below which it is put away for landing, and above which it comes out again. */
  stow: 5.5,
  unstow: 7,
  /** m of skid clearance at which Shift stops sinking over water while it hangs out: 2 m of bucket is under, the skids stay dry. */
  dip: 3.5,
  /** 1/s. How gently it slows down to that height. Higher brakes later and harder. */
  dipEase: 0.8,
  /** m/s over the water up to which that help is complete, and from which there is none: a fast, low pass is the pilot's own risk. */
  dipCalm: 20,
  dipWild: 30,
  /** With Shift held over water: s ahead that a rising bank is noticed, m of rise that count, and m of skid clearance kept over it. */
  bankLook: 1.6,
  bankRise: 0.4,
  bankClear: 1,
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

/** The warm west wind that comes over the mountains for a few minutes. An event to enjoy: a push along the way, and work beside towers. */
export const CHINOOK = {
  /** s of flying until the first one, and from the end of one to the next. */
  firstSoonest: 300,
  firstLatest: 480,
  nextSoonest: 720,
  nextLatest: 1200,
  /** Calls of a career that it leaves in peace. */
  calmCalls: 2,
  /** s it lasts, rise and fall included, and s of each of those. */
  shortest: 140,
  longest: 240,
  rise: 25,
  /** s between the first radio line and the first breath of it. */
  warning: 15,
  /** s without radio lines before it is talked about, and s after which it is anyway. */
  pause: 4,
  pauseMost: 15,
  /** Share paid on top for calls won while it blows. */
  bonus: 0.2,
  /** m/s of wind at its height, as flags and smoke show it. */
  speed: 16,
  /** m/s it adds to or takes from the speed over the ground at full stick. Higher makes the way home longer. */
  carries: 12,
  /** m/s of flying up to which it adds nothing, so lining up stays easy, and from which it adds all. */
  slow: 6,
  fast: 22,
  /** m/s added to the strongest gusts in the open and beside a tower. */
  gustOpen: 2.5,
  gustTower: 4,
  /** m/s added to the fastest drift back to the hover spot, and 1/s to how firmly: hands off, it holds as well as on other days. */
  hoverSpeed: 2,
  hoverEase: 0.7,
  /** 0…1 of the steepest nose angle and bank that it leans into the wind in a hover. */
  lean: 0.22,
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
  /** m that cars pull over for somebody in a hurry, and m from it within which they do. */
  aside: 0.7,
  asideNear: 45,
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
  /** s from the end of a call to the next. Shorter is busier; longer leaves time for the shop. */
  pauseShortest: 20,
  pauseLongest: 40,
  /** s from one call to the next while there is room for another. */
  nextShortest: 45,
  nextLongest: 90,
  /** Reputation from which there may be one, two and three calls at once. */
  room: [0, 25, 60],
  /** s without any radio line before news about the career goes out, so it never talks over a call. */
  quiet: 7,
  /** Reputation from which fires come in: after the first call that went well. */
  fires: 5,
  /** Reputation from which the newer kinds come in, and the number of calls after which they do so anyway: nobody should miss them. */
  unlocks: { rescue: 6, pursuit: 14 },
  anyway: { rescue: 2, pursuit: 4 },
  /** How often each kind comes, relative to the others. */
  often: { medevac: 1, fire: 1, jam: 0.8, rescue: 1, pursuit: 1 },
  /** The same for the kind that came last. Lower gives more variety. */
  again: 0.3,
  /** Added to that for every call a kind has waited. Higher takes turns more strictly. */
  waited: 0.5,
  /** A kind left out for this many calls in a row is next. */
  overdue: 5,
  /** Reputation won and lost with each kind. Nobody minds a jam that sorts itself out, or a call never begun because of another one. */
  won: { medevac: 7, fire: 9, jam: 5, rescue: 9, pursuit: 7 },
  lost: { medevac: 4, fire: 4, jam: 0, rescue: 4, pursuit: 2 },
  /** Time allowed at reputation 0, as a multiple of the strict time… */
  patience: 1.4,
  /** …which counts from this reputation on. */
  strictAt: 60,
  /** 0…1. Chance that trouble on the road left behind by something else becomes the next call. */
  caused: 0.3,
  /** 0…1. Chance that a patient draws a crowd that blocks the road. */
  crowd: 0.3,
  /** s such trouble lasts after its cause is over. */
  trouble: 90,
  /** Cars standing around a helicopter on the road, and for how many s, that make it trouble. */
  parkedCars: 4,
  parkedTime: 8,
  /** Places kept for the people of calls, on top of the ordinary ones. */
  slots: 14,
  /** s a finished call stays on the panel. */
  linger: 6,
  /** m from the player at which people left behind by a call are taken away. */
  forget: 300,
  /** s of cheering before people calm down. */
  cheer: 5,
  /** Places tried per step while looking for a spot for a call. */
  tries: 4,
  /** Places tried for one kind of call before another gets a chance. */
  persist: 600,
  /** Time bonus: paid on top for a call finished instantly, as a share of the reward. */
  bonus: 0.5,
  /** $. Pay is rounded to this. */
  round: 10,
  /** m/s in a straight line that time limits allow. Higher is stricter. Relaxed cruising is 40. */
  pace: 28,
  /** s extra when the fuel will not last and base has to come first. Fuel costs money now, but a low tank should not cost the call as well. */
  refuel: 30,
  /** 0…1 of the tank kept as a margin when judging that. */
  reserve: 0.15,
  /** s after a call at which a low tank is mentioned. */
  hint: 5,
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
  pay: 1250,
  /** m. Landing this close to the patient counts. */
  radius: 25,
  /** m between the patient's height and the skids, so a roof next door does not count. */
  level: 5,
  /** m outside the hospital pad's circle where a landing still counts. */
  padSlack: 5,
  /** m from the player to the patient: the first call, and later ones. */
  firstNear: 500,
  firstFar: 1500,
  near: 700,
  far: 2200,
  /** The same at full reputation. */
  farHard: 3800,
  /** m kept to the hospital, so there is always a flight. */
  hospital: 1200,
  /** s allowed for take-off, two landings, boarding and unloading. */
  overhead: 130,
  /** m of flying that counts as difficulty 1, and the limits. */
  usual: 5500,
  easiest: 0.8,
  hardest: 1.8,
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

export const FIRE = {
  /** $ */
  pay: 1400,
  /** m from the player to the water, at reputation 0 and at 100. */
  near: 300,
  far: 1500,
  farHard: 3000,
  /** m from the water to the fire. Longer trips make every bucket count more. */
  tripNear: 60,
  tripFar: 350,
  tripFarHard: 650,
  /** m of open water needed around the place to dip. */
  water: 8,
  /** m above the water that must be clear of buildings and bridges, and how wide. */
  dip: 8,
  /** m² of roof at least, and its height above the ground at most. */
  roof: 80,
  tallest: 60,
  /** m the flames reach. */
  smallest: 4,
  largest: 10,
  /** m around the flames, from this far above the roof, that must be clear so the helicopter can hover there. */
  clear: 9,
  above: 3,
  /** 0…1 heat at the start. */
  start: 0.55,
  /** Heat gained per second at full heat, and less at less. Higher makes slow pilots lose ground between buckets. */
  grow: 0.003,
  /** s after a hit in which it does not grow. */
  damp: 15,
  /** Heat taken by one full Magpie bucket that hits, divided by the size of the fire. */
  bucket: 0.4,
  /** Size at reputation 0 and at 100: how many times the water it needs. */
  size: 0.9,
  sizeHard: 1.5,
  /** m beyond the flames where water still counts. Higher forgives more. */
  splash: 4,
  /** m of fall up to which all water counts; from there it turns to mist, down to `mist` at `fallLong`. */
  fall: 22,
  fallLong: 70,
  mist: 0.25,
  /** 0…1. How fast the building is lost at no heat, against 1 at full heat: water buys time. */
  slowest: 0.35,
  /** s allowed on top of the flying, and per bucket for the dip and the drop. */
  overhead: 80,
  perBucket: 30,
  /** Buckets allowed beyond those needed, for misses. */
  spare: 1.5,
  /** s. No call is longer. */
  longest: 600,
  /** Heat from which it can jump to a neighbour, after how many s, and across how many m. */
  jumpHeat: 0.9,
  jumpAfter: 60,
  jump: 16,
  /** Buildings on fire at most in one call. */
  most: 2,
  /** Heat at which the neighbour starts, and its time as a share of the first. */
  jumpStart: 0.35,
  jumpTime: 0.7,
  /** m. This close the work begins. */
  arrive: 180,
  /** m. A miss this close gets a hint. */
  almost: 45,
  /** s between water hits announced for the same fire. */
  drench: 0.4,
  /** s for a lost fire to burn itself out. */
  burnOut: 20,
  /** Difficulty and pay: m of flying that counts as 1, and the limits. */
  usual: 4000,
  easiest: 0.7,
  hardest: 2.4,
} as const;

export const JAM = {
  /** $ */
  pay: 620,
  /** m from the player. */
  near: 450,
  far: 1500,
  farHard: 3000,
  /** m to the side and up within which drivers hear the megaphone. */
  radius: 40,
  earshot: 40,
  /** s of shouting from close by to clear it, at reputation 0 and at 100. */
  shout: 4,
  shoutHard: 8,
  /** 0…1. How well the shouting works at the very edge. */
  faint: 0.7,
  /** s between answers from below. */
  answer: 7,
  /** m around the middle where drivers have given up. */
  knot: 16,
  /** Cars per lane that already stand there when the player arrives. */
  queue: 6,
  /** m of straight-line road kept to the junctions, so the junctions stay usable. */
  junction: 24,
  /** m that must be clear above it. */
  clear: 6,
  /** m from the trouble that caused it. */
  cause: 80,
  /** s allowed on top of the flying. */
  overhead: 150,
  /** s it then waits for the smallest pay before it clears by itself. Longer would keep other calls from a new pilot who ignores it. */
  wait: 90,
  /** s. The wait never makes a call longer than this; one far away with a stop for fuel can be longer by itself. */
  longest: 600,
  /** 0…1. The smallest pay, as a share of the first. */
  least: 0.7,
  /** Difficulty and pay. */
  usual: 1800,
  easiest: 1,
  hardest: 2.2,
} as const;

export const RIVER = {
  /** m between the points at which the map is searched for water; the map's own surface has one every 10 m. */
  grid: 5,
  /** m of open water needed around a place for it to count as river. */
  room: 7,
  /** m kept from piers there, and m above the water a bridge must be to drift under it. */
  solid: 5,
  headroom: 3,
  /** How much a raft prefers the middle, and the m from the bank that count as the middle. */
  middle: 4,
  wide: 45,
  /** m the water may rise anywhere further down the way: the map's heights are not perfectly smooth. More would let a raft float up the river. */
  uphill: 0.3,
  /** How often the way is smoothed. More cuts corners. */
  smooth: 14,
  /** m between the points at which the way is checked for real. */
  check: 4,
  /** m of open water always kept around the middle of a raft, and how far beside its way it can be pushed at most. */
  raft: 6,
  stray: 7,
  /** m always kept between the middle of a raft and a pier. */
  berth: 4,
} as const;

export const RESCUE = {
  /** $ for the first person and for each one more. */
  pay: 560,
  payEach: 130,
  /** m from the player to the raft, at reputation 0 and at 100. */
  near: 450,
  far: 2000,
  farHard: 3600,
  /** m/s the river carries it, give or take a quarter. A walk at first, a jog for the best pilots. */
  slow: 1.4,
  fast: 2.8,
  /** s allowed on top of the flying, and for each person. */
  overhead: 95,
  perPerson: 16,
  /** Length of river needed, as a multiple of what it can drift in that time. */
  margin: 1.1,
  /** m of its way that are free of bridges, at reputation 0 and at 100. */
  openSky: 220,
  openSkyHard: 90,
  /** m of flying that counts as difficulty 1, and the limits. */
  usual: 2200,
  easiest: 0.9,
  hardest: 1.9,

  /** m to the side at which people can reach the ladder. Wider is easier. */
  radius: 9,
  /** m from the helicopter's middle to the water at which the ladder still reaches them. */
  high: 9,
  /** m the ladder hangs down; the same as LADDER_BELOW. */
  ladder: 6,
  /** m/s against the raft at which somebody can grab the ladder, and s it takes. */
  still: 3.5,
  grab: 0.7,
  /** m above `high`, and s of it with nobody on the ladder, after which it counts as gone. */
  away: 2,
  awayFor: 1.5,
  /** s too high without sinking until the radio says so, and s between lines about coming and going. */
  hint: 3,
  chatter: 10,
  /** s to climb it, at reputation 0 and at 100. This is how long the hover has to last. */
  climb: 3.5,
  climbHard: 5.5,
  /** m/s against the raft, and m above it, at which whoever is on the ladder lets go. */
  shake: 11,
  dizzy: 28,

  /** m to the side and up within which the ladder comes down. */
  ladderNear: 70,
  ladderUp: 45,
  /** m of skid clearance at which Shift stops sinking near a raft: the ladder just touches the water. */
  hover: 4.3,
  /** m around a raft within which that help is there: more than the ladder's, so nobody who falls behind with Shift held gets wet. */
  careful: 160,
  /** m to the side and up within which a helicopter with the ladder out drifts along with the raft… */
  follow: 16,
  followUp: 22,
  /** …and m/s at which it is drawn over it, hands off. 0 leaves lining up to the pilot. */
  pull: 1.2,
  /** m to a bridge ahead at which it stops doing so, rather than be carried into it. */
  mind: 14,
  /** m/s above which Shift does not land on the bank either, near the raft or within `shore` m of the water with somebody aboard. */
  landBelow: 3,
  shore: 40,

  /** m/s². Hardest shove of the rotor wash, for a helicopter `washPeak` m to the side; it reaches `washFar` m further. */
  wash: 1.6,
  washPeak: 6,
  washFar: 12,
  /** m above the raft at which it is strongest, and at which it is gone. */
  washLow: 5,
  washHigh: 22,
  /** s in which a shove fades, and the m/s it can add. */
  washFades: 1.6,
  pushMost: 2.2,
  /** 1/s. How firmly the current brings it back to its way. */
  back: 0.12,
  /** rad/s it turns by itself, and rad/s² the wash adds. */
  spin: 0.12,
  washSpin: 0.7,
  /** m/s of a pass up to which nothing happens and from which waves are highest, and how many m they reach. */
  calm: 13,
  wild: 32,
  waves: 11,
  /** s of the highest waves that tip it over, and 1/s at which it calms down. One rude pass is a warning, two are too many. */
  tip: 0.2,
  settle: 0.015,
  /** s after the first warning in which it cannot tip, and how far it goes then, 0…1. */
  mercy: 4,
  /** s between radio lines about it, so that the news of a tipped raft never has to queue behind them. */
  scold: 25,
  nearly: 0.7,

  /** m to the landing place on the bank: how close counts, from how far it is looked for, and room around it. */
  bank: 30,
  bankNear: 25,
  bankFar: 320,
  bankRoom: 12,
  /** s for each person to get out. */
  getOut: 1.3,
  /** m/s, and m below the water of their feet. */
  swim: 2.4,
  deep: 1.15,
  /** m ahead of the raft at which a bridge is announced. */
  lookAhead: 60,
} as const;

/** How the getaway car and the police drive. They keep to the middle of the road, between the lanes. */
export const CHASE = {
  /** m. Half the length and half the width of a car. Wider would no longer fit between the lanes of a quiet street. */
  half: 2.6,
  wide: 1.03,
  /** m from the middle to the axles, which follow the road. */
  axle: 1.6,
  /** m/s². */
  accel: 6,
  /** m/s². Hardest braking, and the gentler kind before a bend. */
  brake: 10,
  ease: 6,
  /** m/s. Speed limits below this count as this much: nobody flees at a walk. */
  least: 13,
  /** m kept to a car in the way, middle to middle, on top of not touching it. */
  gap: 3,
  /** m before a junction at which they wait for it. */
  mouth: 5,
  /** s ahead that drivers foresee where the others will be. */
  foresee: 1.3,
  /** m they move over when there is a car on one side only. */
  lean: 0.6,
  /** m to the side at most when it is stuck and squeezes past, and m/s of that. */
  squeeze: 1.3,
  slide: 0.8,
  /** s of standing before they back up, how many m and how fast in m/s. */
  patience: 1.6,
  backUp: 7,
  reverse: 3.5,
  /** Times it tries that without luck before it scrapes past, and m of overlap it then accepts. */
  stubborn: 4,
  scrape: 0.35,
  /** rad/s of turning round on the spot, which they do when that was no help. */
  spin: 3.6,
  /** Roads looked at when the police plan their way. Higher finds longer ways and takes longer. */
  search: 4000,
  /** s ahead for which other drivers do not enter a junction in their way. */
  warn: 2.6,
} as const;

export const PURSUIT = {
  /** $ */
  pay: 1250,
  /** m from the player to the car, at reputation 0 and at 100. */
  near: 620,
  far: 1800,
  farHard: 3000,
  /** m. Radius of the circle to search. */
  circle: 230,
  circleHard: 330,
  /** m of street needed in it, per metre of its radius. Higher keeps chases in dense parts of town. */
  streets: 6,
  /** m inside the edge of the map at which it turns back. */
  border: 350,
  /** m of flying that counts as difficulty 1, and the limits. */
  usual: 1600,
  easiest: 0.9,
  hardest: 1.8,
  /** s to find it, on top of the flying. */
  overhead: 100,
  /** s in the circle without finding it after which somebody saw it, and the smallest the circle gets. */
  hint: 22,
  smallest: 110,

  /** m through the air at which it is noticed, and at which it is lost again. Higher is easier. */
  sight: 170,
  keep: 290,
  /** rad to either side of the nose within which it is noticed, and m around the helicopter within which the direction does not matter. */
  cone: 40 * deg,
  beside: 40,
  /** The same in front of it, for cars steeply below: the camera turns down to them once they are found. */
  under: 65,
  /** m through the air at which it is noticed there. */
  sightDown: 200,
  /** rad below the horizon that the picture reaches, seen from the camera so many m behind the helicopter and above it. */
  below: 34 * deg,
  camera: 17,
  cameraUp: 4.5,
  /** s between looks, s of seeing it that count as noticed, and s behind a building that do not count as lost. */
  look: 0.1,
  notice: 0.3,
  blink: 1.6,
  /** s to find it again before it is gone, and m around the place it was last seen in which it hides. */
  grace: 40,
  graceHard: 26,
  /** Share of that time left when somebody sees it again and the circle moves there. Higher is easier. */
  tip: 0.6,
  lost: 200,

  /** s in sight until it gives up, at reputation 0 and at 100. */
  follow: 34,
  followHard: 58,
  /** Multiple of the speed limit it drives, and m/s at most. The traffic does 0.8 to 1.1. */
  rush: 1.35,
  rushHard: 1.6,
  top: 21,
  topHard: 27,
  corner: 1.4,
  /** m/s when it is nearly out of gas. */
  limp: 11,
  /** Shares of that time after which the police cars set off, and places tried for each. */
  policeAt: [0.15, 0.4],
  tries: 14,
  /** The same speeds for the police. */
  siren: 2.2,
  sirenTop: 32,
  sirenCorner: 1.7,
  /** m they stay behind it, m at which it gives up, and m between it and them when it counts as caught. */
  tail: 16,
  close: 42,
  caught: 13,
  /** s after which it gives up without any police near, and s they may then still take to arrive. */
  runsDry: 45,
  waits: 8,
  /** s they stand around afterwards before all drive off. */
  scene: 7,
  /** m around a helicopter lower than this over the road that they do not enter. Landing in front of the car does stop it. */
  block: 4,
  blockLow: 4,
} as const;
