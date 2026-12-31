// Pinned views (HANDOFF "Pinned views", requirements §4.8; LayoutB.dc.html Views tab). A view is sclab's pinned-view
// spec (sclab.dataset.plotter._views, v3): the plot controls under sclab's names, the zoom, the history it was pinned
// at. Views are stored in the dataset (uns["sclab"]["views"], `views.save`), so they travel with the h5ad file and
// round-trip with the notebook; the app's list is the truth while the dataset is open and is written back whenever it
// or the data changes (a restore after Stop replaces the data). Snapshots of result figures (PNG only) stay here:
// never restorable, never saved in the file.
//
// "data changed since pin": each step declares what it writes (WRITES), a view what it reads (`reads`); a successful
// History entry after the pin that writes something the view reads gets the badge, its tooltip naming the steps.
//
// A Genes view (source "genes", HANDOFF "Genes plot tab" Pin) saves a Genes tab's gene, layer, X, Split by and display
// options; its thumbnail and PNG are drawn from Python's summaries as the tab draws them, its Code is the sclab call
// (genes.code); Restore opens a Genes tab bound to it. Gene plots have no History step: Pin and Code are their record.
import type { DatasetSummary, HistoryEntry, PlotColor, ViewSpec } from '../backend';
import { readTheme } from '../plot/colormaps';
import { fileSafe, savePng } from '../plot/exportFigure';
import { saveBytes } from '../download';
import { cameraFromJSON, cameraToJSON, sameCamera, type CameraState } from '../plot/camera3d';
import { sameView, type View } from '../plot/render';
import { scaleOf } from '../plot/scale';
import { viewCode } from '../plot/viewCode';
import { distFigure, distThumb, drawThumb, encodeView, THUMB_H, THUMB_W, viewFigure, type DistData } from '../plot/viewFigure';
import type { GenesByGroup, GenesMiss, GenesTrend } from '../backend';
import { drawGenesFigure, genesCodeParams, genesFigureWidth, genesModel, genesRequest, genesTheme, type GenesFig } from '../plot/genesFigure';
import { defaultLayer, genesState, genesSummary, OPTS_DEF, PTS_MAX, splitLimit, xKind, type GenesOpts } from './genes';
import { columnWrites } from './columns';
import { dataset } from './dataset.svelte';
import { colorRequest, coordsRequest, distRequest, plotData, ZOOM_PENDING, type Positions } from './plotData.svelte';
import {
  BIN_OPTS,
  basisName,
  COLORSCALES,
  dimsOf,
  distOf,
  embeddings,
  freshControls,
  logByDefault,
  plots,
  scaleOfDist,
  distWithScale,
  varName,
  widthOf,
  type Colorscale,
  type DistSpec,
  type GenesTab,
  type PlotControls,
} from './plots.svelte';
import { runtime, toErrorInfo } from './runtime.svelte';
import { steps } from './steps.svelte';
import { toasts } from './toasts.svelte';
import { ui } from './ui.svelte';
import { viewerMode } from '../viewer/mode';
import { viewerPins } from '../viewer/pins';
import { geneLabels } from './geneLabels.svelte';
import { linkedControls, linkLayer } from './layerPick';

export const DPI_MIN = 50;
export const DPI_MAX = 1200;
export const DPI_DEFAULT = 200;

export interface PinnedView {
  kind: 'view';
  id: string;
  spec: ViewSpec;
}

/** Draws a figure on `ctx` (CSS px, `scale` device px per CSS px), background included. */
export type FigureRender = (ctx: CanvasRenderingContext2D, scale: number) => void;

/** A result figure's picture (PNG only). */
export interface Snapshot {
  kind: 'snapshot';
  id: string;
  name: string;
  png: Blob;
  url: string;
  /** CSS px, and device px per CSS px of the capture */
  w: number;
  h: number;
  scale: number;
  /** the figure's drawing as it was at pin time: the PNG is drawn again at the requested dpi; null = resampled pixels */
  render: FigureRender | null;
}

export type ViewItem = PinnedView | Snapshot;

export interface Badge {
  text: string;
  tip: string;
}

/** What Pin captures from a cell plot. */
export interface PinState {
  controls: PlotControls;
  /** the user's pan and zoom (2D); null = the whole data */
  zoom: View | null;
  /** the 3D camera; null = the framing of the data */
  camera: CameraState | null;
  /** figure size, CSS px */
  size: [number, number];
  /** marker diameter drawn, px */
  markerPx: number;
  /** a gene's layer as read (resolves the default layer) */
  layer: string | null;
}

// ---------------------------------------------------------------- what steps write, what views read

/** Keys: 'X', 'layers:<name>', 'obs:<column>', 'obsm:<key>'; a trailing * matches any suffix; '*' everything. By step key
 *  (sclab's step `name`). Neighbors and the result steps (DE, GO, …: uns only) write nothing a view reads. */
