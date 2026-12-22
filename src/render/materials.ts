import * as THREE from 'three';
import { FOG, FOG_END, FOG_START, LIGHT_GLSL, TREES_END, ZENITH, type Rgb } from './look.ts';

const vec = ([r, g, b]: Rgb) => `vec3(${(r / 255).toFixed(4)}, ${(g / 255).toFixed(4)}, ${(b / 255).toFixed(4)})`;
export const FOG_GLSL = `
  const vec3 FOG = ${vec(FOG)};
  /** Clear sky in this direction. Far things fade into it, so nothing stands out against the sky behind. */
  vec3 haze(vec3 ray) {
    vec3 sky = mix(FOG, ${vec(ZENITH)}, pow(clamp(ray.y * 1.35, 0.0, 1.0), 0.65));
    return mix(FOG, sky, smoothstep(-0.002, 0.006, ray.y / max(0.0001, length(ray.xz))));
  }
  vec3 fogged(vec3 color, vec3 toCamera) {
    float dist = length(toCamera);
    return mix(color, haze(toCamera / dist), smoothstep(${FOG_START}.0, ${FOG_END}.0, dist));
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
  `${VERTEX_HEAD} in vec4 tint; out vec2 vUv; out vec3 vTint; flat out float vLayer;
  void main() {
    ${PLACE}
    vLayer = floor(tint.a * 255.0 + 0.5);
    vUv = uv; vTint = tint.rgb;
  }`,
  `${FRAGMENT_HEAD} uniform sampler2DArray uMap; in vec2 vUv; in vec3 vTint; flat in float vLayer;
  void main() { outColor = vec4(fogged(texture(uMap, vec3(vUv, vLayer)).rgb * vTint, vToCamera), 1.0); }`,
  { uMap: { value: facades } },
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
    outColor = vec4(fogged(mix(color * vShade, river, water), vToCamera), 1.0);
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
    outColor = vec4(fogged(color.rgb, vToCamera), 1.0);
  }`,
  { uMap: { value: sprites } }, { side: THREE.DoubleSide },
);

/** Moving things with plain vertex colours, lit per vertex by the same sun. `uClear` makes everything 1 m or less below the origin see-through: 0.5 half, 1 fully. `uTint` darkens or colours the whole thing. */
export const propMaterial = () => shader(
  `${VERTEX_HEAD} in vec3 color; uniform vec3 uTint; out vec3 vColor; out float vHigh; ${LIGHT_GLSL}
  void main() { ${PLACE} vHigh = position.y; vColor = color * uTint * sunLight(normalize(mat3(modelMatrix) * normal)); }`,
  `${FRAGMENT_HEAD} in vec3 vColor; in float vHigh; uniform float uClear; void main() {
    // Leaves out every other point, or all: averaged in the picture, that looks like tinted glass.
    if (uClear > 0.0 && vHigh > -1.0 && (uClear > 0.9 || ((int(gl_FragCoord.x) + int(gl_FragCoord.y)) & 1) == 0)) discard;
    outColor = vec4(fogged(vColor, vToCamera), 1.0);
  }`,
  { uTint: { value: new THREE.Vector3(1, 1, 1) }, uClear: { value: 0 } },
);

/** Distances in metres over which small things fade out, before they are only a pixel or two and sparkle. */
export const CARS_FADE = [360, 540] as const;
export const PEOPLE_FADE = [190, 270] as const;
/** People who need help stay in view longer. */
export const HELP_FADE = [330, 460] as const;

