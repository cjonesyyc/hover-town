/** Sink rates in m/s that both the damage rules and the landing gauge rely on. */
export const LANDING = {
  /** Up to this a landing is free. */
  safeDown: 3,
  /** Beyond this it is a crash. */
  crashDown: 7,
} as const;
