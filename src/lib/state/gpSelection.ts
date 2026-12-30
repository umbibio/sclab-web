// Guided Pseudotime · Cells from selection (HANDOFF "Cells from selection"; StepPanel.dc.html cells_src / cells_snap,
// order_fit_src / order_fit_snap; LayoutB.dc.html ptSnapOf, ptRecorded): Cells, and Principal curve's Fit subset, take
// a snapshot of the Select tab's selection instead of a category. Pure helpers (no runes): the snapshot of a selection
// and of a recorded param, whether the selection changed since, its reasons, the params sent to sclab, the owner of
// sclab's selection reasons, and the History text.
// sclab (0.5.0.dev53): `cells_selection` / `order_fit_selection`, each None or {"filters", "shape", "mask", "not",
// "n"} in filter_rows' format without drop; a mask is a stored selection id (selection.store), recorded embedded as {"id",
// "n_obs", "bits"}. With the category key the subset is the intersection: Selection sends the selection, the category
// keys None. Session.run keeps every value passed, so leaving Selection sends `cells_selection: None` explicitly.
import { fmtCount } from '../nb';
import { recordedText, toFilterParams, type SclabFilter, type SclabSelection, type SclabShape, type Selection } from '../plot/select';

/** The subsets that take a selection: Cells, and Principal curve's fit subset. */
export type GpSub = 'cells' | 'order_fit';
export type GpSrc = 'category' | 'selection';

/** sclab's param of each subset. */
export const SEL_PARAM: Record<GpSub, 'cells_selection' | 'order_fit_selection'> = { cells: 'cells_selection', order_fit: 'order_fit_selection' };

/** A recorded mask: the stored id, or the bits sclab embeds in the history entry. */
export type RecordedMask = string | { id: string; n_obs: number; bits: string };

/** sclab's selection param (filter_rows' format without drop): the filters and one shape as code, or a stored mask. */
export interface GpSelParam {
  filters?: Record<string, SclabFilter>;
  shape?: SclabShape;
  mask?: RecordedMask;
  not?: SclabSelection;
  /** the cells it picked when taken (sclab warns when a replay matches another number) */
  n?: number;
}

/** What the step keeps of the selection: never followed live. */
export interface GpSnap {
  /** sent to sclab */
  param: GpSelParam;
  n: number;
  mode: 'code' | 'mask';
  /** the card's text: "total_counts ≥ 500 · lasso on UMAP" (the chip's summary) */
  summary: string;
  /** the selection it was taken from ('' unknown: never "changed") */
  sig: string;
  /** obs columns it reads (one removed: a reason) */
  cols: string[];
  /** its cells (1 = in) on the cells it was taken on, for the plot's greying; null: not known (a recorded param) */
  cells: Uint8Array | null;
}

/** Messages (HANDOFF "Cells from selection" · Reasons; mocked text). */
export const SNAP_EMPTY = 'Snapshot has 0\u00a0cells';
export const SNAP_COL_GONE = 'Selection uses a removed column';
export const NO_SNAP_CELLS = 'No cells selected';
export const NO_SNAP_FIT = 'Fit subset needs a selection snapshot';
export const MASK_NOTE = 'Recorded as a cell mask · replays only on this dataset';


/** A selection param that picks cells (sclab's _active): filters, a shape, a mask or a "not". */
export function isActive(p: unknown): p is GpSelParam {
  if (!p || typeof p !== 'object') return false;
  const q = p as GpSelParam;
  return (!!q.filters && Object.keys(q.filters).length > 0) || !!q.shape || !!q.mask || !!q.not;
}

/** FNV-1a of a mask, as text. */
function hashMask(m: ArrayLike<number>): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < m.length; i++) {
    h ^= m[i] & 1;
    h = Math.imul(h, 0x01000193);
  }
  return `${m.length}:${(h >>> 0).toString(16)}`;
}

/** The code form's identity: filters, shape and "not", as sent. */
const codeSig = (p: SclabSelection | GpSelParam) =>
  'c:' + JSON.stringify([p.filters && Object.keys(p.filters).length ? p.filters : {}, p.shape ?? null, ...(p.not ? [p.not] : [])]);

/** What the selection is now, to compare with a snapshot's: its code form, or (as mask) its cells. */
export function selSig(sel: Selection): string {
  const p = toFilterParams(sel);
  return 'mask' in p ? 'm:' + hashMask(p.mask) : codeSig(p);
}

/** The obs columns a selection param reads: its filters' and a shape's on obs axes, those in its "not" too. */
export function colsOf(p: GpSelParam | SclabSelection | null | undefined): string[] {
  if (!p) return [];
  const out = Object.keys(p.filters ?? {});
  const sh = p.shape;
  if (sh && !sh.basis) for (const d of sh.dims) if (typeof d === 'string' && !out.includes(d)) out.push(d);
  for (const c of colsOf(p.not)) if (!out.includes(c)) out.push(c);
  return out;
}

/** The stored id of a param's mask ('' none). */
export function maskId(p: GpSelParam | null | undefined): string {
  const m = p?.mask;
  return !m ? '' : typeof m === 'string' ? m : String(m.id ?? '');
}

/** The selection param of `sel` (filter params as selectRun.paramsOf makes them: as code, or a stored mask's id) with
 *  its count. */
export function paramOf(filterParams: Record<string, unknown>, n: number): GpSelParam {
  return { ...(filterParams as GpSelParam), n };
}

