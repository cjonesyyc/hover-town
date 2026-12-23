# Build plan

Run a milestone with `/build M1`. Status: `[ ]` to do, `[x]` done and checked, `[!]` blocked (say why).
Tasks in the same wave touch different folders and can run in parallel.

## M0 – Foundation (main session)
- [x] **F1** Project scaffold: pinned dependencies, strict TypeScript, scripts from `CLAUDE.md` (git and `.gitignore` already exist)
- [x] **F2** Contracts from architecture.md, plus the fake world
- [x] **F3** App shell: fixed-step loop, input, scene URLs, screenshot script

**Check:** `npm run check` passes; `npm run shot -- fake` produces a picture of the fake world.

## M1 – Three parallel tracks
| Wave | world-data | renderer | gameplay |
|---|---|---|---|
| 1 | W1, W2 | R1, R2 | G1 |
| 2 | W3, W4 | R3 | G2 |

- [x] **W1** Terrain and water → `height.bin`, `surface.bin`. *Check:* no gaps; downtown is about 1045–1050 m; the Bow is unbroken west to east
- [x] **W2** Buildings by the four-step method. *Check:* at least 97% of 3D records placed; The Bow, Brookfield Place and Calgary Tower within 2 m of the City data (237, 243 and 197 m)
- [x] **W3** Roads, graph, land use, trees, LRT. Give roads that cross water or other roads on a bridge a `deck`; the data has no bridge flag, so derive it and list what was guessed. *Check:* at least 95% of road length in one connected network
- [x] **W4** Manifest, places, skyline and validator. *Check:* validator passes; total within the 15 MB budget
- [x] **R1** Retro pipeline: low resolution, dithering, fog. *Check:* screenshot
- [x] **R2** Tile meshes in a worker, generated textures, ground painting. *Check:* fake world screenshot
- [x] **R3** Helicopter model, chase and cockpit cameras, basic HUD. *Check:* screenshots of both cameras
- [x] **G1** Flight model and tuning file. *Check:* tests for speed, hover, climb and repeatability
- [x] **G2** Collision, landing, damage, fuel, wind. *Check:* tests for safe, hard and crash landings on ground and roofs

## M2 – Fly over Calgary (first fun gate)
- [x] **I1** (main) Real world loaded into sim and renderer. `buildingsNear` needs a grid (about 50 m cells). Retest flying under real skywalks
- [x] **R4** Tile streaming, far skyline, performance. *Check:* budgets met on a scripted flight across downtown
- [x] **R5** Landmarks: Calgary Tower, Saddledome, Peace Bridge, The Bow
- [x] **V1** (verifier) Fly-through, screenshots of five known viewpoints

Found when M1 was checked on the real map (details: run `node tests/e2e/views.ts`):
- [x] **W5** Open the streets still walled off by skywalk buildings (1427204, 2482123, 2482152, 2482149, 2482071, 2476634). *Check:* `views.ts blocked` shows open air; all Plus 15 spans over streets are clear
- [x] **F6** (main) Contract: bridges are solid, through `World.decksNear`
- [x] **G9** Collide with and land on bridges. *Check:* fly under, land on, and hit a real Bow River bridge
- [x] **R10** Bridge piers spaced along the whole road (none appear on real bridges); pad markings at base and hospital; downtown ground less like sand; triangles under 1.5 million (now 1.555)
- The Peace Bridge has no data at all, so R5 models it by hand. The Saddledome needs its saddle roof.
- `tests/e2e/world.ts` has a working loader for I1 to start from.
- Later: 584 m of road still runs into 36 buildings (validator lists them); 13 spots with overlapping parallel bridge decks; river beyond the map edge; one 48 ms frame seen after a respawn

- Later: hitting a bridge side at 20 m/s costs about 54 damage, maybe harsh; the camera can swing to the side under bridges; Safari, Firefox, gamepads and slower laptops are untested

- After the first flight: shimmer fixed (`tests/e2e/shimmer.ts` guards it), Rockies removed because the haze would hide them, Bankers Hall and Telus Sky given their own look, distant tower silhouettes removed
- Gate passed 2026-12-22: "the flying feels great"

**Gate – you play it.** Is ten minutes of flying fun with no missions? Do you recognize the city? Tune until yes. Do not start M3 before that.

## M3 – Living city and first mission
- [x] **G3** Traffic on the road graph, near the player only. *Check:* 300 cars within the sim budget
- [x] **F4** (main) Contract: `Person` states, car and person slots, `MissionStage`, `update` radio lines; `World.skyline` removed
- [x] **G4** Mission framework, director and medevac. *Check:* a scripted pilot wins one and loses one
- [x] **R6** Cars, people, mission markers, dispatcher text, radar
- [x] **R11** After R6 (user request): seeing below while descending. The chase camera rises and tilts down when descending or low and slow; plus a key to look straight down in both cameras. *Check:* the landing spot stays in view through a normal descent, no jumps, and level flight looks as before
- [x] **V2** Medevac played start to finish in the browser

