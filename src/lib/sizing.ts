// Memory estimates for the size check, from measurements in Pyodide 314 (wasm32, 4 GB):
//
// - sclab spike S2 (20k-cell 10x subsets, full QC -> Leiden): peak 2,794 MB wasm for
//   40.3 M non-zeros: about 64 bytes per non-zero over the 224 MB baseline. QC is the peak
//   (copies of X and every layer while subsetting).
// - sclab-web scripts/measure-qc.mjs (raw 10x .h5, load -> QC, 2026-12-01): 1.1-2.0 GB for
//   18-36 M non-zeros, about 50 bytes per non-zero over baseline.
// - Reading an h5ad: ~1.6x the matrices' CSR bytes (D0: 3 x 8.5 M nnz -> +240 MB).
//
// These are rough. They decide a traffic light, not an exact number. Revisit after sclab's
// frugal QC lands.
import type { DatasetInfo } from './backend/protocol';
// decimal, as nb.ts's MB and GB (not imported: this file also loads bare in node tests)
const MB = 1e6;
const GB = 1e9;

export const WASM_LIMIT = 4 * 2 ** 30;
let limit = WASM_LIMIT;
/** The memory the size checks hold estimates against: WebAssembly's 4 GB in Pyodide, the kernel's limit (cgroup, else
 *  the host's memory) with a Jupyter kernel. Set from the backend's memory events and env.info `memory_limit`. */
export function memoryLimit(): number {
  return limit;
}
export function setMemoryLimit(bytes: number | null | undefined) {
  if (bytes && bytes > 0) limit = bytes;
}
/** Back to WebAssembly's 4 GB (another backend took over). */
export function resetMemoryLimit() {
  limit = WASM_LIMIT;
}
export const BASELINE = 224 * 2 ** 20; // wasm after `import sclab`
const CSR_BYTES_PER_NNZ = 8; // float32 data + int32 indices
const LOAD_FACTOR = 1.6;
const PIPELINE_BYTES_PER_NNZ = 64;
/** Neighbors time model, for an information hint only (never a verdict). Calibrated on a quiet
 *  machine (sclab-web scripts/measure-restore.mjs, Pyodide under node V8, sclab dev22, defaults):
 *  37,947 cells -> 11.8 s, 64,423 cells -> 31.6 s (exponent ~1.9). Anchored on the larger point
 *  with exponent 2 and a x1.5 margin for slower client machines (scLab Dev, 2026-12-01).
 *  The old spike points (473 s at 100k) ran on a loaded machine and are dropped.
 *  TODO: replace with sclab's estimate(step, params, adata) seconds_hint once it lands. */
const NEIGHBORS_REF: [cells: number, seconds: number] = [64_423, 31.6];
const CLIENT_MARGIN = 1.5;
/** Show the Neighbors hint from this many seconds up. */
export const SLOW_HINT_SECONDS = 60;


export function neighborsSeconds(cells: number): number {
  const [c, t] = NEIGHBORS_REF;
  return CLIENT_MARGIN * t * (cells / c) ** 2;
}
export const DEFAULT_MAX_BARCODES = 50_000;

/** "1.7 GB", "2.0 GB" (one decimal always, so lists and the meter align), "640 MB"; from 100 GB up no decimal ("128 GB") */
export function gb(bytes: number): string {
  if (bytes < GB) return `${Math.round(bytes / MB)}\u00a0MB`;
  return `${gbNum(bytes)}\u00a0GB`;
}
/** The GB figure alone: "2.0", "17.2", "128" */
export function gbNum(bytes: number): string {
  const g = bytes / GB;
  return g < 99.95 ? g.toFixed(1) : String(Math.round(g));
}

// ---------------------------------------------------------------- early warning, before a download
// The exact check needs the file's headers, which a remote .h5ad / 10x .h5 only gives once downloaded. Before that the
// Selected data aside can say "likely too large" from the byte size alone (S3 listing, the URL check's Content-Length).
//
// Peak extra memory over baseline = PIPELINE_BYTES_PER_NNZ (64) x non-zeros, and non-zeros = file bytes / bytes per
// non-zero in the file. An uncompressed h5ad holds about 8 bytes per non-zero (float32 data + int32 indices); a
// gzip-compressed one (and every 10x .h5, which is gzip) about 5, so it expands more. The compression is not known
// before the download, so the conservative 5.3 B/nnz is used for both: 64 / 5.3 = 12 bytes of peak per file byte.
// An uncompressed h5ad is then overestimated by up to 1.5x; the exact size check after the download is unchanged.
export const EARLY_PEAK_PER_FILE_BYTE = 12;

