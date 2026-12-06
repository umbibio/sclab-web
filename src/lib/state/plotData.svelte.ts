// Scatter data of the cell plots (`plot.coords`, `plot.color`), cached per dataset state: positions per data key and
// axes, colors per column or gene and layer, so recoloring fetches only the color and switching tabs back is instant.
// The dataset counts as changed whenever `dataset.summary` is replaced (a step run, a restore, an open): the caches
// drop and the plot in view fetches again. Only the plot in view fetches (hidden tabs wait until shown).
import type { PlotColor, PlotCoords } from '../backend';
import { dataset } from './dataset.svelte';
import { axisIndex, basisName, dimsOf, distOf, embeddings, logByDefault, varParts, widthOf, type PlotControls } from './plots.svelte';
import { runtime } from './runtime.svelte';

/** Positions as plotted: log axes applied (values ≤ 0 become NaN), with their finite ranges. */
export interface Positions {
  n: number;
  x: Float32Array;
  y: Float32Array;
  x_range: [number, number] | null;
  y_range: [number, number] | null;
  /** 3D: the third axis */
  z?: Float32Array;
  z_range?: [number, number] | null;
}

/** What a request for coordinates needs; null when the controls name nothing plottable here. */
export interface CoordsRequest {
  data_key: string;
  x: number | string;
  y: number | string;
  log: [boolean, boolean];
  /** metadata: `y` is a gene, its values in `layer` (the Gene Expression step's plot) */
  gene_y?: { layer: string | null };
  /** 3D: a third component of the embedding */
  z?: number;
}

/** The 1D plot's values: a component of an embedding, a numeric obs column (`log`: as log10) or a gene in a layer. */
export type ValuesRequest = { data_key: string; i: number } | { column: string; log: boolean } | { gene: string; layer: string | null };

/** What the 1D plot needs: its variable and, grouped, the categorical column. */
export interface DistRequest {
  values: ValuesRequest;
  group: string | null;
}

/** The 1D plot's values as plotted (log10 applied) and the read's caption name ("CD3E · counts_log1p"). */
export interface Values {
  values: Float32Array;
  log: boolean;
  /** the axis title: "PC1", "total_counts (log)", "CD3E · log1p" */
  label: string;
}

/** A color request: an obs column or a gene in a layer (null: the default layer). */
export type ColorRequest = { column: string } | { gene: string; layer: string | null };

/** The coordinates request of `c`, or the reason there is nothing to plot (terse, for the plot area). */
export function coordsRequest(c: PlotControls): CoordsRequest | { missing: string } {
  const s = dataset.summary;
  if (c.data_key === 'metadata') {
    const num = new Set((s?.obs ?? []).filter((o) => o.kind === 'numeric').map((o) => o.name));
    if (!c.selected_axes_1 || !c.selected_axes_2) return { missing: num.size < 2 ? 'No numeric columns yet · run QC' : 'Choose X and Y' };
    for (const a of [c.selected_axes_1, c.selected_axes_2]) if (!num.has(a)) return { missing: `column '${a}' missing` };
    return { data_key: 'metadata', x: c.selected_axes_1, y: c.selected_axes_2, log: [c.log_axes_1, c.log_axes_2] };
  }
  const e = embeddings(s).find((o) => o.key === c.data_key);
  if (!e) return { missing: `${basisName(c.data_key)} missing` };
  const i = axisIndex(c.data_key, c.selected_axes_1, e.width);
  const j = axisIndex(c.data_key, c.selected_axes_2, e.width);
  if (i < 0 || j < 0) return { missing: `axis '${i < 0 ? c.selected_axes_1 : c.selected_axes_2}' missing` };
  if (dimsOf(c, s) === '3D') {
    const k = axisIndex(c.data_key, c.selected_axes_3, e.width);
    if (k < 0) return { missing: `axis '${c.selected_axes_3}' missing` };
    return { data_key: c.data_key, x: i, y: j, z: k, log: [false, false] };
  }
  return { data_key: c.data_key, x: i, y: j, log: [false, false] };
}

