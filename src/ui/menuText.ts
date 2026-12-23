import { NAME } from './name.ts';

/** Everything the menu says that can be checked without a page. Capitals are drawn with the pixel letters. */
export const LICENCE = 'Contains information licensed under the Open Government Licence – City of Calgary.';
export const LICENCE_URL = 'https://data.calgary.ca/stories/s/u45n-7awa';

/** Keys as printed on the keyboard, and what they do. */
export type KeyLine = readonly [keys: readonly string[], does: string];
export const CONTROLS: readonly { title: string; lines: readonly KeyLine[]; wide?: boolean }[] = [
  { title: 'FLY', lines: [
    [['W', 'S'], 'FORWARD, BACK'], [['A', 'D'], 'TURN'], [['Q', 'E'], 'SLIDE SIDEWAYS'],
    [['SPACE'], 'UP'], [['SHIFT'], 'DOWN'],
  ] },
  { title: 'LOOK', lines: [[['V'], 'STRAIGHT DOWN (HOLD)'], [['C'], 'CHANGE CAMERA'], [['TAB'], 'CITY MAP'], [['N'], 'NEXT CALL']] },
  { title: 'WORK', lines: [[['F'], 'POUR WATER (HOLD)'], [['M'], 'MEGAPHONE (HOLD)'], [['1', '-', '9'], 'BUY AT THE BASE']] },
  { title: 'GAME', lines: [[['ESC'], 'PAUSE'], [['0'], 'SOUND ON, OFF'], [['-', '='], 'QUIETER, LOUDER']] },
  { title: 'GAMEPAD', wide: true, lines: [
    [['LEFT STICK'], 'FLY, TURN'], [['RIGHT STICK'], 'LIFT, SLIDE'], [['LOWER BUTTON'], 'POUR'],
    [['RIGHT BUTTON'], 'SHOUT'], [['PRESS RIGHT STICK'], 'LOOK DOWN'],
  ] },
];
export const TIP = 'LET GO OF ALL KEYS TO STOP AND HOVER.';
export const NO_KEYS = 'This game needs a keyboard. Please open it on a computer.';

export interface Career { money: number; reputation: number; calls: number }
export const dollars = (n: number): string => `${n < 0 ? '-' : ''}$${Math.abs(Math.round(n)).toLocaleString('en-CA')}`;
export const callsInWords = (n: number): string => `${n} ${n === 1 ? 'CALL' : 'CALLS'}`;
/** Whole stars, as the display in the corner counts them. */
export const starsInWords = (reputation: number): string => { const n = Math.floor(reputation / 20); return `${n} ${n === 1 ? 'STAR' : 'STARS'}`; };
/** What a new career would throw away. */
export const loss = ({ money, reputation, calls }: Career): string => `${dollars(money)}, ${starsInWords(reputation)} AND ${callsInWords(calls)}`;
export const fileName = (day: Date): string =>
  `${NAME.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-career-${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}.json`;
/** Where the focus goes from place `at` of `count`; −1 = nothing has it yet. */
export const nextFocus = (at: number, count: number, back: boolean): number => (at < 0 ? (back ? count - 1 : 0) : (at + (back ? count - 1 : 1)) % count);
