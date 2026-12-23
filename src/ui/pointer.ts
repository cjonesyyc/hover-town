import { textWidth } from './font.ts';
import { AMBER, createPen, EDGE } from './pen.ts';

/** Where the target is, as the camera sees it. Reused every frame. */
export interface Bearing {
  /** Is there a target at all? */
  on: boolean;
  /** Place in the picture, −1…1 to the right and up. Only meaningful in front of the camera. */
  x: number;
  y: number;
  ahead: boolean;
  /** Direction from the camera, in its own right and up, any length. */
  right: number;
  up: number;
  /** How far behind the camera, in the same length; 0 in front. */
  back: number;
  /** Metres from the helicopter, seen from above. */
  distance: number;
  /** Metres the helicopter is above it. */
  drop: number;
  /** Top of the cockpit's instruments below the middle of the view, as a share of half the picture; 0 outside. The arrow stays above it. */
  dash: number;
  /** It drives about, so it is pointed out all the time, even from close by. */
  moving?: boolean;
}
export interface Area { left: number; top: number; right: number; bottom: number }
export interface Place { x: number; y: number; /** 0…15 sixteenths of a turn, clockwise from up. */ turn: number; seen: boolean }

/** Behind the camera rather than beside, above or below it. Looking straight down, what lies ahead is up in the picture, not behind. */
export const isBehind = (b: Bearing): boolean => b.back > Math.hypot(b.right, b.up);

/** Half the size of the pointer with a short label, and of its picture, which has room for the longest. Interface pixels. */
export const HALF_W = 42, HALF_H = 17;
const PICTURE = 60;
const TURNS = 16;
/** Nearer than this a marker in the picture says enough, and nearer than the second one the radar shows the way. */
const CLOSE = 90, HERE = 25;

/**
 * Pointer position in an area of a W × H screen whose view centre is `cx`, `cy`. On screen it sits above the target;
 * off screen it slides along the edge towards the target, and along the bottom for one behind.
 */
export const placePointer = (b: Bearing, W: number, H: number, cx: number, cy: number, area: Area, out: Place, half = HALF_W): Place => {
  const x = (b.x + 1) * 0.5 * W, y = (1 - b.y) * 0.5 * H;
  out.seen = b.ahead && x > area.left && x < area.right && y > area.top && y < area.bottom;
  const l = area.left + half, r = area.right - half, t = area.top + HALF_H, d = (b.dash > 0 ? Math.min(area.bottom, cy + (b.dash * H) / 2 - 2) : area.bottom) - HALF_H;
  if (out.seen) {
    out.x = Math.min(r, Math.max(l, x));
    out.y = Math.max(t, y - 34);
    out.turn = TURNS / 2;
    return out;
  }
  let dx = b.ahead ? x - cx : b.right, dy = b.ahead ? y - cy : b.back - b.up;
  if (Math.abs(dx) + Math.abs(dy) < 1e-6) dy = 1;
  // Walk from the view's centre until the edge.
  const kx = dx > 0 ? (r - cx) / dx : dx < 0 ? (l - cx) / dx : Infinity, ky = dy > 0 ? (d - cy) / dy : dy < 0 ? (t - cy) / dy : Infinity;
  const k = Math.max(0, Math.min(kx, ky));
  out.x = Math.min(r, Math.max(l, cx + dx * k));
  out.y = Math.min(d, Math.max(t, cy + dy * k));
  out.turn = ((Math.round((Math.atan2(dx, -dy) / (2 * Math.PI)) * TURNS) % TURNS) + TURNS) % TURNS;
  return out;
};

/** The arrow and distance over the picture. A small canvas of its own, moved every frame, so the panel need not be redrawn. */
export const createPointer = (root: HTMLElement) => {
  const canvas = document.createElement('canvas');
  canvas.width = PICTURE * 2;
  canvas.height = HALF_H * 2;
  Object.assign(canvas.style, { position: 'absolute', left: '0', top: '0', width: 'auto', imageRendering: 'pixelated', transformOrigin: '0 0', visibility: 'hidden' });
  canvas.setAttribute('aria-hidden', 'true');
  root.append(canvas);
  const ctx = canvas.getContext('2d')!;
  const { centred, rect } = createPen(ctx);
  const place: Place = { x: 0, y: 0, turn: 0, seen: false };
  let drawnTurn = -1, drawnText = '', drawnSeen = false, atX = NaN, atY = NaN, shown = false, scale = 1;

  const draw = (label: string, color: string) => {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const w = textWidth(label) + 6, x = Math.floor(PICTURE - w / 2);
    // On screen the arrow hangs below the label, towards the target; at the edge it stands above it.
    const labelY = place.seen ? 0 : HALF_H * 2 - 11, cy = place.seen ? 21 : 11;
    rect(x, labelY, w, 11, EDGE);
    centred(label, PICTURE, labelY + 2, color);
    ctx.save();
    ctx.translate(PICTURE, cy);
    ctx.rotate((place.turn / TURNS) * 2 * Math.PI);
    const s = place.seen ? 0.75 : 1;
    for (const [grow, fill] of [[2.4, EDGE], [0, color === AMBER ? '#ff9a3c' : color]] as const) {
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.moveTo(0, -9 * s - grow);
      ctx.lineTo(8 * s + grow, 2 * s + grow * 0.6);
      ctx.lineTo(3 * s + grow, 2 * s + grow * 0.6);
      ctx.lineTo(3 * s + grow, 8 * s + grow * 0.6);
      ctx.lineTo(-3 * s - grow, 8 * s + grow * 0.6);
      ctx.lineTo(-3 * s - grow, 2 * s + grow * 0.6);
      ctx.lineTo(-8 * s - grow, 2 * s + grow * 0.6);
      ctx.fill();
    }
    ctx.restore();
  };

  return {
    resize(s: number): void {
      scale = s;
      canvas.style.width = `${canvas.width * s}px`;
      canvas.style.height = `${canvas.height * s}px`;
      atX = NaN;
    },
    /** `label` is the distance in words; it should change rarely. `covered`: something lies over the picture. */
    update(b: Bearing, label: string, W: number, H: number, cx: number, cy: number, area: Area, covered: boolean, color = AMBER): void {
      if (b.on) placePointer(b, W, H, cx, cy, area, place, Math.max(HALF_W, textWidth(label) / 2 + 4));
      // Close by and just under the picture, an arrow would only cover the landing circle coming into view.
      const under = b.ahead && Math.abs(b.x) < 1 && b.y < 0 && b.y > -1.5;
      const show = b.on && !covered && (b.moving || b.distance > (place.seen || under ? CLOSE : HERE));
      if (show !== shown) { shown = show; canvas.style.visibility = show ? 'visible' : 'hidden'; }
      if (!show) return;
      if (place.turn !== drawnTurn || label !== drawnText || place.seen !== drawnSeen) {
        drawnTurn = place.turn; drawnText = label; drawnSeen = place.seen;
        draw(label, color);
      }
      const x = Math.round(place.x) - PICTURE, y = Math.round(place.y) - HALF_H;
      if (x === atX && y === atY) return;
      atX = x; atY = y;
      canvas.style.transform = `translate(${x * scale}px, ${y * scale}px)`;
    },
  };
};
