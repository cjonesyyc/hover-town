import * as THREE from 'three';
import { PIXEL_HEIGHT } from './look.ts';

/** Whole-number pixel scale closest to the wanted picture height. */
export const pixelScale = (height: number, wanted = PIXEL_HEIGHT): number => Math.max(1, Math.round(height / wanted));

/** Draws the scene small, then enlarges it with hard pixels, 15-bit colour and ordered dithering. */
export const createRetroPass = (renderer: THREE.WebGLRenderer) => {
  const target = new THREE.WebGLRenderTarget(1, 1, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false });
  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false,
    uniforms: { uPicture: { value: target.texture }, uScale: { value: 1 } },
    vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `uniform sampler2D uPicture; uniform int uScale; out vec4 outColor;
      const int BAYER[16] = int[16](0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5);
      void main() {
        ivec2 p = ivec2(gl_FragCoord.xy) / uScale;
        vec3 color = texelFetch(uPicture, p, 0).rgb;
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
      target.setSize(w, h);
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