export interface EarlyWarning {
  /** estimated peak extra memory (bytes) */
  needed: number;
  /** wasm memory free after `import sclab` (bytes) */
  free: number;
}

/** The warning for a remote .h5ad / 10x .h5 of `bytes`: null when the estimate fits the free memory or the size is
 *  unknown (0, null: no Content-Length). */
export function earlyWarning(bytes: number | null | undefined): EarlyWarning | null {
  if (!bytes || bytes <= 0) return null;
  const needed = EARLY_PEAK_PER_FILE_BYTE * bytes;
  const free = memoryLimit() - BASELINE;
  return needed > free ? { needed, free } : null;
}

/** "Likely too large · about 9.4 GB needed · 3.1 GB free" */
export function earlyWarningText(w: EarlyWarning): string {
  return `Likely too large · about ${gb(w.needed)} needed · ${gb(w.free)} free`;
}
export const EARLY_WARNING_NOTE = 'Estimate from file size · exact check after download';
/** Share of a raw file's non-zeros kept by the top-barcode cap. The top barcodes carry far more
 *  counts than the empty-droplet tail; 0.9 is a safe upper bound (MCA D0: top 38k of 1.15 M
 *  barcodes keep 83% of non-zeros after QC). */
const KEPT_SHARE = 0.9;

/** Memory only. ok: fits · warn: full-pipeline peak at >= 75% of the limit · over: can't load */
export type Level = 'ok' | 'warn' | 'over';

export interface SizeEstimate {
  /** non-zeros of X after the barcode cap, if any (null when unknown) */
  nnz: number | null;
  load_bytes: number | null;
  pipeline_bytes: number | null;
  level: Level;
  /** cells after the barcode cap (null when unknown) */
  cells: number | null;
  /** estimated Neighbors seconds when at least SLOW_HINT_SECONDS, else null (information, not a limit) */
  neighbors_seconds: number | null;
  over_load: boolean;
  over_pipeline: boolean;
}

/** Estimate load and full-pipeline peak. `maxBarcodes` scales a raw 10x file's non-zeros
 *  by the kept share of barcodes, assuming the kept (top) barcodes hold most counts: an
 *  upper bound proportional to cells, never above the file's total.
 *  `savedBytes`: what "Keep only HVGs" takes off Preprocess's peak (sclab's estimate, from `estimate.shape`); the
 *  full-pipeline peak drops by it, but never below the memory the file takes to load. `max`: the memory it is checked
 *  against (a kernel holding other datasets: its limit minus theirs). */
export function estimate(info: DatasetInfo, maxBarcodes: number | null = null, savedBytes = 0, max = memoryLimit()): SizeEstimate {
  const x = info.matrices.find((m) => m.name === 'X') ?? info.matrices[0];
  const total = info.matrices.reduce((s, m) => s + m.nnz, 0);
  let nnz = x ? x.nnz : null;
  let cells = info.n_obs;
  let all = total;
  if (maxBarcodes && info.format === '10x-h5' && info.n_obs && nnz != null && info.n_obs > maxBarcodes) {
    nnz = Math.round(nnz * KEPT_SHARE);
    all = nnz;
    cells = maxBarcodes;
  }
  const load = all ? BASELINE + LOAD_FACTOR * CSR_BYTES_PER_NNZ * all : null;
  let pipeline = nnz != null ? BASELINE + PIPELINE_BYTES_PER_NNZ * nnz : null;
  if (pipeline != null && savedBytes > 0) pipeline = Math.max(pipeline - savedBytes, load ?? 0);
  const over_load = load != null && load > max;
  const over_pipeline = pipeline != null && pipeline > max;
  const near = over_pipeline || (pipeline ?? 0) >= 0.75 * max;
  const level: Level = over_load ? 'over' : near ? 'warn' : 'ok';
  const t = cells != null ? neighborsSeconds(cells) : 0;
  const neighbors_seconds = t >= SLOW_HINT_SECONDS ? t : null;
  return { nnz, cells, load_bytes: load, pipeline_bytes: pipeline, level, neighbors_seconds, over_load, over_pipeline };
}

