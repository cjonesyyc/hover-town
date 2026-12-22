import * as THREE from 'three';
import { ZENITH } from './look.ts';
import { FOG_GLSL } from './materials.ts';
import { createCloudNoise } from './textures.ts';

/** Full-screen sky: gradient, flat-bottomed prairie clouds, and the Rockies low in the west. */
export const createSky = () => {
  const noise = createCloudNoise();
  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false,
    uniforms: { uNoise: { value: noise } },
    vertexShader: `out vec3 vRay;
      void main() {
        vec4 eye = inverse(projectionMatrix) * vec4(position.xy, 1.0, 1.0);
        vRay = transpose(mat3(viewMatrix)) * (eye.xyz / eye.w);
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }`,
    fragmentShader: `in vec3 vRay; uniform sampler2D uNoise; out vec4 outColor; ${FOG_GLSL}
      float saw(float x) { return abs(fract(x) * 2.0 - 1.0); }
      void main() {
        vec3 ray = normalize(vRay);
        float up = ray.y / max(0.0001, length(ray.xz));
        vec3 color = mix(FOG, vec3(${ZENITH.map((v) => (v / 255).toFixed(3)).join(', ')}), pow(clamp(ray.y * 1.35, 0.0, 1.0), 0.65));
        if (ray.y > 0.0) {
          vec2 at = ray.xz / (ray.y + 0.45) * 0.26;
          float d = texture(uNoise, at).r;
          // The same noise a little further off, so the side away from the sun is grey.
          float shade = texture(uNoise, at + vec2(0.02, -0.024)).r;
          float cloud = smoothstep(0.55, 0.62, d) * smoothstep(0.05, 0.16, ray.y);
          color = mix(color, mix(vec3(0.97, 0.97, 0.95), vec3(0.74, 0.79, 0.85), smoothstep(0.54, 0.7, shade)), cloud * 0.9);
        }
        // Angle from due west, positive towards the north.
        float west = atan(-ray.z, -ray.x);
        float ridge = 0.4 + 0.3 * saw(west * 2.3) + 0.2 * saw(west * 6.1 + 0.3) + 0.14 * saw(west * 15.7) + 0.08 * saw(west * 41.0);
        ridge *= 0.034 * (1.0 - smoothstep(0.5, 1.25, abs(west)));
        if (up < ridge && up > -0.01) color = mix(vec3(0.60, 0.70, 0.80), vec3(0.86, 0.9, 0.93), smoothstep(0.62, 0.7, up / 0.034) * step(0.5, saw(west * 23.0 + up * 30.0)));
        outColor = vec4(mix(FOG, color, smoothstep(-0.002, 0.006, up)), 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  return { mesh, dispose: () => { noise.dispose(); material.dispose(); mesh.geometry.dispose(); } };
};
