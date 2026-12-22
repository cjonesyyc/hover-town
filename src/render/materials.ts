import * as THREE from 'three';
import { FOG, FOG_END, FOG_START, LIGHT_GLSL, SILHOUETTE, TREES_END, type Rgb } from './look.ts';
import { TALL_FLAG } from './mesh/layers.ts';

const vec = ([r, g, b]: Rgb) => `vec3(${(r / 255).toFixed(4)}, ${(g / 255).toFixed(4)}, ${(b / 255).toFixed(4)})`;
export const FOG_GLSL = `
  const vec3 FOG = ${vec(FOG)};
  /** Silhouettes thin out with distance and sink into the haze at their feet, like the ground around them. */
  vec3 farColor(float dist, float y) {
    return mix(FOG, ${vec(SILHOUETTE)}, (1.0 - 0.75 * smoothstep(${FOG_END - 900}.0, 9500.0, dist)) * smoothstep(5.0, 90.0, y));
  }
  vec3 fogged(vec3 color, float dist, float tall, float y) {
    return mix(color, tall > 0.5 ? farColor(dist, y) : FOG, smoothstep(${FOG_START}.0, ${FOG_END}.0, dist));
  }`;
/** World position to camera, for fog that does not swim when the camera turns. */
const VERTEX_HEAD = 'out vec3 vToCamera;';
const PLACE = `vec4 world = modelMatrix * vec4(position, 1.0);
    vToCamera = world.xyz - cameraPosition;
    gl_Position = projectionMatrix * viewMatrix * world;`;
const FRAGMENT_HEAD = `in vec3 vToCamera; out vec4 outColor; ${FOG_GLSL}`;

const shader = (vertexShader: string, fragmentShader: string, uniforms: Record<string, THREE.IUniform>, extra: THREE.ShaderMaterialParameters = {}) =>
  new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader, fragmentShader, uniforms, ...extra });

/** Buildings, bridges and other textured solids: attributes position, uv and tint (see MeshData). */
export const solidMaterial = (facades: THREE.Texture) => shader(
  `${VERTEX_HEAD} in vec4 tint; out vec2 vUv; out vec3 vTint; flat out float vLayer; flat out float vTall;
  void main() {
    ${PLACE}
    float code = floor(tint.a * 255.0 + 0.5);
    vTall = step(${TALL_FLAG}.0, code);
    vLayer = code - vTall * ${TALL_FLAG}.0;
    vUv = uv; vTint = tint.rgb;
  }`,
  `${FRAGMENT_HEAD} uniform sampler2DArray uMap; in vec2 vUv; in vec3 vTint; flat in float vLayer; flat in float vTall;
  void main() { outColor = vec4(fogged(texture(uMap, vec3(vUv, vLayer)).rgb * vTint, length(vToCamera), vTall, vToCamera.y + cameraPosition.y), 1.0); }`,
  { uMap: { value: facades } },
);

/** Distant tall buildings. Closer than the fog's end their tile draws them, so nothing is drawn twice. */
export const skylineMaterial = () => shader(
  `${VERTEX_HEAD} void main() { ${PLACE} }`,
  `${FRAGMENT_HEAD} void main() { float d = length(vToCamera); if (d < ${FOG_END}.0) discard; outColor = vec4(farColor(d, vToCamera.y + cameraPosition.y), 1.0); }`,
  {},
);

/** One per tile because each has its own painted ground; they share one compiled program. */
export const groundMaterial = (map: THREE.Texture, time: THREE.IUniform<number>) => shader(
  `${VERTEX_HEAD} in float shade; out vec2 vUv; out float vShade; out vec2 vSpot;
  void main() { ${PLACE} vUv = position.xz / 500.0; vShade = shade * ${(255 / 128).toFixed(6)}; vSpot = world.xz; }`,
  `${FRAGMENT_HEAD} uniform sampler2D uMap; uniform float uTime; in vec2 vUv; in float vShade; in vec2 vSpot;
  void main() {
    vec3 color = texture(uMap, vUv).rgb;
    float d = length(vToCamera);
    // Only water is painted this blue. It gets drifting ripples and a pale reflection at low angles.
    float water = smoothstep(0.2, 0.3, color.b - color.r);
    vec2 cell = floor(vSpot / vec2(3.0, 1.5));
    float ripple = sin(cell.x * 1.7 + cell.y * 2.3 + uTime * 1.6) * sin(cell.x * 0.6 - cell.y * 1.9 + uTime * 1.1);
    float glance = 1.0 - clamp(-vToCamera.y / d, 0.0, 1.0);
    vec3 river = mix(color * (1.0 + 0.16 * ripple * (1.0 - smoothstep(300.0, 900.0, d))), FOG, 0.5 * glance * glance * glance);
    outColor = vec4(fogged(mix(color * vShade, river, water), d, 0.0, 0.0), 1.0);
  }`,
  { uMap: { value: map }, uTime: time },
);

