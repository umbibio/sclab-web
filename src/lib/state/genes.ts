// The Genes plot tab and the gene search's shortcuts (HANDOFF "Genes plot tab", "Gene search in the plot area";
// GenePlot.dc.html, LayoutB.dc.html genesTab / gsSc*). Pure helpers (no runes), so node tests can import them: the
// tab's settings and name, what changes the summaries, the shortcuts (the saved list, labels, editing, moving, which one
// matches a tab) and the gene search's ranking.
import type { DatasetSummary } from '../backend';
import type { AxisScale } from '../plot/scale';
import { ID_COLS } from './geneLabels';
import { layerPick } from './layerPick';

// ---------------------------------------------------------------- the tab

/** Split by needs sclab's expression_by_group with `split_by` (env.info `genes_split`); until then the control is off
 *  with this tooltip. The one place that names the version. */
export const SPLIT_SCLAB = '0.5.0.dev62';
export const SPLIT_NEEDS = `Needs sclab ${SPLIT_SCLAB}`;

/** a Split by column holds at most this many values; X groups x Split by values at most SPLIT_GROUPS_MAX */
export const SPLIT_VALS_MAX = 8;
export const SPLIT_GROUPS_MAX = 60;
/** the LOESS needs this many cells (sclab's minimum, as the design) */
export const MIN_FIT = 50;
/** sampled cells for Points / Strip / the trend's points */
export const PTS_MAX = 2000;
/** more groups than this: each keeps its minimum width and the chart scrolls ("52 groups · scroll") */
export const SCROLL_GROUPS = 30;

export type GenesMark = 'violin' | 'strip';

/** Count columns: the Genes trend's x on a log axis; the 1D plot drew them on Log before the scales (distWithScale). */
const LOG_COLUMNS = new Set(['total_counts', 'n_genes_by_counts', 'n_genes', 'n_counts']);
export const logByDefault = (column: string) => LOG_COLUMNS.has(column);

/** The display options (the inspector's Plot tab while a Genes tab is current). */
export interface GenesOpts {
  mark: GenesMark;
  box: boolean;
  /** Tukey's 1.5 x IQR or the 5th-95th percentiles */
  whisk: 'tukey' | 'pct';
  points: boolean;
  /** violin width: density x fraction expressing (comparable), or each scaled to its own peak */
  width: 'pct' | 'equal';
  cellsAs: 'points' | 'density';
  bins: number;
  binMode: 'width' | 'quantile';
  /** sclab 0.5.0.dev61: LOESS (Smoothness = frac) or a spline (Roughness; a Period for a cyclic X) */
  fit: GenesFit;
  smooth: number;
  roughness: number;
  /** x is cyclic with this period (spline only; null: not) */
  period: number | null;
  band: boolean;
  /** the expression axis of violins, box plots and trends: Linear, Log or Log (x+1) (older views: Linear) */
  yscale: AxisScale;
}

export type GenesFit = 'none' | 'loess' | 'spline';
export const ROUGH_MIN = 0.1;
export const ROUGH_MAX = 10;

/** Smoothness (0-1, higher = smoother) of a spline: sclab's roughness inverted on a log scale, roughness 1 in the middle
 *  (0: roughness 10, 1: roughness 0.1). One slider for both fits; LOESS's Smoothness is its frac. */
export const splineSmooth = (roughness: number) => Math.min(1, Math.max(0, (1 - Math.log10(roughness)) / 2));
/** The roughness of a spline Smoothness (2 significant digits). */
export const smoothRough = (smooth: number) => Number((10 ** (1 - 2 * Math.min(1, Math.max(0, smooth)))).toPrecision(2));

/** Why Cyclic is off under LOESS. */
export const LOESS_CYCLIC = "LOESS can't wrap around · choose Spline";

export const OPTS_DEF: GenesOpts = { mark: 'violin', box: true, whisk: 'tukey', points: false, width: 'pct', cellsAs: 'points', bins: 20, binMode: 'width', fit: 'none', smooth: 0.3, roughness: 1, period: null, band: true, yscale: 'linear' };

