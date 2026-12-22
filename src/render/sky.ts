import * as THREE from 'three';
import { FOG_GLSL } from './materials.ts';
import { createCloudNoise } from './textures.ts';

/** Full-screen sky: a gradient and flat-bottomed prairie clouds. */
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
      void main() {
        vec3 ray = normalize(vRay);
        vec3 color = haze(ray);
        if (ray.y > 0.0) {
          vec2 at = ray.xz / (ray.y + 0.45) * 0.26;
          float d = texture(uNoise, at).r;
          // The same noise a little further off, so the side away from the sun is grey.
          float shade = texture(uNoise, at + vec2(0.02, -0.024)).r;
          float cloud = smoothstep(0.55, 0.62, d) * smoothstep(0.05, 0.16, ray.y);
          color = mix(color, mix(vec3(0.97, 0.97, 0.95), vec3(0.74, 0.79, 0.85), smoothstep(0.54, 0.7, shade)), cloud * 0.9);
        }
        outColor = vec4(color, 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  return { mesh, dispose: () => { noise.dispose(); material.dispose(); mesh.geometry.dispose(); } };
};
