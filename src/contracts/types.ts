/** Shared contracts. World units are metres: +X east, +Y up, +Z south. Main session changes only. */
export type Vec3 = { x: number; y: number; z: number };

// ---------- World data ----------

/**
 * Flat [x,z,x,z…] integers, decimetres from the tile's NW corner; not closed.
 * Outlines run clockwise seen from above; holes run counter-clockwise.
 */
export type Ring = number[];
export type BuildingKind = 'tower' | 'office' | 'retail' | 'house' | 'garage' | 'industrial' | 'institution' | 'other';
export interface Building {
  id: number;
  kind: BuildingKind;
  /** World y, decimetres. */
  base: number;
  /**
   * Stacked or side-by-side prisms up to `top` (world y, decimetres). They start at `base`, unless `bottom`
   * lifts them off the ground (skywalks, tower pods), leaving open air underneath.
   */
  parts: { ring: Ring; holes?: Ring[]; top: number; bottom?: number }[];
  /** Key in places; drawn by hand. */
  landmark?: string;
}
/** A building plus its tile's NW corner in world metres: world x = ox + ring[i] / 10. */
export interface PlacedBuilding { b: Building; ox: number; oz: number }

export type RoadClass = 'highway' | 'major' | 'minor' | 'lane' | 'path';
/** `pts` is flat [x,z,…] decimetres from the tile's NW corner; `width` is metres. */
export interface RoadLine {
  pts: number[];
  cls: RoadClass;
  width: number;
  /** Bridges only: deck height per point, world y in decimetres. Without it the road lies on the ground. */
  deck?: number[];
  /** Key in places, when this bridge is drawn by hand. It stays solid along `deck`. */
  landmark?: string;
}
export type AreaKind = 'water' | 'park' | 'rail' | 'residential' | 'commercial' | 'industrial';
/**
 * Roads, areas and trees are cut at the tile border, so they stay within 0…5000.
 * Buildings are never cut: each belongs to the tile holding its centroid and may overhang.
 */
export interface TileData {
  ix: number;
  iz: number;
  buildings: Building[];
  roads: RoadLine[];
  areas: { kind: AreaKind; ring: Ring; holes?: Ring[] }[];
  /** Flat [x,z,…] decimetres from the tile's NW corner. */
  trees: number[];
  /** Bridge piers. Not in the files: `addPiers` works them out while the world loads. Draw them from here. */
  piers?: Building[];
}
export interface RoadGraph {
  /** Flat [x,z,…] world metres. */
  nodes: number[];
  /**
   * `pts` is flat [x,z,…] world metres including both ends; `speed` is m/s; one-way runs a → b.
   * `deck` is for bridges only: world y in metres per point.
   */
  edges: { a: number; b: number; pts: number[]; cls: RoadClass; oneWay: boolean; speed: number; deck?: number[] }[];
}
export interface Place {
  key: string;
  name: string;
  kind: 'landmark' | 'hospital' | 'base' | 'community';
  pos: Vec3;
  /** Metres. For hospital and base: the landing area. */
  radius: number;
  /** Base only: the way the helicopter faces when it appears there, in radians. North when missing. */
  heading?: number;
}

/** public/world/manifest.json */
export interface Manifest {
  version: 1;
  bounds: Bounds;
  tiles: { ix: number; iz: number; hash: string }[];
  /** Hashes of the other world files, by file name. */
  files: Record<string, string>;
  attribution: string;
  /** Source dataset ID to the date its data was last updated (YYYY-MM-DD). */
  sources: Record<string, string>;
}

/**
 * One straight, solid piece of bridge. `a` and `b` are the middle of the road surface at each end; the
 * slab is `width` across and reaches DECK_THICKNESS below that surface. Near its ends it may sink into the bank.
 */
export interface DeckSpan { a: Vec3; b: Vec3; width: number }
export const DECK_THICKNESS = 1;

export const Surface = { ground: 0, water: 1, grass: 2, paved: 3, rail: 4 } as const;
export type SurfaceType = (typeof Surface)[keyof typeof Surface];
export interface Bounds { minX: number; maxX: number; minZ: number; maxZ: number }

export interface World {
  bounds: Bounds;
  graph: RoadGraph;
  places: readonly Place[];
  /** Tiles that exist, whether or not they are loaded. */
  tiles: readonly { ix: number; iz: number }[];
  /** Returns the same cached object every time; callers may ask often and must not change it. */
  loadTile(ix: number, iz: number): Promise<TileData>;
  /**
   * Ground or water-surface height, ignoring bridges. Clamps outside the bounds.
   * The real world blends bilinearly between 10 m grid points; terrain meshes must use the same grid points.
   */
  heightAt(x: number, z: number): number;
  /** What lies at ground level. Under a bridge that is the water, not the road. */
  surfaceAt(x: number, z: number): SurfaceType;
  /** Buildings and bridge piers (negative IDs) whose outline may be within r metres. Can include extras, never misses one. */
  buildingsNear(x: number, z: number, r: number): readonly PlacedBuilding[];
  /** Bridge pieces that may be within r metres. Can include extras, never misses one. */
  decksNear(x: number, z: number, r: number): readonly DeckSpan[];
}

