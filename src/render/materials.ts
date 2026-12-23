import * as THREE from 'three';
import { FOG, FOG_END, FOG_START, LIGHT_GLSL, TREES_END, WARM_EAST, WARM_WEST, ZENITH, type Rgb } from './look.ts';

const vec = ([r, g, b]: Rgb) => `vec3(${(r / 255).toFixed(4)}, ${(g / 255).toFixed(4)}, ${(b / 255).toFixed(4)})`;
/** The air, shared by every material: how much Chinook there is, 0…1, and where the fog starts and ends in metres. */
export const AIR: THREE.IUniform<THREE.Vector3> = { value: new THREE.Vector3(0, FOG_START, FOG_END) };
export const FOG_GLSL = `
  uniform vec3 uAir;
  /** The foot of the sky in this direction. West is −x. */
  vec3 rim(vec3 ray) {
    float west = -ray.x / max(0.0001, length(ray.xz));
    return mix(${vec(FOG)}, mix(${vec(WARM_EAST)}, ${vec(WARM_WEST)}, smoothstep(-0.2, 0.95, west)), uAir.x);
  }
  /** Clear sky in this direction. Far things fade into it, so nothing stands out against the sky behind. */
  vec3 haze(vec3 ray) {
    vec3 foot = rim(ray);
    vec3 sky = mix(foot, ${vec(ZENITH)}, pow(clamp(ray.y * 1.35, 0.0, 1.0), 0.65));
    // Peach into blue would pass through grey, so in a Chinook a pale, clear blue lies between.
    sky = mix(sky, mix(mix(foot, vec3(0.79, 0.88, 0.92), smoothstep(0.0, 0.11, ray.y)), ${vec(ZENITH)}, pow(clamp(ray.y * 1.35, 0.0, 1.0), 0.9)), uAir.x);
    return mix(foot, sky, smoothstep(-0.002, 0.006, ray.y / max(0.0001, length(ray.xz))));
  }
  /** Things are lit a little warmer in a Chinook. */
  vec3 fogged(vec3 color, vec3 toCamera) {
    float dist = length(toCamera);
    vec3 lit = color * mix(vec3(1.0), vec3(1.09, 1.01, 0.86), uAir.x);
    return mix(lit, haze(toCamera / dist), smoothstep(uAir.y, uAir.z, dist));
  }`;
/** World position to camera, for fog that does not swim when the camera turns. */
const VERTEX_HEAD = 'out vec3 vToCamera;';
const PLACE = `vec4 world = modelMatrix * vec4(position, 1.0);
    vToCamera = world.xyz - cameraPosition;
    gl_Position = projectionMatrix * viewMatrix * world;`;
const FRAGMENT_HEAD = `in vec3 vToCamera; out vec4 outColor; ${FOG_GLSL}`;

const shader = (vertexShader: string, fragmentShader: string, uniforms: Record<string, THREE.IUniform>, extra: THREE.ShaderMaterialParameters = {}) =>
  new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader, fragmentShader, uniforms: { ...uniforms, uAir: AIR }, ...extra });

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
    vec3 river = mix(color * (1.0 + 0.16 * ripple * (1.0 - smoothstep(300.0, 900.0, d))), rim(vToCamera), 0.5 * glance * glance * glance);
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

/** Cars in a pursuit must be found from the air, so they are seen from further off. */
export const CHASERS_FADE = [620, 820] as const;
/** Flashes of the police lights a second. Slow enough to be easy on the eyes. */
const FLASH = 1.6;

/**
 * Instanced cars. place = x, y, z, heading; pose = slope ahead, slope to the right, size; paint = body colour. A negative red in a vertex colour
 * means "paint, this bright". With `time` these are the cars of a pursuit: below −1 it means `trim`, and a green of 2 or 3 is a red or blue flashing lamp.
 */