const WRITES: Record<string, string[] | ((p: Record<string, unknown>) => string[])> = {
  load: ['*'],
  // the var columns it wrote (`added`: gene_name only when sclab wrote it, not over a name column the dataset had)
  split_genomes: (p) => (Array.isArray(p.added) ? p.added : ['gene_id', 'gene_genome']).map((c) => `var:${c}`),
  qc: ['obs:total_counts', 'obs:n_genes_by_counts', 'obs:n_genes', 'obs:barcode_rank', 'obs:pct_counts_*', 'var:n_cells*', 'var:mean_counts', 'var:total_counts', 'var:pct_dropout_by_counts'],
  preprocess: ['X', 'layers:*', 'var:highly_variable*', 'var:means', 'var:dispersions*', 'var:variances*'],
  pca: ['obsm:X_pca'],
  integration: (p) => [`obsm:${p.use_rep || 'X_pca'}_${p.flavor ?? ''}${p.flavor ? '' : '*'}`],
  neighbors: [],
  // with Keep alt-preset UMAPs on, the keys its presets wrote (sclab dev123)
  umap: (p) => (Array.isArray(p.presets) ? (p.presets as { key: string }[]).map((r) => `obsm:${r.key}`) : ['obsm:X_umap', 'obsm:X_2Dumap', 'obsm:X_3Dumap']),
  drop_embeddings: (p) => (Array.isArray(p.keys) ? (p.keys as string[]).map((k) => `obsm:${k}`) : []),
  cluster: ['obs:leiden'],
  transfer_metadata: ['obs:transferred_*'],
  doublet_detection: (p) => (p.flavor ? [`obs:${p.flavor}_*`] : []),
  combine_doublets: ['obs:doublet_*'],
  attach_metadata: ['obs:*'],
  // the var columns it wrote (`added`: the chosen ones, then gene_id_current and gene_id_status with an alias table)
  attach_gene_info: (p) => (Array.isArray(p.added) ? p.added : Array.isArray(p.columns) ? p.columns : []).filter((c): c is string => typeof c === 'string').map((c) => `var:${c}`),
  guided_pseudotime: ['obs:pseudotime*'],
  periodic_genes: ['var:periodic', 'var:cosinor_*'],
  subsample_cells: ['*'],
  // the Columns panel's steps: the columns they drop, make or set (a view colored by one is "changed since pin")
  drop_columns: (p) => columnWrites('drop_columns', p),
  add_column: (p) => columnWrites('add_column', p),
  set_categories: (p) => columnWrites('set_categories', p),
  to_categorical: (p) => columnWrites('to_categorical', p),
};

const keyHit = (w: string, r: string) => w === '*' || w === r || (w.endsWith('*') && r.startsWith(w.slice(0, -1)));

/** A history entry's step key: the schema whose description or name it records, else its description in snake case. */
function stepKey(h: HistoryEntry): string {
  const s = steps.list.find((x) => x.description === h.step || x.name === h.step);
  return s?.name ?? h.step.trim().toLowerCase().replace(/\s+/g, '_');
}

/** The keys a history entry's step writes (see WRITES); the Columns panel names the step that wrote a column from them. */
export function writesOf(h: HistoryEntry): string[] {
  const w = WRITES[stepKey(h)];
  return typeof w === 'function' ? w(h.params ?? {}) : (w ?? []);
}

/** A Genes view's figure settings (null: not a Genes view). */
export function genesFigOf(spec: ViewSpec): GenesFig | null {
  const g = spec.source === 'genes' ? spec.genes : undefined;
  if (!g) return null;
  return { gene: String(g.gene ?? ''), layer: g.layer ?? null, x: String(g.x ?? ''), split: String(g.split ?? ''), o: { ...OPTS_DEF, ...(g.o as Partial<GenesOpts>) } };
}

/** What a view reads: its data key (metadata: its two axis columns), the gene's layer or the color column, the size
 *  column; a Genes view its layer, X and Split by. */
function reads(spec: ViewSpec): string[] {
  const f = genesFigOf(spec);
  if (f) {
    const lay = f.layer ?? defaultLayer(dataset.summary);
    return [lay === 'X' ? 'X' : `layers:${lay}`, `obs:${f.x}`, ...(f.split ? [`obs:${f.split}`] : [])];
  }
  const c = spec.controls;
  const r = c.data_key === 'metadata' ? [`obs:${c.selected_axes_1}`, `obs:${c.selected_axes_2}`] : [`obsm:${c.data_key}`];
  const gene = spec.source === 'gene' ? spec.gene : undefined;
  if (gene) r.push(gene.layer && gene.layer !== 'X' ? `layers:${gene.layer}` : 'X');
  else if (c.color) r.push(`obs:${c.color}`);
  if (c.sizeby) r.push(`obs:${c.sizeby}`);
  return r;
}

const ok = (h: HistoryEntry) => !h.status || h.status === 'success';

/** Successful entries of the history (the pin point counts these). */
const successes = (s: DatasetSummary | null) => (s?.history ?? []).filter(ok).length;

// ---------------------------------------------------------------- spec <-> plot controls

const num = (v: unknown, fb: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fb);
const colormapOf = (v: unknown): Colorscale | null => (COLORSCALES.includes(v as Colorscale) ? (v as Colorscale) : null);

/** The 1D settings of a view: the app's own (web.dist), else from a notebook view (sclab's 1D histogram: axis 1 is the
 *  variable, a categorical color groups it, histogram_nbins). */
function distSpecOf(spec: ViewSpec): DistSpec | null {
  const w = spec.web?.dist;
  // a view saved before the scales keeps what it showed (distWithScale)
  if (w && typeof w === 'object') return distWithScale(w as DistSpec);
  const c = spec.controls;
  if (c.n_dimensions !== '1D') return null;
  const ax = String(c.selected_axes_1 ?? '');
  const color = typeof c.color === 'string' ? c.color : '';
  const cat = (dataset.summary?.obs ?? []).some((o) => o.name === color && o.kind !== 'numeric');
  const nb = String(c.histogram_nbins ?? '');
  return distWithScale<DistSpec>({ v: `${c.data_key === 'metadata' ? 'obs' : 'comp'}:${ax}`, layer: null, hist: 'hist', bins: BIN_OPTS.includes(nb) ? nb : 'auto', group: cat ? color : null, gkind: 'violin' });
}

const dimsIn = (v: unknown) => (v === '1D' || v === '3D' ? v : '2D');

