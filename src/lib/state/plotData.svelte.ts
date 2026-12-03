// Scatter data of the cell plots (`plot.coords`, `plot.color`), cached per dataset state: positions per data key and
// axes, colors per column or gene and layer, so recoloring fetches only the color and switching tabs back is instant.
// The dataset counts as changed whenever `dataset.summary` is replaced (a step run, a restore, an open): the caches
// drop and the plot in view fetches again. Only the plot in view fetches (hidden tabs wait until shown).
import type { PlotColor, PlotCoords } from '../backend';
import { dataset } from './dataset.svelte';
import { axisIndex, basisName, embeddings, type PlotControls } from './plots.svelte';
import { runtime } from './runtime.svelte';

/** Positions as plotted: log axes applied (values ≤ 0 become NaN), with their finite ranges. */
export interface Positions {
  n: number;
  x: Float32Array;
  y: Float32Array;
  x_range: [number, number] | null;
  y_range: [number, number] | null;
}

/** What a request for coordinates needs; null when the controls name nothing plottable here. */
export interface CoordsRequest {
  data_key: string;
  x: number | string;
  y: number | string;
  log: [boolean, boolean];
  /** metadata: `y` is a gene, its values in `layer` (the Gene Expression step's plot) */
  gene_y?: { layer: string | null };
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
  return { data_key: c.data_key, x: i, y: j, log: [false, false] };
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
}

const MAX_COORDS = 6;
const MAX_COLORS = 24;

class PlotData {
  private coords = new Map<string, Promise<PlotCoords>>();
  private logged = new Map<string, Promise<Positions>>();
  private colors = new Map<string, Promise<PlotColor>>();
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
    const key = `${r.data_key}|${r.x}|${r.y}${r.gene_y ? `|gene|${r.gene_y.layer ?? ''}` : ''}`;
    const params = { data_key: r.data_key, x: r.x, y: r.y, ...(r.gene_y && { gene_y: true, layer: r.gene_y.layer }) };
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
    this.cachedFor = 0;
  }
}

export const plotData = new PlotData();