/** What a Genes tab shows. `layer` null: the default layer; `x` '': X to choose; `split` '': none. */
export interface GenesSpec {
  gene: string;
  layer: string | null;
  x: string;
  split: string;
  cells: 'all' | 'selection';
  o: GenesOpts;
}

/** Options that change the summaries (the others redraw at once). */
const DATA_OPTS: (keyof GenesOpts)[] = ['bins', 'binMode', 'fit', 'smooth', 'roughness', 'period'];

/** Whether `patch` asks Python for new numbers (gene, layer, X, Split by, Cells, bins, fit). */
export function changesData(patch: Partial<Omit<GenesSpec, 'o'>> & { o?: Partial<GenesOpts> }): boolean {
  if (['gene', 'layer', 'x', 'split', 'cells'].some((k) => k in patch)) return true;
  return !!patch.o && DATA_OPTS.some((k) => k in patch.o!);
}

/** What a tab asks Python for, as a key: a change of it is a reload. */
export const dataSig = (t: GenesSpec) => JSON.stringify([t.gene, t.layer, t.x, t.split, t.cells, ...DATA_OPTS.map((k) => t.o[k])]);

/** The fit a trend along `x` starts with (scLab Dev, sclab 0.5.0.dev61): a spline with a period for a cyclic pseudotime
 *  (`period`: its period, else null), a spline for an open one and other numbers, LOESS for raw skewed columns (the count
 *  columns drawn on a log axis: total_counts, n_genes_by_counts). */
export function trendFit(x: string, period: number | null, skewed: (c: string) => boolean): Pick<GenesOpts, 'fit' | 'period'> {
  if (skewed(x)) return { fit: 'loess', period: null };
  return { fit: 'spline', period: period && period > 0 ? period : null };
}

/** The fit's name in the key and the hover: "LOESS", "Spline". */
export const fitName = (f: GenesFit) => (f === 'spline' ? 'Spline' : 'LOESS');

/** Categorical obs columns (categories, booleans, text): violins. */
export const catColumns = (s: DatasetSummary | null): string[] => (s?.obs ?? []).filter((c) => c.kind !== 'numeric').map((c) => c.name);
/** Numeric obs columns: a trend. */
export const numColumns = (s: DatasetSummary | null): string[] => (s?.obs ?? []).filter((c) => c.kind === 'numeric').map((c) => c.name);
/** Values of a categorical column ('' unknown: text and boolean columns carry none in the summary; a boolean has 2). */
export function nValues(s: DatasetSummary | null, col: string): number | null {
  const c = s?.obs.find((o) => o.name === col);
  if (!c) return null;
  if (c.kind === 'bool') return 2;
  return c.n_categories ?? null;
}

/** The trend's numbers: pseudotime first when present, then A-Z (LayoutB gsNumCols). */
export function trendColumns(s: DatasetSummary | null): string[] {
  const all = numColumns(s);
  const rest = all.filter((c) => c !== 'pseudotime').sort((a, b) => a.localeCompare(b));
  return all.includes('pseudotime') ? ['pseudotime', ...rest] : rest;
}

/** The default layer of a gene: the viewer's Layers pick, else the dataset's own (datasetLayer). */
export const defaultLayer = (s: DatasetSummary | null): string => layerPick.current?.() ?? datasetLayer(s);

/** The dataset's own default, as sclab picks it: the unscaled layer named like X without "_scale", else X. */
export function datasetLayer(s: DatasetSummary | null): string {
  const xn = s?.x_name ?? '';
  const l = xn.endsWith('_scale') ? xn.slice(0, -'_scale'.length) : '';
  return l && s?.layers.includes(l) ? l : 'X';
}

/** Layer choices: X (named by what it holds), then the layers; in the viewer, those its Layers lists (with their
 *  "tests only"). */
export const layerOptions = (s: DatasetSummary | null) =>
  layerPick.options?.() ?? [{ v: 'X', label: s?.x_name ? `X · ${s.x_name}` : 'X' }, ...(s?.layers ?? []).map((v) => ({ v, label: v }))];