/** A view's plot controls (1D, 2D or 3D as pinned; 3D shows in 2D on data without its components). Scales: the app's
 *  web.scales; an older view (or a notebook one) without them is Linear, or Log where sclab's log_axes_1 / log_axes_2
 *  says so; its color Linear. */
export function controlsOf(spec: ViewSpec): PlotControls {
  const c = spec.controls;
  const gene = spec.source === 'gene' && spec.gene ? spec.gene : null;
  const sc = spec.web?.scales ?? {};
  const meta = String(c.data_key ?? 'metadata') === 'metadata';
  return {
    ...freshControls(String(c.data_key ?? 'metadata')),
    n_dimensions: dimsIn(c.n_dimensions),
    selected_axes_1: String(c.selected_axes_1 ?? ''),
    selected_axes_2: String(c.selected_axes_2 ?? ''),
    selected_axes_3: String(c.selected_axes_3 ?? ''),
    scale_1: meta ? scaleOf(sc.x, c.log_axes_1 ? 'log' : 'linear') : 'linear',
    scale_2: meta ? scaleOf(sc.y, c.log_axes_2 ? 'log' : 'linear') : 'linear',
    log_axes_3: !!c.log_axes_3,
    dist: distSpecOf(spec),
    color: typeof c.color === 'string' && c.color ? c.color : null,
    gene: gene ? { gene: gene.gene, layer: gene.layer ?? null, colorscale: colormapOf(gene.colorscale) } : null,
    marker_size: num(c.marker_size, 1),
    marker_opacity: num(c.marker_opacity, 1),
    aspect_equal: !!c.aspect_equal,
    enable_hover_info: c.enable_hover_info !== false,
    emphasize_values: c.emphasize_values !== false,
    colorscale: colormapOf(spec.web?.colorscale),
    scale_color: scaleOf(sc.color),
    // older views have neither: labels off, high values on top
    labels_on_plot: spec.web?.labels === true,
    high_on_top: spec.web?.high_on_top !== false,
  };
}

/** A pin as a view spec (exported for scripts/test-scale.mjs). */
export function specOf(p: PinState, base: { id: string; name: string; created: string }): ViewSpec {
  const c = linkedControls(p.controls);
  const s = dataset.summary;
  const dims = dimsOf(c, s);
  const z = dims === '2D' ? p.zoom : null;
  const d1 = dims === '1D' ? distOf(c, s) : null;
  // the scale as shown (null written out as Linear)
  const dist = d1 && { ...d1, scale: scaleOfDist(d1) };
  return {
    v: 3,
    id: base.id,
    name: base.name,
    created: base.created,
    source: c.gene ? 'gene' : 'controls',
    // every control sclab's thumbnails and code read; the notebook keeps its own figure size (web.size is ours)
    controls: {
      data_key: c.data_key,
      n_dimensions: dims,
      selected_axes_1: c.selected_axes_1,
      selected_axes_2: c.selected_axes_2,
      ...(dims === '3D' && { selected_axes_3: c.selected_axes_3, log_axes_3: false }),
      ...(dist && dist.bins !== 'auto' && { histogram_nbins: Number(dist.bins) }),
      // sclab knows log10 only: Log (x+1) shows as linear there
      log_axes_1: c.scale_1 === 'log',
      log_axes_2: c.scale_2 === 'log',
      color: c.color,
      sizeby: null,
      marker_size: c.marker_size,
      marker_opacity: c.marker_opacity,
      aspect_equal: c.aspect_equal,
      enable_hover_info: c.enable_hover_info,
      emphasize_values: c.emphasize_values,
      show_density: false,
      plot_width: 0,
      plot_height: 600,
      plot_height_auto: true,
    },
    ranges: z ? { x: [z.x0, z.x1], y: [z.y0, z.y1] } : null,
    dragmode: 'pan',
    backend: 'sclab-web',
    n_obs: s?.n_obs ?? 0,
    settings: { marker_px: Math.round(p.markerPx * 100) / 100 },
    ...(c.gene ? { gene: { gene: c.gene.gene, layer: c.gene.layer ?? p.layer ?? 'X', colorscale: c.gene.colorscale ?? 'Oryel' } } : {}),
    web: {
      history_success: successes(s),
      size: [Math.round(p.size[0]), Math.round(p.size[1])],
      colorscale: c.colorscale,
      scales: { x: c.scale_1, y: c.scale_2, color: c.scale_color },
      labels: c.labels_on_plot,
      high_on_top: c.high_on_top,
      ...(dist && { dist }),
      ...(dims === '3D' && p.camera && { camera: cameraToJSON(p.camera) }),
    },
  };
}

const r6 = (v: number) => Number(v.toPrecision(6));

/** What a plot tab shows, for "changed since restore or pin": its controls, its zoom (2D) and its camera (3D). */
export function stateKey(c: PlotControls, zoom: View | null, cam: CameraState | null = null): string {
  const dims = dimsOf(c);
  const z = dims === '2D' && zoom ? [zoom.x0, zoom.x1, zoom.y0, zoom.y1].map(r6) : null;
  const k = dims === '3D' && cam ? cameraToJSON(cam) : null;
  const g = c.gene ? [c.gene.gene, c.gene.layer, c.gene.colorscale] : null;
  const d0 = dims === '1D' ? distOf(c) : null;
  const d = d0 && { ...d0, scale: scaleOfDist(d0) };
  const a3 = dims === '3D' ? c.selected_axes_3 : '';
  return JSON.stringify([c.data_key, dims, c.selected_axes_1, c.selected_axes_2, a3, c.scale_1, c.scale_2, c.color, g, d, c.marker_size, c.marker_opacity, c.aspect_equal, c.enable_hover_info, c.emphasize_values, c.colorscale, c.scale_color, !!c.labels_on_plot, c.high_on_top !== false, z, k]);
}

