# Hover Town

A browser helicopter game set in a real Calgary, built from the City's open data. It has a chunky 1996 look, in the spirit of SimCopter.

**[Play it at hovertown.netlify.app](https://hovertown.netlify.app)** (free, nothing to install; needs a computer with a keyboard)

![Flying toward downtown Calgary, with the Calgary Tower and The Bow ahead](docs/images/downtown.png)

You are a freelance helicopter pilot. Take calls, get paid, look after your helicopter and save up for a better one.

- **Medevac:** land near a patient and fly them to the helipad on the Foothills hospital roof
- **Fire:** fill the bucket in the river and drop the water on a burning building
- **Traffic jam:** hover low and shout at the cars through a megaphone
- **River rescue:** hold steady over a drifting raft while people climb aboard
- **Getaway car:** find the car in traffic and keep it in sight until the police arrive

The map covers 9 × 6 km around downtown, with the real terrain, rivers, roads and building shapes.

| ![Hovering above a patient in the landing circle](docs/images/medevac.png) | ![Landed on the hospital's rooftop helipad](docs/images/hospital-roof.png) |
|---|---|

## Controls

| Key | Does |
|---|---|
| `W` `S` | Forward, back |
| `A` `D` | Turn |
| `Q` `E` | Slide sideways |
| `Space` / `Shift` | Up / down |
| `V` (hold) | Look straight down |
| `F` (hold) | Pour water |
| `M` (hold) | Megaphone |
| `C` / `Tab` / `N` | Camera / city map / next call |
| `1`–`9` | Buy at the base |
| `Esc` | Pause |

Let go of all keys to stop and hover.

## Run it yourself

You need [Node.js](https://nodejs.org) 23.6 or newer. The finished map is included.

```sh
git clone https://github.com/cjonesyyc/hover-town.git
cd hover-town
npm install
npm run dev
```

| Command | Does |
|---|---|
| `npm run check` | Type check and unit tests |
| `npm run build` | Production build in `dist/` |
| `npm run pipeline` | Rebuild the map from City data (the first run downloads about 300 MB) |

## How it works

It is written in TypeScript with [Three.js](https://threejs.org) and [Vite](https://vite.dev).

| Folder | Holds |
|---|---|
| `src/sim` | Flight, traffic and missions; runs without a browser |
| `src/render`, `src/ui`, `src/audio` | Everything you see and hear; all sound is synthesized |
| `pipeline` | Turns City of Calgary data into the game's map |
| `docs` | Plan, architecture, game design and data sources |

It was built with [Claude Code](https://claude.com/claude-code). `CLAUDE.md` and `.claude/` hold the instructions it worked from.

## Licence and credits

The code is under the [MIT License](LICENSE). The map data is not; see [NOTICE.md](NOTICE.md).

Contains information licensed under the [Open Government Licence – City of Calgary](https://data.calgary.ca/stories/s/u45n-7awa).

This is a fan-made hobby project. It is not affiliated with or endorsed by the City of Calgary or the makers of SimCopter, and it uses none of their game's assets.
