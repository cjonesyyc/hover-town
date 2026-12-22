// The map area in EPSG:3776, and the conversions between it, lon/lat and the world.
import proj4 from 'proj4';
import { ORIGIN, WORLD_BOUNDS } from '../../src/contracts/coords.ts';

export const EPSG3776 = '+proj=tmerc +lat_0=0 +lon_0=-114 +k=0.9999 +x_0=0 +y_0=0 +ellps=GRS80 +units=m';
const projection = proj4('WGS84', EPSG3776);

export const AREA = {
  minE: ORIGIN.e + WORLD_BOUNDS.minX, maxE: ORIGIN.e + WORLD_BOUNDS.maxX,
  minN: ORIGIN.n - WORLD_BOUNDS.maxZ, maxN: ORIGIN.n - WORLD_BOUNDS.minZ,
};

export const toProjected = (lon: number, lat: number): [number, number] =>
  projection.forward([lon, lat]) as [number, number];

/** lon/lat to world x, z (metres). */
export const lonLatToWorld = (lon: number, lat: number): [number, number] => {
  const [e, n] = toProjected(lon, lat);
  return [e - ORIGIN.e, ORIGIN.n - n];
};

/** SoQL `within_box` arguments (N, W, S, E) covering the area plus a margin in metres. */
export const lonLatBox = (margin: number): string => {
  const corners = [
    [AREA.minE - margin, AREA.minN - margin], [AREA.minE - margin, AREA.maxN + margin],
    [AREA.maxE + margin, AREA.minN - margin], [AREA.maxE + margin, AREA.maxN + margin],
  ].map((c) => projection.inverse(c) as [number, number]);
  const lons = corners.map((c) => c[0]);
  const lats = corners.map((c) => c[1]);
  return [Math.max(...lats), Math.min(...lons), Math.min(...lats), Math.max(...lons)].map((v) => v.toFixed(6)).join(', ');
};
