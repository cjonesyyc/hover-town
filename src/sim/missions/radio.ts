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

export const RESCUE_LINES = {
  call: [
    (place: string, n: number) => `${place}: raft adrift, ${n} aboard. No oars.`,
    (place: string, n: number) => `${place}: ${n} adrift on a raft. Geese did it.`,
    (place: string, n: number) => `${place}: ${n} adrift on a raft. Out of chips.`,
    (place: string, n: number) => `${place}: ${n} adrift on a raft. Wrong turn.`,
    (place: string, n: number) => `${place}: ${n} adrift on a raft. Oar sank.`,
    (place: string, n: number) => `${place}: ${n} adrift on a raft. It was free.`,
  ],
  howTo: 'Hover low, right over the raft.',
  high: 'Too high! Ladder is short. Lower.',
  climbing: ['Hold still! One is climbing up.', 'Keep it there! One is climbing.', 'Hold it! Somebody is on the way.'],
  next: ['One is in! Stay for the next one.', 'Got one! Hold still, next one.'],
  left: ['Come back! We are still here.', 'Hey! You forgot somebody!'],
  fell: 'Splash! Back on the raft. Again!',
  wobble: 'Whoa! You are rocking the raft!',
  bridge: 'Bridge ahead! Mind your head.',
  wet: 'Hey! We are wet enough already!',
  hurry: 'Hurry! They are out of snacks.',
  full: 'No free seat! Drop someone first.',
  aboard: ['All in! Now land on the bank.', 'Everybody is in! Find the bank.', 'All aboard and wet. To the bank!'],
  fullUp: 'Full! Land, then fetch the rest.',
  unloading: ['Landed! Stay down, they get out.', 'On the bank. Stay down a moment.'],
  leftBank: 'Not yet! They are still aboard.',
  wrongPlace: 'Not here. Land at the marker.',
  again: 'Good! Now back for the others.',
  won: ['Saved! Your seats are soaked.', 'All safe! They want a towel.', 'Saved! They want to go again.', 'All ashore! They kept the raft.'],
  tooLate: ['Too late. They swam. Very grumpy.', 'Too late. They swam. Very cross.'],
  tipped: ['Raft tipped! They swam. Grumpy.', 'Raft tipped! All swam. All cross.'],
  crashed: ['Crash! All fine. And all soaked.', 'Crash! They are fine. They walk.'],
  towed: 'Out of fuel. They took the bus.',
} as const;

export const PURSUIT_LINES = {
  call: [
    (place: string, clue: string) => `${place}: stolen ${clue}. It is fast.`,
    (place: string, clue: string) => `${place}: stolen ${clue}. With a cat.`,
    (place: string, clue: string) => `${place}: stolen ${clue}. Loud polka.`,
    (place: string, clue: string) => `${place}: stolen ${clue}. He is late.`,
    (place: string, clue: string) => `${place}: stolen ${clue}. Smells bad.`,
  ],
  howTo: 'It is in this circle. Look down.',
  hint: ['Somebody saw it! Smaller circle.', 'It was seen again! Closer now.'],
  spotted: ['That is it! Keep it in sight.', 'You found it! Stay with it.', 'There it goes! Keep it in sight.'],
  again: ['Found it again! Stay with it.', 'There it is! Do not blink.'],
  lostSight: ['Lost it! Look around there.', 'Where did it go? Look around.', 'It is out of sight! Turn round.'],
  back: 'Back in the air! Go and find it.',
  police: 'Police are coming. Stay on it.',
  slowing: ['It is low on gas! Stay on it.', 'It is slowing down! Stay on it.'],
  hurry: 'It has almost got away! Look!',
  won: ['Caught! He wants a selfie.', 'Caught! He signalled every turn.', 'Got it! He says he was parking.', 'Caught! The car is fine. He too.'],
  lost: ['It got away. He waved goodbye.', 'It got away. They found his hat.'],
} as const;

/** General lines, about no call in particular. */
export const LOW_FUEL = 'Your tank looks low. Fill up at base first.';

/** What a better reputation brings, in the order of UNLOCKS in career.ts. */
export const UNLOCK_LINES = [
  'You are getting known! Fire calls can come in now.',
  'More people ask for you. Now up to two calls at once.',
  'Everybody asks for you. Now up to three calls at once.',
] as const;

/** The same for the kinds of call in NEW_KINDS in career.ts. */
export const NEW_KIND_LINES = [
  'Word gets around! River rescues can come in now.',
  'The police know your name! Car chases can come in now.',
] as const;