export const carMaterial = (time?: THREE.IUniform<number>) => shader(
  `${VERTEX_HEAD} in vec3 color; in vec4 place; in vec3 pose; in vec3 paint; ${time ? 'in vec3 trim; uniform float uTime;' : ''} out vec3 vColor; out float vSolid; ${LIGHT_GLSL}
  void main() {
    float c = cos(place.w), s = sin(place.w);
    // A little larger from afar, as old games did.
    float d = distance(place.xyz, cameraPosition);
    vec3 p = position * pose.z * ${time ? 'mix(1.1, 2.1, smoothstep(40.0, 260.0, d))' : 'mix(1.0, 1.3, smoothstep(60.0, 240.0, d))'};
    // Leaning by shearing keeps all four wheels on the road.
    p.y += pose.y * p.x - pose.x * p.z;
    vec3 n = normalize(vec3(normal.x - pose.y * normal.y, normal.y, normal.z + pose.x * normal.y));
    vec3 world = place.xyz + vec3(p.x * c - p.z * s, p.y, p.x * s + p.z * c);
    vColor = (${time ? 'color.r < -1.0 ? trim * (-1.0 - color.r) : ' : ''}color.r < 0.0 ? paint * -color.r : color) * sunLight(vec3(n.x * c - n.z * s, n.y, n.x * s + n.z * c));
    ${time ? `if (color.g > 1.5) { bool lit = (color.g > 2.5) == (fract(uTime * ${FLASH}) > 0.5); vColor = (color.g > 2.5 ? vec3(0.25, 0.45, 1.0) : vec3(1.0, 0.16, 0.12)) * (lit ? 1.0 : 0.3); }` : ''}
    vToCamera = world - cameraPosition;
    vSolid = 1.0 - smoothstep(${(time ? CHASERS_FADE : CARS_FADE)[0]}.0, ${(time ? CHASERS_FADE : CARS_FADE)[1]}.0, d);
    gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
  }`,
  `${FRAGMENT_HEAD} in vec3 vColor; in float vSolid; void main() { outColor = vec4(fogged(vColor, vToCamera), vSolid); }`,
  time ? { uTime: time } : {}, { transparent: true },
);

/** Glow of the police lights, large enough to be seen from far off. place = as for cars; side = −1 the red lamp, 1 the blue one. */
export const glowMaterial = (time: THREE.IUniform<number>) => shader(
  `in vec4 place; in float side; uniform float uTime; out vec2 vSpot; flat out vec4 vPaint;
  void main() {
    float d = distance(place.xyz, cameraPosition);
    bool lit = (side > 0.0) == (fract(uTime * ${FLASH}) > 0.5);
    float grown = mix(1.1, 2.1, smoothstep(40.0, 260.0, d));
    vec4 eye = viewMatrix * vec4(place.xyz + vec3(cos(place.w) * side * 0.45, 1.85, sin(place.w) * side * 0.5) * grown, 1.0);
    eye.xy += position.xy * max(1.3, d * 0.012);
    // In front of its own car, whichever way that is seen.
    eye.z += 1.5;
    vSpot = position.xy;
    vPaint = vec4(side > 0.0 ? vec3(0.30, 0.50, 1.0) : vec3(1.0, 0.20, 0.14), lit ? 0.85 * (1.0 - smoothstep(${CHASERS_FADE[0]}.0, ${CHASERS_FADE[1]}.0, d)) : 0.0);
    gl_Position = projectionMatrix * eye;
  }`,
  `in vec2 vSpot; flat in vec4 vPaint; out vec4 outColor;
  void main() {
    float r = length(vSpot);
    if (r > 1.0 || vPaint.a <= 0.0) discard;
    outColor = vec4(mix(vPaint.rgb, vec3(1.0), 0.6 * (1.0 - smoothstep(0.1, 0.45, r))), vPaint.a * (1.0 - r) * (1.0 - 0.4 * r));
  }`,
  { uTime: time }, { transparent: true, depthWrite: false },
);

/** Hoop round an area to search. out_ = 0 at the foot, 1 at the top. Fades towards the camera, so it never fills the picture. */
export const wallMaterial = (color: THREE.Vector3) => shader(
  `${VERTEX_HEAD} in float out_; out float vOut; void main() { ${PLACE} vOut = out_; }`,
  `${FRAGMENT_HEAD} in float vOut; uniform float uStrength; uniform vec3 uColor;
  void main() {
    float d = length(vToCamera), a = 0.8 * uStrength * smoothstep(60.0, 180.0, d) * (1.0 - smoothstep(1500.0, 2600.0, d));
    outColor = vec4(uColor * (0.8 + 0.25 * vOut), a);
  }`,
  { uStrength: { value: 1 }, uColor: { value: color } }, { transparent: true, depthWrite: false, side: THREE.DoubleSide },
);