- Done from user notes: no lane markings on any road or bridge; radar and map drawn at screen resolution so icons glide; call lines say what is wrong first, then the joke
- Later (world-data): buildings standing on 9 Avenue (x 438 to 592) and near (-1538,-269); traffic avoids those lanes until the map is corrected
- Later (gameplay): about 7 km of highway lanes that run off the map get no cars; the delivered patient cheers until out of range; `World.treesNear` so patients never lie under a tree

## M4 – Full loop
- [x] **F5** (main) Contract: shop commands (buy, repair, refuel) on `Sim`, and saveable random state
- [x] **G5** Fire: bucket, water, spread
- [x] **G6** Traffic jam and megaphone, including jams caused by other calls
- [x] **G7** Money, fuel, repair, reputation, second helicopter, saving
- [x] **R7** Fire, smoke and water effects; base and shop screens
- [x] **V3** Scripted 15-minute career; save and reload gives the same state

**Gate – you play it.** Do you want "one more call"? Passed 2026-12-22: "It felt good. Maybe a little repetitive."

- Later (gameplay): holding Shift during a long sideways slide into a river bank can still crash; softened near a waiting raft and with rescued people aboard (M5)
- Later (balance, G8): fires pay 2 to 3.5 times as much per minute as the other calls; above about 50 damage a crash is cheaper than repairs

## M5 – Two new missions (user request after M4: calls get a little repetitive)
- [x] **F7** (main) Contracts for `rescue` and `pursuit`: people on a drifting raft, boarding in a hover, a moving target, the marked car and the police cars
- [x] **G10** River rescue: rafts drift along the Bow; hover low while people climb aboard. *Check:* scripted pilots win and lose one on the real river
- [x] **G11** Getaway car: find it in traffic and keep it in sight until police catch up. *Check:* scripted pilots win and lose one; no gridlock and no cars through buildings
- [x] **R12** Rafts, the climb aboard, getaway and police cars (no real police brand), cards and markers for both; a message saying what new reputation stars unlock
- [x] **V5** Win and lose both with real keys; the other three missions still work

**Gate – you play it.** Do the calls still feel repetitive? Passed 2026-12-23: "its really good now". Then changed on request: jams clear about three times faster, the megaphone whoops instead of talking, and no kind of call stays away for long.

- Later (gameplay): the getaway car is rarely noticed from above about 170 m, yet the lost-sight line can say "Go higher"; "Raft tipped!" waits behind older radio lines
- Later (renderer): the "raft is under the bridge" advice misses bridges higher than the helicopter

## M6 – Release
- [x] **R8** Synthesized sound, including the two new missions, with mute and volume keys (built ahead of the rest of M6, user request, 2026-12-22). The user likes it (2026-12-23)
- [ ] **R9** Title, controls, settings and credits with attribution
- [ ] **G8** Chinook weather event; balance pass
- [ ] **V4** Performance, load size, Safari and Firefox
- [ ] **I2** (main) Static build, hosted where you choose

## M7 – Bigger map (first big update, after release)
Not broken into tasks yet. Adds the airport, Peter Lougheed hospital and an air taxi mission.
- One rectangle holding both is roughly three times today's area: recheck download size, streaming and frame rate first
- The airport is about 9 km north of downtown, over 2 minutes in the Magpie: it needs calls of its own
- Several hospitals: a medevac must choose or offer the nearest

## Decided
Order after M4: new missions, then release, then the bigger map (your choice, 2026-12-22).
Browser and Three.js · retro 1996 look · arcade flight with weight · downtown first with three missions · present-day summer (your choices, 2026-12-22).
Custom flight code instead of a physics engine · City data only · world built offline into static files (recommended here; easy to challenge before M1).

## Still open
| Question | Assumed until you say otherwise | Needed by |
|---|---|---|
| Name | "Chinook", working title. Not checked for conflicts | M6 |
| Phones | Not supported at first | M6 |
| Hosting, public or private | Local only | M6 |

## Main risks
| Risk | Response |
|---|---|
| Flying is not fun | Gate at M2 before any mission work |
| Downtown shapes come out wrong | Real 3D roof parts for tall buildings; W2 checks known heights |
| 50,000 buildings run slowly | One mesh per tile, fog, streaming; measured in R4 |
| Scope growth | The "do not build yet" list in game-design.md |