// ---------- Simulation ----------

/** Axes −1…1. Positive: pitch = fly forward, turn = clockwise, strafe = right, lift = up. */
export interface Input {
  pitch: number;
  turn: number;
  strafe: number;
  lift: number;
  tool: boolean;
  megaphone: boolean;
}
export interface Heli {
  /** Body centre: 1.5 m above the bottom of the skids. */
  pos: Vec3;
  /** m/s */
  vel: Vec3;
  /** Radians, kept in 0…2π. 0 = north (−Z), clockwise. Blend between snapshots along the shortest arc. */
  heading: number;
  /** Radians. Positive = nose down. */
  pitch: number;
  /** Radians. Positive = right side down. */
  roll: number;
  /** Rotor effort, 0…1. */
  rotor: number;
  /** 0…1 */
  fuel: number;
  /** 0…100 */
  damage: number;
  /** Bucket fill, 0…1. */
  water: number;
  passengers: number;
  grounded: boolean;
  /** True from a crash until the helicopter is back at base. */
  wrecked: boolean;
  model: string;
}
/**
 * What the pilot must do now. Medevac: `reach` the patient, `board` while they climb in, `deliver` to the
 * hospital, `unload` there. Fire and jam use `reach` and `work`.
 */
export type MissionStage = 'reach' | 'board' | 'deliver' | 'unload' | 'work';
export interface Mission {
  id: number;
  type: 'medevac' | 'fire' | 'jam';
  stage: MissionStage;
  /** Where to go in this stage: the patient, then the hospital pad. On the ground, or on the deck or roof they stand on. */
  target: Vec3;
  /** Metres. Landing (or working) this close to `target` counts. */
  radius: number;
  /** Plain name of where `target` is, for the panel: a community or a hospital. */
  place: string;
  /** Seconds until the call is lost. For medevac this is the patient's health: rough flying makes it drop faster. */
  timeLeft: number;
  /** Seconds the call started with. */
  timeLimit: number;
  /** Dollars offered; on a win it becomes what was really paid. */
  reward: number;
  /** Finished calls stay in the list for a few seconds with their result, then go. */
  status: 'active' | 'won' | 'lost';
  /** 0…1 through the current stage where that means something (boarding, unloading, working); otherwise 0. */
  progress: number;
}
export type GameEvent =
  /** Radio lines for the panel, under 60 characters: a new call, news during it (`update`), and how it ended. */
  | { t: 'dispatch' | 'update' | 'missionEnd'; mission: number; text: string }
  /** `crash` marks the impact. `respawn` marks the jump back to base after a crash or tow: cut, do not blend. */
  | { t: 'crash' | 'bump' | 'tow' | 'respawn' | 'hardLanding' | 'splash' | 'scoop' | 'board' | 'unboard'; at: Vec3 };
/** What a person is doing, in `Snapshot.people`. They have no heading: draw them facing the way they move, or the helicopter. */
export const Person = {
  stand: 0,
  walk: 1,
  run: 2,
  /** Jumping and waving at the helicopter for help. */
  wave: 3,
  /** Lying hurt on the ground. */
  hurt: 4,
  cheer: 5,
} as const;
export type PersonState = (typeof Person)[keyof typeof Person];
export const CAR_STRIDE = 4;
export const PERSON_STRIDE = 4;
export const JUMP = 10;
/** State after one step. Never changed after it is returned. `events` covers that step only. */
export interface Snapshot {
  tick: number;
  heli: Heli;
  missions: readonly Mission[];
  money: number;
  reputation: number;
  /** m/s */
  wind: Vec3;
  /**
   * x,y,z,heading per car (CAR_STRIDE); y is the road surface under its middle. A car keeps its slot while it exists,
   * and its look follows from the slot number. An empty slot has NaN for x. A slot that moved more than
   * JUMP metres since the last snapshot holds a different car: do not blend it. The length may differ between snapshots.
   */
  cars: Float32Array;
  /** x,y,z,state per person (PERSON_STRIDE), with y at their feet and state from `Person`. Same slot rules as cars; empty is NaN. */
  people: Float32Array;
  fires: readonly { building: number; at: Vec3; heat: number }[];
  events: readonly GameEvent[];
}
export interface Sim { step(input: Input): Snapshot; save(): string }
export type CreateSim = (world: World, seed: number, save?: string) => Sim;
