// History rows for History & tables: the dataset's history (sclab records failed and cancelled runs too)
// merged with this session's own cancelled/failed attempts (a restore drops them from the dataset's history).
import type { HistoryEntry } from '../../backend';
import { fmtInt } from '../../state/clock.svelte';
import { selectionEntryText } from '../../plot/select';
import { columnEntryText, STEP_DROP_EMBEDDINGS, STEP_MAKE } from '../../state/columns';
import { UMAP_STEP } from '../../state/umapDims';
import { UMAP_HIDDEN, umapHistory } from '../../state/umapPresets';
import { columns } from '../../state/columns.svelte';
import { entryText } from '../../state/expression';
import { gpHistoryParams } from '../../state/gpSelection';
import { basisName, widthOf } from '../../state/plots.svelte';
import { pcHistory, pcRowParams } from '../../pcs';
import { dataset } from '../../state/dataset.svelte';
import { fmtSec, steps, type RunAttempt } from '../../state/steps.svelte';
import { rowStep } from '../../state/doubletMulti';
import { fileSegments, HistoryFile, HistoryResource, resourceSegments, segmentsText, type Segment } from '../../files';
import { files, historyFile, historyFiles } from '../../state/files.svelte';
import { OUTSIDE_STEP } from '../../state/labStrings';
import { isSctype, sctypeSegments } from '../../state/sctype';
import { geneInfoSegments, isGeneInfo } from '../../state/geneInfoStep';
import { geneInfoRunSegments, runFromParams } from '../../state/geneInfoRecords';
import { genomeShort } from '../../geneInfoGenomes';
import { historyLines, isSplit, splitRecord } from '../../splitGenomes';
import { genomeStore } from '../../state/genomes.svelte';
import { KEEP_DROP_STEP, keepDropEntryText } from '../../state/keepDrop';
import { startOverText } from '../../state/startOver';
import { geneLabels } from '../../state/geneLabels.svelte';
import { geneSetHistoryParams, skippedLines } from '../../geneSetSteps';
import { historyParams, PERIODIC_ENTRY, PERIODIC_STEP } from '../../periodic';
import { genomeName } from '../../state/geneSetSteps.svelte';
import { burstText, bursts, INFO_STEP, INFO_TEXT, INFO_TITLE } from '../../datasetInfo';

/** A gene param (its name says gene: gene, genes, marker_genes, gene_input): each known gene as "SAG1 (TGME49_233460)"
 *  (docs/contracts/gene-names.md §2); the entry keeps the id. sclab's Gene Expression records its option, the id then
 *  " - " and the annotation ("TGME49_233460 - SAG1 - ..."): the id is its first word. */
const isGeneParam = (k: string) => /(^|_)genes?($|_)/i.test(k);
function geneParamValue(v: unknown): unknown {
  const one = (x: unknown) => {
    if (typeof x !== 'string' || !geneLabels.index) return x;
    const id = geneLabels.index.has(x) ? x : x.split(' ')[0];
    return geneLabels.index.has(id) ? geneLabels.hist(id) : x;
  };
  return Array.isArray(v) ? v.map(one) : one(v);
}

export type RowStatus = 'success' | 'failed' | 'cancelled' | 'stopped';

export interface HistRow {
  id: string;
  /** 0 is the load row */
  n: number;
  /** the dataset History entry's index (null: the load row, or a session attempt not in the dataset's History) */
  index: number | null;
  step: string;
  params: string;
  /** `params` in parts: a file as its name (monospace) and fingerprint (muted, the full sha256 as tooltip) */
  parts: Segment[];
  status: RowStatus;
  time: string;
  shape: string;
  /** a later run of one job (UMAP 2D, then 3D; Doublet detection's methods): drawn as a pair under the row above */
  pair: boolean;
  /** Doublet detection: the label of the job's group ("Doublet detection · scrublet, doubletdetection"), on each of its rows */
  group?: string;
  /** the latest restore point sits right before this row's step */
  rp: boolean;
  /** end of the run, local time (tooltip of the Time cell) */
  at: string;
  error: string | null;
  /** a change made outside the app (a notebook): amber icon, "Not reproducible" under it */
  outside?: boolean;
}