/** Instanced cars. place = x, y, z, heading; pose = slope ahead, slope to the right, size; paint = body colour. A negative vertex colour means "paint, this bright". */
export const carMaterial = () => shader(
  `${VERTEX_HEAD} in vec3 color; in vec4 place; in vec3 pose; in vec3 paint; out vec3 vColor; out float vSolid; ${LIGHT_GLSL}
  void main() {
    float c = cos(place.w), s = sin(place.w);
    // A little larger from afar, as old games did.
    float d = distance(place.xyz, cameraPosition);
    vec3 p = position * pose.z * mix(1.0, 1.3, smoothstep(60.0, 240.0, d));
    // Leaning by shearing keeps all four wheels on the road.
    p.y += pose.y * p.x - pose.x * p.z;
    vec3 n = normalize(vec3(normal.x - pose.y * normal.y, normal.y, normal.z + pose.x * normal.y));
    vec3 world = place.xyz + vec3(p.x * c - p.z * s, p.y, p.x * s + p.z * c);
    vColor = (color.r < 0.0 ? paint * -color.r : color) * sunLight(vec3(n.x * c - n.z * s, n.y, n.x * s + n.z * c));
    vToCamera = world - cameraPosition;
    vSolid = 1.0 - smoothstep(${CARS_FADE[0]}.0, ${CARS_FADE[1]}.0, d);
    gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
  }`,
  `${FRAGMENT_HEAD} in vec3 vColor; in float vSolid; void main() { outColor = vec4(fogged(vColor, vToCamera), vSolid); }`,
  {}, { transparent: true },
);

/**
 * Instanced people, moved entirely here. place = x, y at the feet, z, heading; mood = state from `Person`, own phase 0…1, size.
 * part = limb (0 body, 1 and 2 arms, 3 and 4 legs, 5 blanket, 6 flag), pivot height, pivot x. dress = shirt; legwear = trousers.
 * Vertex colour red < 0 picks: −1 shirt, −2 trousers, −3 skin, −4 hair.
 */
export const personMaterial = (time: THREE.IUniform<number>) => shader(
  `${VERTEX_HEAD} in vec3 color; in vec3 part; in vec4 place; in vec3 mood; in vec3 shirt; in vec3 trousers;
  uniform float uTime; out vec3 vColor; out float vSolid; ${LIGHT_GLSL}
  const vec3 SKIN[4] = vec3[4](vec3(0.94, 0.75, 0.60), vec3(0.78, 0.56, 0.40), vec3(0.55, 0.37, 0.26), vec3(0.87, 0.66, 0.49));
  const vec3 HAIR[4] = vec3[4](vec3(0.20, 0.14, 0.10), vec3(0.72, 0.55, 0.28), vec3(0.10, 0.09, 0.10), vec3(0.46, 0.25, 0.14));
  void main() {
    int state = int(mood.x + 0.5), limb = int(part.x + 0.5), who = int(mood.y * 3.99);
    float t = uTime + mood.y * 7.0, side = limb == 1 || limb == 3 ? -1.0 : 1.0;
    // Swing is forwards about the joint, spread is outwards from the side.
    float swing = 0.0, spread = 0.0, hop = 0.0, lean = 0.0;
    bool arm = limb == 1 || limb == 2 || limb == 6, leg = limb == 3 || limb == 4, lying = state == 4;
    if (state == 0) { spread = arm ? 0.12 : 0.0; swing = arm ? 0.08 * sin(t * 1.3) * side : 0.0; }
    else if (state == 1) swing = (arm ? -0.55 : leg ? 0.55 : 0.0) * side * sin(t * 7.0);
    else if (state == 2) { swing = (arm ? -1.25 : leg ? 0.95 : 0.0) * side * sin(t * 12.0); lean = 0.22; hop = 0.12 * abs(sin(t * 12.0)); }
    else if (state == 3) { hop = 0.42 * abs(sin(t * 5.0)); spread = arm ? 2.35 + 0.55 * sin(t * 9.0) : leg ? 0.22 : 0.0; }
    else if (state == 4) { spread = arm ? 0.5 : leg ? 0.12 : 0.0; swing = limb == 1 ? 1.2 + 0.35 * sin(t * 2.2) : 0.0; }
    else { spread = arm ? 2.75 : leg ? 0.1 : 0.0; swing = 0.0; hop = 0.16 * abs(sin(t * 7.0)); }
    vec3 p = position, n = normal;
    vec3 joint = vec3(part.z, part.y, 0.0);
    float a = swing, b = spread * side;
    mat3 turn = mat3(cos(b), sin(b), 0.0, -sin(b), cos(b), 0.0, 0.0, 0.0, 1.0) * mat3(1.0, 0.0, 0.0, 0.0, cos(a), sin(a), 0.0, -sin(a), cos(a));
    if (arm || leg) { p = joint + turn * (p - joint); n = turn * n; }
    p.z -= lean * p.y;
    p.y += hop;
    // On their back, on a bright blanket.
    if (lying && limb != 5) { p = vec3(p.x, 0.32 - p.z, p.y - 0.9); n = vec3(n.x, -n.z, n.y); }
    bool hidden = (limb == 5 && !lying) || (limb == 6 && state != 3);
    // Drawn larger from afar, as old games did, so they can be read from 100 m up.
    float d = distance(place.xyz, cameraPosition);
    bool help = lying || state == 3;
    p *= hidden ? 0.0 : mood.z * mix(1.2, help ? 2.7 : 1.9, smoothstep(25.0, 130.0, d));
    float c = cos(place.w), s = sin(place.w);
    vec3 world = place.xyz + vec3(p.x * c - p.z * s, p.y, p.x * s + p.z * c);
    vec3 tone = color.r > -0.5 ? color : color.r > -1.5 ? shirt : color.r > -2.5 ? trousers : color.r > -3.5 ? SKIN[who] : HAIR[who];
    vColor = tone * sunLight(vec3(n.x * c - n.z * s, n.y, n.x * s + n.z * c));
    vToCamera = world - cameraPosition;
    vSolid = 1.0 - (help ? smoothstep(${HELP_FADE[0]}.0, ${HELP_FADE[1]}.0, d) : smoothstep(${PEOPLE_FADE[0]}.0, ${PEOPLE_FADE[1]}.0, d));
    gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
  }`,
  `${FRAGMENT_HEAD} in vec3 vColor; in float vSolid; void main() { outColor = vec4(fogged(vColor, vToCamera), vSolid); }`,
  { uTime: time }, { transparent: true },
);

