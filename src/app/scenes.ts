import type { CameraMode, FixedCamera } from '../contracts/view.ts';

/** `fixed` pins a viewpoint; `follow` uses the helicopter's own camera at the start position. */
export type Scene = { fixed: FixedCamera } | { follow: CameraMode };

/** For screenshots: `?scene=<name>&freeze=1` or `npm run shot -- <name>`. */
export const SCENES: Record<string, Scene> = {
  fake: { fixed: { pos: { x: -430, y: 260, z: 560 }, lookAt: { x: 30, y: 20, z: -60 }, fov: 55 } },
  'fake-river': { fixed: { pos: { x: -160, y: 45, z: 190 }, lookAt: { x: 200, y: 5, z: 130 }, fov: 60 } },
  'fake-street': { fixed: { pos: { x: 125, y: 30, z: 260 }, lookAt: { x: 60, y: 30, z: -100 }, fov: 65 } },
  chase: { follow: 'chase' },
  cockpit: { follow: 'cockpit' },
};

export const readOptions = (search: string) => {
  const params = new URLSearchParams(search);
  const name = params.get('scene');
  const scene = name !== null && Object.hasOwn(SCENES, name) ? SCENES[name] : undefined;
  if (name !== null && !scene) throw new Error(`Unknown scene "${name}". Available: ${Object.keys(SCENES).join(', ')}`);
  const seed = Number(params.get('seed') ?? 1);
  if (!Number.isInteger(seed)) throw new Error('The seed must be a whole number.');
  return { scene, seed, freeze: params.get('freeze') === '1' };
};