export interface RowSource {
  entries: HistoryEntry[];
  attempts: RunAttempt[];
  /** the "load" row: where the data came from, and what the first read took */
  load: { params: string; secs: number | null; shape: [number, number] | null } | null;
  /** a step (and its workflow slot, when not the first) as a label */
  label: (step: string, slot?: string, slotLabel?: string) => string;
  duration: (i: number) => number | undefined;
  shapeAfter: (i: number) => [number, number] | undefined;
  /** the Jupyter root of the kernel in use (absolute): an Attach Metadata table inside it shows relative to it */
  root?: string | null;
  /** history index the latest restore point sits right before: it holds the state after the last successful row below it */
  restorePointAt: number | null;
  /** history entry `i` is a later run of a job (UMAP 2D, then 3D; Doublet detection's methods) */
  paired?: (i: number) => boolean;
  /** history entry `i`'s group label ('' none) */
  group?: (i: number) => string;
}

type Shape = [number, number] | null | undefined;

const key = (s: string) => s.trim().toLowerCase().replace(/[\s-]+/g, '_');
const fmtShape = (s: Shape) => (s ? `${fmtInt(s[0])} × ${fmtInt(s[1])}` : '—');
const fmtAt = (iso: string | null | undefined) => (iso && !Number.isNaN(Date.parse(iso)) ? new Date(iso).toLocaleString() : '');

/** A value History shows raw up to BIG characters; past that: "[1,204 items]", "{12 keys}", or the text cut ("…"). */
const BIG = 2000;
function bigValue(v: unknown): string | null {
  if (Array.isArray(v) && v.length > 200) return `[${fmtInt(v.length)} items]`;
  if (typeof v === 'string') return v.length > BIG ? `${v.slice(0, 200)}…` : null;
  if (!v || typeof v !== 'object' || v instanceof HistoryFile || v instanceof HistoryResource) return null;
  let n = 0;
  try {
    n = JSON.stringify(v)?.length ?? 0;
  } catch {
    n = Infinity;
  }
  if (n <= BIG) return null;
  return Array.isArray(v) ? `[${fmtInt(v.length)} items]` : `{${fmtInt(Object.keys(v).length)} keys}`;
}

