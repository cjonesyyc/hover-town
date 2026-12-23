/** Radio lines: plain ASCII and under 60 characters with the longest place name (24) in front. The panel adds it to every line of a call when several run, so those have at most 33. Warm, slightly absurd, never mean. A call says what is wrong first, then the joke. */
export const MEDEVAC_LINES = {
  call: [
    (place: string) => `${place}: hurt ankle. Blame a garden gnome.`,
    (place: string) => `${place}: hurt back. The lawn chair folded.`,
    (place: string) => `${place}: pulled muscle. Extreme yoga.`,
    (place: string) => `${place}: hurt knee. The scooter won.`,
    (place: string) => `${place}: sprained wrist. Pancake flip.`,
    (place: string) => `${place}: twisted ankle. Raced a goose.`,
    (place: string) => `${place}: sore foot. Juggled soup cans.`,
  ],
  boarding: ['Hobbling over! Please stay down.', 'Coming! Stay on the ground.', 'Nice parking. Give us a moment.'],
  left: ['Come back! We were not in yet.', 'Wait! We were still climbing in.', 'Land again! We were nearly there.'],
  aboard: [
    (hospital: string) => `Aboard. ${hospital}, please.`,
    (hospital: string) => `Patient is in. Go to ${hospital}.`,
    (hospital: string) => `All in! Next stop, ${hospital}.`,
  ],
  jolt: ['Ow! Gently, please.', 'He felt that one. Easy!', 'Ouch! The bus was smoother.'],
  unloading: ['Landed! Stay down, he gets out.', 'On the pad. Stay down a moment.'],
  leftPad: ['He is still in the back! Land.', 'Not yet! He is still aboard.'],
  won: ['Delivered! He loved the ride.', 'Safe and sound. The nurses waved.', 'Delivered. He sent butter tarts.', 'Good as new. Thank you, pilot.'],
  tooLate: ['Too late. A neighbour drove him.', 'Too late. He took the bus.'],
  tooLateAboard: ['Too late. He took a taxi. No pay.', 'Out of time! He wanted it faster.'],
  crashed: ['Crash! He is fine. Took a taxi.', 'Crash! He is fine. He will walk.'],
  towed: ['Out of fuel. He took a taxi.', 'Out of fuel. Tow truck took him.'],
  tooFar: 'Too far to hobble. Land closer.',
  noWay: 'No way to you. Try another spot.',
  full: 'No free seat! Drop someone first.',
  empty: 'No patient yet! Fetch him first.',
} as const;

export const FIRE_LINES = {
  call: [
    (place: string) => `${place}: roof on fire. Burnt toast.`,
    (place: string) => `${place}: roof on fire. Barbecue trouble.`,
    (place: string) => `${place}: roof on fire. Birthday candles.`,
    (place: string) => `${place}: roof on fire. Fondue mishap.`,
  ],
  howTo: 'Scoop water, drop it on the fire.',
  full: 'Bucket full. Drop it on the fire.',
  hit: ['Direct hit! Keep it coming.', 'Good drop! The fire hates that.', 'Splash! Right on the flames.'],
  missed: ['Missed! Stop right over the fire.', 'Missed! You watered the lawn.'],
  high: 'Too high, it is mist. Come lower.',
  spread: 'It jumped next door! Two fires.',
  oneOut: 'One is out! Now the other one.',
  hurry: 'The roof will not last long!',
  won: ['Fire is out! Everybody is soggy.', 'Fire is out! The house is fine.', 'Fire is out. You are their hero.'],
  lost: ['The roof is gone. All are safe.', 'Too late. Everybody got out fine.'],
} as const;

export const JAM_LINES = {
  call: [
    (place: string) => `${place}: traffic jam. Geese on the road.`,
    (place: string) => `${place}: traffic jam. A couch fell off.`,
    (place: string) => `${place}: traffic jam. Too polite to go.`,
    (place: string) => `${place}: traffic jam. Hamster on the road.`,
  ],
  caused: {
    fire: (place: string) => `${place}: traffic jam. Watching the fire.`,
    patient: (place: string) => `${place}: traffic jam. Too many onlookers.`,
    parked: (place: string) => `${place}: traffic jam. You parked there!`,
  },
  howTo: 'Fly low over the jam and shout.',
  high: 'Too high to hear you. Go lower.',
  answers: ['A driver honks back. Keep going!', 'It works! Some cars are moving.', 'One will not budge. Keep going!', 'They are moving! Very politely.'],
  won: ['Road is clear! Rest your voice.', 'Road is clear. They waved at you.', 'Road is clear! All friends again.'],
  lost: ['The jam cleared up by itself.', 'Jam cleared by itself. All home.'],
} as const;

/** General lines, about no call in particular. */
export const LOW_FUEL = 'Your tank looks low. Fill up at base first.';

/** What a better reputation brings, in the order of UNLOCKS in career.ts. */
export const UNLOCK_LINES = [
  'You are getting known! Fire calls can come in now.',
  'More people ask for you. Now up to two calls at once.',
  'Everybody asks for you. Now up to three calls at once.',
] as const;
