/** Facade texture layers, in array order. */
export const LAYERS = [
  'glassBlue', 'glassGreen', 'ribbon', 'concrete', 'brick', 'shopfront', 'siding', 'garage',
  'metal', 'sandstone', 'roof', 'shingle', 'asphalt', 'plain', 'field',
  'paint', 'diagrid', 'padBase', 'padHospital',
] as const;
export type LayerName = (typeof LAYERS)[number];
export const layerIndex = Object.fromEntries(LAYERS.map((name, i) => [name, i])) as Record<LayerName, number>;
/** Added to the layer number of buildings that stay visible beyond the fog. */
export const TALL_FLAG = 128;