/** Whether X is a category (violins), a number (a trend), or neither ('': not in the data or not chosen). */
export function xKind(s: DatasetSummary | null, x: string): 'cat' | 'num' | '' {
  const c = s?.obs.find((o) => o.name === x);
  return !c ? '' : c.kind === 'numeric' ? 'num' : 'cat';
}

/** The tab's name: "CD3E · by leiden", "CD3E · by leiden × condition", "GNLY · along pseudotime", "CD3E" (X to choose),
 *  "Gene plot" (no gene). */
export function genesName(t: Pick<GenesSpec, 'gene' | 'x' | 'split'>, kind: 'cat' | 'num' | '', show: (gene: string) => string = (g) => g): string {
  if (!t.gene) return 'Gene plot';
  const g = show(t.gene);
  if (!t.x) return g;
  if (kind === 'num') return `${g} · along ${t.x}`;
  return `${g} · by ${t.x}${t.split ? ` × ${t.split}` : ''}`;
}

/** What a Genes tab shows, for a pinned view (Pin: "Same as View 3" until it differs): gene, layer, X, Split by and the
 *  display options. */
export const genesState = (t: Pick<GenesSpec, 'gene' | 'layer' | 'x' | 'split' | 'o'>) =>
  JSON.stringify([t.gene, t.layer ?? null, t.x, t.split || '', Object.keys(t.o).sort().map((k) => [k, t.o[k as keyof GenesOpts]])]);

/** A pinned Genes view's summary: "Genes · CD3E by leiden", "Genes · CD3E by leiden × condition", "Genes · GNLY along
 *  pseudotime", with " · counts" for a layer other than the default. */
export function genesSummary(t: Pick<GenesSpec, 'gene' | 'layer' | 'x' | 'split'>, kind: 'cat' | 'num' | '', defLayer: string, show: (gene: string) => string = (g) => g): string {
  const lay = t.layer && t.layer !== defLayer ? ` · ${t.layer}` : '';
  if (!t.x) return `Genes · ${show(t.gene)}${lay}`;
  return `Genes · ${show(t.gene)}${kind === 'num' ? ' along ' : ' by '}${t.x}${t.split ? ` × ${t.split}` : ''}${lay}`;
}

/** The identity of a Genes tab: one tab per gene + X + Split by + layer (opening the same again focuses it). */
export const genesKey = (t: Pick<GenesSpec, 'gene' | 'x' | 'split' | 'layer'>) => `genes|${t.gene}|${t.x}|${t.split}|${t.layer ?? ''}`;

/** "96 groups · 60 at most" when X groups x Split by values is over the limit ('' when it fits or is unknown). */
export function tooManyGroups(nx: number | null, ns: number | null): string {
  if (!nx || !ns) return '';
  const n = nx * ns;
  return n > SPLIT_GROUPS_MAX ? `${n.toLocaleString('en-US')} groups · ${SPLIT_GROUPS_MAX} at most` : '';
}

/** Why a Split by column is off ('' = it can be chosen): too many values. */
export function splitOff(n: number | null): string {
  return n != null && n > SPLIT_VALS_MAX ? `${n} values · ${SPLIT_VALS_MAX} at most` : '';
}

/** Why a Split by can't be drawn ('' = it can): its values over SPLIT_VALS_MAX, else groups x values over
 *  SPLIT_GROUPS_MAX. On the counts as read (a text column has none in the summary; a saved view may carry any split). */
export function splitLimit(nx: number | null, ns: number | null): string {
  return splitOff(ns) || tooManyGroups(nx, ns);
}

// ---------------------------------------------------------------- shortcuts

export type ShortcutKind = 'violin' | 'strip' | 'trend';

/** A shortcut: violins or a strip by `col` (Split by `split`), or a trend along `col`. */
export interface Shortcut {
  id: string;
  kind: ShortcutKind;
  col: string;
  split: string;
}

