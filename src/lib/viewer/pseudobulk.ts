// The viewer tier's pseudobulk DE (layouts/specs/viewer-first-slice.md §2): which columns can be the Samples column,
// samples per side as sclab counts them (viewer_temp.py `_sides`: the same numbers), the contrasts that can run, and
// the estimate (sclab's `estimate()` models, the browser's factors). Pure.

export type PseudobulkMethod = 'limma' | 'edger' | 'deseq2';
export const PSEUDOBULK: readonly PseudobulkMethod[] = ['limma', 'edger', 'deseq2'];
export const isPseudobulk = (m: string): m is PseudobulkMethod => (PSEUDOBULK as readonly string[]).includes(m);
/** the optional feature (and the port's name) of each method */
export const PACKAGE: Record<PseudobulkMethod, string> = { limma: 'pylimma', edger: 'edgepython', deseq2: 'pydeseq2' };
/** the method's name as shown (and in file names) */
export const METHOD_NAME: Record<PseudobulkMethod, string> = { limma: 'limma', edger: 'edgeR', deseq2: 'DESeq2' };
/** sclab's min_cells_per_group: a smaller group is left out, also of "rest" */
export const MIN_CELLS = 30;
export const MIN_SAMPLES = 2;

const SAMPLE_WORDS = new Set(['sample', 'donor', 'patient', 'subject', 'individual', 'replicate', 'rep', 'animal', 'mouse', 'library', 'batch']);

/** A column whose name, or a part of it split at `_ . -` or space, says it names samples (case ignored). */
export function isSampleName(name: string): boolean {
  const n = name.toLowerCase();
  return n === 'orig.ident' || SAMPLE_WORDS.has(n) || n.split(/[_. -]+/).some((p) => SAMPLE_WORDS.has(p));
}

/** A categorical column: a code per cell (outside 0..names.length-1: missing) and the names. */
export interface Codes {
  codes: ArrayLike<number>;
  names: string[];
}

export type Why = 'cells' | 'samples';

/** One contrast: the condition (a group's code) and the reference side, as sclab aggregates them. */
export interface Contrast {
  group: string;
  cells: number;
  refCells: number;
  samples: number;
  refSamples: number;
  why: Why | null;
}

/** Each of `conditions` vs `ref` (null: every other group). Cells without a sample or a group are left out; a group
 *  under MIN_CELLS cells is left out (also of the rest); a side's samples are its (sample, group) pairs. */
export function countContrasts(groups: Codes, sample: Codes, conditions: readonly number[], ref: number | null): { contrasts: Contrast[]; withoutSample: number } {
  const g = groups.names.length;
  const k = sample.names.length;
  const cells = new Array<number>(g).fill(0);
  const seen = Array.from({ length: g }, () => new Set<number>());
  let withoutSample = 0;
  for (let i = 0; i < groups.codes.length; i++) {
    const a = groups.codes[i];
    if (a < 0 || a >= g) continue;
    const s = sample.codes[i];
    if (s < 0 || s >= k) {
      withoutSample++;
      continue;
    }
    cells[a]++;
    seen[a].add(s);
  }
  const kept = cells.map((n) => n >= MIN_CELLS);
  const contrasts = conditions.map((c): Contrast => {
    const others = ref === null ? cells.map((_, i) => i).filter((i) => i !== c && kept[i]) : [ref];
    const refCells = others.reduce((n, i) => n + cells[i], 0);
    const refSamples = others.reduce((n, i) => n + (kept[i] ? seen[i].size : 0), 0);
    const n = cells[c];
    const samples = seen[c].size;
    const why: Why | null = n < MIN_CELLS || refCells < MIN_CELLS ? 'cells' : samples < MIN_SAMPLES || refSamples < MIN_SAMPLES ? 'samples' : null;
    return { group: groups.names[c], cells: n, refCells, samples, refSamples, why };
  });
  return { contrasts, withoutSample };
}

/** The selection as a two-group column: the selected cells, the rest. */
export function selectionCodes(mask: ArrayLike<number>, selection: string, rest: string): Codes {
  const codes = new Uint8Array(mask.length);
  for (let i = 0; i < mask.length; i++) codes[i] = mask[i] ? 0 : 1;
  return { codes, names: [selection, rest] };
}

/** sclab's `estimate()` models of the pseudobulk methods (sclab/_estimate_coef.py): bytes and seconds, and the browser's
 *  factors (_estimate.py `wasm`). */
const MODELS: Record<PseudobulkMethod, { mem: [number, number]; time: { one?: number; nnz?: number; varsS?: number; varsSc?: number }; wasm: [number, number] }> = {
  limma: { mem: [6.917e7, 39.86], time: { nnz: 5.717e-8, varsS: 9.123e-6 }, wasm: [1.5, 3.0] },
  edger: { mem: [9.464e7, 39.38], time: { nnz: 4.391e-8, varsS: 5.147e-5 }, wasm: [1.5, 3.0] },
  deseq2: { mem: [1.861e7, 37.83], time: { one: 18.47, varsSc: 1.344e-4 }, wasm: [1.1, 1.0] },
};
/** DESeq2 is never shown faster than this (viewer-first-slice.md §7, proposed) */
export const DESEQ2_FLOOR_SECS = 40;
/** the share of stored values assumed in a sparse counts matrix (the page doesn't read it before the run) */
export const SPARSE_DENSITY = 0.1;

export interface Shape {
  cells: number;
  genes: number;
  sparse: boolean;
  /** the Group by column's groups (the selection: 2) */
  groups: number;
  /** the Samples column's values */
  samples: number;
  contrasts: number;
}

export function pseudobulkNeed(method: PseudobulkMethod, s: Shape): { secs: number; bytes: number } {
  const m = MODELS[method];
  const nnz = s.cells * s.genes * (s.sparse ? SPARSE_DENSITY : 1);
  const pb = s.groups * s.samples;
  const secs = (m.time.one ?? 0) + (m.time.nnz ?? 0) * nnz + (m.time.varsS ?? 0) * s.genes * pb + (m.time.varsSc ?? 0) * s.genes * pb * s.contrasts;
  const t = secs * m.wasm[1];
  return { secs: method === 'deseq2' ? Math.max(DESEQ2_FLOOR_SECS, t) : t, bytes: (m.mem[0] + m.mem[1] * nnz) * m.wasm[0] };
}

/** An optional feature of the build's manifest: its download, and (newer builds) each file of it. */
export interface BundleFeature {
  bytes: number;
  files?: Record<string, number>;
}

/** The bytes `feature` still has to load: its files not in a loaded feature's (without file sizes: all of it). */
export function bytesToLoad(bundle: Record<string, BundleFeature>, feature: string, loaded: readonly string[]): number {
  const f = bundle[feature];
  if (!f || loaded.includes(feature)) return 0;
  if (!f.files) return f.bytes;
  const have = new Set(loaded.flatMap((l) => Object.keys(bundle[l]?.files ?? {})));
  return Object.entries(f.files).reduce((n, [key, size]) => n + (have.has(key) ? 0 : size), 0);
}