const SIGNAL = 'vec3(1.0, 0.45, 0.08)';
/** Soft pillar of light over a target. Never thinner than a few pixels, clear at the foot so it hides nobody. */
export const beamMaterial = (height: number) => shader(
  `uniform float uFoot; out vec2 vSpot; out float vHigh;
  void main() {
    vec3 root = modelMatrix[3].xyz;
    vec2 to = root.xz - cameraPosition.xz;
    float d = max(1.0, length(to));
    float half_ = max(2.4, distance(root, cameraPosition) * 0.013);
    vSpot = position.xy; vHigh = position.y * ${height}.0 - uFoot;
    gl_Position = projectionMatrix * viewMatrix * vec4(root.x - to.y / d * position.x * half_, root.y + position.y * ${height}.0, root.z + to.x / d * position.x * half_, 1.0);
  }`,
  `in vec2 vSpot; in float vHigh; uniform float uStrength; out vec4 outColor;
  void main() {
    float core = 1.0 - abs(vSpot.x);
    float a = uStrength * smoothstep(0.0, 0.7, core) * smoothstep(0.0, 14.0, vHigh) * (1.0 - vSpot.y * vSpot.y);
    outColor = vec4(mix(${SIGNAL}, vec3(1.0, 0.86, 0.45), smoothstep(0.45, 1.0, core)), a);
  }`,
  { uStrength: { value: 0 }, uFoot: { value: 5 } }, { transparent: true, depthWrite: false, side: THREE.DoubleSide },
);

/** The landing circle: a firm orange edge with a dark outline and a tint that clears towards the middle. out = metres from the centre. */
export const zoneMaterial = () => shader(
  `${VERTEX_HEAD} in float out_; out float vOut; void main() { ${PLACE} vOut = out_; }`,
  `${FRAGMENT_HEAD} in float vOut; uniform float uRadius; uniform float uStrength;
  void main() {
    float k = clamp(vOut / uRadius, 0.0, 1.0);
    vec4 c = vOut > uRadius ? vec4(0.16, 0.08, 0.05, 0.6) : vOut > uRadius - 1.3 ? vec4(${SIGNAL}, 0.92) : vec4(${SIGNAL}, 0.3 * k * k * k);
    outColor = vec4(c.rgb, c.a * uStrength * (1.0 - smoothstep(380.0, 620.0, length(vToCamera))));
  }`,
  { uRadius: { value: 1 }, uStrength: { value: 1 } },
  { transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 },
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
    outColor = vec4(fogged(vPaint.rgb * (0.9 + 0.15 * vSpot.y), vToCamera), 1.0);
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
