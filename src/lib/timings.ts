// Timing figures the UI shows (mockups, 2026-12-02). Measured on a dev machine (lazy-import boot from cache);
// replace with production-host numbers here.

/** Python start from the browser cache (boot screen "about 15 s"). */
export const BOOT_SECONDS = 15;
/** Stop: restart the worker and import sclab again. */
export const RESTART_SECONDS = 15;
/** Replay of one history entry with no recorded duration and no size model. */
export const REPLAY_STEP_SECONDS = 5;

/** Loading a Zarr opened in view only (dataset.load), bytes read per second. Local folder: about 245 MB/s measured
 *  under node from memory (scripts/smoke-zarr.mjs-style 60k x 3k store, zstd, 2026-12-02), halved for browser file
 *  reads and slower machines. URL: a guess for a typical connection (~160 Mbit/s), not measured. */
export const LOAD_LOCAL_BYTES_PER_SECOND = 120e6;
export const LOAD_URL_BYTES_PER_SECOND = 20e6;

/** "about 45 s" (5 s steps) below a minute, else "about 3 min". */
export function aboutTime(seconds: number): string {
  if (seconds < 57.5) return `about ${Math.max(5, Math.round(seconds / 5) * 5)}\u00a0s`;
  return `about ${Math.max(1, Math.round(seconds / 60))}\u00a0min`;
}