export const SC_KEY = 'sclab.geneShortcuts';
export const SC_MAX = 6;
/** menus list columns with a search field past this many */
export const SC_SEARCH = 8;
/** the state text keeps at least this width; shortcuts fold into "+N" first */
export const STATE_MIN = 120;
/** the plot row (selection chip · state text · shortcuts · gene search): the gap between parts, between the shortcuts
 *  and the search, the search's width and its narrowest, the shortcut lead-in's gap to the first button, a body's
 *  width beyond its text (kind icon, paddings, chevron) */
export const ROW_GAP = 12;
export const SC_SEARCH_GAP = 8;
export const GS_W = 200;
export const GS_W_MIN = 140;
export const SC_LEAD_GAP = 4;
export const scBodyW = (textW: number) => Math.ceil(textW) + 51;
export const SC_DEF: Shortcut[] = [
  { id: 's1', kind: 'violin', col: 'leiden', split: '' },
  { id: 's2', kind: 'trend', col: 'pseudotime', split: '' },
];
/** The list as the open data shows it (`cols`: its obs columns, `cats`: the categorical ones): the default Violins by
 *  leiden takes the first categorical column when the data has no leiden, and is left out when it has none. Any other
 *  shortcut with a missing column stays, dimmed. */
export function scShown(list: Shortcut[], cols: readonly string[], cats: readonly string[]): Shortcut[] {
  const def = SC_DEF[0];
  if (cols.includes(def.col)) return list;
  return list.flatMap((x) => (x.id === def.id && x.kind === def.kind && x.col === def.col && !x.split ? (cats.length ? [{ ...x, col: cats[0] }] : []) : [x]));
}
export const SC_KINDS: [ShortcutKind, string][] = [
  ['violin', 'Violin'],
  ['strip', 'Strip'],
  ['trend', 'Trend'],
];

/** The button text: the columns only ("leiden", "leiden × condition"); the kind is the icon. */
export const scShort = (sc: Shortcut) => sc.col + (sc.split ? ` × ${sc.split}` : '');
/** The full label: "Violins by leiden × condition", "Strip by sample", "Along pseudotime". */
export const scLabel = (sc: Shortcut) =>
  sc.kind === 'trend' ? `Along ${sc.col}` : `${sc.kind === 'strip' ? 'Strip by ' : 'Violins by '}${sc.col}${sc.split ? ` × ${sc.split}` : ''}`;

const scValid = (x: unknown): x is Shortcut => {
  const o = x as Shortcut;
  return !!o && typeof o.id === 'string' && !!o.id && (o.kind === 'violin' || o.kind === 'strip' || o.kind === 'trend') && typeof o.col === 'string' && !!o.col;
};

/** A saved list made safe: valid entries, unique ids, at most SC_MAX; a trend has no Split by, nor a column split by itself. */
export function scClean(list: unknown[]): Shortcut[] {
  const seen = new Set<string>();
  return list
    .filter((x): x is Shortcut => {
      if (!scValid(x) || seen.has(x.id)) return false;
      seen.add(x.id);
      return true;
    })
    .slice(0, SC_MAX)
    .map((x) => ({ id: x.id, kind: x.kind, col: x.col, split: x.kind === 'trend' || typeof x.split !== 'string' || x.split === x.col ? '' : x.split }));
}

type Store = Pick<Storage, 'getItem' | 'setItem'> | null | undefined;

/** The saved list (an empty list stays empty); the defaults when nothing is saved or it can't be read. */
export function scLoad(store: Store): Shortcut[] {
  try {
    const raw = store?.getItem(SC_KEY);
    if (raw) {
      const a = JSON.parse(raw);
      if (Array.isArray(a)) return scClean(a);
    }
  } catch {
    // storage off or bad data: the defaults
  }
  return SC_DEF.map((x) => ({ ...x }));
}

export function scSave(store: Store, list: Shortcut[]) {
  try {
    store?.setItem(SC_KEY, JSON.stringify(list));
  } catch {
    // storage off: the shortcuts last this session
  }
}

