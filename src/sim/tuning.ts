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
}

/** The starter helicopter. */
export const MAGPIE: HeliModel = {
  name: 'magpie', topSpeed: 60, reverseSpeed: 20, strafeSpeed: 18, climbSpeed: 12, descendSpeed: 8,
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
