// Settings › Memory (docs/contracts/packages-memory.md §2): the words, sizes and rows of the page, from a memory.report.
// Pure: no stores, no DOM (unit-tested in node).
import type { MemoryReport } from './backend/protocol.ts';

const GB = 1e9;
const MB = 1e6;

/** Amber bar and the "Close to the limit" line above this share of the limit. */
export const MEM_WARN = 0.8;
/** Refresh while the page is visible. */
export const MEM_REFRESH_MS = 10_000;

export const MEM_TEXT = {
  browser: 'Browser memory',
  kernel: 'Kernel memory',
  estimate: '· estimate',
  close: 'Close to the limit · free memory below',
  unknown: '—',
  unknownTip: 'Size unknown',
  open: (name: string) => `${name} (open)`,
  restore: (n: number) => `Restore points · ${n}`,
  caches: 'Caches',
  other: 'Other',
  unloadBtn: 'Unload',
  keepLatest: 'Keep latest only',
  clear: 'Clear',
  dropTitle: (n: number) => `Drop ${n} restore point${n === 1 ? '' : 's'}?`,
  dropLine: "you can't go back past them",
  freed: (bytes: number) => `Freed ${sizeText(bytes)}`,
};

/** "0.3 GB", "1.4 GB", "64 GB" (from 100 GB no decimal); under 0.1 GB in MB ("12 MB"); null: "—". */
export function sizeText(bytes: number | null | undefined): string {
  if (bytes == null || !Number.isFinite(bytes)) return MEM_TEXT.unknown;
  if (bytes < 0.1 * GB) return `${Math.round(Math.max(0, bytes) / MB)}\u00a0MB`;
  return `${gbFigure(bytes)}\u00a0GB`;
}

/** "2.1", "64" */
function gbFigure(bytes: number): string {
  const g = bytes / GB;
  return g < 99.95 ? g.toFixed(1) : String(Math.round(g));
}

/** A limit: "4.0" under 10 GB, whole GB from there ("64") */
function limitFigure(bytes: number): string {
  const g = bytes / GB;
  return g < 9.95 ? g.toFixed(1) : String(Math.round(g));
}

/** The bar's text: "2.1 of 4.0 GB", "5.2 of 64 GB"; no limit: "2.1 GB"; nothing measured: "—". */
export function usageText(used: number | null, limit: number | null): string {
  if (used == null) return MEM_TEXT.unknown;
  if (!limit) return `${gbFigure(used)}\u00a0GB`;
  return `${gbFigure(used)} of ${limitFigure(limit)}\u00a0GB`;
}

/** The share of the limit in use, 0..1 (0 when either is unknown). */
export function usageShare(used: number | null, limit: number | null): number {
  if (used == null || !limit || limit <= 0) return 0;
  return Math.min(1, Math.max(0, used / limit));
}

/** Over MEM_WARN of the limit: the amber bar and the line. */
export const nearLimit = (used: number | null, limit: number | null): boolean => usageShare(used, limit) > MEM_WARN;

/** The Open dialog's Backend line: "Memory limit · 4.0 GB" (the browser), "Kernel limit · 64 GB" (a server; its limit
 *  unknown until connected: "—"). */
export function limitLine(kernel: boolean, limit: number | null): string {
  return `${kernel ? 'Kernel limit' : 'Memory limit'} · ${limit ? `${limitFigure(limit)}\u00a0GB` : MEM_TEXT.unknown}`;
}

export type MemAction = 'close' | 'keep-latest' | 'clear';

export interface MemRow {
  key: string;
  name: string;
  bytes: number | null;
  /** no action on it */
  action: MemAction | null;
  /** "Other": the remainder, muted */
  muted: boolean;
  /** close: the dataset's id in memory (memory.report's) */
  id?: string;
}

/**
 * The page's rows, in order: the open dataset ("pbmc-12k (open)"), the other datasets held (Unload), the restore points
 * (Keep latest only, from two), the caches (Clear, when they hold anything), Other (the remainder of `used` after the
 * rows in memory; restore points in browser storage aren't). `nameOf`: the app's name for a dataset id (its record),
 * else the report's.
 */
export function memRows(r: MemoryReport, nameOf: (id: string) => string | null = () => null): MemRow[] {
  const rows: MemRow[] = [];
  const ds = [...r.datasets].sort((a, b) => Number(b.active) - Number(a.active));
  for (const d of ds) {
    const name = nameOf(d.id) ?? d.name ?? d.id;
    rows.push(
      d.active
        ? { key: `ds-${d.id}`, name: MEM_TEXT.open(name), bytes: d.bytes, action: null, muted: false, id: d.id }
        : { key: `ds-${d.id}`, name, bytes: d.bytes, action: 'close', muted: false, id: d.id },
    );
  }
  if (r.restore.count > 0)
    rows.push({ key: 'restore', name: MEM_TEXT.restore(r.restore.count), bytes: r.restore.bytes, action: r.restore.count > 1 ? 'keep-latest' : null, muted: false });
  const caches = r.caches.bytes;
  rows.push({ key: 'caches', name: MEM_TEXT.caches, bytes: caches, action: caches === 0 ? null : 'clear', muted: false });
  rows.push({ key: 'other', name: MEM_TEXT.other, bytes: otherBytes(r), action: null, muted: true });
  return rows;
}

/** `used` minus what the rows hold in memory; null when `used` or a part is unknown. */
export function otherBytes(r: MemoryReport): number | null {
  if (r.used == null || r.caches.bytes == null || r.datasets.some((d) => d.bytes == null)) return null;
  const inMemory = r.restore.bytes - (r.restore.storage ?? 0);
  const parts = r.datasets.reduce((n, d) => n + (d.bytes ?? 0), 0) + r.caches.bytes + inMemory;
  return Math.max(0, r.used - parts);
}

/** Keep latest only's confirm: "Drop 5 restore points? · you can't go back past them" (all but the latest of `count`). */
export function dropConfirm(count: number): string {
  return `${MEM_TEXT.dropTitle(Math.max(0, count - 1))} · ${MEM_TEXT.dropLine}`;
}