/** The snapshot of the selection `sel`, sent as `param`. */
export function snapOf(sel: Selection, param: GpSelParam, summary: string): GpSnap {
  return {
    param,
    n: sel.count,
    mode: param.mask ? 'mask' : 'code',
    summary,
    sig: selSig(sel),
    cols: colsOf(param),
    cells: sel.mask,
  };
}

/** The selection as History words: "total_counts ≥ 500 + lasso on UMAP" (as code) or "cell mask · 4,305 cells". */
export function selParamText(p: GpSelParam, basisName: (b: string) => string): string {
  if (p.mask) return ['cell mask', typeof p.n === 'number' ? fmtCount(p.n, 'cell') : ''].filter(Boolean).join(' · ');
  return recordedText(p as Record<string, unknown>, basisName);
}

/** A snapshot from a recorded param (a value sclab kept, e.g. after a workflow switch): its count, text and columns;
 *  no cells (no greying) and, as mask, no identity. null: not a selection. */
export function snapFromParam(p: unknown, basisName: (b: string) => string): GpSnap | null {
  if (!isActive(p)) return null;
  const mask = !!p.mask;
  return {
    param: p,
    n: typeof p.n === 'number' ? p.n : 0,
    mode: mask ? 'mask' : 'code',
    summary: mask ? 'cell mask' : recordedText(p as Record<string, unknown>, basisName),
    sig: mask ? '' : codeSig(p),
    cols: colsOf(p),
    cells: null,
  };
}

/** The card's text: "2,340 cells · total_counts ≥ 500 · lasso on UMAP". */
export const snapText = (s: GpSnap) => [fmtCount(s.n, 'cell'), s.summary].filter(Boolean).join(' · ');

/** The current selection differs from the snapshot (only while there is one). */
export function snapChanged(snap: GpSnap | null, cur: Selection | null): boolean {
  return !!snap && !!cur && !!snap.sig && selSig(cur) !== snap.sig;
}

/** Why a snapshot can't be used ('' = it can): no cells, or a column it reads is gone. */
export function snapReason(snap: GpSnap, obsNames: readonly string[]): string {
  if (!snap.n) return SNAP_EMPTY;
  const have = new Set(obsNames);
  return snap.cols.some((c) => !have.has(c)) ? SNAP_COL_GONE : '';
}

/** A subset's reason in Selection mode ('' none): no snapshot (Cells: "No cells selected", Fit subset: "Fit subset needs
 *  a selection snapshot"), else the snapshot's. */
export function subsetReason(sub: GpSub, snap: GpSnap | null, obsNames: readonly string[]): string {
  if (!snap) return sub === 'cells' ? NO_SNAP_CELLS : NO_SNAP_FIT;
  return snapReason(snap, obsNames);
}

/** The selection params to send: a subset's snapshot while its source is Selection (the fit subset: Principal curve
 *  only), else None (explicit: sclab keeps values passed earlier). */
export function selValues(s: {
  cells: { src: GpSrc; snap: GpSnap | null };
  fit: { src: GpSrc; snap: GpSnap | null };
  principal: boolean;
}): { cells_selection: GpSelParam | null; order_fit_selection: GpSelParam | null } {
  return {
    cells_selection: s.cells.src === 'selection' && s.cells.snap ? s.cells.snap.param : null,
    order_fit_selection: s.principal && s.fit.src === 'selection' && s.fit.snap ? s.fit.snap.param : null,
  };
}

/** Which subset sclab's reason `r` is about ('' neither): a missing column, a stored selection gone, or a stale mask
 *  of the Cells or the fit selection (sclab checks Cells first). */
export function selReasonOwner(r: string, cells: GpSelParam | null | undefined, fit: GpSelParam | null | undefined): GpSub | '' {
  const c = isActive(cells) ? cells : null;
  const f = isActive(fit) ? fit : null;
  let m = /^column '(.+)' not in adata\.obs$/.exec(r);
  if (m) return c && colsOf(c).includes(m[1]) ? 'cells' : f && colsOf(f).includes(m[1]) ? 'order_fit' : '';
  m = /^selection '(.+)' not in adata\.uns/.exec(r);
  if (m) return c && maskId(c) === m[1] ? 'cells' : f && maskId(f) === m[1] ? 'order_fit' : '';
  if (/^mask was made on \d+ cells, data has \d+$/.test(r)) return c?.mask ? 'cells' : f?.mask ? 'order_fit' : '';
  return '';
}

/** A Guided Pseudotime entry's params for History: each selection as words ("cells_selection=total_counts ≥ 500 +
 *  lasso on UMAP", "cells_selection=cell mask · 4,305 cells") and its category keys left out while unset; null: no
 *  selection in them. */
export function gpHistoryParams(p: Record<string, unknown> | null | undefined, basisName: (b: string) => string): Record<string, unknown> | null {
  if (!p || !(isActive(p.cells_selection) || isActive(p.order_fit_selection))) return null;
  const out: Record<string, unknown> = { ...p };
  for (const [prefix, key] of [
    ['cells', 'cells_selection'],
    ['order_fit', 'order_fit_selection'],
  ] as const) {
    const sel = p[key];
    if (!isActive(sel)) continue;
    if (out[`${prefix}_key`] == null) {
      delete out[`${prefix}_key`];
      delete out[`${prefix}_values`];
    }
    out[key] = selParamText(sel, basisName);
  }
  return out;
}
