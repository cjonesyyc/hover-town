/** Original 5 × 7 pixel letters. Each character lists seven rows; a row is one base-32 digit whose five bits are pixels, left to right. */
const ROWS: Record<string, string> = {
  A: 'ehhvhhh', B: 'uhhuhhu', C: 'ehggghe', D: 'uhhhhhu', E: 'vgguggv', F: 'vgguggg', G: 'ehgnhhe', H: 'hhhvhhh', I: 'e44444e',
  J: '72222ic', K: 'hikokih', L: 'ggggggv', M: 'hrllhhh', N: 'hpljhhh', O: 'ehhhhhe', P: 'uhhuggg', Q: 'ehhhlid', R: 'uhhukih', S: 'fgge11u',
  T: 'v444444', U: 'hhhhhhe', V: 'hhhhha4', W: 'hhhllrh', X: 'hha4ahh', Y: 'hha4444', Z: 'v1248gv',
  0: 'ehjlphe', 1: '4c4444e', 2: 'eh1248v', 3: 'v2421he', 4: '26aiv22', 5: 'vgu11he', 6: '68guhhe', 7: 'v124888', 8: 'ehhehhe', 9: 'ehhf12c',
  '.': '00000cc', ',': '0000c48', ':': '0cc0cc0', ';': '0cc0c48', '-': '000v000', '+': '044v440', '/': '01248g0', '!': '4444404', '?': 'eh12404',
  '%': 'op248j3', $: '4fke5u4', "'": '4480000', '"': 'aa00000', '(': '2488842', ')': '8422248', '&': 'cik8lid', '#': 'aavavaa', '=': '00v0v00',
  '<': '248g842', '>': '8421248', '↓': '4444le4', '↑': '4el4444',
};
export const GLYPH = 5;
export const LINE = 7;
const CHARS = Object.keys(ROWS);
const PLACE = new Map(CHARS.map((c, i) => [c, i]));

export const textWidth = (text: string, size = 1): number => Math.max(0, text.length * (GLYPH + 1) - 1) * size;
/** Capitals without accents, and "?" for anything unknown. */
export const plain = (text: string): string =>
  [...text.normalize('NFD').replace(/\p{M}/gu, '').toUpperCase().replace(/[–—]/g, '-').replace(/’/g, "'")].map((c) => (c === ' ' || PLACE.has(c) ? c : '?')).join('');
/** Cuts at a word so the text fits. */
export const fit = (text: string, width: number): string => {
  const max = Math.floor((width + 1) / (GLYPH + 1));
  if (text.length <= max) return text;
  const cut = text.slice(0, Math.max(0, max - 2));
  const space = cut.lastIndexOf(' ');
  return `${space > max / 2 ? cut.slice(0, space) : cut}..`;
};
/** Pixel rows of a character, for tests. */
export const glyphRows = (c: string): number[] => [...(ROWS[c] ?? '')].map((d) => Number.parseInt(d, 32));

/** Draws text in whole pixels. One small sheet of letters is kept per colour. */
export const createText = (ctx: CanvasRenderingContext2D) => {
  const sheets = new Map<string, HTMLCanvasElement>();
  const sheet = (color: string): HTMLCanvasElement => {
    let s = sheets.get(color);
    if (s) return s;
    s = document.createElement('canvas');
    s.width = CHARS.length * GLYPH;
    s.height = LINE;
    const c = s.getContext('2d')!;
    c.fillStyle = color;
    CHARS.forEach((char, i) => glyphRows(char).forEach((row, y) => {
      for (let x = 0; x < GLYPH; x++) if (row & (16 >> x)) c.fillRect(i * GLYPH + x, y, 1, 1);
    }));
    sheets.set(color, s);
    return s;
  };
  return (text: string, x: number, y: number, color: string, size = 1): void => {
    const s = sheet(color);
    for (let i = 0; i < text.length; i++) {
      const at = PLACE.get(text[i]!);
      if (at !== undefined) ctx.drawImage(s, at * GLYPH, 0, GLYPH, LINE, x + i * (GLYPH + 1) * size, y, GLYPH * size, LINE * size);
    }
  };
};
export type DrawText = ReturnType<typeof createText>;