/** Metres a raft, and whoever sits on it, moves up and down; and how fast, in radians a second. */
export const BOB = [0.09, 1.9] as const;
/** How much larger rafts and the people on them are drawn from afar. */
export const RAFT_GROW = 2.2;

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
    else if (state == 6) {
      // Legs out ahead, one arm up and waving, the other on the raft.
      swing = leg ? 1.45 : 0.0;
      spread = limb == 1 ? 0.45 : arm ? 2.55 + 0.45 * sin(t * 6.0) : leg ? 0.12 : 0.0;
      hop = -0.68 + ${BOB[0]} * sin(uTime * ${BOB[1]});
    }
    // Hand over hand up the ladder.
    else if (state == 7) swing = arm ? 2.6 + 0.35 * side * sin(t * 6.0) : leg ? 0.5 - 0.45 * side * sin(t * 6.0) : 0.0;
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
    bool help = lying || state == 3 || state >= 6;
    p *= hidden ? 0.0 : mood.z * mix(state >= 6 ? 1.0 : 1.2, state >= 6 ? ${RAFT_GROW.toFixed(1)} * 0.85 : help ? 2.7 : 1.9, smoothstep(25.0, 130.0, d));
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

export const SIGNAL = new THREE.Vector3(1, 0.45, 0.08), WET = new THREE.Vector3(0.16, 0.62, 1);
/** Soft pillar of light over a target. Never thinner than a few pixels, clear at the foot so it hides nobody. */
export const beamMaterial = (height: number, color: THREE.Vector3) => shader(
  `uniform float uFoot; out vec2 vSpot; out float vHigh;
  void main() {
    vec3 root = modelMatrix[3].xyz;
    vec2 to = root.xz - cameraPosition.xz;
    float d = max(1.0, length(to));
    float half_ = max(2.4, distance(root, cameraPosition) * 0.013);
    vSpot = position.xy; vHigh = position.y * ${height}.0 - uFoot;
    gl_Position = projectionMatrix * viewMatrix * vec4(root.x - to.y / d * position.x * half_, root.y + position.y * ${height}.0, root.z + to.x / d * position.x * half_, 1.0);
  }`,
  `in vec2 vSpot; in float vHigh; uniform float uStrength; uniform vec3 uColor; out vec4 outColor;
  void main() {
    float core = 1.0 - abs(vSpot.x);
    float a = uStrength * smoothstep(0.0, 0.7, core) * smoothstep(0.0, 14.0, vHigh) * (1.0 - vSpot.y * vSpot.y);
    outColor = vec4(mix(uColor, mix(uColor, vec3(1.0, 1.2, 0.75), 0.55), smoothstep(0.45, 1.0, core)), a);
  }`,
  { uStrength: { value: 0 }, uFoot: { value: 5 }, uColor: { value: color } }, { transparent: true, depthWrite: false, side: THREE.DoubleSide },
);

