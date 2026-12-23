import type { Input } from '../contracts/index.ts';

/** A number is a line of the shop, counted from 0. */
export type Action = 'menu' | 'camera' | 'map' | 'next' | 'mute' | 'louder' | 'quieter' | number;
type Pad = Pick<Gamepad, 'axes' | 'buttons'>;

const DEAD_ZONE = 0.15;
const GAME_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'KeyF', 'KeyM', 'KeyV', 'KeyC', 'KeyN', 'Tab', 'Escape', 'Space', 'ShiftLeft', 'ShiftRight']);

const SOUND_KEYS: Record<string, 'mute' | 'louder' | 'quieter'> = { Digit0: 'mute', Numpad0: 'mute', Equal: 'louder', NumpadAdd: 'louder', Minus: 'quieter', NumpadSubtract: 'quieter' };

/** Combines held keys and an optional gamepad (left stick: turn/pitch, right stick: strafe/lift). */
export const toInput = (keys: ReadonlySet<string>, pad?: Pad | null): Input => {
  const axis = (plus: boolean, minus: boolean, stick = 0) => {
    const analog = Math.abs(stick) < DEAD_ZONE ? 0 : stick;
    return Math.min(1, Math.max(-1, Number(plus) - Number(minus) + analog));
  };
  const has = (code: string) => keys.has(code);
  return {
    pitch: axis(has('KeyW'), has('KeyS'), -(pad?.axes[1] ?? 0)),
    turn: axis(has('KeyD'), has('KeyA'), pad?.axes[0]),
    strafe: axis(has('KeyE'), has('KeyQ'), pad?.axes[2]),
    lift: axis(has('Space'), has('ShiftLeft') || has('ShiftRight'), -(pad?.axes[3] ?? 0)),
    tool: has('KeyF') || !!pad?.buttons[0]?.pressed,
    megaphone: has('KeyM') || !!pad?.buttons[1]?.pressed,
  };
};

/** While `busy` says so, for example with the menu open, every key is left alone. */
export const listenForInput = (onAction: (action: Action) => void, busy: () => boolean = () => false): { read: () => Input; lookingDown: () => boolean } => {
  const keys = new Set<string>();
  addEventListener('keydown', (e) => {
    if (busy()) { keys.clear(); return; }
    if (e.key === 'Meta') keys.clear();
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const digit = /^(?:Digit|Numpad)([1-9])$/.exec(e.code);
    if (digit && !e.repeat) return onAction(Number(digit[1]) - 1);
    const sound = SOUND_KEYS[e.code];
    if (sound) { if (!e.repeat || sound !== 'mute') onAction(sound); return; }
    if (!GAME_KEYS.has(e.code)) return;
    e.preventDefault();
    if (e.repeat) return;
    if (e.code === 'Escape') onAction('menu');
    else if (e.code === 'KeyC') onAction('camera');
    else if (e.code === 'KeyN') onAction('next');
    else if (e.code === 'Tab') onAction('map');
    else keys.add(e.code);
  });
  addEventListener('keyup', (e) => {
    // macOS never reports letters released while Cmd is held, so let go of everything.
    if (e.key === 'Meta') keys.clear();
    else keys.delete(e.code);
  });
  // Otherwise a key held while switching windows stays stuck.
  addEventListener('blur', () => keys.clear());
  const pad = () => navigator.getGamepads().find((p) => p?.mapping === 'standard');
  return {
    read: () => (busy() ? toInput(new Set()) : toInput(keys, pad())),
    // On a gamepad: press the right stick.
    lookingDown: () => keys.has('KeyV') || !!pad()?.buttons[11]?.pressed,
  };
};
