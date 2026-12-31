// Scatter data of the cell plots (`plot.coords`, `plot.color`), cached per dataset state: positions per data key and
// axes, colors per column or gene and layer, so recoloring fetches only the color and switching tabs back is instant.
// The dataset counts as changed whenever `dataset.summary` is replaced (a step run, a restore, an open): the caches
// drop and the plot in view fetches again. Only the plot in view fetches (hidden tabs wait until shown).
import type { PlotColor, PlotCoords } from '../backend';
import { dataset } from './dataset.svelte';
import { transform, droppedCells, finiteRange, type AxisScale } from '../plot/scale';
import { axisIndex, basisName, dimsOf, distOf, embeddings, scaleOfDist, stripColorOf, varParts, widthOf, type DistSpec, type PlotControls } from './plots.svelte';
import { runtime } from './runtime.svelte';
import { nValues, splitLimit } from './genes';
import { layerPick, pickedLayer } from './layerPick';

/** Positions as plotted: axis scales applied (values a scale leaves out become NaN), with their finite ranges. */
export interface Positions {
  n: number;
  x: Float32Array;
  y: Float32Array;
  x_range: [number, number] | null;
  y_range: [number, number] | null;
  /** on a scaled axis: the values in their own units (tooltips, a box selection in data units) */
  raw?: { x: Float32Array; y: Float32Array };
  /** cells with a finite value that a scale left out (one count across both axes) */
  dropped?: number;
  /** 3D: the third axis */
  z?: Float32Array;
  z_range?: [number, number] | null;
}

/** What a request for coordinates needs; null when the controls name nothing plottable here. */
export interface CoordsRequest {
  data_key: string;
  x: number | string;
  y: number | string;
  /** x and y scales (embeddings: always Linear) */
  scale: [AxisScale, AxisScale];
  /** metadata: `y` is a gene, its values in `layer` (the Gene Expression step's plot) */
  gene_y?: { layer: string | null };
  /** 3D: a third component of the embedding */
  z?: number;
}

/** The 1D plot's values: a component of an embedding, a numeric obs column or a gene in a layer (on `scale`). */
export type ValuesRequest = { data_key: string; i: number } | { column: string; scale: AxisScale } | { gene: string; layer: string | null; scale: AxisScale };

/** What the 1D plot needs: its variable and, grouped, the categorical column. */
export interface DistRequest {
  values: ValuesRequest;
  group: string | null;
  /** strips colored by a column or a gene (stripColorRequest); null: by the group, or none */
  color: ColorRequest | null;
  /** violins: Split by (a categorical column); null: none */
  split: string | null;
}

/** The 1D plot's values as plotted (the scale applied) and the read's caption name ("CD3E · counts_log1p"). */
export interface Values {
  values: Float32Array;
  scale: AxisScale;
  /** the values in their own units (the same array on Linear) */
  raw: Float32Array;
  /** finite values the scale left out */
  dropped: number;
  /** the axis title: "PC1", "total_counts", "CD3E · log1p" (the scale's suffix is added where shown) */
  label: string;
  /** a gene's values: the gene (its id) and the layer's name, so the title can name the gene by its symbol */
  gene?: string;
  layerLabel?: string;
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
    return { data_key: 'metadata', x: c.selected_axes_1, y: c.selected_axes_2, scale: [c.scale_1, c.scale_2] };
  }
  const e = embeddings(s).find((o) => o.key === c.data_key);
  if (!e) return { missing: `${basisName(c.data_key)} missing` };
  const i = axisIndex(c.data_key, c.selected_axes_1, e.width);
  const j = axisIndex(c.data_key, c.selected_axes_2, e.width);
  if (i < 0 || j < 0) return { missing: `axis '${i < 0 ? c.selected_axes_1 : c.selected_axes_2}' missing` };
  if (dimsOf(c, s) === '3D') {
    const k = axisIndex(c.data_key, c.selected_axes_3, e.width);
    if (k < 0) return { missing: `axis '${c.selected_axes_3}' missing` };
    return { data_key: c.data_key, x: i, y: j, z: k, scale: ['linear', 'linear'] };
  }
  return { data_key: c.data_key, x: i, y: j, scale: ['linear', 'linear'] };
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
        ? { column: p.name, scale: scaleOfDist(d) }
        : { gene: p.name, layer: d.layer, scale: scaleOfDist(d) };
  const split = d.group && d.gkind === 'violin' ? (d.split ?? null) : null;
  // Split by values over 8, or groups × values over 60: the Genes tab's messages (as the summary counts them; the
  // values read are checked again: splitLimit in CellPlot and fetchDist)
  const many = split ? splitLimit(nValues(s, d.group!), nValues(s, split)) : '';
  if (many) return { missing: many };
  return { values, group: d.group, color: d.group && d.gkind === 'strip' ? stripColorRequest(d) : null, split };
}