/** Crossed sprites. Attribute tree = x, y, z, kind + size. Shrinks away before its tile stops drawing trees. */
export const treeMaterial = (sprites: THREE.Texture) => shader(
  `${VERTEX_HEAD} in vec4 tree; out vec2 vUv; flat out float vKind;
  void main() {
    vKind = floor(tree.w);
    float size = fract(tree.w);
    vec2 span = vKind < 0.5 ? vec2(7.5, 8.5) : vKind < 1.5 ? vec2(7.0, 12.0) : vKind < 2.5 ? vec2(6.0, 11.0) : vec2(3.5, 3.0);
    vec4 root = modelMatrix * vec4(tree.xyz, 1.0);
    float near = 1.0 - smoothstep(${TREES_END - 250}.0, ${TREES_END}.0, distance(root.xz, cameraPosition.xz));
    float turn = size * 6.283;
    vec3 p = position * vec3(span.x, span.y, span.x) * (0.75 + 0.5 * size) * near;
    vec3 world = root.xyz + vec3(p.x * cos(turn) - p.z * sin(turn), p.y, p.x * sin(turn) + p.z * cos(turn));
    vToCamera = world - cameraPosition;
    vUv = uv;
    gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
  }`,
  `${FRAGMENT_HEAD} uniform sampler2DArray uMap; in vec2 vUv; flat in float vKind;
  void main() {
    // Small mipmaps would turn every tree into a box, so stop at 8 × 8.
    vec2 dx = dFdx(vUv) * 64.0, dy = dFdy(vUv) * 64.0;
    vec4 color = textureLod(uMap, vec3(vUv, vKind), clamp(0.5 * log2(max(dot(dx, dx), dot(dy, dy))), 0.0, 3.0));
    if (color.a < 0.4) discard;
    outColor = vec4(fogged(color.rgb, length(vToCamera), 0.0, 0.0), 1.0);
  }`,
  { uMap: { value: sprites } }, { side: THREE.DoubleSide },
);

/** Moving things with plain vertex colours, lit per vertex by the same sun. `uTint` darkens or colours the whole thing. */
export const propMaterial = () => shader(
  `${VERTEX_HEAD} in vec3 color; uniform vec3 uTint; out vec3 vColor; ${LIGHT_GLSL}
  void main() { ${PLACE} vColor = color * uTint * sunLight(normalize(mat3(modelMatrix) * normal)); }`,
  `${FRAGMENT_HEAD} in vec3 vColor; void main() { outColor = vec4(fogged(vColor, length(vToCamera), 0.0, 0.0), 1.0); }`,
  { uTint: { value: new THREE.Vector3(1, 1, 1) } },
);

const FLAT_VERTEX = 'out vec2 vUv; void main() { vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';

/** Spinning rotor: a see-through disc, darker towards the edge. */
export const discMaterial = () => shader(
  FLAT_VERTEX,
  `in vec2 vUv; uniform float uStrength; out vec4 outColor;
  void main() { float r = length(vUv); if (r > 1.0 || r < 0.08) discard; outColor = vec4(0.12, 0.13, 0.15, uStrength * (r > 0.9 ? 0.45 : 0.2)); }`,
  { uStrength: { value: 1 } }, { transparent: true, depthWrite: false, side: THREE.DoubleSide },
);

/** Round soft-stepped shadow under the helicopter. */
export const blobMaterial = () => shader(
  FLAT_VERTEX,
  `in vec2 vUv; uniform float uStrength; out vec4 outColor;
  void main() { float r = length(vUv); if (r > 1.0) discard; outColor = vec4(0.05, 0.06, 0.1, uStrength * (r < 0.7 ? 1.0 : 0.5)); }`,
  { uStrength: { value: 0.5 } }, { transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 },
);

/** Camera-facing smoke, dust and spray. Fades by dropping pixels, so nothing needs sorting. */
export const puffMaterial = () => shader(
  `${VERTEX_HEAD} in vec4 place; in vec4 paint; out vec2 vSpot; flat out vec4 vPaint;
  void main() {
    vec4 eye = viewMatrix * vec4(place.xyz, 1.0);
    eye.xy += position.xy * place.w;
    vToCamera = place.xyz - cameraPosition;
    vSpot = position.xy; vPaint = paint;
    gl_Position = projectionMatrix * eye;
  }`,
  `${FRAGMENT_HEAD} in vec2 vSpot; flat in vec4 vPaint;
  const int BAYER[16] = int[16](0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5);
  void main() {
    float r = length(vSpot);
    ivec2 p = ivec2(gl_FragCoord.xy) & 3;
    if (r > 1.0 || vPaint.a * (1.25 - r * 0.6) < (float(BAYER[p.y * 4 + p.x]) + 0.5) / 16.0) discard;
    outColor = vec4(fogged(vPaint.rgb * (0.9 + 0.15 * vSpot.y), length(vToCamera), 0.0, 0.0), 1.0);
  }`,
  {},
);

/** Artificial horizon for the cockpit. uTilt = nose-up pitch and roll in radians. */
export const horizonMaterial = () => shader(
  FLAT_VERTEX,
  `in vec2 vUv; uniform vec2 uTilt; out vec4 outColor;
  void main() {
    float r = length(vUv);
    if (r > 1.0) discard;
    float c = cos(uTilt.y), s = sin(uTilt.y);
    // The picture rolls against the helicopter, like the horizon outside.
    float up = vUv.y * c - vUv.x * s + uTilt.x * 1.6;
    vec3 color = up > 0.0 ? vec3(0.36, 0.62, 0.84) : vec3(0.52, 0.38, 0.22);
    if (abs(up) < 0.05) color = vec3(0.97);
    if (abs(vUv.y) < 0.07 && abs(vUv.x) > 0.25 && abs(vUv.x) < 0.75) color = vec3(1.0, 0.82, 0.25);
    outColor = vec4(r > 0.86 ? vec3(0.09, 0.1, 0.12) : color, 1.0);
  }`,
  { uTilt: { value: new THREE.Vector2() } },
);
