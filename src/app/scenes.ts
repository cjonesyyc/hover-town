import type { Vec3 } from '../contracts/index.ts';
import type { CameraMode, FixedCamera } from '../contracts/view.ts';

export type WorldName = 'calgary' | 'fake';
/** `fixed` pins a viewpoint; `follow` uses the helicopter's own camera at the start position. */
export type Scene = { world: WorldName } & ({ fixed: FixedCamera } | { follow: CameraMode });

const at = (world: WorldName, pos: [number, number, number], look: [number, number, number], fov: number): Scene => {
  const vec = ([x, y, z]: [number, number, number]): Vec3 => ({ x, y, z });
  return { world, fixed: { pos: vec(pos), lookAt: vec(look), fov } };
};

/** For screenshots: `?scene=<name>&freeze=1` or `npm run shot -- <name>`. */
export const SCENES: Record<string, Scene> = {
  downtown: at('calgary', [-250, 240, 1500], [-350, 78, -250], 55),
  tower: at('calgary', [-130, 117, 330], [74, 113, 50], 70),
  'the-bow': at('calgary', [380, 135, -60], [135, 117, -345], 75),
  'telus-sky': at('calgary', [-60, 150, -30], [55, 130, -225], 70),
  'bankers-hall': at('calgary', [-150, 190, 110], [-335, 150, -50], 60),
  'bow-bridge': at('calgary', [420, 31, -930], [110, 10, -900], 60),
  'peace-bridge': at('calgary', [-920, 42, -960], [-1032, 6, -1022], 60),
  saddledome: at('calgary', [900, 70, 1000], [856, 25, 816], 60),
  residential: at('calgary', [-2040, 80, -1120], [-2040, 9, -1330], 60),
  chase: { world: 'calgary', follow: 'chase' },
  cockpit: { world: 'calgary', follow: 'cockpit' },
  fake: at('fake', [-430, 260, 560], [30, 20, -60], 55),
  'fake-river': at('fake', [-160, 45, 190], [200, 5, 130], 60),
  'fake-street': at('fake', [125, 30, 260], [60, 30, -100], 65),
  'fake-chase': { world: 'fake', follow: 'chase' },
  'fake-cockpit': { world: 'fake', follow: 'cockpit' },
};

/**
 * `?scene=`, `?seed=`, `?freeze=1`, and `?world=fake` to fly the small test city; none of these load or save a career.
 * `?play=1` skips the title screen, which only a career has.
 * `?new=1` throws the saved career away and starts over.
 */
export const readOptions = (search: string) => {
  const params = new URLSearchParams(search);
  const name = params.get('scene');
  const scene = name !== null && Object.hasOwn(SCENES, name) ? SCENES[name] : undefined;
  if (name !== null && !scene) throw new Error(`Unknown scene "${name}". Available: ${Object.keys(SCENES).join(', ')}`);
  const freeze = params.get('freeze') === '1';
  const chosen = params.get('seed');
  const career = !scene && !freeze && chosen === null && (params.get('world') ?? 'calgary') === 'calgary';
  const seed = chosen !== null ? Number(chosen) : career ? undefined : 1;
  if (seed !== undefined && !Number.isInteger(seed)) throw new Error('The seed must be a whole number.');
  const world = scene?.world ?? params.get('world') ?? 'calgary';
  if (world !== 'calgary' && world !== 'fake') throw new Error(`Unknown world "${world}". Available: calgary, fake`);
  return { scene, seed, world: world as WorldName, freeze, career, fresh: params.get('new') === '1', title: career && params.get('play') !== '1' };
};