/** Whether a plot tab still shows the state `base` (a `stateKey`): the same controls, and the same zoom and camera up to
 *  float noise and sub-pixel moves (VIEW_TOL). */
export function sameState(c: PlotControls, zoom: View | null, base: string, cam: CameraState | null = null): boolean {
  let b: unknown[];
  try {
    b = JSON.parse(base) as unknown[];
  } catch {
    return false;
  }
  const cur = JSON.parse(stateKey(c, zoom, cam)) as unknown[];
  const n = cur.length - 2;
  if (b.length !== cur.length || JSON.stringify(b.slice(0, n)) !== JSON.stringify(cur.slice(0, n))) return false;
  const z = b[n] as number[] | null;
  const zc = cur[n] as number[] | null;
  if (!!z !== !!zc || (z && zc && !sameView({ x0: zc[0], x1: zc[1], y0: zc[2], y1: zc[3] }, { x0: z[0], x1: z[1], y0: z[2], y1: z[3] }))) return false;
  const k = cameraFromJSON(b[n + 1]);
  const kc = cameraFromJSON(cur[n + 1]);
  return !k || !kc ? !k && !kc : sameCamera(k, kc, 1e-3);
}

const firstLine = (e: unknown) => toErrorInfo(e).message.split('\n')[0];

type ViewData = { pos: Positions; color: PlotColor | null; colorError: string };

/** A Genes view's summaries, all cells (a miss: its message). */
async function fetchGenes(f: GenesFig): Promise<GenesByGroup | GenesTrend | { missing: string }> {
  const kind = xKind(dataset.summary, f.x);
  if (!kind) return { missing: f.x ? `column '${f.x}' missing` : 'No X' };
  const r = genesRequest(f, kind, !!runtime.env?.genes_split, logByDefault(f.x), PTS_MAX);
  const out = (await runtime.backend.call(r.m, r.p as never)) as GenesByGroup | GenesTrend | GenesMiss;
  return out.state === 'miss' ? { missing: out.message } : out;
}

/** A Genes view drawn as the tab draws it, `w` x `h` CSS px at `scale`; null when it can't be. */
function genesCanvas(r: GenesByGroup | GenesTrend, f: GenesFig, w: number, h: number, scale: number, el: Element): HTMLCanvasElement | null {
  const th = genesTheme(el);
  const m = genesModel(r, th, logByDefault(f.x), f.o.yscale);
  const cv = document.createElement('canvas');
  const ctx = cv.getContext('2d');
  if (!ctx) return null;
  const fw = genesFigureWidth(ctx, th, m, w, h);
  cv.width = Math.max(1, Math.round(fw * scale));
  cv.height = Math.max(1, Math.round(h * scale));
  drawGenesFigure(ctx, th, readTheme(el).bg, m, { ...f, label: geneLabels.short(f.gene) }, r.layer_label, w, h, scale);
  return cv;
}

/** Positions and colors of `c` on the open data (plotData caches them); `missing` when there is nothing to plot. */
async function fetchData(c: PlotControls): Promise<ViewData | { missing: string }> {
  const r = coordsRequest(c);
  if ('missing' in r) return r;
  const id = plotData.dataId();
  const k = colorRequest(c);
  const [pos, col] = await Promise.all([
    plotData.positions(id, r),
    k ? plotData.color(id, k).then((x) => ({ c: x, e: '' }), (e) => ({ c: null, e: firstLine(e) })) : Promise.resolve({ c: null, e: '' }),
  ]);
  return { pos, color: col.c, colorError: col.e };
}

/** A 1D view's data on the open data, read as the cell plot reads it; `missing` when there is nothing to plot. */
async function fetchDist(c: PlotControls): Promise<{ data: DistData; colorError: string } | { missing: string }> {
  const r = distRequest(c);
  if ('missing' in r) return r;
  const id = plotData.dataId();
  const cat = (col: string | null) =>
    col
      ? plotData.color(id, { column: col }).then((x) => ({ c: x.kind === 'categorical' ? x : null, e: '' }), (e) => ({ c: null, e: firstLine(e) }))
      : Promise.resolve({ c: null, e: '' });
  const color = r.color ? plotData.color(id, r.color).then((x) => ({ c: x, e: '' }), (e) => ({ c: null, e: firstLine(e) })) : Promise.resolve({ c: null, e: '' });
  const [values, g, k, sp] = await Promise.all([plotData.values(id, r.values), cat(r.group), color, cat(r.split)]);
  const over = g.c && sp.c ? splitLimit(g.c.categories.length, sp.c.categories.length) : '';
  if (over) return { missing: over };
  return { data: { values, group: g.c, color: k.c, split: sp.c }, colorError: g.e || sp.e || k.e };
}

/** A view's figure size (CSS px): as pinned, else its plot size. */
function sizeOf(spec: ViewSpec): [number, number] {
  const cc = spec.controls;
  return spec.web?.size ?? [num(cc.plot_width, 0) || 900, num(cc.plot_height, 0) || 600];
}

interface Thumb {
  /** data state and view state it was drawn for */
  key: string;
  url: string;
  /** the color could not be read ("gene 'XIST' missing") */
  colorError: string;
}

class Views {
  items = $state.raw<ViewItem[]>([]);
  /** why views can't change here ('' they can): a session open view only in this tab (sessions.svelte.ts) */
  locked = $state('');
  /** PNG resolution as typed (Views tab); `dpi` is the value in effect */
  dpiText = $state(String(DPI_DEFAULT));
  thumbs = $state.raw<Record<string, Thumb>>({});
  private seq = 0;
  private loaded = false;
  /** what Python holds: the list and the data state it was written to */
  private savedJson = '';
  private savedFor: DatasetSummary | null = null;
  private saving = false;
  private drawing = false;

