// The start page with nothing open (docs/contracts/start-page.md; Mockups HANDOFF "Start page reaches stored data"):
// the rail is on, Analyze shows the start page, and its "Stored in this browser" lists the Datasets page's Stored
// entries (a browser copy), most recently opened first, up to 5. Strings verbatim unless marked invented.
import { fmtInt } from './state/clock.svelte';
import { fmtSize, sizePair } from './nb';

export const START_TEXT = {
  stored: 'Stored in this browser',
  load: 'Load',
  retry: 'Retry',
  /** the footer link: more Stored entries than shown */
  all: (n: number) => `All ${fmtInt(n)} datasets →`,
  /** the footer link: all of them shown */
  datasets: 'Datasets →',
  /** a rail page or an action that needs a dataset (also the Files page's Use in …) */
  openFirst: 'Open a dataset first',
  /** a Load's tooltip while another dataset loads (the start page's rows, the Datasets page's) */
  loadingWait: (name: string) => `Loading ${name} · wait for it to finish`,
  /** a row loading: "Loading · 40 of 120 MB" ("Loading · 120 MB" before the first progress) */
  loading: (done: number | null, total: number | null) => (total ? `Loading · ${done == null ? fmtSize(total) : sizePair(done, total)}` : 'Loading'),
  cantLoad: (name: string, detail: string) => `Can't load ${name} · ${detail}`,
};

/** At most this many rows. */
export const STORED_MAX = 5;

/** What a row of the list needs of the Datasets page's row. */
export interface StoredLike {
  id: string;
  name: string;
  status: string;
  opened: number;
}

/** The section: the Stored rows, most recently opened first (then by name), the first `max`; the footer's text. Empty
 *  (`rows` []): the section is hidden. */
export function storedList<T extends StoredLike>(all: readonly T[], max = STORED_MAX): { rows: T[]; total: number; footer: string } {
  const stored = all.filter((r) => r.status === 'stored').sort((a, b) => b.opened - a.opened || a.name.localeCompare(b.name));
  return { rows: stored.slice(0, max), total: stored.length, footer: stored.length > max ? START_TEXT.all(stored.length) : START_TEXT.datasets };
}

/** Line 1's muted part: "18,518 × 8,799 · 120 MB" (either part alone when the other isn't known). */
export function storedFacts(shape: [number, number] | null | undefined, bytes: number | null | undefined): string {
  const parts: string[] = [];
  if (shape) parts.push(`${fmtInt(shape[0])} × ${fmtInt(shape[1])}`);
  if (bytes != null && bytes > 0) parts.push(fmtSize(bytes));
  return parts.join(' · ');
}
