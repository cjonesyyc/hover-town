// node src/render/bench/life.ts [case…]   Made-up traffic, people and calls on the real map.
// Saves artifacts/life-<case>.png; "play" plays a medevac in the real sim; "shimmer" and "time" print measurements.
import { mkdir } from 'node:fs/promises';
import { chromium, type Page } from '@playwright/test';
import { createServer } from 'vite';
import { Person, type GameEvent, type Mission } from '../../contracts/index.ts';
import type { Life, Setup } from './lifePage.ts';

const { stand, walk, run, wave, hurt, cheer } = Person;
/** Open ground near the base, and a junction downtown. */
const FIELD = { x: 485, z: 180 };
const crowd = { ...FIELD, list: [[0, 0, hurt], [2.6, 0.5, wave], [-3, 2, stand], [-6, -3, walk], [7, 5, run], [5, -4, cheer], [-4.5, 4, stand]] as const };
const call: Setup['mission'] = { ...FIELD };
const far: Setup['mission'] = { x: -4968.5, z: -2300, stage: 'deliver', radius: 10, place: 'Foothills' };
const say = (text: string, t: 'dispatch' | 'update' | 'missionEnd' = 'dispatch'): GameEvent => ({ t, mission: 1, text });
const heli = { x: 485, up: 40, z: 262, heading: 0 };

