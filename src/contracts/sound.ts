import type { CameraMode, ViewFrame } from './view.ts';
import type { World } from './types.ts';

/**
 * Everything the player hears, made on the spot with WebAudio. Silent until `wake`, because browsers only allow
 * sound after a key or a click. Every method is safe to call at any time, also where WebAudio is missing.
 */
export interface Sound {
  /** Call on every key press or click: starts the sound, or starts it again after the browser paused it. */
  wake(): void;
  /** Once per drawn frame. Never throws and never waits. */
  play(frame: ViewFrame, camera: CameraMode): void;
  /** 0…1. 0 is silent. Takes effect smoothly, without a click. */
  setVolume(volume: number): void;
  /** Silence while the tab is hidden or the game has stopped. */
  hush(quiet: boolean): void;
}
export type CreateSound = (world: World) => Sound;
