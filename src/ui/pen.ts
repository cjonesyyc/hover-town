import { createText, textWidth } from './font.ts';

export const FACE = '#b9b3a0', LIGHT = '#ece6d2', DARK = '#6d6756', EDGE = '#2c2a24', LCD = '#15231c', GREEN = '#a2ecaa', DIM = '#3c5a46', AMBER = '#ffc84a', INK = '#26241e', WHITE = '#ffffff', PALE = '#dfe6d4', SOFT = '#c3d0bf';

/** Rows of the reputation star, seven bits each. */
export const STAR = [8, 8, 28, 127, 62, 28, 54];

/** The few strokes the whole interface is made of. */
export const createPen = (ctx: CanvasRenderingContext2D) => {
  const text = createText(ctx);
  const rect = (x: number, y: number, w: number, h: number, color: string): void => { ctx.fillStyle = color; ctx.fillRect(x, y, w, h); };
  return {
    text, rect,
    /** Dark and see-through, for everything that stays on screen while flying. */
    glass: (x: number, y: number, w: number, h: number, tint = 'rgba(14,22,20,0.6)'): void => rect(x, y, w, h, tint),
    bevel: (x: number, y: number, w: number, h: number, raised: boolean, face: string): void => {
      rect(x, y, w, h, raised ? LIGHT : DARK);
      rect(x + 1, y + 1, w - 1, h - 1, raised ? DARK : LIGHT);
      rect(x + 1, y + 1, w - 2, h - 2, face);
    },
    centred: (s: string, cx: number, y: number, color: string, size = 1): void => text(s, Math.round(cx - textWidth(s, size) / 2), y, color, size),
  };
};
export type Pen = ReturnType<typeof createPen>;