/** The 1D request of `c`, or the reason there is nothing to plot. */
export function distRequest(c: PlotControls): DistRequest | { missing: string } {
  const s = dataset.summary;
  const d = distOf(c, s);
  const p = varParts(d.v);
  if (!p) return { missing: c.data_key === 'metadata' ? 'No numeric columns yet · run QC' : `${basisName(c.data_key)} missing` };
  const values: ValuesRequest =
    p.t === 'comp'
      ? { data_key: c.data_key, i: axisIndex(c.data_key, p.name, widthOf(s, c.data_key)) }
      : p.t === 'obs'
        ? { column: p.name, log: logByDefault(p.name) }
        : { gene: p.name, layer: d.layer };
  return { values, group: d.group };
}

/** The Gene Expression step's plot (see `exprControls`): the gene's values (y) against a numeric obs column (x). */
export function exprRequest(c: PlotControls): CoordsRequest | { missing: string } {
  const x = c.selected_axes_1;
  const col = (dataset.summary?.obs ?? []).find((o) => o.name === x);
  if (!col) return { missing: `column '${x}' missing` };
  if (col.kind !== 'numeric') return { missing: `column '${x}' not numeric` };
  return { data_key: 'metadata', x, y: c.gene?.gene ?? '', log: [c.log_axes_1, false], gene_y: { layer: c.gene?.layer ?? null } };
}

export function colorRequest(c: PlotControls): ColorRequest | null {
  if (c.gene) return { gene: c.gene.gene, layer: c.gene.layer };
  return c.color ? { column: c.color } : null;
}

const range = (v: Float32Array): [number, number] | null => {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < v.length; i++) {
    const a = v[i];
    if (a < lo) lo = a;
    if (a > hi) hi = a;
  }
  return lo <= hi ? [lo, hi] : null;
};

function log10(v: Float32Array): Float32Array {
  const out = new Float32Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = v[i] > 0 ? Math.log10(v[i]) : NaN;
  return out;
}

/** A memo key for a zoom set before the tab's data is known (a restored view): the plot adopts it when it draws. */
export const ZOOM_PENDING = '@pending';

/** A plot tab's pan and zoom (see `PlotData.zoom`); `view` is a render View, null = the whole data. */
export class ZoomMemo {
  key = $state('');
  view = $state.raw<unknown>(null);
  /** 3D: the camera (a CameraState; null = the framing of the data) and the data and axes it belongs to */
  camKey = $state('');
  cam = $state.raw<unknown>(null);
  /** 1D: the selected range of the variable `v` (dragged along the value axis), in plotted units */
  range = $state.raw<RangeSel | null>(null);
}

/** A 1D range selection: the variable it was dragged on, its ends (plotted units: log10 on a log axis), the cells in it. */
export interface RangeSel {
  key: string;
  lo: number;
  hi: number;
  n: number;
  total: number;
  text: string;
  /** the shared selection's shape it set: the range shows while that shape is the selection */
  shape?: object;
}

const MAX_COORDS = 6;
const MAX_COLORS = 24;

class PlotData {
  private coords = new Map<string, Promise<PlotCoords>>();
  private logged = new Map<string, Promise<Positions>>();
  private colors = new Map<string, Promise<PlotColor>>();
  private vals = new Map<string, Promise<Values>>();
  private ids = new WeakMap<object, number>();
  private next = 0;
  private cachedFor = 0;

  /** An id per dataset state (`dataset.summary` object); reading it subscribes to it. */
  dataId(): number {
    const s = dataset.summary;
    if (!s) return 0;
    let id = this.ids.get(s);
    if (id === undefined) this.ids.set(s, (id = ++this.next));
    return id;
  }

  private fresh(id: number) {
    if (id === this.cachedFor) return;
    this.coords.clear();
    this.logged.clear();
    this.colors.clear();
    this.vals.clear();
    this.cachedFor = id;
  }