  get dpi(): number {
    const n = parseInt(this.dpiText, 10);
    return Number.isNaN(n) ? DPI_DEFAULT : Math.min(DPI_MAX, Math.max(DPI_MIN, n));
  }

  get pinned(): PinnedView[] {
    return this.items.filter((v): v is PinnedView => v.kind === 'view');
  }

  view(id: string): PinnedView | undefined {
    return this.pinned.find((v) => v.id === id);
  }

  // ---------------------------------------------------------------- the dataset's views

  /** After a dataset opens: its stored views. A failure leaves none (the dataset still opens). */
  async load() {
    this.reset();
    if (viewerMode.on) {
      // the viewer: this browser's pins of the dataset (localStorage), never the file's
      this.items = viewerPins.read().map((spec) => ({ kind: 'view', id: spec.id || this.newId(), spec }));
      this.savedJson = this.json();
      this.savedFor = dataset.summary;
      this.loaded = true;
      return;
    }
    try {
      const { views } = await runtime.backend.call('views.load', {});
      this.items = views.map((spec) => ({ kind: 'view', id: spec.id || this.newId(), spec }));
      this.savedJson = this.json();
    } catch (e) {
      toasts.push('warning', `Can't read pinned views · ${firstLine(e)}`);
    }
    this.savedFor = dataset.summary;
    this.loaded = true;
  }

  private json(): string {
    return JSON.stringify(this.pinned.map((v) => v.spec));
  }

  /** Write the views to the dataset when they or the data changed and Python is free (Workspace calls it in an effect). */
  autosave() {
    const s = dataset.summary;
    const json = this.json();
    if (viewerMode.on) {
      // the viewer: written to this browser only
      if (this.loaded && json !== this.savedJson && viewerPins.write(JSON.parse(json) as ViewSpec[])) this.savedJson = json;
      return;
    }
    if (!this.loaded || !s || steps.busy || runtime.status !== 'ready' || this.saving || this.locked) return;
    if (s === this.savedFor && json === this.savedJson) return;
    this.saving = true;
    const specs = JSON.parse(json) as ViewSpec[];
    runtime.backend
      .call('views.save', { views: specs })
      .then(
        () => {
          this.savedJson = json;
          this.savedFor = s;
        },
        (e) => {
          // the data went away (Stop): written again once it is back; otherwise say so once
          this.savedFor = s;
          this.savedJson = json;
          if (toErrorInfo(e).type !== 'Stopped') toasts.push('error', `Can't save pinned views · ${firstLine(e)}`);
        },
      )
      .finally(() => {
        this.saving = false;
        this.autosave();
      });
  }

  reset() {
    for (const v of this.items) if (v.kind === 'snapshot') URL.revokeObjectURL(v.url);
    this.items = [];
    this.thumbs = {};
    this.loaded = false;
    this.savedJson = '';
    this.savedFor = null;
  }

  private newId(): string {
    return `${Date.now().toString(16).slice(-6)}${(++this.seq).toString(16).padStart(2, '0')}`;
  }

  /** "View n": one more than the highest such name, at least the count. */
  private nextName(): string {
    let n = this.items.length;
    for (const v of this.items) {
      const m = /^View (\d+)$/.exec(this.nameOf(v));
      if (m) n = Math.max(n, Number(m[1]));
    }
    return `View ${n + 1}`;
  }

  nameOf(v: ViewItem): string {
    return v.kind === 'view' ? v.spec.name : v.name;
  }

  // ---------------------------------------------------------------- badges and summary

  /** "UMAP · 2D · leiden", "PCA · 1D · PC1 by leiden" (LayoutB) */
  summary(v: ViewItem): string {
    if (v.kind === 'snapshot') return 'Snapshot · PNG only';
    const f = genesFigOf(v.spec);
    if (f) return genesSummary(f, xKind(dataset.summary, f.x), defaultLayer(dataset.summary), (g) => geneLabels.short(g));
    const c = controlsOf(v.spec);
    const d = c.n_dimensions;
    if (d === '1D') {
      const dist = distOf(c);
      return `${basisName(c.data_key)} · 1D · ${varName(c.data_key, dist.v, widthOf(dataset.summary, c.data_key), (g) => geneLabels.short(g)) || 'none'}${dist.group ? ` by ${dist.group}` : ''}`;
    }
    const color = c.gene?.gene ? geneLabels.short(c.gene.gene) : c.color;
    return `${basisName(c.data_key)} · ${d} · ${color || 'none'}`;
  }

  /** Steps that ran successfully after the pin and wrote something the view reads (labels, once each, in run order);
   *  null when the pin point is unknown (pinned on other data). */
  changes(spec: ViewSpec): string[] | null {
    const at = spec.web?.history_success;
    if (typeof at !== 'number') return null;
    const r = reads(spec);
    const out: string[] = [];
    let i = 0;
    for (const h of dataset.summary?.history ?? []) {
      if (!ok(h)) continue;
      if (++i <= at) continue;
      if (!writesOf(h).some((w) => r.some((x) => keyHit(w, x)))) continue;
      const label = steps.historyLabel(h.step, h.slot, h.slot_label);
      if (!out.includes(label)) out.push(label);
    }
    return out;
  }

  /** The data the view needs is gone: Restore is disabled (data key missing). */
  blocked(v: PinnedView): string {
    if (v.spec.source === 'genes') return ''; // the Genes tab says what is missing
    const c = v.spec.controls;
    const key = String(c.data_key);
    if (key !== 'metadata' && !embeddings(dataset.summary).some((o) => o.key === key)) return `${basisName(key)} missing`;
    return '';
  }

