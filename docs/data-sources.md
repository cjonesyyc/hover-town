# Data sources

Tested against the live services on 2026-12-22. Base URL: `https://data.calgary.ca`. No API key was needed.

## Licence
Open Government Licence – City of Calgary, **version 2.1**. Allows copying, adapting and commercial use. Requires the attribution line in `CLAUDE.md` and, where possible, a link to https://data.calgary.ca/stories/s/u45n-7awa. Does not cover the City's name, crests or logos, and we must not imply endorsement.

The first version uses City data only. If OpenStreetMap is added later, its ODbL licence and attribution need a review first.

## Map area
EPSG:3776 (NAD83 / Alberta 3TM 114 W), metres. **E −10000…−1000, N 5653500…5659500**: 9 × 6 km, holding downtown, the Beltline, Stampede grounds and Foothills hospital.

PROJ string: `+proj=tmerc +lat_0=0 +lon_0=-114 +k=0.9999 +x_0=0 +y_0=0 +ellps=GRS80 +units=m`

Projection test: lon/lat (−114.224146, 51.156771) → (−15679.87, 5668983.40).

## Datasets
| Layer | ID | Notes |
|---|---|---|
| 3D Buildings | `cchr-krqg` | 50,288 in area; 449 taller than 30 m |
| Building outlines (2D) | `uc4c-6kbd` | About 52,000 in area; has a type code |
| Street centreline | `4dx8-rtm5` | `ctp_class`, `one_way`, `line` |
| Terrain, 2 m | `eink-tu9p` | Zip; see below |
| Water | `47bt-eefd` | Polygons: lakes and watercourses. Spatial filters lose river polygons; fetch all 4,702 rows (37 MB) and filter locally |
| Land use | `qe6k-p9nh` | `generalize` gives ground colour and district type |
| Public trees | `tfs4-3wwa` | About 66,000 in the central area; thin to 15,000 |
| Parks | `kami-qbfh` | Polygons |
| Bridges | `vchq-db2i` | Outlines, plus "carried/crossed" road names |
| Plus 15 Bridges | `fu7z-c7ar` | Skywalks with posted clearance |
| Community boundaries | `surr-xmvs` | |
| LRT tracks / stations | `ic67-rkd7` / `2axz-xm4q` | Track geometry in `the_geom` |

Query form: `GET /resource/<id>.json?$query=<SoQL>`, URL-encoded. Request gzip. Page by a stable key.

## Buildings: how to do it
`cchr-krqg.polygon` is **text**, so spatial filters fail on it. Filter on `rooftop_elev_x` / `rooftop_elev_y`, which are EPSG:3776 numbers. Full records average 12.7 KB (about 640 MB for the area), so never download `polygon` for everything.

1. Fetch all records **without** `polygon`.
2. Fetch 2D outlines with `within_box(multipolygon, N, W, S, E)`.
3. Join: the rooftop point to the outline containing it, or the nearest within 1.5 m.
4. Fetch `polygon` only where `height_max > 30`, where the join misses, or where the 3D and 2D areas differ by more than 25%.

| Join test | Matched | Area ratio, 10th / 50th / 90th percentile |
|---|---|---|
| Residential tile, 402 buildings | 97.5% | 0.97 / 1.02 / 1.08 |
| Downtown tile, 108 buildings | 94% | 0.07 / 0.97 / 2.55 |

Downtown matches are often the wrong shape (podiums, linked towers), which is why step 4 exists.

`polygon` is a `GEOMETRYCOLLECTION Z` of line strings. The roof parts are those with every point above the base height; the rest are walls and floors. In 1,000 sampled buildings every set of roof parts closed. For tall buildings keep each roof part as its own prism, so podiums and setbacks survive.

Learned while building it:
- Also fetch `polygon` when two records share one outline, or both get drawn. In all 7,061 buildings needed it (116 MB).
- Curved and sloped roofs arrive as many small triangles; merge them. Antennas are upright fins with no roof face; without an added prism the Calgary Tower stops at 174 m.
- Raised parts (+15 skywalks, the Calgary Tower pod) need `bottom`, or they become walls down to the street.

## Terrain: fetch only what is needed
The split archive is 1.5 GB but the server supports byte ranges. Attachment: `/api/views/eink-tu9p/files/6eacea69-c7bf-487e-8c2d-f16768ffcda4?download=true`.

1. Fetch the last 1 MB and read the zip directory.
2. Pick the `.asc` entries for township 24, range 1, west of the 5th: names `S<section>24015.asc`. There are 36, about 1 MB each packed. They stop short of the west edge, so also use the six east-column sections of range 2.
3. Fetch each entry by range and inflate it (raw deflate).

Verified on `S1624015.asc`: 863 × 868 cells, 2 m, corner (−6701, 5655671), nodata −9999. Elevations are in metres (about 1050 downtown).

## Roads and bridges
- The centreline shares a vertex where roads cross at different levels, so an overpass looks like a junction. The Bridges dataset's names separate them (103 split).
- Over 13 km of ramps and approaches have guessed deck heights; the pipeline prints the list.
- Decks are stretched tight over what they must clear (`decks.ts`). Four interchanges have their levels set by hand there, because the City's bridge records make the levels climb on each other.
- Sidewalks are mapped 1 to 4 m off their road; `sidewalks.ts` moves those on bridges against the road's edge. `footbridges.ts` rebuilds footbridges as one span with plain ends or a ramp.

## Known limits
- LRT is drawn at ground level only: no tunnels and no LRT bridges.
- 21 raised building parts have less than the 3.3 m the helicopter needs to pass under. That is what the City data says.
- Building heights come from 2018 and 2020 LiDAR. Newer towers are missing; add notable ones by hand.
- `place_name` holds old names ("HUSKY TOWER" is the Calgary Tower) and company names. Use it to find landmarks, not as on-screen text.
- Drop `has_secondarysuite`, `opf_parcel_cpid` and every other field the game does not need.
- Python from `uv` failed certificate checks here. Download with Node or `curl`. Never disable verification.
- Peace Bridge is not a building. Model it by hand.
- Check the current state of the Saddledome and its replacement arena before modelling either.

Foothills helipad: position from ourairports.com (CMT3, 51.065323, -114.135064, 1,146 m). It falls on the raised 1,147 m platform already in the City 3D buildings.
