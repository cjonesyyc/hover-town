/**
 * How loud everything is, in one place. The numbers are loudness in dB (LUFS): higher, so nearer to 0, is louder.
 * 3 more is just clearly louder, 10 more is about twice as loud. "Rotor quieter" = make `rotor` -36, say.
 */
export const LEVELS = {
  /** Always there while flying: at a hover, seen from outside. Full effort adds a little, idling takes some away. */
  rotor: -31,
  turbine: -42,
  /** At top speed. */
  wind: -34,
  /** Right above the water. */
  river: -36,
  /** Next to a big fire. */
  fire: -29,
  /** Low over a street full of cars. */
  traffic: -37,
  /** Next to the car. */
  siren: -28,
  getaway: -31,
  pour: -30,
  megaphone: -28,

  crash: -15,
  bump: -20,
  hardLanding: -21,
  splash: -18,
  overboard: -23,
  scoop: -24,
  drench: -26,
  quench: -21,
  ignite: -21,
  burnt: -19,
  board: -25,
  unboard: -25,
  cheer: -24,
  ladderDown: -29,
  ladderUp: -30,
  squeal: -27,
  spotted: -23,
  lostSight: -24,
  caught: -22,
  orderOk: -23,
  orderNo: -25,
  bill: -25,
  tow: -23,
  respawn: -25,
  win: -20,
  lose: -22,
  star: -22,
  lowFuel: -28,
  /** A new call on the radio, and news during one. */
  dispatch: -23,
  update: -30,
} as const;

export const MIX = {
  /** Share of the rotor heard in the cockpit, and of everything else outside it. */
  cockpitRotor: 0.55,
  cockpitWorld: 0.7,
  /** Share of the rotor and the city left while something important sounds, and while the radio talks. */
  duck: 0.5,
  duckRadio: 0.7,
  /** Most short sounds at the same time. The least important makes room. */
  voices: 8,
  /** 0…1. How far to one side a sound can go. 1 = in one ear only. */
  width: 0.7,
} as const;

/** Metres at which a sound has half its strength, and at which it is gone. */
export const REACH = {
  river: [45, 160], fire: [40, 330], traffic: [45, 150], siren: [75, 650], getaway: [30, 200], event: [60, 700],
} as const;

/** Share of the tank at which the alert begins, as on the instruments, and seconds between alerts; below `dregs` it comes more often. */
export const FUEL_ALERT = { low: 0.2, every: 25, dregs: 0.06, often: 10 } as const;
