/** Browser-side: the title screen, and the same menu while paused. The app holds the state; the menu only shows it and asks. */
export interface Settings {
  /** 0…1 */
  volume: number;
  muted: boolean;
  /** The picture shakes on hard hits. Some people cannot stand that. */
  shake: boolean;
}
export interface MenuHost {
  /** The career that will be played on, or null when nothing has been earned or done yet. */
  career(): { money: number; reputation: number; calls: number } | null;
  settings(): Settings;
  /** Applied and kept at once. */
  change(change: Partial<Settings>): void;
  /** Starts or goes on. The app then calls `close`. */
  play(): void;
  /** Throws the career away and reloads the page. The menu must have asked twice before. */
  restart(): void;
  /** The career as text, for a file the player keeps. */
  exportCareer(): string;
  /** False = not a career, and nothing changed. True = taken over, and the page reloads. */
  importCareer(text: string): boolean;
}
export interface Menu {
  /** `title` when the page opens, `pause` after Escape. The city stands still behind it. */
  open(kind: 'title' | 'pause'): void;
  close(): void;
  readonly showing: boolean;
}
/** `root` is an empty element that covers the window. While closed the menu lets every key and click through.
 * While open it takes Escape, Tab and the arrows in the capture phase and stops them there, so the Escape that closes it
 * cannot open it again. Other keys pass on, because the first key press must reach the sound. */
export type CreateMenu = (root: HTMLElement, host: MenuHost) => Menu;
