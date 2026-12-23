import type { GameEvent, Snapshot, Vec3, World } from './types.ts';

/** Browser-side contracts. Kept out of index.ts so the sim cannot pick up browser types. */
export interface FixedCamera { pos: Vec3; lookAt: Vec3; fov: number }
export interface ViewFrame {
  prev: Snapshot;
  curr: Snapshot;
  /** Blend from prev to curr, 0…1. */
  alpha: number;
  /** Every event since the last frame, even when several steps ran. */
  events: readonly GameEvent[];
}
export type CameraMode = 'chase' | 'cockpit';
export interface View {
  /** Resolves when everything needed for a repeatable picture from the current camera is loaded. */
  ready(): Promise<void>;
  render(frame: ViewFrame): void;
  resize(width: number, height: number): void;
  /** Ignored while a fixed camera is set. */
  setCamera(mode: CameraMode): void;
  /** True while the look-down key is held: show what is straight below, in either camera. Called every frame. */
  setLookDown(on: boolean): void;
  toggleMap(): void;
  /** With several calls running, show the next one on the card, marker and radar. */
  nextCall(): void;
  /** Shows a few words for about two seconds, such as `SOUND 60%`. A new note replaces the old one. */
  note?(text: string): void;
  /** False = the camera never shakes. */
  setShake?(on: boolean): void;
  stats(): { drawCalls: number; triangles: number };
  dispose(): void;
}
/** `camera` pins the view for screenshots; otherwise it follows the helicopter. */
export type CreateView = (canvas: HTMLCanvasElement, hud: HTMLElement, world: World, camera?: FixedCamera) => View;