/** The next free id ("s3"). */
export function scNewId(list: Shortcut[]): string {
  let n = 0;
  for (const x of list) {
    const m = /^s(\d+)$/.exec(x.id);
    if (m) n = Math.max(n, Number(m[1]));
  }
  return `s${n + 1}`;
}

/** `list` with shortcut `id` moved to index `to`; null when it can't move. */
export function scMove(list: Shortcut[], id: string, to: number): Shortcut[] | null {
  const i = list.findIndex((x) => x.id === id);
  if (i < 0 || to < 0 || to >= list.length || to === i) return null;
  const out = list.slice();
  const [it] = out.splice(i, 1);
  out.splice(to, 0, it);
  return out;
}

/** A drop at slot `slot` (0 = before the first .. n = after the last) as the index the shortcut ends at; null: no move. */
export function scDropIndex(list: Shortcut[], id: string, slot: number): number | null {
  const i = list.findIndex((x) => x.id === id);
  if (i < 0) return null;
  const to = slot > i ? slot - 1 : slot;
  return to === i ? null : to;
}

/** A choice in a submenu (LayoutB gsScPick). Violin / Strip: `field` 'col' (Group by) or 'split' (Split by); Trend: the
 *  column. `target` '' (the + menu): the first choice adds a shortcut. Another categorical kind starts from `defCat`. A
 *  Split by over SPLIT_VALS_MAX values (`nvals`) is refused. Returns the list, the shortcut's id and the live message. */
export function scPick(
  list: Shortcut[],
  target: string,
  kind: ShortcutKind,
  field: 'col' | 'split',
  col: string,
  defCat: string,
  nvals: (c: string) => number | null = () => null,
): { list: Shortcut[]; id: string; live: string } | null {
  if (field === 'split' && col && splitOff(nvals(col))) return null;
  const i = list.findIndex((x) => x.id === target);
  const cur = i >= 0 ? list[i] : null;
  let next: Omit<Shortcut, 'id'>;
  if (kind === 'trend') next = { kind, col, split: '' };
  else {
    const base = cur && cur.kind === kind ? cur : { col: defCat, split: '' };
    next = { kind, col: field === 'col' ? col : base.col, split: field === 'split' ? col : base.split };
    if (next.split === next.col) next.split = '';
  }
  const out = list.slice();
  if (cur) {
    out[i] = { id: cur.id, ...next };
    return { list: out, id: cur.id, live: '' };
  }
  if (list.length >= SC_MAX) return null;
  const id = scNewId(list);
  out.push({ id, ...next });
  return { list: out, id, live: 'Shortcut added' };
}

/** The first column a shortcut uses that `cols` lacks ('' when all are there). */
export function scMissing(sc: Shortcut, cols: readonly string[]): string {
  if (!cols.includes(sc.col)) return sc.col;
  if (sc.split && !cols.includes(sc.split)) return sc.split;
  return '';
}

/** Whether a Genes tab shows this shortcut: the same X and, for violins and strips, Split by and marks (Trend: X). */
export function scMatches(sc: Shortcut, t: Pick<GenesSpec, 'x' | 'split'> & { o: Pick<GenesOpts, 'mark'> }): boolean {
  if (t.x !== sc.col) return false;
  if (sc.kind === 'trend') return true;
  return (t.split || '') === (sc.split || '') && t.o.mark === (sc.kind === 'strip' ? 'strip' : 'violin');
}

/** A shortcut as the tab settings it sets: X, Split by (a trend clears it) and, for violins and strips, the marks. */
export function scTarget(sc: Shortcut): { x: string; split: string; mark: GenesMark | null } {
  return sc.kind === 'trend' ? { x: sc.col, split: '', mark: null } : { x: sc.col, split: sc.split, mark: sc.kind === 'strip' ? 'strip' : 'violin' };
}

/** A shortcut body's tooltip: a missing column; else "Violin of CD3E by leiden · Ctrl+click opens a new tab" (the kind
 *  name, the columns as the button shows them). */