  /** Data changed since pin: the zoom no longer applies (as sclab's restore). */
  stale(v: PinnedView): boolean {
    const ch = this.changes(v.spec);
    return ch === null || ch.length > 0;
  }

  /** The view's saved zoom as a data window, unless the data changed since pin; null = the whole data. */
  zoomOf(v: PinnedView): View | null {
    const r = v.spec.ranges;
    return !this.stale(v) && r?.x && r?.y ? { x0: r.x[0], x1: r.x[1], y0: r.y[0], y1: r.y[1] } : null;
  }

  /** The view's saved 3D camera, unless the data changed since pin (the framing then); null = the framing. */
  cameraOf(v: PinnedView): CameraState | null {
    return this.stale(v) ? null : cameraFromJSON(v.spec.web?.camera);
  }

  badges(v: ViewItem): Badge[] {
    if (v.kind === 'snapshot') return [];
    const out: Badge[] = [];
    const b = (text: string, tip = '') => out.push({ text, tip });
    const spec = v.spec;
    const c = spec.controls;
    const s = dataset.summary;
    const f = genesFigOf(spec);
    if (f) {
      const cols = new Set((s?.obs ?? []).map((o) => o.name));
      for (const col of [f.x, f.split]) if (col && !cols.has(col)) b(`column '${col}' missing`);
      const err = this.thumbs[v.id]?.colorError;
      if (err && !out.length) b(err);
      const ch = this.changes(spec);
      if (ch === null) b('data changed since pin', 'Pinned on other data');
      else if (ch.length) b('data changed since pin', `${ch.join(', ')} ran after pin`);
      return out;
    }
    const blocked = this.blocked(v);
    if (blocked) b(blocked);
    else {
      if (c.data_key === 'metadata') {
        const cols = new Set((s?.obs ?? []).map((o) => o.name));
        for (const a of [c.selected_axes_1, c.selected_axes_2]) if (a && !cols.has(String(a))) b(`column '${a}' missing`);
      }
      const thumbErr = this.thumbs[v.id]?.colorError;
      if (spec.source === 'gene' && thumbErr) b(thumbErr);
      else if (spec.source !== 'gene' && c.color && !(s?.obs ?? []).some((o) => o.name === c.color)) b(`color '${c.color}' missing`);
      const ch = this.changes(spec);
      if (ch === null) b('data changed since pin', 'Pinned on other data');
      else if (ch.length) b('data changed since pin', `${ch.join(', ')} ran after pin`);
      if (c.n_dimensions === '3D' && dimsOf(controlsOf(spec)) !== '3D') b('3D shown in 2D', 'Fewer than 3 components now');
    }
    if (spec.backend === 'jscatter' && c.n_dimensions === '2D' && !spec.ranges) b('zoom not saved', 'Drawn by jscatter · no zoom synced');
    return out;
  }

  // ---------------------------------------------------------------- pin, update, restore

  private openAct() {
    return {
      label: 'Open',
      run: () => {
        ui.section = 'analyze';
        ui.openTab('views');
      },
    };
  }

  /** Pin a new view. `tabId`: a tab restored from a view now shows the new one. */
  pin(p: PinState, tabId: string | null): PinnedView | undefined {
    if (this.locked) return;
    const spec = specOf(p, { id: this.newId(), name: this.nextName(), created: new Date().toISOString().replace(/\.\d+Z$/, 'Z') });
    const v: PinnedView = { kind: 'view', id: spec.id, spec };
    this.items = [...this.items, v];
    if (tabId) plots.linkTab(tabId, { id: v.id, name: spec.name, base: stateKey(p.controls, p.zoom, p.camera) });
    toasts.push('success', `${spec.name} pinned`, this.openAct());
    return v;
  }

  /** Update a view from the tab restored from it. */
  update(id: string, p: PinState, tabId: string) {
    if (this.locked) return;
    const old = this.view(id);
    if (!old) return;
    const spec = specOf(p, { id, name: old.spec.name, created: old.spec.created ?? '' });
    this.items = this.items.map((v) => (v.id === id ? { kind: 'view', id, spec } : v));
    plots.linkTab(tabId, { id, name: spec.name, base: stateKey(p.controls, p.zoom, p.camera) });
    toasts.push('success', `${spec.name} updated`);
  }

  /** Pin a Genes tab (`update`: the view it is bound to): gene, layer, X, Split by and display options; `size` the
   *  figure's size on screen (its PNG). The tab is bound to the view from now on. */
  pinGenes(t: GenesTab, size: [number, number], update = false): PinnedView | undefined {
    if (this.locked) return;
    const old = update && t.view ? this.view(t.view.id) : undefined;
    if (update && !old) return;
    const s = dataset.summary;
    const base = old ? { id: old.id, name: old.spec.name, created: old.spec.created ?? '' } : { id: this.newId(), name: this.nextName(), created: new Date().toISOString().replace(/\.\d+Z$/, 'Z') };
    const spec: ViewSpec = {
      v: 3,
      ...base,
      source: 'genes',
      controls: {},
      backend: 'sclab-web',
      n_obs: s?.n_obs ?? 0,
      genes: { gene: t.gene, layer: linkLayer(t.layer), x: t.x, split: t.split, o: { ...t.o } },
      web: { history_success: successes(s), size: [Math.round(size[0]), Math.round(size[1])] },
    };
    const v: PinnedView = { kind: 'view', id: spec.id, spec };
    this.items = old ? this.items.map((x) => (x.id === spec.id ? v : x)) : [...this.items, v];
    plots.linkTab(t.id, { id: v.id, name: spec.name, base: genesState(t) });
    if (old) toasts.push('success', `${spec.name} updated`);
    else toasts.push('success', `${spec.name} pinned`, this.openAct());
    return v;
  }