// ---------------------------------------------------------------- per-step estimates
// Panel line above Run (mockups 2026-12-02): a memory verdict like the size check (never a
// cell-count cutoff) plus a time hint from SLOW_HINT_SECONDS up.
// sclab's estimate (panel_state "estimate", dev26+) wins; these models only serve a backend without it.

/** Steps with a model: extra peak bytes over the current wasm size (linear in cells, a proxy
 *  for non-zeros) and seconds (quadratic in cells: exact kNN).
 *  Doublet detection (scrublet defaults, sclab dev24 sparse PCA): MCA D0 after QC, PCA,
 *  37,947 cells, 1,003 -> 1,980 MB wasm, 218 s (Pyodide under node, 2090bd2, 2026-12-02).
 *  dev23 was +2,590 MB, 422 s.
 *  Differential expression (wilcoxon, leiden, 27 groups, sclab dev25): MCA D0, 37,947 cells,
 *  262 s; time only (per-gene rank tests: linear in cells, exponent 1). */
const STEP_MODELS: Record<string, { cells: number; extra_bytes: number; seconds: number; exponent?: number }> = {
  doublet_detection: { cells: 37_947, extra_bytes: (1980 - 1003) * 2 ** 20, seconds: 218 },
  neighbors: { cells: NEIGHBORS_REF[0], extra_bytes: 0, seconds: NEIGHBORS_REF[1] * CLIENT_MARGIN },
  differential_expression: { cells: 37_947, extra_bytes: 0, seconds: 262, exponent: 1 },
};

export interface StepEstimate {
  /** estimated wasm peak (current + extra); null when the step has no memory model */
  peak_bytes: number | null;
  /** ok: no line · warn: peak >= 75% of the limit · over: peak > limit (Run disabled) */
  level: Level;
  /** seconds when at least SLOW_HINT_SECONDS, else null */
  seconds: number | null;
}

/** From sclab's estimate (panel_state, dev26+): null when it has no model. `usedBytes`: the current wasm size. `runs`: sclab
 *  runs in one job, one after the other (UMAP 2D and 3D: 2): the time multiplies, the memory does not. */
export function fromSclab(r: { memory_bytes: number | null; seconds_hint: number | null }, usedBytes: number, runs = 1): StepEstimate | null {
  if (r.memory_bytes == null && r.seconds_hint == null) return null;
  const peak = r.memory_bytes != null ? usedBytes + r.memory_bytes : null;
  const max = memoryLimit();
  const level: Level = peak == null ? 'ok' : peak > max ? 'over' : peak >= 0.75 * max ? 'warn' : 'ok';
  const t = r.seconds_hint != null ? r.seconds_hint * runs : null;
  return { peak_bytes: peak, level, seconds: t != null && t >= SLOW_HINT_SECONDS ? t : null };
}

/** The app's own models, for a backend without sclab's estimate (the mock). null when the step has no model.
 *  `usedBytes`: the worker's current wasm size (memory event). */
export function stepEstimate(step: string, cells: number, usedBytes: number, runs = 1): StepEstimate | null {
  const m = STEP_MODELS[step];
  if (!m) return null;
  const ratio = cells / m.cells;
  const peak = m.extra_bytes ? usedBytes + m.extra_bytes * ratio : null;
  const max = memoryLimit();
  const level: Level = peak == null ? 'ok' : peak > max ? 'over' : peak >= 0.75 * max ? 'warn' : 'ok';
  const t = m.seconds * ratio ** (m.exponent ?? 2) * runs;
  return { peak_bytes: peak, level, seconds: t >= SLOW_HINT_SECONDS ? t : null };
}

/** DE result as .xlsx (result.xlsx): 22.6 MB for 27 contrasts x 8,804 genes = 237,708 rows (sclab dev25, 2026-12-02),
 *  about 95 bytes per table row. Size hint in the Export menu only. */
const XLSX_BYTES_PER_ROW = 95;

/** "23 MB" (decimal MB, like the measurement), '' when the row count is unknown. */
export function xlsxSizeText(rows: number | null | undefined): string {
  if (!rows || rows <= 0) return '';
  return `${Math.max(1, Math.round((rows * XLSX_BYTES_PER_ROW) / 1e6))}\u00a0MB`;
}
