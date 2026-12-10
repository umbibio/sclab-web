// Size check wording (SizeCheck.dc.html, Pyodide and Jupyter kernel variants), from src/lib/sizing.ts estimates. With a
// kernel the limit is the kernel's (memoryLimit follows the backend in use).
// Fragments joined by " · ", no trailing periods.
import { fmtCount, GB } from '../../nb';
import type { DatasetInfo } from '../../backend';
import { fmtInt } from '../../state/clock.svelte';
import { memoryLimit, estimate, gb, type Level } from '../../sizing';

export { gb };


/** "25.4M", "2.41B", "840k" */
export function count(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(2).replace(/\.?0+$/, '')}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M`;
  if (n >= 1e4) return `${Math.round(n / 1e3)}k`;
  return fmtInt(n);
}


/** "about 3 min", "about 1 h 20 min" */
function minutes(seconds: number): string {
  const m = Math.max(1, Math.round(seconds / 60));
  return m < 60 ? `${m}\u00a0min` : `${Math.floor(m / 60)}\u00a0h${m % 60 ? ` ${m % 60}\u00a0min` : ''}`;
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
  /** the "Keep only HVGs" row shows: it can change the outcome (the file may run out of memory, or the reduced peak decides the verdict) */
  hvg: boolean;
  /** "Keeps about 2,000 genes · peak 3.4 → 1.9 GB · recorded in history" (several methods: "Keeps 2,000+ genes") */
  hvgDetail: string;
  /** the row is there but can't be checked: even the reduced peak is over the limit */
  hvgDisabled: boolean;
  /** checked, and counted in the verdict (never while disabled) */
  hvgChecked: boolean;
  /** the row's tooltip: what it does, or why it is disabled ("Still over 4 GB · peak 12.5 GB") */
  hvgTip: string;
}

/** What "Keep only HVGs" does to this file, from sclab's estimate on its shape (`estimate.shape`). */
export interface HvgOption {
  /** bytes it takes off Preprocess's peak */
  saved: number;
  /** N top genes (per method); null if unknown */
  nTop: number | null;
  /** HVG methods Preprocess starts with; several keep the union, at least `nTop`; null if unknown */
  nMethods: number | null;
}

/** "3.4 → 1.9 GB" (one unit when both are GB) */
function fromTo(a: number, b: number): string {
  if (a < GB || b < GB) return `${gb(a)} → ${gb(b)}`;
  return `${(a / GB).toFixed(1)} → ${gb(b)}`;
}

function hvgDetail(from: number | null, to: number | null, nTop: number | null, nMethods: number | null): string {
  return [
    nTop == null ? 'Keeps the highly variable genes' : (nMethods ?? 1) > 1 ? `Keeps ${fmtInt(nTop)}+\u00a0genes` : `Keeps about ${fmtCount(nTop, 'gene')}`,
    from != null && to != null ? `peak ${fromTo(from, to)}` : '',
    'recorded in history',
  ]
    .filter(Boolean)
    .join(' · ');
}

/** The Jupyter kernel the check is against: what its process uses now (null: not reported yet); the datasets live in
 *  its memory (`live` bytes, `n` of them), which the check counts as taken. */
export interface KernelHost {
  used: number | null;
  live?: number;
  n?: number;
}

/** Shown when the file fits the kernel only once other datasets are unloaded: Open then asks which. */
export const ROOM_HEAD = 'Not enough kernel memory';
export const ROOM_FOOT = 'Open asks which datasets to unload';

/** `cap`: barcodes kept from a raw 10x file, or null for all. `hvg`: the Keep only HVGs option (null: no estimate, no
 *  row); `keepHvg`: it is checked, so the peak is the reduced one. `kernel`: checked against a Jupyter kernel (null: this
 *  browser). */
export function verdict(info: DatasetInfo, cap: number | null, hvg: HvgOption | null = null, keepHvg = false, kernel: KernelHost | null = null): Verdict {
  // a kernel holding other datasets: checked against what they leave free
  const taken = kernel?.live ?? 0;
  const max = memoryLimit() - taken;
  const plain = estimate(info, cap, 0, max);
  // the row shows only where it can change the outcome: "warn", or "over" when the reduced peak decides the verdict
  // (today "over" means the load alone is over the limit, which Keep only HVGs can't help, so no row there);
  // checked, it stays even when the reduced peak fits
  const helps = !!hvg && hvg.saved > 0 && plain.level !== 'ok';
  const reduced = helps ? estimate(info, cap, hvg.saved, max) : plain;
  const showHvg = helps && (plain.level === 'warn' || reduced.level !== 'over');
  // shown yet still over the limit with it: disabled (a checked box then counts for nothing)
  const hvgDisabled = showHvg && reduced.level === 'over';
  const hvgChecked = showHvg && keepHvg && !hvgDisabled;
  const e = hvgChecked ? reduced : plain;
  const where = kernel ? 'kernel' : 'browser';
  // over only because of the other datasets: unloading some makes room (Open asks which)
  const room = taken > 0 && e.level === 'over' && estimate(info, cap, hvgChecked ? hvg!.saved : 0).level !== 'over';
  const head = room
    ? ROOM_HEAD
    : {
        ok: `Fits this ${where}`,
        warn: 'May run out of memory',
        over: `Too large for this ${where}`,
      }[e.level];

  const items: { name: string; text: string }[] = [];
  if (taken > 0) items.push({ name: 'In kernel', text: `${fmtCount(kernel?.n ?? 1, 'dataset')} · ${gb(taken)}` });
  const LIMIT = gb(max);
  const FREE = taken > 0 ? ' free' : '';
  const lim = taken > 0 ? `${LIMIT} free` : `limit ${LIMIT}`;
  const load = e.load_bytes;
  const peak = e.pipeline_bytes;
  items.push({ name: 'Load', text: load == null ? 'unknown' : e.over_load ? `needs about ${gb(load)} · ${lim}` : `about ${gb(load)}` });
  if (e.over_load) items.push({ name: 'View only', text: 'not available' });
  else {
    if (peak != null)
      items.push({
        name: 'Full pipeline',
        text: e.over_pipeline
          ? `peak about ${gb(peak)} · ${taken > 0 ? lim : `over ${LIMIT} limit`}`
          : kernel
            ? `peak about ${gb(peak)}${kernel.used != null ? ` · kernel uses ${gb(kernel.used)} now` : ` of ${LIMIT}${FREE}`}`
            : `peak about ${gb(peak)} · ${gb(max - peak)} free`,
      });
    if (e.neighbors_seconds != null) items.push({ name: 'Neighbors', text: `slow · about ${minutes(e.neighbors_seconds)}` });
  }

  const capped = cap != null && info.format === '10x-h5' && info.n_obs != null && info.n_obs > cap;
  const memLabel = e.over_load
    ? 'Memory to load (est.)'
    : `Peak · full pipeline${capped ? ` · top ${fmtInt(cap!)} barcodes` : ''} (est.)`;
  const shown = e.over_load ? load : peak;
  const memValue = shown == null ? 'unknown' : e.over_load ? `about ${gb(shown)} · ${lim}` : `${gb(shown)} of ${LIMIT}${FREE}`;
  const memPct = shown == null ? 0 : Math.min(100, (shown / max) * 100);

  return {
    level: e.level,
    head,
    items,
    memLabel,
    memValue,
    memPct,
    openOk: e.level !== 'over' || room,
    openTip: e.level === 'over' && !room && load != null ? `Loading needs about ${gb(load)} · this ${where} has ${LIMIT}${FREE}` : '',
    footNote: room ? ROOM_FOOT : e.level === 'over' ? 'Choose another dataset' : 'Opening reads the file into memory',
    hvg: showHvg,
    hvgDetail: showHvg ? hvgDetail(plain.pipeline_bytes, reduced.pipeline_bytes, hvg.nTop, hvg.nMethods) : '',
    hvgDisabled,
    hvgChecked,
    hvgTip: hvgDisabled
      ? `Still over ${LIMIT}${reduced.pipeline_bytes != null ? ` · peak ${gb(reduced.pipeline_bytes)}` : ''}`
      : 'Other genes are dropped for this session · DE and gene plots see only kept genes',
  };
}
