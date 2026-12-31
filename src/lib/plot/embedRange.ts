// Range filters on embedding coordinates (docs/contracts/range-filters.md; sclab 0.5.0.dev78): the filter key
// "obsm:<key>:<dim>" (dim from 0) takes between, ge or le beside obs columns. Pure: the key's parts, the axis names the
// plots use counting from 1 ("UMAP 1", "PC 1", "t-SNE 1"), the texts of a range ("UMAP 1 2.1–5.4", "UMAP 1 ≥ 2.1",
// "UMAP 2 ≤ 3.2"), the precision (3 significant figures of the axis span) and the out-of-range message ("UMAP 1 runs
// from −8.2 to 12.4"). The raw key is for tooltips only.

import { subsetPcs } from '../pcs.ts';
import { altUmap } from '../state/umapPresets.ts';

export const OBSM_PREFIX = 'obsm:';

/** The filter key of component `dim` (0-based) of the embedding `key`. */
export const embedColumn = (key: string, dim: number): string => `${OBSM_PREFIX}${key}:${dim}`;

/** The embedding and component a filter key names, or null (an obs column or a malformed key). */
export function parseEmbedColumn(column: string): { key: string; dim: number } | null {
  const m = /^obsm:(.+):(\d+)$/.exec(column);
  return m ? { key: m[1], dim: Number(m[2]) } : null;
}

export const isEmbedColumn = (column: string): boolean => parseEmbedColumn(column) !== null;

/** An embedding key as the axis names say it: "X_umap" and sclab's "X_2Dumap" → "UMAP", "X_3Dumap" → "UMAP 3D", "X_pca" → "PC",
 *  "X_tsne" → "t-SNE"; any other key: drop "X_" ("X_diffmap" → "diffmap"). */
export function axisBase(key: string): string {
  const alt = altUmap(key); // an alt preset's copy: "UMAP · tight"
  if (alt) return `${axisBase(alt.main)} · ${alt.preset}`;
  const k = key.replace(/^X_/i, '');
  const m = /^(?:(2D|3D))?(umap|tsne|pca)$/i.exec(k);
  if (!m) return k || key;
  const kind = m[2].toLowerCase();
  const word = kind === 'umap' ? 'UMAP' : kind === 'tsne' ? 't-SNE' : 'PC';
  return m[1]?.toUpperCase() === '3D' ? `${word} 3D` : word;
}

/** "UMAP 1": component `dim` (0-based) counted from 1. */
export function axisLabel(key: string, dim: number): string {
  const pcs = subsetPcs(key); // a PC subset's components keep their PCA numbers
  if (pcs) return `PC ${pcs[dim] ?? dim + 1}`;
  const alt = altUmap(key);
  return alt ? `${axisBase(alt.main)} ${dim + 1} · ${alt.preset}` : `${axisBase(key)} ${dim + 1}`;
}

/** The label of a filter key ("obsm:X_umap:0" → "UMAP 1"); an obs column stays as it is. */
export function columnLabel(column: string): string {
  const e = parseEmbedColumn(column);
  return e ? axisLabel(e.key, e.dim) : column;
}

/** The step that makes an embedding, for "Needs UMAP · run it first": "UMAP", "PCA", "t-SNE", else the key. */
export function stepOf(key: string): string {
  if (altUmap(key)) return 'UMAP';
  const k = key.replace(/^X_/i, '').replace(/^(2D|3D)/i, '').toLowerCase();
  return k === 'umap' ? 'UMAP' : k === 'pca' ? 'PCA' : k === 'tsne' ? 't-SNE' : key;
}

/** Decimals that show 3 significant figures of an axis span (a span of 20.6: 1, of 2.06: 2, of 206: 0). */
export function spanDp(span: number): number {
  if (!Number.isFinite(span) || span <= 0) return 2;
  return Math.max(0, Math.min(8, 2 - Math.floor(Math.log10(span))));
}

/** `v` rounded to `dp` decimals. */
export const roundDp = (v: number, dp: number): number => +v.toFixed(dp);

/** "2.1", "−1.0" (a true minus; `dp` decimals, no thousands separator). */
export function fmtEmbed(v: number, dp: number): string {
  const s = Math.abs(v).toFixed(dp);
  return v < 0 && +s !== 0 ? `−${s}` : s;
}

/** The values of a range: "2.1–5.4", "≥ 2.1", "≤ 3.2" (a missing end: that side open). */
export function rangeValue(lo: number | null, hi: number | null, dp: number): string {
  if (lo != null && hi != null) return `${fmtEmbed(lo, dp)}–${fmtEmbed(hi, dp)}`;
  if (lo != null) return `≥ ${fmtEmbed(lo, dp)}`;
  if (hi != null) return `≤ ${fmtEmbed(hi, dp)}`;
  return '';
}

/** The range as text: "UMAP 1 2.1–5.4", "UMAP 1 ≥ 2.1", "UMAP 2 ≤ 3.2". */
export function rangeText(label: string, lo: number | null, hi: number | null, dp: number): string {
  const v = rangeValue(lo, hi, dp);
  return v ? `${label} ${v}` : label;
}

/** A recorded sclab filter on an embedding key as text (History, the slot's lines): between, ge or le; '' for others.
 *  The decimals follow the values themselves (up to 3). */
export function filterRangeText(column: string, f: Record<string, unknown>): string {
  const label = columnLabel(column);
  const dp = (...v: number[]) => Math.min(3, Math.max(0, ...v.map((x) => (String(x).split('.')[1] ?? '').length)));
  if (Array.isArray(f.between) && f.between.length === 2) {
    const [a, b] = f.between.map(Number);
    return rangeText(label, a, b, dp(a, b));
  }
  if (f.ge != null) return rangeText(label, Number(f.ge), null, dp(Number(f.ge)));
  if (f.le != null) return rangeText(label, null, Number(f.le), dp(Number(f.le)));
  return '';
}

/** The field error of a value outside the axis: "UMAP 1 runs from −8.2 to 12.4". */
export function outOfRange(label: string, min: number, max: number): string {
  const dp = spanDp(max - min);
  return `${label} runs from ${fmtEmbed(min, dp)} to ${fmtEmbed(max, dp)}`;
}

/** The error of a typed value against the axis range ('' when it is within or not a finite number). */
export function rangeError(label: string, value: number, min: number | null, max: number | null): string {
  if (!Number.isFinite(value) || min == null || max == null) return '';
  return value < min || value > max ? outOfRange(label, min, max) : '';
}

/** "Needs UMAP · run it first": the muted line of a slot whose embedding is missing. */
export const needsEmbedding = (key: string): string => `Needs ${stepOf(key)} · run it first`;

/** The dimmed Select card whose embedding has gone: "X_umap is gone · rerun UMAP or remove this filter". */
export const embeddingGone = (key: string): string => `${key} is gone · rerun ${stepOf(key)} or remove this filter`;

/** A drawn range's ends in order, rounded to the precision of the axis span (`ext`: the axis's min and max); null when
 *  the rounding leaves no width or an end is not a number. */
export function roundedRange(a: number, b: number, ext: [number, number] | null): [number, number] | null {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  const dp = ext ? spanDp(ext[1] - ext[0]) : 2;
  const lo = roundDp(Math.min(a, b), dp);
  const hi = roundDp(Math.max(a, b), dp);
  return lo < hi ? [lo, hi] : null;
}
