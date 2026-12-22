import { createText, type DrawText } from './font.ts';

export interface Box { x: number; y: number; w: number; h: number }

/**
 * A window in the panel with finer pixels than the rest, so things in it can glide instead of hopping
 * a whole panel pixel at a time. Coordinates inside stay the panel's own.
 */
export const createScope = (root: HTMLElement) => {
  const canvas = document.createElement('canvas');
  Object.assign(canvas.style, { position: 'absolute', display: 'none', imageRendering: 'pixelated' });
  root.append(canvas);
  const ctx = canvas.getContext('2d')!;
  const text = createText(ctx);
  let at = '';
  return {
    /** `scale` is screen pixels per panel pixel. */
    draw(box: Box, scale: number, paint: (ctx: CanvasRenderingContext2D, text: DrawText) => void): void {
      const key = `${box.x},${box.y},${box.w},${box.h},${scale}`;
      if (key !== at) {
        at = key;
        canvas.width = box.w * scale;
        canvas.height = box.h * scale;
        Object.assign(canvas.style, { display: 'block', left: `${box.x * scale}px`, top: `${box.y * scale}px`, width: `${box.w * scale}px`, height: `${box.h * scale}px` });
      }
      ctx.setTransform(scale, 0, 0, scale, -box.x * scale, -box.y * scale);
      ctx.imageSmoothingEnabled = false;
      paint(ctx, text);
    },
    hide(): void { if (at) { at = ''; canvas.style.display = 'none'; } },
  };
};