function fmtValue(v: unknown): string {
  const big = bigValue(v);
  if (big !== null) return big;
  if (v === null || v === undefined) return 'None';
  if (typeof v === 'boolean') return v ? 'True' : 'False';
  if (Array.isArray(v)) {
    if (v.length === 2 && v.every((x) => typeof x === 'number')) return `${v[0]}–${v[1]}`;
    return `[${v.map(fmtValue).join(', ')}]`;
  }
  if (v instanceof HistoryFile) return segmentsText(fileSegments(v));
  if (v instanceof HistoryResource) return segmentsText(resourceSegments(v));
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

/** "min_counts=50, min_genes=5", or "defaults" without parameters; a file (History's HistoryFile) as "meta.csv · 3f2a9c1d",
 *  in parts: the name monospace, the fingerprint muted. */
export function fmtParamSegments(p: Record<string, unknown> | null | undefined): Segment[] {
  const e = Object.entries(p ?? {});
  if (!e.length) return [{ text: 'defaults' }];
  return e.flatMap(([k, v], i): Segment[] => [
    ...(i ? [{ text: ', ' }] : []),
    ...(v instanceof HistoryFile ? fileSegments(v) : v instanceof HistoryResource ? resourceSegments(v) : [{ text: `${k}=${fmtValue(isGeneParam(k) ? geneParamValue(v) : v)}` }]),
  ]);
}
export const fmtParams = (p: Record<string, unknown> | null | undefined): string => segmentsText(fmtParamSegments(p));

const plain = (text: string | null): Segment[] | null => (text === null ? null : [{ text }]);

/** Gene sets' and Enrichment's params short (geneSetHistoryParams), the step found by its name whatever the entry
 *  records (sclab: the description, "Gene Set Scores"; the mock's "Gene-set enrichment"). */
function gsSegments(step: string, p: Record<string, unknown> | null | undefined): Segment[] | null {
  const name = steps.list.find((x) => x.name === step || x.description === step || x.label === step)?.name ?? step;
  const short = geneSetHistoryParams(name, p, genomeName);
  if (!short) return null;
  const skipped = skippedLines(p, (id) => genomeShort(genomeStore.reg, id));
  return [...fmtParamSegments(short), ...skipped.flatMap((text): Segment[] => [{ text: ', ', br: true }, { text }])];
}

/** An embedding's name in an entry's text: the one recorded when it ran, else as it reads now. */
const namer = (names: Record<string, string> | undefined) => (key: string): string => names?.[key] ?? basisName(key);

/** Any other step's params, one by one (a PC subset's key named: pcRowParams). */
const restSegments = (step: string, p: Record<string, unknown> | null | undefined, root?: string | null, name = namer(undefined)): Segment[] =>
  fmtParamSegments(gpHistoryParams(p, name) ?? tablePath(step, historyFiles(p), root));

/** What a row's text reads of its entry. */
type RowEntry = { slot?: string | null; shape_before?: [number, number] | null; names?: Record<string, string> };

/** A row's params in parts (rowParams as text): the selection steps as words ("keep · 2,340 cells · leiden 0–3 + lasso on
 *  UMAP"; a Keep / Drop slot's run, `e` its entry with a slot: "in_bam_qc is true · 71 of 300 cells"), Layer roles and
 *  Transform layer ("analyze with logcounts · raw counts: counts", "counts ← rebuild(logcounts) · 6,558 exact"), else
 *  Attach gene info ("TGME49_genes.tsv · 3f2a9c1d · 3 columns · 18,204 of 20,113 matched"), else
 *  fmtParams (Guided Pseudotime's selections as words: "cells_selection=total_counts ≥ 500 + lasso on UMAP"; any step's
 *  files, a library file or a run's sclab dev74 file record, as "meta.csv · 3f2a9c1d": historyFiles). */
export const rowParamSegments = (step: string, p: Record<string, unknown> | null | undefined, root?: string | null, e?: RowEntry): Segment[] => {
  const name = namer(e?.names);
  return (
  plain(step === INFO_TITLE || step === INFO_STEP ? burstText([{ params: p }]) : null) ??
  plain(step === KEEP_DROP_STEP && e?.slot ? keepDropEntryText(p, e.shape_before?.[0], name) : null) ??
  plain(outsideText(step, p)) ??
  plain(startOverText(step, p)) ??
  plain((step === PERIODIC_ENTRY || step === PERIODIC_STEP) && p ? historyParams(p) : null) ??
  plain(selectionEntryText(step, p, name) ?? columnEntryText(step, p, step === STEP_MAKE && p ? columns.categoryCount(p.axis === 'var' ? 'var' : 'obs', String(p.column)) : undefined) ?? entryText(step, p)) ??
  (isSctype(step) && p ? sctypeSegments(p, historyFile(p.markers_path)) : null) ??
  (isGeneInfo(step) && p ? geneInfoRowSegments(p) : null) ??
  (isSplit(step) && p ? splitRowSegments(p) : null) ??
  plain(step === STEP_DROP_EMBEDDINGS && Array.isArray(p?.keys) ? (p.keys as string[]).map(name).join(', ') : null) ??
  umapSegments(step, p, root) ??
  gsSegments(step, p) ??
  plain(pcHistory(step, p, widthOf(dataset.summary, 'X_pca'))) ??
  restSegments(step, pcRowParams(p) ?? p, root, name)
  );
};

/** UMAP's presets (sclab dev123): "tight · min. distance 0.2", or "3 presets · default, tight, loose" with a line per
 *  preset. Default and Custom show their params as any step's, without the preset's record. */
function umapSegments(step: string, p: Record<string, unknown> | null | undefined, root?: string | null): Segment[] | null {
  if (key(step) !== UMAP_STEP || !p || !('preset' in p)) return null;
  const h = umapHistory(p);
  if (!h) return restSegments(step, Object.fromEntries(Object.entries(p).filter(([k]) => !UMAP_HIDDEN.includes(k))), root);
  return [{ text: h.head }, ...h.lines.flatMap((text): Segment[] => [{ text: ', ', br: true }, { text }])];
}

/** Attach gene info's params (specs gene-aliases.md §7): a run with provenance (sclab dev113+, an alias table or a
 *  genome) as one line for its genome ("GRCh38 · Ensembl 116 3f2a9c1d (aligned to Ensembl 110) · 3 columns · 5,720
 *  tagged · 201 renamed · …"; a hosted
 *  table is one whose file in Files carries the hosted meta); an earlier entry (a plain table) as before. */
function geneInfoRowSegments(p: Record<string, unknown>): Segment[] {
  const file = historyFile(p.path, undefined, { file: p.path_file, sha256: p.path_sha256 });
  if (!p.provenance || typeof p.provenance !== 'object') return geneInfoSegments(p, file);
  const r = runFromParams(p);
  const sha = file?.sha256 ?? r.pathSha ?? '';
  return geneInfoRunSegments(r, { genome: genomeShort(genomeStore.reg, r.genome), file, hosted: !!(sha && files.bySha.get(sha)?.meta?.hosted) });
}

/** Split genomes' params (specs split-genomes.md §4): a line per prefix, "GRCh38_ → GRCh38 · 59,886 genes". */
const splitRowSegments = (p: Record<string, unknown>): Segment[] =>
  historyLines(genomeStore.reg, splitRecord(p)).flatMap((l, i): Segment[] => [...(i ? [{ text: ', ', br: true }] : []), ...(l.prefix ? [{ text: l.prefix, mono: true }] : []), { text: l.text }]);

/** A row's params as plain text ("meta.csv · 3f2a9c1d, on=barcode"): copies, exports. */
export const rowParams = (step: string, p: Record<string, unknown> | null | undefined, root?: string | null, e?: RowEntry): string =>
  segmentsText(rowParamSegments(step, p, root, e));

/** A row's `params` and `parts`. */
const paramsOf = (step: string, p: Record<string, unknown> | null | undefined, root?: string | null, e?: RowEntry) => {
  const parts = rowParamSegments(step, p, root, e);
  return { params: segmentsText(parts), parts };
};

/** A change made outside the app (sclab_web.live): what changed ("obs +2 columns (cluster2, score) · obsm +X_new · X
 *  unchanged"), after the notebook's note when it left one. */
export function outsideText(step: string, p: Record<string, unknown> | null | undefined): string | null {
  if (step !== OUTSIDE_STEP) return null;
  const changes = typeof p?.changes === 'string' ? p.changes : '';
  const note = typeof p?.note === 'string' && p.note ? p.note : '';
  return [note, changes].filter(Boolean).join(' · ');
}

/** Attach Metadata on a kernel records the table's absolute path (the code view replays it on that machine); the row
 *  shows it under the Jupyter root: "data/pbmc/metadata.csv", ".sclab/uploads/metadata.csv". Any other path stays. */
export function tablePath(step: string, p: Record<string, unknown> | null | undefined, root?: string | null): Record<string, unknown> | null | undefined {
  const path = p?.path;
  if (!root || typeof path !== 'string' || key(step) !== 'attach_metadata') return p;
  const base = root.replace(/\/+$/, '');
  return path.startsWith(`${base}/`) ? { ...p, path: path.slice(base.length + 1) } : p;
}

const isInfo = (e: HistoryEntry | undefined) => !!e && (e.step === INFO_TITLE || e.step === INFO_STEP);

const statusOf = (e: HistoryEntry): RowStatus => {
  const s = e.status as string | undefined;
  return s === 'failed' || s === 'cancelled' ? s : 'success';
};

export function historyRows(src: RowSource): HistRow[] {
  const { entries, attempts } = src;
  // An attempt the dataset's history carries too shows as that entry (the first unmatched one of the same step
  // and status at or after the attempt's position); the attempt then only supplies the duration.
  const matched = new Map<number, RunAttempt>();
  const used = new Set<RunAttempt>();
  for (const a of attempts) {
    for (let j = Math.max(0, a.at); j < entries.length; j++) {
      if (matched.has(j) || statusOf(entries[j]) !== a.status || key(entries[j].step) !== key(a.step)) continue;
      matched.set(j, a);
      used.add(a);
      break;
    }
  }
  const pending = attempts.filter((a) => !used.has(a)).sort((a, b) => a.at - b.at);

  // the restore point holds the state after the last successful entry before it (the load row when there is none)
  let rpIndex = -1;
  if (src.restorePointAt !== null) {
    for (let i = Math.min(src.restorePointAt, entries.length) - 1; i >= 0; i--) {
      if (statusOf(entries[i]) === 'success') {
        rpIndex = i;
        break;
      }
    }
  }
  const rows: HistRow[] = [];
  let shape: Shape = src.load?.shape ?? null;
  if (src.load) {
    rows.push({
      id: 'load',
      index: null,
      n: 0,
      step: 'load',
      params: src.load.params,
      parts: [{ text: src.load.params }],
      status: 'success',
      time: src.load.secs != null ? fmtSec(src.load.secs) : '—',
      shape: fmtShape(src.load.shape),
      pair: false,
      rp: src.restorePointAt !== null && rpIndex < 0,
      at: '',
      error: null,
    });
  }
  const push = (r: Omit<HistRow, 'n' | 'shape'>, own: Shape) => {
    // a cancelled or failed run changed nothing: the shape stays as it was
    if (r.status === 'success') shape = own ?? null;
    rows.push({ ...r, n: src.load ? rows.length : rows.length + 1, shape: fmtShape(r.status === 'success' ? own : (own ?? shape)) });
  };
  const emitAttempts = (upTo: number) => {
    while (pending.length && pending[0].at <= upTo) {
      const a = pending.shift()!;
      push(
        { id: `a${rows.length}`, index: null, step: a.step === INFO_STEP ? INFO_TEXT.historyStep : rowStep(src.label(a.step, a.slot), a.step, a.params), ...paramsOf(a.step, a.params, src.root, a), status: a.status, time: fmtSec(a.secs), pair: false, rp: false, at: fmtAt(a.time), error: a.error },
        null,
      );
    }
  };
  // Edit Dataset Info: a burst of saves (consecutive, at most 5 min apart) is one row, "Edit dataset info · title,
  // license, 3 sample fields" (docs/contracts/dataset-info.md §6); the entries stay as they are (replay is exact)
  const burstOf = new Map<number, number[]>();
  for (const g of bursts(entries)) if (isInfo(entries[g[0]])) burstOf.set(g[0], g);
  const inBurst = new Set([...burstOf.values()].flatMap((g) => g.slice(1)));
  entries.forEach((e, i) => {
    emitAttempts(i);
    if (inBurst.has(i)) return;
    const st = statusOf(e);
    const g = burstOf.get(i);
    if (g && st === 'success') {
      const last = g[g.length - 1];
      const secs = g.map((j) => matched.get(j)?.secs ?? src.duration(j)).reduce<number | undefined>((a, b) => (b == null ? a : (a ?? 0) + b), undefined);
      const text = burstText(g.map((j) => entries[j]));
      push(
        { id: `e${i}`, index: last, step: INFO_TEXT.historyStep, params: text, parts: [{ text }], status: st, time: secs != null ? fmtSec(secs) : '—', pair: false, rp: g.includes(rpIndex), at: fmtAt(entries[last].time ?? matched.get(last)?.time), error: null },
        entries[last].shape_after ?? src.shapeAfter(last),
      );
      return;
    }
    const a = matched.get(i);
    const secs = a?.secs ?? src.duration(i);
    push(
      {
        id: `e${i}`,
        index: i,
        step: isInfo(e) ? INFO_TEXT.historyStep : rowStep(src.label(e.step, e.slot, e.slot_label), e.step, e.params),
        ...paramsOf(e.step, e.params, src.root, e),
        status: st,
        time: secs != null ? fmtSec(secs) : '—',
        pair: !!src.paired?.(i) && st === 'success',
        ...(st === 'success' && src.group?.(i) ? { group: src.group(i) } : {}),
        rp: i === rpIndex,
        at: fmtAt(e.time ?? a?.time),
        error: e.error ?? a?.error ?? null,
        ...(e.step === OUTSIDE_STEP ? { outside: true } : {}),
      },
      e.shape_after ?? (st === 'success' ? src.shapeAfter(i) : undefined),
    );
  });
  emitAttempts(Infinity);
  return rows;
}

/** The entries that count: cancelled and failed runs stay out of exports (sclab's generated code skips them). */
export const successful = (entries: HistoryEntry[]) => entries.filter((e) => statusOf(e) === 'success');
