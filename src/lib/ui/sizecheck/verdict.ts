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
  /** the "Keep only HVGs" row shows: the file may run out of memory and sclab's estimate says it saves memory */
  hvg: boolean;
  /** "Keeps about 2,000 genes · peak 3.4 → 1.9 GB · recorded in history" */
  hvgDetail: string;
}

/** What "Keep only HVGs" does to this file, from sclab's estimate on its shape (`estimate.shape`). */
export interface HvgOption {
  /** bytes it takes off Preprocess's peak */
  saved: number;
  /** N top genes (per method); null if unknown */
  nTop: number | null;
}

/** "3.4 → 1.9 GB" (one unit when both are GB) */
function fromTo(a: number, b: number): string {
  if (a < 2 ** 30 || b < 2 ** 30) return `${gb(a)} → ${gb(b)}`;
  return `${(a / 2 ** 30).toFixed(1)} → ${gb(b)}`;
}

function hvgDetail(from: number | null, to: number | null, nTop: number | null): string {
  return [
    nTop != null ? `Keeps about ${fmtInt(nTop)} genes` : 'Keeps the highly variable genes',
    from != null && to != null ? `peak ${fromTo(from, to)}` : '',
    'recorded in history',
  ]
    .filter(Boolean)
    .join(' · ');
}

/** `cap`: barcodes kept from a raw 10x file, or null for all. `hvg`: the Keep only HVGs option (null: no estimate, no
 *  row); `keepHvg`: it is checked, so the peak is the reduced one. */
export function verdict(info: DatasetInfo, cap: number | null, hvg: HvgOption | null = null, keepHvg = false): Verdict {
  const plain = estimate(info, cap);
  // the row is for files near the limit that it helps; checked, it stays even when the reduced peak fits
  const showHvg = !!hvg && hvg.saved > 0 && plain.level === 'warn';
  const reduced = showHvg ? estimate(info, cap, hvg.saved) : plain;
  const e = showHvg && keepHvg ? reduced : plain;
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
    hvg: showHvg,
    hvgDetail: showHvg ? hvgDetail(plain.pipeline_bytes, reduced.pipeline_bytes, hvg.nTop) : '',
  };
}
