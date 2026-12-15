// Expression data (designer's spec 2026-12-15): which matrix is X and which holds the counts, for files with no X or no
// counts layer. The size check's "Expression data" section (options, defaults, the note under Counts, the choice Open
// sends), the Expression data step's history text and the "Needs counts" reason. Pure: no stores, testable in node.
import type { CountsChoice, ExpressionChoice, ExpressionInfo, ExpressionNote, LayerKind } from '../backend/protocol';

/** The Expression data step (rpc expression.py): its name and history key. */
export const EXPR_STEP = 'set_expression';
/** The reason the backend gives the steps that need counts while Counts is None. */
export const NEEDS_COUNTS = 'Needs counts · set them in Expression data';
export const NEEDS_COUNTS_HEAD = 'Needs counts · ';
export const NEEDS_COUNTS_LINK = 'set them in Expression data';
/** The earlier-step mark's tooltip after the Expression data step ran. */
export const EXPR_TIP = 'Ran before Expression data changed · rerun to update';

/** The reason links to the Expression data step. */
export const isNeedsCounts = (msg: string | null | undefined): boolean => msg === NEEDS_COUNTS;

const fmt = (n: number) => n.toLocaleString('en-US');

/** A select's option: `value` is a string key ("" for X; counts: "layer:<name>", "rebuild:<name>", "none"). */
export interface Option {
  value: string;
  label: string;
}

/** "logcounts · Log-normalized · reversible" */
export const layerLabel = (l: LayerKind) => `${l.name} · ${l.label}`;

/** Use as X: X (when the file has one, key ""), then every layer. */
export function xOptions(info: ExpressionInfo): Option[] {
  return info.layers.map((l) => ({ value: l.name === 'X' && info.has_x ? '' : l.name, label: layerLabel(l) }));
}

/** Counts: the integer layers, Rebuild from each reversible matrix (X included), None. */
export function countsOptions(info: ExpressionInfo): Option[] {
  const ints = info.layers.filter((l) => l.kind === 'counts' && !(l.name === 'X' && info.has_x));
  const rev = info.layers.filter((l) => l.kind === 'lognorm_reversible');
  return [
    ...ints.map((l) => ({ value: `layer:${l.name}`, label: `${l.name} · Integer counts` })),
    ...rev.map((l) => ({ value: `rebuild:${l.name}`, label: `Rebuild from ${l.name}` })),
    { value: 'none', label: 'None' },
  ];
}

/** A counts choice as its key ("layer:raw", "rebuild:logcounts", "none"), as the step's Counts values. */
export function countsKey(c: CountsChoice): string {
  if ('layer' in c) return `layer:${c.layer}`;
  if ('rebuild' in c) return `rebuild:${c.rebuild}`;
  return 'none';
}

/** The key back to a choice; `keepExact` only for a rebuild. */
export function countsFromKey(key: string, keepExact = false): CountsChoice {
  if (key.startsWith('layer:')) return { layer: key.slice(6) };
  if (key.startsWith('rebuild:')) return keepExact ? { rebuild: key.slice(8), keep_exact: true } : { rebuild: key.slice(8) };
  return { none: true };
}

/** The section's state: the two keys and the checkbox. */
export interface ExprForm {
  x: string;
  counts: string;
  keepExact: boolean;
}

/** The defaults the backend chose (its rules: the designer's), as form keys. */
export function defaultForm(info: ExpressionInfo): ExprForm {
  return { x: info.default_x ?? '', counts: countsKey(info.default_counts), keepExact: false };
}

/** The reversible matrix a rebuild key names, if any. */
export function rebuildSource(info: ExpressionInfo, key: string): LayerKind | null {
  if (!key.startsWith('rebuild:')) return null;
  const name = key.slice(8);
  return info.layers.find((l) => l.name === name) ?? null;
}

/** Cells that invert exactly, of all, for a rebuild key: null when unknown. */
export function exactOf(info: ExpressionInfo, key: string): { exact: number; cells: number; estimated: boolean } | null {
  const l = rebuildSource(info, key);
  if (!l || l.n_exact == null || l.n_cells == null) return null;
  return { exact: l.n_exact, cells: l.n_cells, estimated: !!l.exact_estimated };
}

/** The muted line under Counts: "All 8,057 cells exact", "6,505 of 8,057 cells exact · the rest rounded" (estimated
 *  from a sample: "About 6,505 of …"), "Steps that need counts are off"; null for a layer. */
export function countsNote(info: ExpressionInfo, key: string): string | null {
  if (key === 'none') return 'Steps that need counts are off';
  const e = exactOf(info, key);
  if (!e) return null;
  if (e.exact >= e.cells) return `All ${fmt(e.cells)} cells exact`;
  return `${e.estimated ? 'About ' : ''}${fmt(e.exact)} of ${fmt(e.cells)} cells exact · the rest rounded`;
}

/** "Keep only the 6,505 exact cells" for a partial rebuild, else null (no checkbox). */
export function keepExactLabel(info: ExpressionInfo, key: string): string | null {
  const e = exactOf(info, key);
  return e && e.exact < e.cells && e.exact > 0 ? `Keep only the ${fmt(e.exact)} exact cells` : null;
}

/** What Open sends: the section's choice (shown), else nothing (the backend's defaults, as before). */
export function choiceOf(info: ExpressionInfo | undefined, form: ExprForm | null): ExpressionChoice {
  if (!info?.show || !form) return {};
  const keep = form.keepExact && keepExactLabel(info, form.counts) !== null;
  return { x_layer: form.x === '' ? null : form.x, counts: countsFromKey(form.counts, keep) };
}

/** What a reopen of the source sends: the choice made at open (`summary.expression.open`), else nothing. */
export function reopenChoice(note: ExpressionNote | null | undefined): ExpressionChoice {
  const o = note?.open;
  return o ? { x_layer: o.x_layer, counts: o.counts } : {};
}

/** Only the keys a choice sets (none undefined), for a backend call's params. */
export function choiceParams(c: ExpressionChoice): ExpressionChoice {
  const out: ExpressionChoice = {};
  if (c.x_layer !== undefined) out.x_layer = c.x_layer;
  if (c.counts !== undefined) out.counts = c.counts;
  return out;
}

/** "X ← logcounts · counts rebuilt (6,505 exact)": the History text of a choice (the Expression data step's row, the
 *  load row's). `x` null or "X": X kept. */
export function expressionText(x: string | null, counts: CountsChoice, nExact?: number | null, nCells?: number | null): string {
  const xPart = x == null || x === 'X' ? 'X kept' : `X ← ${x}`;
  let c: string;
  if ('layer' in counts) c = `counts ← ${counts.layer}`;
  else if ('rebuild' in counts) {
    const dropped = counts.keep_exact && nExact != null && nCells != null && nExact < nCells ? ', rest dropped' : '';
    c = nExact != null ? `counts rebuilt (${fmt(nExact)} exact${dropped})` : 'counts rebuilt';
  } else c = 'no counts';
  return `${xPart} · ${c}`;
}

/** A set_expression History entry's params as text, else null (another step). */
export function entryText(step: string, p: Record<string, unknown> | null | undefined): string | null {
  if (step !== EXPR_STEP || !p) return null;
  const x = typeof p.x_layer === 'string' ? p.x_layer : null;
  const key = typeof p.counts === 'string' ? p.counts : 'none';
  const num = (v: unknown) => (typeof v === 'number' ? v : null);
  return expressionText(x, countsFromKey(key, p.keep_exact === true), num(p.n_exact), num(p.n_cells));
}
