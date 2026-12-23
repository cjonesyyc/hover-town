import * as THREE from 'three';
import { AIR, FOG_GLSL } from './materials.ts';
import { createCloudNoise } from './textures.ts';

/** Full-screen sky: a gradient and flat-bottomed prairie clouds. In a Chinook, a sheet of cloud whose western edge is an arch over a clear, warm band. */
export const createSky = () => {
  const noise = createCloudNoise();
  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false,
    uniforms: { uNoise: { value: noise }, uAir: AIR },
    vertexShader: `out vec3 vRay;
      void main() {
        vec4 eye = inverse(projectionMatrix) * vec4(position.xy, 1.0, 1.0);
        vRay = transpose(mat3(viewMatrix)) * (eye.xyz / eye.w);
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }`,
    fragmentShader: `in vec3 vRay; uniform sampler2D uNoise; out vec4 outColor; ${FOG_GLSL}
      void main() {
        vec3 ray = normalize(vRay);
        vec3 color = haze(ray);
        if (ray.y > 0.0) {
          vec2 at = ray.xz / (ray.y + 0.45) * 0.26;
          float d = texture(uNoise, at).r;
          // The same noise a little further off, so the side away from the sun is grey.
          float shade = texture(uNoise, at + vec2(0.02, -0.024)).r;
          float cloud = smoothstep(0.55, 0.62, d) * smoothstep(0.05, 0.16, ray.y);
          vec2 level = ray.xz / length(ray.xz);
          // The usual clouds give way to the sheet.
          float sheet = smoothstep(0.0, 0.7, uAir.x);
          color = mix(color, mix(vec3(0.97, 0.97, 0.95), vec3(0.74, 0.79, 0.85), smoothstep(0.54, 0.7, shade)), cloud * 0.9 * (1.0 - sheet));
          // Height of the arch in this direction: highest due west, down to the horizon towards north and south. It rises as the wind comes.
          float arch = mix(0.09, 0.205, uAir.x) * pow(max(0.0, -level.x), 3.5);
          // Long rolls of cloud along the arch.
          float roll = texture(uNoise, vec2(level.y * 0.35, (ray.y - arch) * 1.1 + 0.3)).r - 0.5;
          float into = ray.y - arch + roll * 0.05;
          // The sheet thins out overhead and to the east.
          float reach = 1.0 - smoothstep(-0.25, 0.75, ray.x + 0.35 * ray.y);
          float solid = smoothstep(0.0, 0.035, into) * smoothstep(0.02, 0.09, ray.y) * reach * sheet;
          // Lit from below along the edge, grey further in.
          vec3 under = mix(vec3(1.0, 0.90, 0.72), vec3(0.66, 0.68, 0.74), smoothstep(0.0, 0.16, into));
          under = mix(under, vec3(0.83, 0.85, 0.88), smoothstep(0.15, 0.6, into)) * (1.0 + 0.28 * roll);
          color = mix(color, under, solid * 0.94);
        }
        outColor = vec4(color, 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  return { mesh, dispose: () => { noise.dispose(); material.dispose(); mesh.geometry.dispose(); } };
};
