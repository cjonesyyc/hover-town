import type { CreateSim, Heli } from '../contracts/index.ts';

/** Stand-in until src/sim exists (tasks G1 and G2): moves around, no weight, no building collision. */
export const createPlaceholderSim: CreateSim = (world) => {
  const base = world.places.find((p) => p.kind === 'base')!.pos;
  let heli: Heli = {
    pos: { x: base.x, y: base.y + 30, z: base.z }, vel: { x: 0, y: 0, z: 0 },
    heading: 0, pitch: 0, roll: 0, rotor: 0.6, fuel: 1, damage: 0, water: 0, passengers: 0, grounded: false, model: 'magpie',
  };
  let tick = 0;
  return {
    step: (input) => {
      const dt = 1 / 60;
      const turned = heli.heading + input.turn * 1.4 * dt;
      const heading = (turned + 2 * Math.PI) % (2 * Math.PI);
      const forward = input.pitch * 40;
      const side = input.strafe * 15;
      const vel = {
        x: Math.sin(heading) * forward + Math.cos(heading) * side,
        y: input.lift * 10,
        z: -Math.cos(heading) * forward + Math.sin(heading) * side,
      };
      const { minX, maxX, minZ, maxZ } = world.bounds;
      const x = Math.min(maxX, Math.max(minX, heli.pos.x + vel.x * dt));
      const z = Math.min(maxZ, Math.max(minZ, heli.pos.z + vel.z * dt));
      const floor = world.heightAt(x, z) + 1.5;
      const y = Math.max(floor, heli.pos.y + vel.y * dt);
      heli = { ...heli, pos: { x, y, z }, vel, heading, pitch: input.pitch * 0.3, roll: input.turn * 0.3, grounded: y === floor };
      return {
        tick: ++tick, heli, missions: [], money: 0, reputation: 0, wind: { x: 0, y: 0, z: 0 },
        cars: new Float32Array(), people: new Float32Array(), fires: [], events: [],
      };
    },
    save: () => '{}',
  };
};