type Case = Setup & { size?: [number, number]; frames?: number; later?: Partial<Mission>; act?: (page: Page) => Promise<unknown> };
const at = (x: number, y: number, z: number, lx: number, ly: number, lz: number) => ({ pos: { x, y, z }, lookAt: { x: lx, y: ly, z: lz }, fov: 60 });
/** A roof near the base, and others downtown. */
const ROOF = { x: 454, z: 68 };
const burn = (heat: number, radius = 9): Setup['fires'] => [{ ...ROOF, radius, heat }];
const fireCall: Setup['mission'] = { ...ROOF, type: 'fire', radius: 14, stage: 'work', timeLeft: 210, timeLimit: 300 };
const wind = { x: 3, y: 0, z: 1.5 };
const hover = { x: 454, up: 32, z: 68, heading: 0.3 };
const SHOP: Setup['shop'] = [
  { order: { do: 'refuel' }, label: 'Fill the tank', price: 90, state: 'open' },
  { order: { do: 'repair' }, label: 'Repair 62 of 67 damage', price: 1240, state: 'open' },
  { order: { do: 'buy', model: 'chinook-arch' }, label: 'Buy the Chinook Arch', price: 15000, state: 'short' },
  { order: { do: 'fly', model: 'magpie' }, label: 'Flying the Magpie', price: 0, state: 'done' },
];
const parked: Partial<Case> & Pick<Case, 'heli' | 'cars'> = { follow: 'chase', heli: { x: 520, up: 0, z: 238, heading: 0 }, cars: 200, shop: SHOP, reputation: 46, more: { grounded: true, damage: 67, fuel: 0.7 } };
const SIZES: [string, [number, number]][] = [['1280', [1280, 720]], ['800', [800, 600]], ['390', [390, 844]]];
const sized = (name: string, c: Case): [string, Case][] => SIZES.map(([label, size]) => [`${name}-${label}`, { ...c, size }]);
const bucket = { bucket: true, water: 1 };
/** On the way to the fire above: river 870 m off, its bank, and open water. */
const thirsty: Pick<Case, 'cars' | 'fires' | 'mission' | 'wind' | 'reputation' | 'more'> = { cars: 100, fires: burn(1), mission: { ...fireCall, stage: 'reach', place: 'Ramsay' }, wind, reputation: 30, more: { bucket: true } };
const DIP: Case = { ...thirsty, follow: 'chase', heli: { x: 320, up: 7, z: -820, heading: 2.9 } };
const FILL: Case = { ...DIP, heli: { ...DIP.heli, up: 3.5 }, more: { bucket: true, water: 0.1 }, filling: 0.3 };
const POUR: Case = { ...thirsty, follow: 'chase', heli: hover, mission: { ...fireCall, place: 'Ramsay', progress: 0.2 }, more: { ...bucket, water: 0.6, pouring: true } };
const WET: Record<string, Case> = {
  ...Object.fromEntries(sized('wet-far', { ...thirsty, follow: 'chase', heli })),
  ...Object.fromEntries(sized('wet-dip', DIP)),
  ...Object.fromEntries(sized('wet-fill', FILL)),
  ...Object.fromEntries(sized('wet-pour', POUR)),
  ...Object.fromEntries(sized('wet-two', { ...thirsty, follow: 'chase', heli, others: [{ x: 100, z: -940, type: 'jam', radius: 40, place: 'Downtown' }], events: [{ t: 'update', mission: 2, text: 'It works! One of them found first gear.' }] })),
  'wet-behind-390': { ...thirsty, follow: 'chase', heli: { ...heli, heading: 3.4 }, size: [390, 844] },
  'wet-bank': { ...thirsty, follow: 'chase', heli: { x: 805, up: 12, z: -540, heading: 1.57 } },
  'wet-map': { ...thirsty, follow: 'chase', heli, map: true },
  'wet-dip-cockpit': { ...DIP, follow: 'cockpit' },
  'wet-pour-cockpit': { ...POUR, follow: 'cockpit' },
  'wet-fill-down': { ...FILL, follow: 'cockpit', down: true },
};
const FIRES: Record<string, Case> = {
  'fire-near': { cam: at(515, 48, 130, 454, 32, 68), heli: { ...heli, x: 700 }, cars: 100, fires: burn(1), wind },
  'fire-weak': { cam: at(515, 48, 130, 454, 32, 68), heli: { ...heli, x: 700 }, cars: 100, fires: burn(0.25), wind },
  'fire-far': { follow: 'chase', heli: { x: 1500, up: 150, z: 700, heading: 5.2 }, cars: 100, fires: burn(1), mission: { ...fireCall, stage: 'reach' }, wind, reputation: 30 },
  'fire-far-plain': { cam: at(1500, 170, 700, 454, 60, 68), heli, cars: 100, fires: burn(1), wind },
  'fire-far-weak-plain': { cam: at(1500, 170, 700, 454, 60, 68), heli, cars: 100, fires: burn(0.3), wind },
  'fire-2km-plain': { cam: at(1900, 200, 1500, 454, 60, 68), heli, cars: 100, fires: burn(0.55), wind },
  'fire-far-weak': { follow: 'chase', heli: { x: 1500, up: 150, z: 700, heading: 5.2 }, cars: 100, fires: burn(0.3), mission: { ...fireCall, stage: 'reach' }, wind, more: bucket },
  ...Object.fromEntries(sized('fire-pour', { follow: 'chase', heli: hover, cars: 100, fires: burn(0.7), mission: fireCall, wind, more: { ...bucket, water: 0.6, pouring: true }, events: [{ t: 'drench', at: { x: 454, y: 20, z: 68 } }], reputation: 30, frames: 240 })),
  'fire-miss': { cam: at(515, 42, 118, 480, 22, 74), heli: { x: 484, up: 36, z: 68, heading: 0 }, cars: 0, fires: burn(0.7), wind, more: { ...bucket, pouring: true }, frames: 150 },
  'fire-down': { follow: 'chase', heli: hover, cars: 100, fires: burn(0.7), mission: fireCall, wind, more: bucket, down: true },
  'fire-cockpit': { follow: 'cockpit', heli: { x: 470, up: 40, z: 160, heading: -0.17 + 2 * Math.PI }, cars: 100, fires: burn(0.8), mission: { ...fireCall, stage: 'reach' }, wind, more: bucket },
  'bucket-near': { cam: at(495, 29, 250, 485, 30, 240), heli: { x: 485, up: 28, z: 240, heading: 0.6 }, cars: 0, more: bucket },
  'bucket-empty': { follow: 'chase', heli: { x: 300, up: 14, z: -950, heading: 5 }, cars: 0, fires: burn(1), mission: { ...fireCall, stage: 'reach' }, more: { bucket: true } },
  'bucket-fast': { follow: 'chase', heli: { x: 700, up: 70, z: 400, heading: 5.2 }, cars: 100, fires: burn(1), mission: { ...fireCall, stage: 'reach' }, wind, more: { ...bucket, vel: { x: -46, y: 0, z: -24 } }, frames: 60 },
  shout: { follow: 'chase', heli: { x: 90, up: 26, z: -930, heading: 1.2 }, cars: 200, mission: { x: 100, z: -940, type: 'jam', radius: 40, stage: 'work', progress: 0.4, place: 'Downtown' }, more: { shouting: true }, reputation: 72 },
  'model-magpie': { cam: at(497, 36, 247, 485, 31, 241), heli: { x: 485, up: 28, z: 240, heading: 0.6 }, cars: 0 },
  'model-arch': { cam: at(497, 36, 247, 485, 31, 241), heli: { x: 485, up: 28, z: 240, heading: 0.6 }, cars: 0, more: { model: 'chinook-arch' } },
  'model-arch-chase': { follow: 'chase', heli, cars: 100, more: { model: 'chinook-arch', bucket: true, water: 0.4 }, reputation: 88, money: 23400 },
  ...Object.fromEntries(sized('shop', { ...parked })),
  ...Object.fromEntries(sized('shop-map', { ...parked, map: true, mission: far })),
  'shop-call': { ...parked, mission: far, others: [call], events: [{ t: 'order', ok: false, amount: 0, text: 'Not enough money for that yet.' }] },
  'calls-second': { follow: 'chase', heli, cars: 200, mission: far, others: [{ ...fireCall, stage: 'reach' }, { x: 100, z: -940, type: 'jam', radius: 40 }], fires: burn(0.8), next: 1, wind },
  'calls-map': { follow: 'chase', heli, cars: 200, mission: far, others: [{ ...fireCall, stage: 'reach' }, { x: 100, z: -940, type: 'jam', radius: 40 }], fires: burn(0.8), next: 1, wind, map: true },
};
/** A raft on the Bow, and streets for a chase. */
const BOW = { x: 320, z: -800 }, TOWN = { x: -660, z: 420 };
const raftCall: Setup['mission'] = { ...BOW, type: 'rescue', radius: 8, place: 'Downtown', timeLeft: 140, timeLimit: 240 };
const RAFT: Pick<Case, 'raft' | 'cars' | 'wind'> = { raft: { ...BOW, sitting: 3, speed: 1.5, heading: 1.2 }, cars: 100, wind };
const HOVER: Case = { ...RAFT, follow: 'chase', heli: { x: 320.5, up: 4.6, z: -801, heading: 0.4 }, mission: raftCall, more: { ladder: true }, raft: { ...BOW, sitting: 3, heading: 1.2 } };
const CLIMB: Case = { ...HOVER, raft: { ...BOW, sitting: 2, climbing: 1, heading: 1.2 }, mission: { ...raftCall, stage: 'board', progress: 0.4 }, more: { ladder: true, passengers: 1 } };
/** Water under a bridge near the base. */
const SPAN = { x: 801, z: -592 };
const RED: NonNullable<Setup['chase']>['cars'] = [{ kind: 'getaway', body: 'van', color: 'red' }];
const COPS: NonNullable<Setup['chase']>['cars'] = [...RED, { kind: 'police', body: 'car', color: 'white' }, { kind: 'police', body: 'car', color: 'white' }];
const carCall: Setup['mission'] = { x: TOWN.x + 90, z: TOWN.z - 60, type: 'pursuit', radius: 300, clue: 'red van', place: 'Beltline', timeLeft: 150, timeLimit: 240 };
const FIND: Case = { follow: 'chase', heli: { x: TOWN.x - 60, up: 80, z: TOWN.z + 160, heading: 0.3 }, cars: 300, chase: { ...TOWN, cars: RED }, mission: carCall };
const TAIL: Case = { ...FIND, heli: { ...FIND.heli, up: 60, heading: 0 }, chase: { ...TOWN, cars: COPS, over: 55 }, mission: { ...carCall, stage: 'work', progress: 0.6 } };
const M5_SIZES: [string, [number, number]][] = [['1512', [1512, 860]], ['1280', [1280, 720]], ['700', [700, 900]]];
/** Every stage in the chase view, the cockpit and looking down. */
const threeWays = (name: string, c: Case): [string, Case][] => M5_SIZES.flatMap(([label, size]) => [
  [`${name}-${label}`, { ...c, size }], [`${name}-${label}-cockpit`, { ...c, size, follow: 'cockpit' }], [`${name}-${label}-v`, { ...c, size, down: true }],
] as [string, Case][]);
const lineUp = (kind: 'getaway' | 'police'): NonNullable<Setup['chase']>['cars'] => (['car', 'van', 'pickup'] as const).map((body, i) => ({ kind, body, color: (['yellow', 'red', 'blue'] as const)[i]! }));
const M5: Record<string, Case> = {
  'raft-near': { cam: at(BOW.x + 7, 12, BOW.z + 8, BOW.x, 4, BOW.z), ...RAFT, raft: { ...BOW, sitting: 4 }, heli: { ...heli, x: 350, z: -800, up: 12 } },
  'raft-300': { cam: at(BOW.x + 150, 115, BOW.z + 240, BOW.x, 4, BOW.z), ...RAFT, heli: { ...heli, x: 330, z: -950, up: 60 } },
  'cars-near': { cam: at(TOWN.x + 32, 17, TOWN.z - 42, TOWN.x + 37, 9, TOWN.z - 60), heli: { ...heli, x: TOWN.x + 60, z: TOWN.z, up: 40 }, cars: 60, reach: 100, chase: { x: TOWN.x + 25, z: TOWN.z - 60, row: true, cars: [...lineUp('getaway'), ...lineUp('police')] } },
  'cars-200': { cam: at(TOWN.x + 80, 160, TOWN.z + 130, TOWN.x, 8, TOWN.z), heli: { ...heli, x: TOWN.x + 100, z: TOWN.z, up: 90 }, cars: 300, reach: 250, chase: { ...TOWN, cars: COPS } },
  ...Object.fromEntries(threeWays('r1-reach', { ...RAFT, follow: 'chase', heli: { x: 350, up: 60, z: -560, heading: 6.2 }, mission: raftCall })),
  ...Object.fromEntries(threeWays('r2-near', { ...HOVER, heli: { x: 312, up: 9, z: -786, heading: 0.4 } })),
  ...Object.fromEntries(threeWays('r3-over', { ...HOVER, heli: { ...HOVER.heli, up: 8 } })),
  ...Object.fromEntries(threeWays('r4-board', CLIMB)),
  // Boarding, with nobody on the ladder: too high, off to the side, and the raft gone under a bridge.
  ...Object.fromEntries(threeWays('r7-high', { ...CLIMB, raft: { ...BOW, sitting: 2, heading: 1.2 }, heli: { ...HOVER.heli, up: 14 } })),
  ...Object.fromEntries(threeWays('r7-aside', { ...CLIMB, raft: { ...BOW, sitting: 2, heading: 1.2 }, heli: { ...HOVER.heli, x: 306, up: 8 } })),
  ...Object.fromEntries(threeWays('r7-bridge', { ...CLIMB, raft: { ...SPAN, sitting: 2, heading: 1.2 }, mission: { ...CLIMB.mission!, ...SPAN }, heli: { ...SPAN, up: 14, heading: 0.4 } })),
  'r7-overboard': { ...HOVER, frames: 16, events: [{ t: 'overboard', at: { ...BOW, y: 0 } }] },
  ...Object.fromEntries(threeWays('r5-bank', { ...RAFT, raft: { ...BOW, sitting: 0 }, follow: 'chase', heli: { x: 320, up: 30, z: -810, heading: 2.6 }, mission: { ...raftCall, x: 350, z: -725, stage: 'deliver', radius: 20 }, more: { passengers: 2 } })),
  ...Object.fromEntries(threeWays('p1-far', { ...FIND, heli: { x: TOWN.x + 700, up: 120, z: TOWN.z + 500, heading: 5.2 } })),
  ...Object.fromEntries(threeWays('p2-search', FIND)),
  ...Object.fromEntries(threeWays('p3-follow', TAIL)),
  ...Object.fromEntries(threeWays('p4-lost', { ...FIND, mission: { ...carCall, x: TOWN.x, z: TOWN.z, progress: 0.6, radius: 220 } })),
  'p2-map-1280': { ...FIND, map: true }, 'p3-map-1280': { ...TAIL, map: true }, 'r1-map-700': { ...RAFT, follow: 'chase', heli: { x: 350, up: 60, z: -560, heading: 6.2 }, mission: raftCall, map: true, size: [700, 900] },
  'r6-won': { ...RAFT, raft: { ...BOW, sitting: 0 }, follow: 'chase', heli: { x: 350, up: 0, z: -725, heading: 2 }, mission: { ...raftCall, status: 'won' } },
  'p5-lost-end': { ...FIND, mission: { ...carCall, status: 'lost' } },
};
/** The Chinook coming in, over the west, from the cockpit, looking north past the towers, and looking east with it behind. */
const CHINOOK: Record<string, Case> = Object.fromEntries(([
  ['west', { follow: 'chase', heli: { x: 900, up: 170, z: 300, heading: 4.75 } }], ['cockpit', { follow: 'cockpit', heli: { x: -900, up: 120, z: 300, heading: 4.6 } }],
  ['north', { cam: at(700, 230, 1500, -350, 90, -300), heli }], ['east', { cam: at(-2300, 160, 100, 0, 70, -100), heli }],
] satisfies [string, Omit<Case, 'cars'>][]).flatMap(([name, setup]) => [0, 0.5, 1].map((chinook): [string, Case] => [`chinook-${name}-${chinook * 100}`, { ...setup, cars: 200, chinook, frames: 1100 }])));
const CASES: Record<string, Case> = {
  'traffic-above': { cam: at(240, 125, -700, 90, 0, -930), heli, cars: 300 },
  'traffic-street': { cam: at(-651, 13, -500, -663, 7, -560), heli, cars: 300, reach: 260 },
  'traffic-bridge': { cam: at(190, 34, -860, 114, 9, -960), heli, cars: 300, reach: 350 },
  'people-near': { cam: at(485, 12, 193, 485, 6, 181), heli: { ...heli, z: 200, up: 5 }, cars: 0, crowd },
  'people-100m': { cam: at(485, 105, 220, 485, 5, 178), heli: { ...heli, x: 520, up: 60 }, cars: 60, crowd },
  'marker-chase': { follow: 'chase', heli, cars: 200, crowd, mission: call, events: [say('Hiker down near the river. Patient needs a lift.')] },
  'marker-cockpit': { follow: 'cockpit', heli: { ...heli, up: 25, z: 240 }, cars: 200, crowd, mission: call },
  'marker-far': { follow: 'chase', heli: { x: 1300, up: 150, z: 500, heading: 5.1 }, cars: 200, crowd, mission: call },
  'arrow-side': { follow: 'chase', heli: { ...heli, heading: 2.2 }, cars: 200, crowd, mission: far, events: [say('Take them to Foothills. Keep it smooth.', 'update')] },
  'arrow-behind': { follow: 'cockpit', heli: { ...heli, heading: Math.PI }, cars: 200, crowd, mission: { ...call, timeLeft: 21 } },
  'down-over': { cam: at(488, 65, 184, 488, 5, 183.9), heli: { ...heli, x: 520, up: 60 }, cars: 200, crowd, mission: call },
  'down-off': { cam: at(488, 65, 330, 488, 5, 329.9), heli: { ...heli, z: 330, up: 60 }, cars: 200, crowd, mission: call },
  ...Object.fromEntries([['', [1280, 720]], ['narrow-', [700, 900]]].flatMap(([label, size]) => [55, 34, 23].map((up): [string, Case] =>
    [`${label}descent-${up}`, { size: size as [number, number], follow: 'chase', heli: { x: 481, up, z: 186, heading: 0 }, cars: 200, crowd, mission: call, sink: 5, frames: 200 }]))),
  'look-chase': { follow: 'chase', heli: { x: 481, up: 30, z: 186, heading: 0.6 }, cars: 200, crowd, mission: call, down: true, map: true },
  'look-cockpit': { follow: 'cockpit', heli: { x: 481, up: 30, z: 186, heading: 0.6 }, cars: 200, crowd, mission: call, down: true },
  'look-low': { follow: 'chase', heli: { x: 481, up: 3, z: 187, heading: 0 }, cars: 200, crowd, mission: call, down: true },
  'look-ground': { follow: 'cockpit', heli: { x: 478, up: 0, z: 188, heading: 0 }, cars: 200, crowd, mission: { ...call, stage: 'board', progress: 0.3 }, down: true },
  'look-roof': { follow: 'chase', heli: { x: 486, up: 18, z: 145, heading: 1.2 }, cars: 200, crowd, mission: call, down: true },
  'look-roof-cockpit': { follow: 'cockpit', heli: { x: 486, up: 18, z: 145, heading: 1.2 }, cars: 200, crowd, mission: call, down: true },
  'look-bridge': { follow: 'chase', heli: { x: 117, up: 0, y: 6, z: -980, heading: 1.57 }, cars: 200, mission: call, down: true },
  'look-wreck': { follow: 'cockpit', heli: { x: 481, up: 0, z: 187, heading: 0 }, cars: 200, crowd, mission: call, down: true, wrecked: true },
  boarding: { follow: 'chase', heli: { ...heli, up: 0, z: 192 }, cars: 200, crowd, mission: { ...call, stage: 'board', progress: 0.55 } },
  won: { follow: 'chase', heli: { ...heli, up: 0, z: 192 }, cars: 200, mission: { ...call, status: 'won', place: 'Foothills' }, events: [say('Patient delivered. Nice flying.', 'missionEnd')] },
  lost: { follow: 'chase', heli, cars: 200, mission: { ...call, status: 'lost', timeLeft: 0 }, events: [say('We lost the patient. Come home, pilot.', 'missionEnd')] },
  'narrow-chase': { size: [700, 900], follow: 'chase', heli, cars: 200, crowd, mission: call, events: [say('Cyclist hurt near the Saddledome. Land close by and pick up.')] },
  'narrow-hurry': { size: [700, 900], follow: 'cockpit', heli: { ...heli, heading: 1.9 }, cars: 200, crowd, mission: { ...call, timeLeft: 14 } },
  map: { follow: 'chase', heli, cars: 200, crowd, mission: call, map: true },
  'narrow-map': { size: [700, 900], follow: 'chase', heli, cars: 200, crowd, mission: far, map: true },
  ...CHINOOK,
  ...FIRES,
  ...M5,
  ...WET,
};
const glide = (cars: number): Setup[] => [
  { cam: at(-100, 200, 500, -300, 60, -300), heli, cars }, { cam: at(200, 150, 900, -600, 0, 300), heli, cars }, { cam: at(260, 130, -640, 60, 0, -960), heli, cars },
];
const MOVES: [number, number, number][] = [[-0.4, 0, 0], [0, 0.17, 0], [-0.4, 0, 0]];