  /** Pin a result figure: a snapshot of its canvas (PNG only, the thumbnail), with `render` to draw it again at any dpi. */
  async snapshot(name: string, canvas: HTMLCanvasElement, cssW: number, cssH: number, render: FigureRender | null = null) {
    const cv = document.createElement('canvas');
    cv.width = canvas.width;
    cv.height = canvas.height;
    const ctx = cv.getContext('2d')!;
    ctx.fillStyle = readTheme(canvas).bg;
    ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.drawImage(canvas, 0, 0);
    const png = await new Promise<Blob | null>((res) => cv.toBlob(res, 'image/png'));
    if (!png) {
      toasts.push('error', "Can't pin · figure not drawn");
      return;
    }
    const v: Snapshot = { kind: 'snapshot', id: this.newId(), name, png, url: URL.createObjectURL(png), w: cssW, h: cssH, scale: canvas.width / Math.max(1, cssW), render };
    this.items = [...this.items, v];
    toasts.push('success', `${name} pinned`, this.openAct());
  }

  /** Restore: a plot tab named after the view (or the one showing it), with its zoom unless the data changed. */
  restore(id: string) {
    const v = this.view(id);
    if (!v || this.blocked(v)) return;
    const f = genesFigOf(v.spec);
    if (f) {
      const tabId = plots.openGenesView({ id, name: v.spec.name, base: genesState(f) }, f);
      const t = plots.tabs.find((x) => x.id === tabId);
      if (t?.kind === 'genes' && t.view) t.view.base = genesState(t);
      ui.section = 'analyze';
      return;
    }
    const controls = controlsOf(v.spec);
    const zoom = this.zoomOf(v);
    const cam = this.cameraOf(v);
    const { id: tabId, fresh } = plots.openView({ id, name: v.spec.name, base: stateKey(controls, zoom, cam) }, controls);
    if (fresh) {
      const memo = plotData.zoomOf(tabId);
      memo.key = zoom ? ZOOM_PENDING : '';
      memo.view = zoom;
      memo.camKey = cam ? ZOOM_PENDING : '';
      memo.cam = cam;
    }
    ui.section = 'analyze';
  }

  rename(id: string, name: string) {
    if (this.locked) return;
    const clean = name.trim();
    const v = this.items.find((x) => x.id === id);
    if (!v || !clean || clean === this.nameOf(v)) return;
    this.items = this.items.map((x) => (x.id !== id ? x : x.kind === 'view' ? { ...x, spec: { ...x.spec, name: clean } } : { ...x, name: clean }));
    plots.renameView(id, clean);
  }

  move(id: string, d: -1 | 1) {
    if (this.locked) return;
    const list = [...this.items];
    const i = list.findIndex((v) => v.id === id);
    const j = i + d;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    this.items = list;
  }

  /** Delete; Undo puts it back at its place. */
  remove(id: string) {
    if (this.locked) return;
    const at = this.items.findIndex((v) => v.id === id);
    if (at < 0) return;
    const v = this.items[at];
    this.items = this.items.filter((x) => x.id !== id);
    toasts.push('info', `${this.nameOf(v)} deleted`, {
      label: 'Undo',
      run: () => {
        if (this.items.some((x) => x.id === id)) return;
        const next = [...this.items];
        next.splice(Math.min(at, next.length), 0, v);
        this.items = next;
      },
    });
  }

  // ---------------------------------------------------------------- code, PNG, thumbnails

  /** The Python of a view (the Code dialog); '' when there is none. */
  code(id: string): string {
    const v = this.view(id);
    return v && v.spec.source !== 'genes' ? viewCode(v.spec, dataset.summary) : '';
  }

  /** The Python of a view: a Genes view's from Python (genes.code: the sclab call with its params), else `code`. */
  async codeOf(id: string): Promise<string> {
    const v = this.view(id);
    const f = v ? genesFigOf(v.spec) : null;
    if (!f) return this.code(id);
    const kind = xKind(dataset.summary, f.x);
    if (!kind) throw new Error(`column '${f.x}' missing`);
    const { code } = await runtime.backend.call('genes.code', genesCodeParams(f, kind, !!runtime.env?.genes_split));
    return code;
  }

  /** PNG at the Views dpi: a view drawn as the plot's Save draws it, at the size it was pinned at; a snapshot drawn again at that dpi. */
  async png(id: string) {
    const v = this.items.find((x) => x.id === id);
    if (!v) return;
    const dpi = this.dpi;
    const file = fileSafe(this.nameOf(v));
    try {
      if (v.kind === 'snapshot') {
        toasts.push('info', `Download started · ${file}.png · ${dpi}\u00a0dpi`);
        saveBytes(`${file}.png`, new Uint8Array(await (await this.snapshotPng(v, dpi / 100)).arrayBuffer()), 'image/png');
        return;
      }
      const f = genesFigOf(v.spec);
      if (f) {
        const r = await fetchGenes(f);
        if ('missing' in r) throw new Error(r.missing);
        const [w, h] = v.spec.web?.size ?? [900, 520];
        const cv = genesCanvas(r, f, w, h, dpi / 100, document.body);
        const blob = cv && (await new Promise<Blob | null>((res) => cv.toBlob(res, 'image/png')));
        if (!blob) throw new Error('PNG export failed');
        toasts.push('info', `Download started · ${file}.png · ${dpi}\u00a0dpi`);
        saveBytes(`${file}.png`, new Uint8Array(await blob.arrayBuffer()), 'image/png');
        return;
      }
      const c = controlsOf(v.spec);
      const size = sizeOf(v.spec);
      if (dimsOf(c) === '1D') {
        // the 1D plot, as the plot toolbar's Save draws it
        const r = await fetchDist(c);
        if ('missing' in r) throw new Error(r.missing);
        const fig = distFigure(c, r.data, size, readTheme(document.body), dataset.summary, dpi / 100);
        if (!fig) throw new Error('nothing to plot');
        toasts.push('info', `Download started · ${file}.png · ${dpi}\u00a0dpi`);
        await savePng(file, fig, dpi);
        return;
      }
      const d = await fetchData(c);
      if ('missing' in d) throw new Error(d.missing);
      const zoom = this.zoomOf(v);
      toasts.push('info', `Download started · ${file}.png · ${dpi}\u00a0dpi`);
      await savePng(file, viewFigure(c, d.pos, d.color, zoom, size, readTheme(document.body), dataset.summary), dpi);
    } catch (e) {
      toasts.push('error', `Can't save figure · ${firstLine(e)}`);
    }
  }

