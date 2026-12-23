import { AMBER, DARK, EDGE, FACE, INK, LCD, LIGHT } from './pen.ts';

/** `--s` is the size of one interface pixel, the same as on the displays. */
const raised = `border: calc(var(--s) * 1px) solid; border-color: ${LIGHT} ${DARK} ${DARK} ${LIGHT};`;
const sunk = `border: calc(var(--s) * 1px) solid; border-color: ${DARK} ${LIGHT} ${LIGHT} ${DARK};`;
const px = (n: number) => `calc(var(--s) * ${n}px)`;

export const STYLE = `
#menu:empty { display: none; }
#menu { position: fixed; inset: 0; box-sizing: border-box; padding: ${px(6)}; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: ${px(8)}; color: ${INK}; font: 15px/1.45 ui-monospace, Menlo, Consolas, monospace; }
#menu.title { background: linear-gradient(rgba(16,24,32,.12), rgba(16,24,32,.42)); }
#menu.pause { background: rgba(16,24,32,.5); }
html[data-menu=title] #hud { visibility: hidden; }
/* In low windows its messages would lie under the menu. */
@media (max-height: 700px) { html[data-menu] #hud { visibility: hidden; } }
#menu canvas { display: block; image-rendering: pixelated; }
#menu .px { display: block; flex: none; }
#menu .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
#menu h1, #menu h2, #menu h3, #menu p { margin: 0; font-size: inherit; }
#menu h1 { flex: none; max-width: 100%; }
#menu h1 canvas { max-width: 100%; height: auto !important; }
#menu .panel { position: relative; display: flex; flex-direction: column; min-height: 0; box-sizing: border-box; width: ${px(190)}; max-width: 100%; background: ${FACE}; outline: ${px(1)} solid ${EDGE}; ${raised} padding: ${px(5)}; }
#menu .panel.controls { width: ${px(334)}; }
#menu .panel.credits { width: ${px(260)}; }
#menu h2 { flex: none; display: flex; justify-content: center; padding: ${px(2)} 0 ${px(6)}; }
#menu .body { position: relative; min-height: 0; overflow: hidden auto; display: flex; flex-direction: column; gap: ${px(4)}; padding: ${px(2)}; }
#menu .foot { flex: none; padding: ${px(4)} ${px(2)} ${px(2)}; }
#menu button { display: flex; justify-content: center; align-items: center; box-sizing: border-box; width: 100%; flex: none; margin: 0; padding: ${px(4)} ${px(6)}; border-radius: 0; background: ${FACE}; color: ${INK}; font: inherit; cursor: pointer; ${raised} }
#menu button.big { padding: ${px(7)} ${px(6)}; }
#menu button:hover { background: #cbc5b1; }
#menu button:active { ${sunk} }
#menu button:focus, #menu input:focus, #menu a:focus { outline: ${px(2)} solid ${EDGE}; outline-offset: 0; }
#menu button:focus { background: ${AMBER}; }
#menu button.danger:not(:focus) { background: #cf9a80; }
#menu .row { display: flex; flex: 1; align-items: center; justify-content: space-between; gap: ${px(6)}; }
#menu .line { padding: ${px(3)} ${px(7)}; }
#menu .value { display: flex; justify-content: flex-end; width: ${px(24)}; }
#menu input[type=range] { appearance: none; flex: 1; min-width: 0; height: ${px(10)}; margin: 0; border-radius: 0; cursor: pointer; ${sunk} background: linear-gradient(90deg, #5fae6c var(--v), ${LCD} var(--v)); }
#menu input[type=range]:focus { background: linear-gradient(90deg, ${AMBER} var(--v), ${LCD} var(--v)); }
#menu input[type=range]::-webkit-slider-thumb { appearance: none; width: ${px(6)}; height: ${px(10)}; background: ${FACE}; ${raised} }
#menu input[type=range]::-moz-range-thumb { box-sizing: border-box; width: ${px(6)}; height: ${px(10)}; border-radius: 0; background: ${FACE}; ${raised} }
#menu .career { display: flex; justify-content: space-between; padding: ${px(5)} ${px(6)}; background: ${LCD}; ${sunk} }
#menu .words { position: relative; display: flex; flex-wrap: wrap; gap: ${px(3)} ${px(6)}; padding: ${px(2)}; }
#menu .news:empty { display: none; }
#menu .news { position: relative; flex: none; margin: ${px(4)} ${px(2)} ${px(2)}; padding: ${px(3)}; background: ${LCD}; ${sunk} }
#menu .keys { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: ${px(4)} ${px(10)}; }
#menu .keys .wide { grid-column: 1 / -1; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); column-gap: ${px(10)}; }
#menu .wide h3, #menu .wide .key:last-child { grid-column: 1 / -1; }
#menu .keys h3 { display: flex; padding: ${px(1)} 0 ${px(2)}; margin-bottom: ${px(2)}; border-bottom: ${px(1)} solid ${DARK}; }
#menu .key { display: flex; align-items: center; gap: ${px(5)}; padding: ${px(1)} 0; }
#menu .caps { display: flex; flex: none; align-items: center; gap: ${px(2)}; }
#menu kbd { display: block; padding: ${px(1)} ${px(3)}; background: ${LIGHT}; ${raised} }
#menu .notice, #menu .prose { padding: ${px(4)} ${px(6)}; background: ${LIGHT}; ${sunk} }
#menu .prose { display: grid; gap: ${px(4)}; }
#menu a { color: #1d4a78; }
#menu .hint { flex: none; padding: ${px(3)} ${px(5)}; background: rgba(14,22,20,.6); }
/* The helicopter stands in the middle of the picture, so wide windows have the title beside it. */
@media (min-width: 1100px) { #menu.title { align-items: flex-start; padding-left: 5vw; } }
@media (max-width: 560px) { #menu .keys, #menu .keys .wide { grid-template-columns: 1fr; } }
@media (max-height: 440px) { #menu h1 { zoom: .5; } #menu .hint { display: none; } }
`;