await mkdir('artifacts', { recursive: true });
// Notes where the interface draws its panels, to find any that overlap or leave the window.
const NOTES: [string, string, string][] = [
  ['/src/ui/pen.ts', "tint = 'rgba(14,22,20,0.6)'): void => rect(x, y, w, h, tint),", "tint = 'rgba(14,22,20,0.6)'): void => { (globalThis as any).__boxes.push([x, y, w, h]); rect(x, y, w, h, tint); },"],
  ['/src/ui/hud.ts', 'ctx.clearRect(0, 0, W, H);', 'ctx.clearRect(0, 0, W, H); (globalThis as any).__boxes = [[EDGES, H - EDGES - RADAR_H - 2, RADAR_W + 2, RADAR_H + 2]];'],
];
const server = await createServer({
  server: { port: 0, host: '127.0.0.1', hmr: false }, logLevel: 'warn',
  plugins: [{ name: 'panels', enforce: 'pre', transform: (code, id) => { const mine = NOTES.filter(([file]) => id.endsWith(file)); if (!mine.length) return null; for (const [, from] of mine) if (!code.includes(from)) throw new Error(`not found: ${from}`); return mine.reduce((c, [, from, to]) => c.replace(from, to), code); } }],
});
const clashes = (page: Page): Promise<string[]> => page.evaluate(() => {
  const main = document.querySelector('canvas[role=img]') as HTMLCanvasElement, boxes = (globalThis as unknown as { __boxes: number[][] }).__boxes, bad: string[] = [];
  boxes.forEach(([x = 0, y = 0, w = 0, h = 0], i) => {
    if (x < 0 || y < 0 || x + w > main.width || y + h > main.height) bad.push(`panel ${[x, y, w, h]} leaves ${main.width}x${main.height}`);
    for (const [a = 0, b = 0, c = 0, d = 0] of boxes.slice(i + 1)) if (Math.min(x + w, a + c) > Math.max(x, a) && Math.min(y + h, b + d) > Math.max(y, b)) bad.push(`panel ${[x, y, w, h]} over ${[a, b, c, d]}`);
  });
  return bad;
});
await server.listen();
const browser = await chromium.launch({ channel: 'chrome' });
const open = async ([width, height]: [number, number]) => {
  const page = await browser.newPage({ viewport: { width, height } });
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text()); });
  await page.goto(`${server.resolvedUrls!.local[0]!}src/render/bench/life.html`);
  await page.waitForSelector('html[data-state="ready"]', { state: 'attached', timeout: 60_000 });
  return { page, problems };
};
const launch = async (setup: Setup, size: [number, number] = [1280, 720]) => {
  const { page, problems } = await open(size);
  await page.evaluate(async (s) => { const g = globalThis as unknown as { start(s: Setup): Promise<Life>; life: Life }; g.life = await g.start(s); }, setup);
  return { page, problems };
};
const life = <A, R>(page: Page, f: (l: Life, a: A) => Promise<R>, a: A): Promise<R> =>
  page.evaluate(`(${f.toString()})(globalThis.life, ${JSON.stringify(a)})`) as Promise<R>;