  /** A snapshot's PNG at `scale` device px per CSS px: drawn again offscreen; the captured pixels are resampled only for a
   *  figure that can't be drawn again. */
  private async snapshotPng(v: Snapshot, scale: number): Promise<Blob> {
    if (v.render) {
      const cv = document.createElement('canvas');
      cv.width = Math.max(1, Math.round(v.w * scale));
      cv.height = Math.max(1, Math.round(v.h * scale));
      const ctx = cv.getContext('2d');
      if (ctx) {
        v.render(ctx, cv.width / v.w);
        const out = await new Promise<Blob | null>((res) => cv.toBlob(res, 'image/png'));
        if (out) return out;
      }
    }
    return this.resample(v, scale);
  }

  private async resample(v: Snapshot, scale: number): Promise<Blob> {
    if (Math.abs(scale - v.scale) < 0.01) return v.png;
    const img = await createImageBitmap(v.png);
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(v.w * scale));
    cv.height = Math.max(1, Math.round(v.h * scale));
    const ctx = cv.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, cv.width, cv.height);
    const out = await new Promise<Blob | null>((res) => cv.toBlob(res, 'image/png'));
    if (!out) throw new Error('PNG export failed');
    return out;
  }

  private thumbKey(v: PinnedView): string {
    const f = genesFigOf(v.spec);
    if (f) return `${plotData.dataId()}|genes|${genesState(f)}|${!!runtime.env?.genes_split}`;
    return `${plotData.dataId()}|${stateKey(controlsOf(v.spec), this.zoomOf(v), this.cameraOf(v))}`;
  }

  /** A Genes view's thumbnail: the figure at its pinned size, scaled into the card (centered on the background). */
  private async genesThumb(v: PinnedView, f: GenesFig, key: string, el: Element): Promise<Thumb> {
    const r = await fetchGenes(f);
    if ('missing' in r) return { key, url: '', colorError: r.missing };
    const [w, h] = v.spec.web?.size ?? [640, 360];
    const fig = genesCanvas(r, f, w, h, 1, el);
    const cv = document.createElement('canvas');
    cv.width = THUMB_W;
    cv.height = THUMB_H;
    const ctx = cv.getContext('2d');
    if (!fig || !ctx) return { key, url: '', colorError: '' };
    const th = readTheme(el);
    ctx.fillStyle = th.bg;
    ctx.fillRect(0, 0, THUMB_W, THUMB_H);
    const k = Math.min((THUMB_W - 8) / fig.width, (THUMB_H - 8) / fig.height);
    const dw = fig.width * k;
    const dh = fig.height * k;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(fig, (THUMB_W - dw) / 2, (THUMB_H - dh) / 2, dw, dh);
    ctx.strokeStyle = th.frame;
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, THUMB_W - 1, THUMB_H - 1);
    return { key, url: cv.toDataURL('image/png'), colorError: '' };
  }

  /** A view's thumbnail is out of date (drawn for other data or another state). */
  thumbStale(v: PinnedView): boolean {
    return this.thumbs[v.id]?.key !== this.thumbKey(v);
  }

  /** Draw the missing or outdated thumbnails, one at a time, while Python is free. `el` gives the theme. */
  async drawThumbs(el: Element) {
    if (this.drawing) return;
    this.drawing = true;
    try {
      for (;;) {
        if (steps.busy || runtime.status !== 'ready' || !dataset.summary) return;
        const v = this.pinned.find((x) => !this.blocked(x) && this.thumbStale(x));
        if (!v) return;
        const key = this.thumbKey(v);
        let thumb: Thumb;
        try {
          const f = genesFigOf(v.spec);
          if (f) thumb = await this.genesThumb(v, f, key, el);
          else if (dimsOf(controlsOf(v.spec)) === '1D') {
            const c = controlsOf(v.spec);
            const r = await fetchDist(c);
            thumb = 'missing' in r ? { key, url: '', colorError: '' } : { key, url: distThumb(c, r.data, sizeOf(v.spec), readTheme(el), dataset.summary), colorError: r.colorError };
          } else {
            const c = controlsOf(v.spec);
            const d = await fetchData(c);
            if ('missing' in d) thumb = { key, url: '', colorError: '' };
            else {
              const zoom = this.zoomOf(v);
              thumb = { key, url: drawThumb(c, d.pos, encodeView(c, d.pos, d.color), zoom, readTheme(el)), colorError: d.colorError };
            }
          }
        } catch (e) {
          if (toErrorInfo(e).type === 'Stopped') return;
          thumb = { key, url: '', colorError: '' };
        }
        // the view may have changed or gone meanwhile: keep the result only if it still applies
        const now = this.view(v.id);
        if (now && this.thumbKey(now) === key) this.thumbs = { ...this.thumbs, [v.id]: thumb };
      }
    } finally {
      this.drawing = false;
    }
  }
}

export const views = new Views();