  private remember<T>(map: Map<string, Promise<T>>, key: string, max: number, make: () => Promise<T>): Promise<T> {
    let p = map.get(key);
    if (p) {
      map.delete(key); // most recent last
      map.set(key, p);
      return p;
    }
    p = make();
    p.catch(() => map.get(key) === p && map.delete(key));
    map.set(key, p);
    while (map.size > max) map.delete(map.keys().next().value!);
    return p;
  }

  /** Positions for `r` on dataset state `id` (fetched once per state). */
  positions(id: number, r: CoordsRequest): Promise<Positions> {
    this.fresh(id);
    const key = `${r.data_key}|${r.x}|${r.y}${r.gene_y ? `|gene|${r.gene_y.layer ?? ''}` : ''}${r.z !== undefined ? `|z${r.z}` : ''}`;
    const params = { data_key: r.data_key, x: r.x, y: r.y, ...(r.gene_y && { gene_y: true, layer: r.gene_y.layer }), ...(r.z !== undefined && { z: r.z }) };
    const raw = () => this.remember(this.coords, key, MAX_COORDS, () => runtime.backend.call('plot.coords', params));
    if (!r.log[0] && !r.log[1]) return raw();
    // log axes: the same arrays each time (the scatter keeps its index while only the color changes)
    return this.remember(this.logged, `${key}|${r.log}`, MAX_COORDS, async () => {
      const c = await raw();
      const x = r.log[0] ? log10(c.x) : c.x;
      const y = r.log[1] ? log10(c.y) : c.y;
      return { n: c.n, x, y, x_range: r.log[0] ? range(x) : c.x_range, y_range: r.log[1] ? range(y) : c.y_range };
    });
  }

  /** The 1D plot's values for `r` on dataset state `id`: a component through plot.coords (on both axes), a column or a
   *  gene through plot.color (shared with the 2D colors, so a gene shown in 2D opens in 1D at once). */
  values(id: number, r: ValuesRequest): Promise<Values> {
    this.fresh(id);
    if ('data_key' in r) {
      return this.positions(id, { data_key: r.data_key, x: r.i, y: r.i, log: [false, false] }).then((p) => ({
        values: p.x,
        log: false,
        label: '',
      }));
    }
    const key = 'gene' in r ? `v|g|${r.gene}|${r.layer ?? ''}` : `v|c|${r.column}|${r.log}`;
    return this.remember(this.vals, key, MAX_COLORS, async () => {
      const c = await this.color(id, 'gene' in r ? { gene: r.gene, layer: r.layer } : { column: r.column });
      if (c.kind !== 'numeric') throw new Error(`column '${'column' in r ? r.column : ''}' is not numeric`);
      if ('gene' in r) return { values: c.values, log: false, label: `${r.gene} · ${c.layer_label ?? c.layer ?? 'X'}` };
      return { values: r.log ? log10(c.values) : c.values, log: r.log, label: `${r.column}${r.log ? ' (log)' : ''}` };
    });
  }

  /** Colors for `r` on dataset state `id`. */
  color(id: number, r: ColorRequest): Promise<PlotColor> {
    this.fresh(id);
    const key = 'gene' in r ? `g|${r.gene}|${r.layer ?? ''}` : `c|${r.column}`;
    const params = 'gene' in r ? { gene: r.gene, layer: r.layer } : { column: r.column };
    return this.remember(this.colors, key, MAX_COLORS, () => runtime.backend.call('plot.color', params));
  }

  /** Pan and zoom of each plot tab (by tab id), kept while the tab is hidden; `key` is the data and axes it
   *  belongs to (a new data key or axes starts from the whole data). Reactive: Pin compares it with a view's zoom. */
  readonly zoom = new Map<string, ZoomMemo>();

  /** The zoom memo of a tab (created empty). */
  zoomOf(tabId: string): ZoomMemo {
    let m = this.zoom.get(tabId);
    if (!m) this.zoom.set(tabId, (m = new ZoomMemo()));
    return m;
  }

  reset() {
    this.zoom.clear();
    this.coords.clear();
    this.logged.clear();
    this.colors.clear();
    this.vals.clear();
    this.cachedFor = 0;
  }
}

export const plotData = new PlotData();