const wanted = process.argv.slice(2);
const jobs: (() => Promise<void>)[] = Object.entries(CASES).filter(([name]) => !wanted.length || wanted.some((w) => name === w || (w.endsWith('*') && name.startsWith(w.slice(0, -1))))).map(([name, { size, frames = 90, ...setup }]) => async () => {
  const { page, problems } = await launch(setup, size);
  const stats = await life(page, (l, n) => l.run(n), frames);
  problems.push(...(await clashes(page)));
  await page.screenshot({ path: `artifacts/life-${name}.png` });
  console.log(problems.length ? 'FAIL' : 'OK  ', name, JSON.stringify(stats), problems.join(' | '));
  if (problems.length) process.exitCode = 1;
  await page.close();
});
/** The real sim, played through one medevac. */
const SEEDS: [string, [number, number], 'chase' | 'cockpit'][] = [['wide', [1280, 720], 'chase'], ['narrow', [700, 900], 'chase'], ['cockpit', [1280, 720], 'cockpit']];
if (wanted.includes('play')) for (const [label, size, camera] of SEEDS) jobs.push(async () => {
  const { page, problems } = await open(size);
  await page.evaluate(async (c) => { const g = globalThis as unknown as { play(c: string, seed: number): Promise<unknown>; p: unknown }; g.p = await g.play(c, 1); }, camera);
  const run = <T>(code: string) => page.evaluate(code) as Promise<T>;
  const shot = async (name: string, ok: unknown) => {
    await page.screenshot({ path: `artifacts/life-play-${label}-${name}.png` });
    console.log(ok ? 'OK  ' : 'FAIL', label, name, JSON.stringify(await run('p.state()'), (_, v) => (typeof v === 'number' ? Math.round(v) : v)));
    if (!ok) process.exitCode = 1;
  };
  await shot('1-call', await run(`p.go('wait', 'call', 60)`));
  await shot('2-near', await run(`p.go('near', 'near', 60, 420)`));
  await shot('3-over', await run(`p.go('over', 'over', 90)`));
  await shot('4-board', await run(`p.go('land', 'board', 0).then(() => p.go('wait', 'half', 60))`));
  await shot('5-deliver', await run(`p.go('wait', 'deliver', 60)`));
  await shot('6-pad', await run(`p.go('near', 'near', 0, 300).then(() => p.go('over', 'over', 90))`));
  await shot('7-won', await run(`p.go('land', 'won', 60)`));
  if (label === 'wide') console.log((await run<string[]>('p.log')).join('\n'));
  if (problems.length) { console.log('FAIL', label, problems.join(' | ')); process.exitCode = 1; }
  await page.close();
});
/** The real sim, played through a fire and a jam, then home to the shop. */
const FILMS: Record<string, { type: 'fire' | 'jam' | 'rescue' | 'pursuit'; size?: [number, number]; follow?: 'cockpit'; shots: [string, string, number][] }> = {
  'real-fire': { type: 'fire', shots: [
    ['1-call', 's.missions.length > 0 && s.tick > 0', 60], ['1-turn', 's.missions.length > 0 && s.tick > 0', 80], ['2-dip', 's.heli.water > 0.5', 0], ['3-carry', 's.heli.water >= 1 && s.heli.vel.x ** 2 + s.heli.vel.z ** 2 > 900', 60], ['4-pour', 's.heli.pouring', 80], ['5-hit', 's.events.some((e) => e.t === "drench")', 40],
    ['6-out', 's.events.some((e) => e.t === "quench")', 50], ['7-smoke', 's.events.some((e) => e.t === "quench")', 230], ['8-shop', 's.shop', 60], ['9-bought', 's.events.some((e) => e.t === "order" && s.heli.model === "chinook-arch")', 50],
  ] },
  'real-jam': { type: 'jam', shots: [['1-call', 's.missions.length > 0', 60], ['2-shout', 's.missions.some((m) => m.progress > 0.4)', 0], ['3-won', 's.missions.some((m) => m.status === "won")', 60]] },
};
const near = (m: number) => `s.missions.some((c) => c.type === "rescue" && Math.hypot(c.target.x - s.heli.pos.x, c.target.z - s.heli.pos.z) < ${m})`;
FILMS['real-rescue'] = { type: 'rescue', shots: [
  ['1-call', 's.missions.length > 0', 60], ['2-coming', near(260), 0], ['3-near', `s.heli.ladder && ${near(14)}`, 60], ['4-climb', 's.missions.some((m) => m.stage === "board")', 60], ['5-second', 's.events.some((e) => e.t === "board")', 90],
  ['6-bank', 's.missions.some((m) => m.stage === "deliver")', 120], ['7-out', 's.missions.some((m) => m.stage === "unload")', 60], ['8-over', 's.missions.some((m) => m.status !== "active")', 60],
] };
const stage = (s: string) => `s.missions.some((m) => m.type === "pursuit" && m.stage === "${s}")`;
FILMS['real-chase'] = { type: 'pursuit', shots: [
  ['1-call', 's.missions.length > 0', 60], ['2-found', stage('work'), 60], ['3-follow', stage('work'), 300], ['4-police', 's.chasers.filter((c) => c.kind === "police" && Math.hypot(c.pos.x - s.chasers[0].pos.x, c.pos.z - s.chasers[0].pos.z) < 60).length > 0', 30],
  ['5-late', 's.missions.some((m) => m.type === "pursuit" && m.progress > 0.7)', 0], ['6-caught', 's.events.some((e) => e.t === "caught")', 0],
] };
FILMS['real-chase-700'] = { ...FILMS['real-chase'], size: [700, 900] };
FILMS['real-rescue-700'] = { ...FILMS['real-rescue'], size: [700, 900] };
FILMS['real-fire-800'] = { ...FILMS['real-fire']!, size: [800, 600] };
FILMS['real-fire-390'] = { ...FILMS['real-fire']!, size: [390, 844] };
for (const [name, { type, size = [1280, 720] as [number, number], shots }] of Object.entries(FILMS)) if (wanted.includes(name)) jobs.push(async () => {
  const { page, problems } = await open(size);
  const run = <T>(code: string) => page.evaluate(code) as Promise<T>;
  await page.evaluate(async (t) => { const g = globalThis as unknown as { record(c: string, t: string, seed: number): Promise<unknown>; f: unknown }; g.f = await g.record('chase', t, 1); }, type);
  if (size[0] === 1280) console.log(name, await run('JSON.stringify([f.result, f.home])'), (await run<string[]>('f.said')).join('\n  '));
  let from = 0;
  for (const [label, test, after] of shots) {
    const at = await run<number>(`f.find(${JSON.stringify(test)}, ${from})`);
    if (at < 0) { console.log('FAIL', name, label, 'never happened'); process.exitCode = 1; continue; }
    const state = await run(`f.playTo(Math.min(${at} + ${after}, f.length - 1), 300)`);
    from = at;
    await page.screenshot({ path: `artifacts/life-${name}-${label}.png` });
    problems.push(...(await clashes(page)));
    console.log('OK  ', name, label, JSON.stringify(state));
  }
  if (problems.length) { console.log('FAIL', name, problems.join(' | ')); process.exitCode = 1; }
  await page.close();
});
if (wanted.includes('shimmer')) for (const cars of [0, 300]) glide(cars).forEach((setup, i) => jobs.push(async () => {
  const { page } = await launch(setup, [1280, 800]);
  await life(page, (l, n) => l.run(n), 30);
  console.log(`shimmer view ${i} with ${cars} cars: ${(100 * (await life(page, (l, m) => l.shimmer(m), MOVES[i]!))).toFixed(3)}%`);
  await page.close();
}));
try {
  // Four pages at a time: each holds the whole city.
  const lanes = Array.from({ length: 4 }, async () => { for (let job = jobs.shift(); job; job = jobs.shift()) await job(); });
  await Promise.all(lanes);
  if (wanted.includes('time')) {
    // On its own, so nothing else distorts it.
    const { page } = await launch({ follow: 'chase', heli: { x: 300, up: 150, z: 200, heading: 4.9 }, cars: 300, crowd, mission: call }, [1920, 1080]);
    console.log('time', JSON.stringify(await life(page, (l, n) => l.time(n, 50), 900)));
    await page.close();
    // Everything at once: fires round the helicopter, water pouring, the megaphone, a raft, a chase with police, three calls and the big map.
    const many = [[454, 68], [392, 201], [157, -754], [45, -750], [505, 257], [170, -687]].map(([x, z]) => ({ x: x!, z: z!, radius: 9, heat: 1 }));
    const busy = await launch({ follow: 'chase', heli: { x: 500, up: 60, z: 160, heading: 5.6 }, cars: 300, crowd, fires: many, wind, map: true, reputation: 70, mission: { ...fireCall, stage: 'reach' }, others: [carCall, raftCall], raft: { ...BOW, sitting: 4, climbing: 1 }, chase: { ...ROOF, cars: COPS }, more: { ...bucket, pouring: true, shouting: true, ladder: true } }, [1920, 1080]);
    console.log('time, all at once', JSON.stringify(await life(busy.page, (l, n) => l.time(n, 20), 900)));
    await busy.page.screenshot({ path: 'artifacts/life-all-at-once.png' });
  }
} finally {
  await browser.close();
  await server.close();
}
