import * as THREE from 'three';
import { PIXEL_HEIGHT } from './look.ts';

/** Whole-number pixel scale closest to the wanted picture height. */
export const pixelScale = (height: number, wanted = PIXEL_HEIGHT): number => Math.max(1, Math.round(height / wanted));

/**
 * The scene is drawn this many times wider and taller than the picture, with SAMPLES edge samples each, then averaged.
 * One sample per picture pixel makes distant roofs and windows flash as they move.
 */
const FINER = 2;
const SAMPLES = 4;

/** Draws the scene small, then enlarges it with hard pixels, 15-bit colour and ordered dithering. */
export const createRetroPass = (renderer: THREE.WebGLRenderer) => {
  const target = new THREE.WebGLRenderTarget(1, 1, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false, samples: SAMPLES });
  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false,
    uniforms: { uPicture: { value: target.texture }, uScale: { value: 1 } },
    vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `uniform sampler2D uPicture; uniform int uScale; out vec4 outColor;
      const int BAYER[16] = int[16](0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5);
      void main() {
        ivec2 p = ivec2(gl_FragCoord.xy) / uScale;
        vec3 color = vec3(0.0);
        for (int y = 0; y < ${FINER}; y++) for (int x = 0; x < ${FINER}; x++) color += texelFetch(uPicture, p * ${FINER} + ivec2(x, y), 0).rgb;
        color /= ${(FINER * FINER).toFixed(1)};
        float threshold = (float(BAYER[(p.y & 3) * 4 + (p.x & 3)]) + 0.5) / 16.0;
        outColor = vec4(floor(color * 31.0 + threshold) / 31.0, 1.0);
      }`,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  const camera = new THREE.Camera();
  return {
    /** Returns the picture's size in its own pixels. */
    resize: (width: number, height: number): { w: number; h: number; scale: number } => {
      const scale = pixelScale(height);
      const w = Math.max(1, Math.ceil(width / scale)), h = Math.max(1, Math.ceil(height / scale));
      renderer.setPixelRatio(1);
      renderer.setSize(width, height, false);
      target.setSize(w * FINER, h * FINER);
      material.uniforms.uScale!.value = scale;
      return { w, h, scale };
    },
    /** `front` is drawn over the finished scene, whatever its distance. */
    render: (scene: THREE.Scene, view: THREE.Camera, front?: THREE.Scene, frontView: THREE.Camera = view) => {
      renderer.setRenderTarget(target);
      renderer.render(scene, view);
      if (front) {
        renderer.autoClear = false;
        renderer.clearDepth();
        renderer.render(front, frontView);
        renderer.autoClear = true;
      }
      renderer.setRenderTarget(null);
      renderer.render(quad, camera);
    },
    dispose: () => { target.dispose(); material.dispose(); quad.geometry.dispose(); },
  };
};
