# Architecture

```
City open data → pipeline/ (Node, offline) → public/world/ (static files)
                                                  ↓
             input → src/sim (60 Hz, headless) → snapshot → src/render, src/ui, src/audio
```
The game is static files with no server. All game state lives in the sim; everything else only reads snapshots.

## Stack
Three.js, Vite, TypeScript (strict), Vitest, Playwright using installed Chrome. Pipeline: Node + TypeScript, `proj4` and `earcut` (ask the main session if W2 needs a polygon library). No physics engine: the flight model and prism collisions are small and must be repeatable. Versions are pinned exactly in `package.json`.

Node 23.9 runs the tools, but Vitest does not officially support it. npm 11.4.1 crashes when *adding* packages here; use `npx -y npm@11.21.3 install --save-exact <package>`. Plain `npm ci` works.

## Ownership
| Path | Owner |
|---|---|
| `src/contracts/`, `src/app/`, `src/world/`, root config, `docs/` | main session |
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
| `manifest.json` | `Manifest` |
| `height.bin` | Uint16 little-endian, 901 × 601 at 10 m, row 0 = north, decimetres above elevation 900 m |
| `surface.bin` | Uint8, same grid: 0 ground, 1 water, 2 grass, 3 paved, 4 rail |
| `tiles/<ix>_<iz>.json` | `TileData` |
| `graph.json` | `RoadGraph` |
| `places.json` | landmarks, hospital pads, base, communities |

A building belongs to the tile holding its centroid. Meshes are built in a web worker from outlines; collision uses the same outlines, so what you see is what you hit.

## Contracts
The code is the reference: read `src/contracts/types.ts` (world and sim), `view.ts` (renderer) and `coords.ts`. Points that are easy to miss:
- Building, road and area coordinates are decimetres from their tile's NW corner. `buildingsNear` returns `PlacedBuilding`, which carries that corner.
- `World.loadTile` is asynchronous. The sim must not call it; it uses `heightAt`, `surfaceAt`, `buildingsNear`, `graph` and `places`.
- `Snapshot.events` covers one step. Views read `ViewFrame.events`, which holds everything since the last frame.
- Only browser code imports `view.ts`. `index.ts` leaves it out so the sim cannot see browser types.
- The renderer interpolates between the last two snapshots. The sim uses `createRng(seed)` only, so the same seed and inputs give the same result.
- The app imports `createSim` from `src/sim/index.ts` and `createView` from `src/render/index.ts`.
- Bridges are `deck` heights on road lines and graph edges. `heightAt` and `surfaceAt` ignore them; `decksNear` returns them as solid spans. You can land on them and fly under them, not through them. Piers are placed by `addPiers` at load and come back from `buildingsNear` with negative IDs.
- All tile files load before the sim starts (a few MB compressed), so `buildingsNear` can answer at once. "Streaming" in R4 means building and dropping meshes, not downloading.
- Cars and people sit in fixed slots of flat arrays, so views can blend them by index; the slot rules are in `Snapshot`. Headings stay in 0…2π; blend them with `mixHeading`.

## Fake world
`src/contracts/fakeWorld.ts` is a 1 × 1 km city around the origin: a hill, a river with one bridge, a rail line, 40 buildings and a road grid. Renderer and gameplay build against it, so neither waits for the pipeline. Open it with `?world=fake`. All scenes are listed in `src/app/scenes.ts`: `fake…` for this city, the rest for Calgary.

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