/** The landing circle: a firm orange (or, over water, blue) edge with a dark outline and a tint that clears towards the middle. out = metres from the centre. */
export const zoneMaterial = (color: THREE.Vector3) => shader(
  `${VERTEX_HEAD} in float out_; out float vOut; void main() { ${PLACE} vOut = out_; }`,
  `${FRAGMENT_HEAD} in float vOut; uniform float uRadius; uniform float uStrength; uniform vec3 uColor;
  void main() {
    float k = clamp(vOut / uRadius, 0.0, 1.0);
    vec4 c = vOut > uRadius ? vec4(0.16, 0.08, 0.05, 0.6) : vOut > uRadius - 1.3 ? vec4(uColor, 0.92) : vec4(uColor, 0.3 * k * k * k);
    outColor = vec4(c.rgb, c.a * uStrength * (1.0 - smoothstep(380.0, 620.0, length(vToCamera))));
  }`,
  { uRadius: { value: 1 }, uStrength: { value: 1 }, uColor: { value: color } },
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

/** Camera-facing smoke, dust and spray, see-through with a chunky edge. Unsorted: neighbours look alike. Falling drops are drawn long. */
export const puffMaterial = () => shader(
  `${VERTEX_HEAD} in vec4 place; in vec4 paint; in float drop; out vec2 vSpot; flat out vec4 vPaint;
  void main() {
    vec4 eye = viewMatrix * vec4(place.xyz, 1.0);
    eye.xy += position.xy * place.w;
    eye.xyz += mat3(viewMatrix) * vec3(0.0, position.y * place.w * drop, 0.0);
    vToCamera = place.xyz - cameraPosition;
    vSpot = position.xy; vPaint = paint;
    // Thin right in front of the camera, so nothing blocks the view.
    vPaint.a *= smoothstep(2.0, 14.0, length(vToCamera));
    gl_Position = projectionMatrix * eye;
  }`,
  `${FRAGMENT_HEAD} in vec2 vSpot; flat in vec4 vPaint;
  void main() {
    float r = length(vSpot);
    if (r > 1.0) discard;
    outColor = vec4(fogged(vPaint.rgb * (0.9 + 0.15 * vSpot.y), vToCamera), min(1.0, vPaint.a) * (r > 0.8 ? 0.45 : r > 0.55 ? 0.8 : 1.0));
  }`,
  {}, { transparent: true, depthWrite: false },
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

/**
 * Flames and smoke of several fires. seed = phase, two random numbers, rank; role = fire, 1 for a flame; spot = place on the roof.
 * uFire = x, y, z, radius; uLook = flames, smoke, share of steam. A weaker fire has fewer and lower flames and a thinner, shorter, paler column.
 */
export const fireMaterial = (most: number, time: THREE.IUniform<number>) => shader(
  `${VERTEX_HEAD} in vec4 seed; in vec2 role; in vec3 spot;
  uniform vec4 uFire[${most}]; uniform vec4 uLook[${most}]; uniform vec2 uWind; uniform float uTime;
  out vec2 vSpot; flat out vec4 vPaint; flat out vec2 vOwn;
  void main() {
    int f = int(role.x + 0.5);
    vec4 fire = uFire[f]; vec3 look = uLook[f].xyz;
    vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]), up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    vec3 world; float size;
    vSpot = position.xy;
    vOwn = vec2(role.y, seed.y);
    if (role.y > 0.5) {
      float show = smoothstep(seed.w - 0.12, seed.w + 0.02, look.x * 1.1) * step(0.004, look.x);
      float beat = 0.8 + 0.2 * sin(uTime * (7.0 + 5.0 * seed.y) + seed.z * 40.0) + 0.12 * sin(uTime * 17.0 + seed.y * 30.0);
      float high = (2.2 + fire.w * 0.42) * (0.6 + 0.8 * seed.z) * (0.45 + 0.55 * look.x) * beat * show;
      size = (0.8 + fire.w * 0.1) * (0.7 + 0.6 * seed.y) * show;
      // Upright, but tipped towards a camera overhead so it never becomes a line.
      vec3 rise = normalize(vec3(0.0, 1.0, 0.0) + up * 1.4 * smoothstep(0.6, 0.98, abs(viewMatrix[1][2])));
      vec3 lean = vec3(uWind.x, 0.0, uWind.y) * 0.05 * high * (position.y + 1.0) * 0.5;
      world = fire.xyz + spot + right * position.x * size + rise * (position.y + 0.92) * 0.5 * high + lean;
      vPaint = vec4(1.0, 1.0, 1.0, 1.0);
    } else {
      float life = 13.0 + 6.0 * seed.y, t = fract(uTime / life + seed.x);
      float show = smoothstep(seed.w - 0.15, seed.w + 0.05, 0.25 + 0.95 * look.y) * step(0.002, look.y);
      // Taller and wider from afar, as old games did, so it can be found from across the city.
      float away = smoothstep(300.0, 1500.0, distance(fire.xyz, cameraPosition));
      float tall = (55.0 + 135.0 * look.y) * (0.7 + 0.03 * fire.w) * (1.0 + 1.2 * away);
      float climb = pow(t, 1.15), a = seed.z * 6.283;
      vec2 curl = vec2(cos(a), sin(a)) * (fire.w * 0.4 + climb * tall * 0.07) + vec2(sin(uTime * 0.31 + seed.y * 9.0), cos(uTime * 0.27 + seed.z * 9.0)) * climb * 3.0;
      vec2 blown = uWind * life * t * t * 0.8;
      size = (fire.w * 0.42 + 1.4 + climb * tall * 0.11) * (0.75 + 0.5 * seed.y) * (0.6 + 0.4 * look.y) * (1.0 + 1.5 * away);
      vec3 centre = fire.xyz + vec3(curl.x + blown.x, 1.5 + climb * tall, curl.y + blown.y);
      world = centre + (right * position.x + up * position.y) * size;
      // Black from a big fire, grey from a small one, white once water is on it.
      vec3 tone = mix(vec3(0.38, 0.37, 0.37), vec3(0.12, 0.11, 0.12), look.y);
      tone = mix(tone, vec3(0.93, 0.93, 0.92), look.z) + 0.16 * climb + 0.05 * (seed.z - 0.5);
      tone = mix(tone, vec3(0.95, 0.42, 0.10), 0.75 * look.x * (1.0 - smoothstep(0.0, 0.07, t)) * (1.0 - look.z));
      vPaint = vec4(tone, show * smoothstep(0.0, 0.06, t) * (1.0 - smoothstep(0.45, 1.0, t)) * min(0.9, (0.5 + 0.38 * look.y) * (1.0 + 0.5 * away))
        // Thin right in front of the camera, so a pilot over the fire still sees it.
        * smoothstep(12.0, 60.0, distance(centre, cameraPosition)));
    }
    vToCamera = world - cameraPosition;
    gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
  }`,
  `${FRAGMENT_HEAD} in vec2 vSpot; flat in vec4 vPaint; flat in vec2 vOwn; uniform float uTime;
  void main() {
    if (vOwn.x > 0.5) {
      // A tongue in three flat colours that licks from side to side.
      float v = vSpot.y * 0.5 + 0.5, bend = sin(v * 5.0 - uTime * 9.0 + vOwn.y * 30.0) * 0.28 * v;
      float wide = sqrt(v + 0.05) * (1.0 - v) * 2.1;
      float in_ = 1.0 - abs(vSpot.x + bend) / max(0.001, wide);
      if (in_ < 0.0) discard;
      vec3 color = in_ - v * 0.45 > 0.42 ? vec3(1.0, 0.94, 0.55) : in_ - v * 0.3 > 0.12 ? vec3(1.0, 0.65, 0.14) : vec3(0.90, 0.27, 0.07);
      outColor = vec4(fogged(color, vToCamera), 0.95);
      return;
    }
    float r = length(vSpot), a = atan(vSpot.y, vSpot.x);
    // Lumpy round the edge, lit from above.
    r += 0.07 * sin(a * 3.0 + vOwn.y * 40.0) + 0.05 * sin(a * 7.0 + vOwn.y * 90.0);
    float solid = vPaint.a * (1.0 - smoothstep(0.55, 0.98, r));
    if (solid < 0.004) discard;
    outColor = vec4(fogged(vPaint.rgb * (0.95 + 0.17 * vSpot.y - 0.08 * vSpot.x), vToCamera), solid);
  }`,
  {
    uFire: { value: Array.from({ length: most }, () => new THREE.Vector4()) }, uLook: { value: Array.from({ length: most }, () => new THREE.Vector4()) },
    uWind: { value: new THREE.Vector2() }, uTime: time,
  }, { transparent: true, depthWrite: false },
);

/** Sound rings that widen on their way down from the megaphone. rank = 0…1, one per ring. uReach = metres down to the ground. */
export const shoutMaterial = (time: THREE.IUniform<number>) => shader(
  `in float rank; uniform float uTime; uniform float uReach; uniform float uStrength; out vec2 vSpot; flat out float vFade;
  void main() {
    float t = fract(uTime * 0.9 + rank);
    vSpot = position.xz;
    vFade = uStrength * (1.0 - t * 0.75) * smoothstep(0.0, 0.08, t);
    vec3 p = vec3(position.x, 0.0, position.z) * (0.8 + t * uReach * 0.32);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p.x, -1.2 - t * uReach, p.z, 1.0);
  }`,
  `in vec2 vSpot; flat in float vFade; out vec4 outColor;
  void main() {
    float r = length(vSpot);
    if (r > 1.0 || r < 0.80) discard;
    outColor = vec4(r > 0.95 || r < 0.84 ? vec3(0.20, 0.16, 0.05) : vec3(1.0, 0.92, 0.36), vFade);
  }`,
  { uTime: time, uReach: { value: 20 }, uStrength: { value: 0 } }, { transparent: true, depthWrite: false, side: THREE.DoubleSide },
);
