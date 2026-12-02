// Size check wording (SizeCheck.dc.html, Pyodide variants), from src/lib/sizing.ts estimates.
// Fragments joined by " · ", no trailing periods.
import type { DatasetInfo } from '../../backend';
import { fmtInt } from '../../state/clock.svelte';
import { WASM_LIMIT, estimate, type Level } from '../../sizing';


/** "1.7 GB", "640 MB" */
export function gb(bytes: number): string {
  if (bytes < 2 ** 30) return `${Math.round(bytes / 2 ** 20)} MB`;
  return `${(bytes / 2 ** 30).toFixed(1).replace(/\.0$/, '')} GB`;
}

/** "25.4M", "2.41B", "840k" */
export function count(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(2).replace(/\.?0+$/, '')}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M`;
  if (n >= 1e4) return `${Math.round(n / 1e3)}k`;
  return fmtInt(n);
}

const LIMIT = gb(WASM_LIMIT);

/** "about 3 min", "about 1 h 20 min" */
function minutes(seconds: number): string {
  const m = Math.max(1, Math.round(seconds / 60));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
}

export interface Verdict {
  level: Level;
  head: string;
  items: { name: string; text: string }[];
  memLabel: string;
  memValue: string;
  memPct: number;
  openOk: boolean;
  openTip: string;
  footNote: string;
  /** "Subset to highly variable genes first" applies (shown disabled until sclab supports it) */
  hvg: boolean;
}

/** `cap`: barcodes kept from a raw 10x file, or null for all. */
export function verdict(info: DatasetInfo, cap: number | null): Verdict {
  const e = estimate(info, cap);
  const head = {
    ok: 'Fits this browser',
    warn: 'May run out of memory',
    over: 'Too large for this browser',
  }[e.level];

  const items: { name: string; text: string }[] = [];
  const load = e.load_bytes;
  const peak = e.pipeline_bytes;
  items.push({ name: 'Load', text: load == null ? 'unknown' : e.over_load ? `needs about ${gb(load)} · limit ${LIMIT}` : `about ${gb(load)}` });
  if (e.over_load) items.push({ name: 'View only', text: 'not available' });
  else {
    if (peak != null)
      items.push({
        name: 'Full pipeline',
        text: e.over_pipeline ? `peak about ${gb(peak)} · over ${LIMIT} limit` : `peak about ${gb(peak)} · ${gb(WASM_LIMIT - peak)} free`,
      });
    if (e.neighbors_seconds != null) items.push({ name: 'Neighbors', text: `slow · about ${minutes(e.neighbors_seconds)}` });
  }

  const capped = cap != null && info.format === '10x-h5' && info.n_obs != null && info.n_obs > cap;
  const memLabel = e.over_load
    ? 'Memory to load (est.)'
    : `Peak · full pipeline${capped ? ` · top ${fmtInt(cap!)} barcodes` : ''} (est.)`;
  const shown = e.over_load ? load : peak;
  const memValue = shown == null ? 'unknown' : e.over_load ? `about ${gb(shown)} · limit ${LIMIT}` : `${gb(shown)} of ${LIMIT}`;
  const memPct = shown == null ? 0 : Math.min(100, (shown / WASM_LIMIT) * 100);

  return {
    level: e.level,
    head,
    items,
    memLabel,
    memValue,
    memPct,
    openOk: e.level !== 'over',
    openTip: e.level === 'over' && load != null ? `Loading needs about ${gb(load)} · this browser has ${LIMIT}` : '',
    footNote: e.level === 'over' ? 'Choose another dataset' : 'Opening reads the file into memory',
    // HVG subset row hidden (markup kept) until sclab's estimate() gives Preprocess memory numbers (HANDOFF 2026-12-02)
    hvg: false,
  };
}
