// Timing figures the UI shows (mockups, 2026-12-02). Measured on a dev machine (lazy-import boot from cache);
// replace with production-host numbers here.

/** Python start from the browser cache (boot screen "about 15 s"). */
export const BOOT_SECONDS = 15;
/** Stop: restart the worker and import sclab again. */
export const RESTART_SECONDS = 15;
/** Replay of one history entry with no recorded duration and no size model. */
export const REPLAY_STEP_SECONDS = 5;

/** "about 45 s" (5 s steps) below a minute, else "about 3 min". */
export function aboutTime(seconds: number): string {
  if (seconds < 57.5) return `about ${Math.max(5, Math.round(seconds / 5) * 5)} s`;
  return `about ${Math.max(1, Math.round(seconds / 60))} min`;
}