export function scTitle(sc: Shortcut, missing: string, gene: string, mod: string): string {
  if (missing) return `No column '${missing}' in this dataset`;
  const kind = sc.kind === 'strip' ? 'Strip' : sc.kind === 'trend' ? 'Trend' : 'Violin';
  return `${kind} of ${gene} by ${scShort(sc)} · ${mod}+click opens a new tab`;
}

/** How many shortcuts show before "+N" (LayoutB gsScVals): `widths` estimated per shortcut, `room` the width they may
 *  take with "+" (Infinity: all). */
export function scFit(widths: number[], room: number, addW = 28, moreW = 40): number {
  const upto = (k: number) => widths.slice(0, k).reduce((a, w) => a + w + 2, 0);
  if (upto(widths.length) + addW <= room) return widths.length;
  let n = 0;
  while (n < widths.length && upto(n + 1) + moreW + 2 + addW <= room) n++;
  return n;
}

// ---------------------------------------------------------------- gene search

export const GS_MAX = 8;
export const GS_RECENT_MAX = 5;

/** The recent list after choosing `gene`: newest first, at most GS_RECENT_MAX. */
export const gsRecent = (list: string[], gene: string) => [gene, ...list.filter((g) => g !== gene)].slice(0, GS_RECENT_MAX);

/** The var column holding gene ids, if the data has one. */
export function geneIdColumn(s: DatasetSummary | null): string | null {
  const cols = s?.var_columns ?? [];
  return ID_COLS.find((c) => cols.includes(c)) ?? null;
}

export interface PlotRowIn {
  rowW: number;
  /** the selection chip's width with its summary / with the count only */
  chipFull: number;
  chipCount: number;
  /** the shortcut bodies' widths (empty: no shortcuts group); the lead-in's width with its gap */
  widths: number[];
  leadW: number;
  /** whether the group (shortcuts, "+") is in the row at all */
  group: boolean;
}
export interface PlotRowFit {
  /** shortcuts shown before "+N" */
  n: number;
  /** the "CD3E by" lead-in shows */
  lead: boolean;
  /** the gene search's width */
  gsW: number;
  /** the selection chip shows only its count */
  chipCount: boolean;
}

/** The plot row's folding when space is short (the state text takes the rest and shrinks to STATE_MIN first):
 *  1. the shortcuts fold into "+N", the last ones first (down to one);
 *  2. the lead-in label hides;
 *  3. the search shrinks from 200 to 140;
 *  4. the selection chip shows only its count. */
export function plotRowFit(o: PlotRowIn, addW = 28, moreW = 40): PlotRowFit {
  const stages = [
    { lead: true, gsW: GS_W, chipCount: false },
    { lead: false, gsW: GS_W, chipCount: false },
    { lead: false, gsW: GS_W_MIN, chipCount: false },
    { lead: false, gsW: GS_W_MIN, chipCount: true },
  ];
  const withGroup = o.group && o.widths.length > 0;
  let cap = o.widths.length;
  for (let i = 0; i < stages.length; i++) {
    const st = stages[i];
    const last = i === stages.length - 1;
    const chip = st.chipCount ? o.chipCount : o.chipFull;
    let free = o.rowW - chip - st.gsW - STATE_MIN - ROW_GAP * 2;
    if (!o.group) {
      if (free >= 0 || last) return { n: 0, lead: false, gsW: st.gsW, chipCount: st.chipCount };
      continue;
    }
    free -= SC_SEARCH_GAP;
    const lead = st.lead && withGroup;
    const n = Math.min(scFit(o.widths, free - (lead ? o.leadW : 0), addW, moreW), cap);
    if (n >= Math.min(1, o.widths.length) && free - (lead ? o.leadW : 0) >= addW) return { n, lead, gsW: st.gsW, chipCount: st.chipCount };
    if (last) return { n, lead: false, gsW: st.gsW, chipCount: true };
    cap = Math.min(cap, 1);
  }
  return { n: 0, lead: false, gsW: GS_W_MIN, chipCount: true };
}
