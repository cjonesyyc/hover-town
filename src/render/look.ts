/** Look of the picture in one place. Colours are display-space bytes; nothing here converts colour spaces. No Three.js: the worker uses it too. */
export type Rgb = readonly [number, number, number];

/** Target picture height in low-resolution pixels. 360 gives the sharper 640 × 360 option. */
export const PIXEL_HEIGHT = 270;
export const FOG_START = 1800;
export const FOG_END = 3500;
/** The same with the Chinook at its height, when the air is clear. */
export const CLEAR_START = 2600;
export const CLEAR_END = 4200;
export const TREES_END = 1500;

export const FOG: Rgb = [190, 211, 222];
export const ZENITH: Rgb = [58, 116, 190];
/** The foot of the sky in a Chinook: to the west the warm band under the arch, elsewhere clear and pale. */
export const WARM_WEST: Rgb = [246, 208, 150];
export const WARM_EAST: Rgb = [206, 216, 218];

/** Grey of the road texture on bridges, tinted to the colour the ground's roads are painted in. */
export const ROAD_PALE = 216;

/** Mid-afternoon sun in the south-west. Unit vector towards the sun. */
const SUN_LENGTH = Math.hypot(-1, 1.7, 1.25);
export const SUN = [-1 / SUN_LENGTH, 1.7 / SUN_LENGTH, 1.25 / SUN_LENGTH] as const;
const AMBIENT = 0.56;
const SKYLIGHT = 0.05;
const SUNLIGHT = 0.56;
/** Brightness of a surface with this unit normal. */
export const light = (nx: number, ny: number, nz: number): number =>
  AMBIENT + SKYLIGHT * ny + SUNLIGHT * Math.max(0, nx * SUN[0] + ny * SUN[1] + nz * SUN[2]);
export const LIGHT_GLSL = `float sunLight(vec3 n) {
  return ${AMBIENT} + ${SKYLIGHT} * n.y + ${SUNLIGHT} * max(0.0, dot(n, vec3(${SUN.map((v) => v.toFixed(5)).join(', ')})));
}`;

/** Repeatable 0…1 value for a lattice point. */
export const hash2 = (x: number, y: number): number => {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
};
