/** Facade texture layers, in array order. */
export const LAYERS = [
  'glassBlue', 'glassGreen', 'ribbon', 'concrete', 'brick', 'shopfront', 'siding', 'garage',
  'metal', 'sandstone', 'roof', 'shingle', 'asphalt', 'plain', 'field',
  'paint', 'diagrid', 'padBase', 'padHospital',
  'granite', 'seam', 'pixelGlass', 'pixelDark',
  'hexWhite', 'hexGlass', 'mirror', 'bronze', 'deepGlass', 'redStone', 'fineGlass',
] as const;
export type LayerName = (typeof LAYERS)[number];
export const layerIndex = Object.fromEntries(LAYERS.map((name, i) => [name, i])) as Record<LayerName, number>;