/** The strips' color read: an obs column or a gene in its layer; null for Group and None (no read). */
export function stripColorRequest(d: DistSpec): ColorRequest | null {
  const c = stripColorOf(d);
  if (c.startsWith('obs:')) return { column: c.slice(4) };
  if (c.startsWith('gene:')) return { gene: c.slice(5), layer: d.color_layer ?? null };
  return null;
}

/** The Gene Expression step's plot (see `exprControls`): the gene's values (y) against a numeric obs column (x). */
export function exprRequest(c: PlotControls): CoordsRequest | { missing: string } {
  const x = c.selected_axes_1;
  const col = (dataset.summary?.obs ?? []).find((o) => o.name === x);
  if (!col) return { missing: `column '${x}' missing` };
  if (col.kind !== 'numeric') return { missing: `column '${x}' not numeric` };
  return { data_key: 'metadata', x, y: c.gene?.gene ?? '', scale: [c.scale_1, 'linear'], gene_y: { layer: c.gene?.layer ?? null } };
}

export function colorRequest(c: PlotControls): ColorRequest | null {
  if (c.gene) return { gene: c.gene.gene, layer: c.gene.layer };
  return c.color ? { column: c.color } : null;
}

export { ZOOM_PENDING } from '../plot/zoomPending';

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

  /** `next` is the same data as `old` with more said about it (the viewer tier: Python's summary of the store the
   *  reader drew, a temporary column added): it keeps `old`'s id, so nothing read or drawn is read again. */
  carry(old: object, next: object) {
    const id = this.ids.get(old);
    if (id !== undefined) this.ids.set(next, id);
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
    // the viewer's Layers pick, in the request and the cache key (another pick: read again)
    if (r.gene_y) r = { ...r, gene_y: { layer: pickedLayer(r.gene_y.layer) } };
    const key = `${r.data_key}|${r.x}|${r.y}${r.gene_y ? `|gene|${r.gene_y.layer ?? ''}` : ''}${r.z !== undefined ? `|z${r.z}` : ''}`;
    const params = { data_key: r.data_key, x: r.x, y: r.y, ...(r.gene_y && { gene_y: true, layer: r.gene_y.layer }), ...(r.z !== undefined && { z: r.z }) };
    const raw = () => this.remember(this.coords, key, MAX_COORDS, () => runtime.backend.call('plot.coords', params));
    const [sx, sy] = r.scale;
    if (sx === 'linear' && sy === 'linear') return raw();
    // scaled axes: the same arrays each time (the scatter keeps its index while only the color changes)
    return this.remember(this.logged, `${key}|${r.scale}`, MAX_COORDS, async () => {
      const c = await raw();
      const x = transform(c.x, sx).values;
      const y = transform(c.y, sy).values;
      return {
        n: c.n,
        x,
        y,
        x_range: sx === 'linear' ? c.x_range : finiteRange(x),
        y_range: sy === 'linear' ? c.y_range : finiteRange(y),
        raw: { x: c.x, y: c.y },
        dropped: droppedCells([c.x, c.y], [x, y]),
      };
    });
  }

  /** The 1D plot's values for `r` on dataset state `id`: a component through plot.coords (on both axes), a column or a
   *  gene through plot.color (shared with the 2D colors, so a gene shown in 2D opens in 1D at once). */
  values(id: number, r: ValuesRequest): Promise<Values> {
    this.fresh(id);
    if ('gene' in r) r = { ...r, layer: pickedLayer(r.layer) };
    if ('data_key' in r) {
      return this.positions(id, { data_key: r.data_key, x: r.i, y: r.i, scale: ['linear', 'linear'] }).then((p) => ({
        values: p.x,
        scale: 'linear' as AxisScale,
        raw: p.x,
        dropped: 0,
        label: '',
      }));
    }
    const key = 'gene' in r ? `v|g|${r.gene}|${r.layer ?? ''}|${r.scale}` : `v|c|${r.column}|${r.scale}`;
    return this.remember(this.vals, key, MAX_COLORS, async () => {
      const c = await this.color(id, 'gene' in r ? { gene: r.gene, layer: r.layer } : { column: r.column });
      if (c.kind !== 'numeric') throw new Error(`column '${'column' in r ? r.column : ''}' is not numeric`);
      const t = transform(c.values, r.scale);
      const label = 'gene' in r ? `${r.gene} · ${c.layer_label ?? c.layer ?? 'X'}` : r.column;
      const lay = c.layer_label ?? c.layer ?? 'X';
      return { values: t.values, scale: r.scale, raw: c.values, dropped: t.dropped, label, ...('gene' in r ? { gene: r.gene, layerLabel: lay } : {}) };
    });
  }

  /** Colors for `r` on dataset state `id`. */
  color(id: number, r: ColorRequest): Promise<PlotColor> {
    this.fresh(id);
    if ('gene' in r) {
      const own = r.layer;
      r = { ...r, layer: pickedLayer(r.layer) };
      if (!own && r.layer) layerPick.used?.(r.layer);
    }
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
