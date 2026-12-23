# Art and audio

**Target:** how you remember a 1996 PC game, with modern smoothness. Original work throughout; no SimCopter assets.

## Picture
- Render at 480 × 270 and scale up with hard pixels. Option for 640 × 360. HUD text draws at a whole-number scale so it stays readable.
- 64 × 64 textures, nearest-neighbour, no mipmaps close up. Reduce to 15-bit colour with ordered dithering in one final pass.
- Lighting per vertex: one sun plus ambient. No shadows except a blob under the helicopter, which also helps judge landings.
- Fog starts at 1.8 km and ends at 3.5 km (2.6 and 4.2 km in a full Chinook). Everything fades into the sky colour behind it, and nothing is drawn beyond: the user found distant silhouettes and mountains looked wrong.
- Affine texture wobble: optional, off by default.

## City
- Textures are generated in code from a seed. Building sets: glass tower, concrete tower, brick low-rise, retail, house, garage, industrial, institutional.
- Choose the set from outline type, height and land use. Houses get simple pitched roofs; everything else is flat.
- Ground: one painted texture per tile from roads, water, parks and land use. 256 px normally, 1024 px for the nearest nine tiles.
- Trees are crossed sprites, instanced. Cars and people are tiny boxes and sprites.
- Palette: prairie gold, river teal, sandstone, glass blue, big sky. Winter variant later.
- Landmarks are small hand-written geometry modules, under 1,500 triangles each.

## Interface
Small see-through displays in the corners, so the city fills the window (user request, 2026-12-22): radar, speed, height and fuel bottom left; money and reputation bottom right; the current call in a small card at the top. Damage, bucket, landing gauge and messages show only when they matter. The shop and the big map keep the bevelled 90s look. Letters are drawn at double size on ordinary screens. An arrow points to the objective. The dispatcher speaks in short text lines. Colour is never the only signal.

## Sound
Made with WebAudio synthesis, no files: rotor (pitch follows effort), wind, water, fire, traffic, sirens, a megaphone that whoops softly (its garbled voice annoyed the user), a garbled radio voice, and a short sound for each event. Every loudness is one number in `src/audio/levels.ts`. `node src/audio/bench/run.ts` writes each sound to `artifacts/sound/` for listening; `node tests/e2e/sound.ts` measures it in the real page. Radio stations with silly adverts come later, using original or properly licensed audio.
