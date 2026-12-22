# Chinook (working title)

A browser helicopter game in the spirit of SimCopter (1996), set in a real Calgary built from open data.
TypeScript + Three.js + Vite. Retro 1996 look, arcade flight with weight, downtown first.

## Read only what you need
| Doc | When |
|---|---|
| `docs/plan.md` | Always: milestones, task list, status, open decisions |
| `docs/architecture.md` | Before any code: contracts, coordinates, file ownership, budgets |
| `docs/game-design.md` | Flight, missions, economy, controls |
| `docs/data-sources.md` | Pipeline work: dataset IDs, tested queries, known traps |
| `docs/art-and-audio.md` | Rendering, UI, sound |

## Rules
- `src/sim` never imports Three.js, the DOM, `Date` or `Math.random`. It must run headless in Node.
- `src/contracts` is the only thing modules share. Only the main session changes it; agents request changes in their report.
- Stay inside the folders you own (table in architecture.md). Only the main session adds dependencies.
- Tuning numbers live in `src/sim/tuning.ts`, never inline.
- No assets, names, sounds or code from SimCopter. No City of Calgary logos. No real company or emergency-service brands.
- The credits screen must show: "Contains information licensed under the Open Government Licence – City of Calgary."
- Downloaded data goes in `data/raw/` (git-ignored). Never commit it.
- The main session commits to `main` once per milestone, after its checks pass (user approved, 2026-12-22). Agents never commit. Never push unless the user asks.

## Commands
- `npm run dev` – play locally
- `npm run check` – typecheck and unit tests, run in parallel; target under 60 s
- `npm run shot -- <scene>` – repeatable screenshot to `artifacts/<scene>.png`; takes several scenes at once
- `npm run pipeline` – rebuild `public/world/` from cached raw data

A task is done when its acceptance check in `docs/plan.md` was run and passed. Report failures with their output.
