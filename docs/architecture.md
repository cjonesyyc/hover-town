# Architecture

```
City open data → pipeline/ (Node, offline) → public/world/ (static files)
                                                  ↓
             input → src/sim (60 Hz, headless) → snapshot → src/render, src/ui, src/audio
```
The game is static files with no server. All game state lives in the sim; everything else only reads snapshots.

## Stack
Three.js, Vite, TypeScript (strict), Vitest, Playwright using installed Chrome. Pipeline: Node + TypeScript, `proj4`, `earcut`, a polygon library chosen in W2. No physics engine: the flight model and prism collisions are small and must be repeatable. Pin exact versions in M0.

## Ownership
| Path | Owner |
|---|---|
| `src/contracts/`, `src/app/`, root config, `docs/` | main session |
| `pipeline/`, `public/world/` | `world-data` |
| `src/render/`, `src/ui/`, `src/audio/` | `renderer` |
| `src/sim/` | `gameplay` |
| `tests/e2e/`, `artifacts/` | `verifier` |

Unit tests sit beside the code they test. Because folders do not overlap, agents can work in parallel in one checkout.

## Coordinates
- World units are metres: **+X east, +Y up, +Z south**.
- Origin is E −4500, N 5656500, elevation 1040 m. `x = E + 4500`, `y = elevation − 1040`, `z = 5656500 − N`.
- World bounds: x −5500…3500, z −3000…3000.
- Tiles are 500 m: 18 × 12 = 216. `ix = floor((x + 5500) / 500)`, `iz = floor((z + 3000) / 500)`.
- Heading 0 is north (−Z), increasing clockwise, in radians.

## World files
| File | Content |
|---|---|
| `manifest.json` | version, bounds, tile list, hashes, attribution, data dates |
| `height.bin` | Uint16 little-endian, 901 × 601 at 10 m, row 0 = north, decimetres above elevation 900 m |
| `surface.bin` | Uint8, same grid: 0 ground, 1 water, 2 grass, 3 paved, 4 rail |
| `tiles/<ix>_<iz>.json` | `TileData` |
| `graph.json` | `RoadGraph` |
| `places.json` | landmarks, hospital pads, base, communities |

A building belongs to the tile holding its centroid. Meshes are built in a web worker from outlines; collision uses the same outlines, so what you see is what you hit.

## Contracts (M0 copies these to `src/contracts/`)
```ts
export type Vec3 = { x: number; y: number; z: number };

// Ring: flat [x,z,x,z…] integers, decimetres from the tile's NW corner; not closed; clockwise seen from above
export type Ring = number[];
export type BuildingKind = 'tower' | 'office' | 'retail' | 'house' | 'garage' | 'industrial' | 'institution' | 'other';
export interface Building {
  id: number; kind: BuildingKind;
  base: number;                                         // world y, decimetres
  parts: { ring: Ring; holes?: Ring[]; top: number }[]; // top: world y, decimetres
  landmark?: string;                                    // key in places.json; drawn by hand
}
export interface RoadLine { pts: number[]; cls: 'highway' | 'major' | 'minor' | 'lane' | 'path'; width: number }
export interface TileData {
  ix: number; iz: number; buildings: Building[]; roads: RoadLine[];
  areas: { kind: 'water' | 'park' | 'rail' | 'residential' | 'commercial' | 'industrial'; ring: Ring; holes?: Ring[] }[];
  trees: number[];                                      // flat [x,z,…] decimetres
}
export interface RoadGraph {
  nodes: number[];                                      // flat [x,z,…] world metres
  edges: { a: number; b: number; pts: number[]; cls: RoadLine['cls']; oneWay: boolean; speed: number }[];
}
export interface World {
  heightAt(x: number, z: number): number;
  surfaceAt(x: number, z: number): 0 | 1 | 2 | 3 | 4;
  buildingsNear(x: number, z: number, r: number): readonly Building[];
  graph: RoadGraph;
}

export interface Input {                                // axes −1…1
  pitch: number; turn: number; strafe: number; lift: number;
  tool: boolean; megaphone: boolean;
}
export interface Heli {
  pos: Vec3; vel: Vec3; heading: number; pitch: number; roll: number; rotor: number;
  fuel: number; damage: number; water: number; passengers: number; grounded: boolean; model: string;
}
export interface Mission {
  id: number; type: 'medevac' | 'fire' | 'jam';
  stage: string; target: Vec3; timeLeft: number; reward: number;
  status: 'active' | 'won' | 'lost'; progress: number;  // 0…1
}
export type GameEvent =
  | { t: 'dispatch' | 'missionEnd'; mission: number; text: string }
  | { t: 'crash' | 'hardLanding' | 'splash' | 'scoop' | 'board' | 'unboard'; at: Vec3 };
export interface Snapshot {
  tick: number; heli: Heli; missions: readonly Mission[]; money: number; reputation: number;
  wind: Vec3; cars: Float32Array;                       // x,y,z,heading per car
  people: Float32Array;                                 // x,y,z,state per person
  fires: readonly { building: number; at: Vec3; heat: number }[];
  events: readonly GameEvent[];
}
export interface Sim { step(input: Input): Snapshot; save(): string }
export type CreateSim = (world: World, seed: number, save?: string) => Sim;
```
The renderer interpolates between the last two snapshots. The sim uses one seeded random generator, so the same seed and inputs give the same result.

## Fake world
M0 ships `src/contracts/fakeWorld.ts`: one small hand-made city with a hill, a river, 40 buildings and a road grid. Renderer and gameplay build against it, so neither waits for the pipeline.

## Budgets
| | Limit |
|---|---|
| Frame rate | 60 fps at 1080p on the M2 Max; 30 fps on an integrated-graphics laptop |
| Sim step | under 2 ms average |
| Draw calls / triangles | 300 / 1.5 million |
| First load, compressed | 15 MB |
| Tile build | in a worker; no main-thread stall over 8 ms |

## Checking work
- Sim: headless tests with scripted inputs, e.g. "full forward for 5 s reaches 55–60 m/s".
- Picture: `?scene=<name>&seed=1&freeze=1` gives a fixed camera. `npm run shot` captures it for review.
- Pipeline: a validator checks counts, bounds, ring closure and known landmark heights.
- Independent suites run at the same time. Pipeline steps cache their downloads, so re-runs need no network.
