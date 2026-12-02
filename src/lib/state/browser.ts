// Browser facts the boot and picker screens show (Boot board: "Expected start time", "Browser features").
import { BOOT_SECONDS, aboutTime } from '../timings';

export type BrowserId = 'chrome' | 'safari' | 'firefox';

/** `range`: expected boot time, null when not measured with the current bundle (live progress only;
 *  mockups 2026-12-02: the old Safari/Firefox ranges were for the pre-slim bundle). */
export const BROWSERS: Record<BrowserId, { name: string; range: string | null; note: string }> = {
  chrome: { name: 'Chrome', range: aboutTime(BOOT_SECONDS), note: 'Fastest. Best for large data.' },
  safari: { name: 'Safari', range: null, note: 'Cannot keep sessions.' },
  firefox: { name: 'Firefox', range: null, note: '' },
};

export function detectBrowser(ua = navigator.userAgent): BrowserId {
  if (/firefox\//i.test(ua)) return 'firefox';
  if (/safari\//i.test(ua) && !/chrome\/|chromium\/|edg\//i.test(ua)) return 'safari';
  return 'chrome';
}

export const browser = detectBrowser();

export interface Feature {
  name: string;
  on: boolean;
  meaning: string;
}

export function browserFeatures(canInterrupt: boolean): Feature[] {
  const opfs = typeof navigator !== 'undefined' && !!navigator.storage && 'getDirectory' in navigator.storage;
  const jspi = typeof WebAssembly !== 'undefined' && 'Suspending' in WebAssembly;
  return [
    {
      name: 'Cross-origin isolation',
      on: canInterrupt,
      meaning: canInterrupt
        ? 'Cancel stops a running step at once.'
        : 'No Cancel. Stop restarts Python and restores the data to before the step.',
    },
    {
      name: 'OPFS storage',
      on: opfs,
      meaning: opfs ? 'Sessions persist in this browser.' : 'Sessions are not saved. Export as .h5ad to keep your work.',
    },
    { name: 'JSPI', on: jspi, meaning: jspi ? 'Large Zarr datasets open as views.' : '' },
  ];
}
