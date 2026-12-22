// Downloads for the layers that are a single query each.
import { WORLD_BOUNDS } from '../src/contracts/coords.ts';
import { lonLatBox, lonLatToWorld } from './lib/area.ts';
import { BASE_URL, cachedJson, cachedPages } from './lib/download.ts';
import { boxOf, type Polygon } from './lib/geo.ts';

export type LonLat = [number, number];
export interface MultiPolygon { coordinates: LonLat[][][] }

export const toRing = (ring: LonLat[]) => ring.flatMap(([lon, lat]) => lonLatToWorld(lon, lat));

/** GeoJSON rings (closed) to world polygons (open). */
export const polygonsOf = (shape: MultiPolygon | undefined): Polygon[] =>
  (shape?.coordinates ?? []).map(([outer, ...holes]) =>
    ({ outer: toRing(outer!.slice(0, -1)), holes: holes.map((h) => toRing(h.slice(0, -1))) }));

export const nearMap = ({ outer }: Polygon): boolean => {
  const box = boxOf(outer);
  return box.maxX > WORLD_BOUNDS.minX && box.minX < WORLD_BOUNDS.maxX && box.maxZ > WORLD_BOUNDS.minZ && box.minZ < WORLD_BOUNDS.maxZ;
};

export interface RoadRow { ':id': string; ctp_class?: string; one_way?: string; full_name?: string; line?: { coordinates: LonLat[][] } }
export const loadRoadRows = () => cachedPages<RoadRow>(
  'roads', '4dx8-rtm5', ':id,ctp_class,one_way,full_name,line', `within_box(line, ${lonLatBox(1500)})`, ':id');

/** `multipolygon` is well-known text here. */
export interface BridgeRow { bridge_no?: string; location?: string; multipolygon?: string }
export const loadBridgeRows = () => cachedPages<BridgeRow>(
  'bridges', 'vchq-db2i', ':id,bridge_no,location,multipolygon', 'multipolygon is not null', ':id');

export const wktPolygons = (text: string): Polygon[] =>
  [...text.matchAll(/\(\(([^()]+)\)/g)].map((m) => ({
    outer: toRing(m[1]!.split(',').slice(0, -1).map((p) => p.trim().split(/\s+/).map(Number) as LonLat)), holes: [],
  }));

export interface Plus15Row { bridge_name?: string; posted_clearance?: string; conn_type?: string; polygon?: MultiPolygon }
export const loadPlus15Rows = () => cachedPages<Plus15Row>(
  'plus15', 'fu7z-c7ar', ':id,bridge_name,posted_clearance,conn_type,polygon', 'polygon is not null', ':id');

export interface LandUseRow { major?: string; multipolygon?: MultiPolygon }
export const loadLandUseRows = () => cachedPages<LandUseRow>(
  'land-use', 'qe6k-p9nh', ':id,major,multipolygon', 'multipolygon is not null', ':id', 2000);

export interface ParkRow { planning_category?: string; the_geom?: MultiPolygon }
export const loadParkRows = () => cachedPages<ParkRow>(
  'parks', 'kami-qbfh', ':id,planning_category,the_geom', 'the_geom is not null', ':id', 2000);

export interface TreeRow { ':id': string; wam_id?: string; point?: { coordinates: LonLat } }
export const loadTreeRows = () => cachedPages<TreeRow>(
  'trees', 'tfs4-3wwa', ':id,wam_id,point', `asset_type='TREE' and within_box(point, ${lonLatBox(0)})`, ':id', 20000);

export interface TrackRow { obscured?: string; the_geom?: { coordinates: LonLat[] } }
export const loadTrackRows = () => cachedPages<TrackRow>(
  'lrt-tracks', 'ic67-rkd7', ':id,obscured,the_geom', "rail_type='LRT'", ':id');

export interface CommunityRow { comm_code?: string; name?: string; class?: string; multipolygon?: MultiPolygon }
export const loadCommunityRows = () => cachedPages<CommunityRow>(
  'communities', 'surr-xmvs', ':id,comm_code,name,class,multipolygon', 'multipolygon is not null', ':id', 100);

/** Every dataset the world is built from. */
export const DATASETS = [
  'cchr-krqg', 'uc4c-6kbd', '4dx8-rtm5', 'eink-tu9p', '47bt-eefd', 'qe6k-p9nh', 'tfs4-3wwa', 'kami-qbfh',
  'ic67-rkd7', 'vchq-db2i', 'fu7z-c7ar', 'surr-xmvs',
];

/** Dataset ID to the date its data last changed. */
export const loadSourceDates = async (): Promise<Record<string, string>> => Object.fromEntries(
  await Promise.all([...DATASETS].sort().map(async (id) => {
    const view = await cachedJson<{ rowsUpdatedAt: number }>(`views/${id}.json`, `${BASE_URL}/api/views/${id}.json`);
    return [id, new Date(view.rowsUpdatedAt * 1000).toISOString().slice(0, 10)] as const;
  })));
