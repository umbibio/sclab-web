// Pinned views (HANDOFF "Pinned views", requirements §4.8; LayoutB.dc.html Views tab). A view is sclab's pinned-view
// spec (sclab.dataset.plotter._views, v3): the plot controls under sclab's names, the zoom, the history it was pinned
// at. Views are stored in the dataset (uns["sclab"]["views"], `views.save`), so they travel with the h5ad file and
// round-trip with the notebook; the app's list is the truth while the dataset is open and is written back whenever it
// or the data changes (a restore after Stop replaces the data). Snapshots of result figures (PNG only) stay here:
// never restorable, never saved in the file.
//
// "data changed since pin": each step declares what it writes (WRITES), a view what it reads (`reads`); a successful
// History entry after the pin that writes something the view reads gets the badge, its tooltip naming the steps.
import type { DatasetSummary, HistoryEntry, PlotColor, ViewSpec } from '../backend';
import { readTheme } from '../plot/colormaps';
import { fileSafe, savePng } from '../plot/exportFigure';
import { saveBytes } from '../download';
import { sameView, type View } from '../plot/render';
import { viewCode } from '../plot/viewCode';
import { drawThumb, encodeView, viewFigure } from '../plot/viewFigure';
import { dataset } from './dataset.svelte';
import { colorRequest, coordsRequest, plotData, ZOOM_PENDING, type Positions } from './plotData.svelte';
import { basisName, COLORSCALES, embeddings, freshControls, plots, type Colorscale, type PlotControls } from './plots.svelte';
import { runtime, toErrorInfo } from './runtime.svelte';
import { steps } from './steps.svelte';
import { toasts } from './toasts.svelte';
import { ui } from './ui.svelte';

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
  /** the user's pan and zoom; null = the whole data */
  zoom: View | null;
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
  qc: ['obs:total_counts', 'obs:n_genes_by_counts', 'obs:n_genes', 'obs:barcode_rank', 'obs:pct_counts_*'],
  preprocess: ['X', 'layers:*'],
  pca: ['obsm:X_pca'],
  integration: (p) => [`obsm:${p.use_rep || 'X_pca'}_${p.flavor ?? ''}${p.flavor ? '' : '*'}`],
  neighbors: [],
  umap: ['obsm:X_umap', 'obsm:X_2Dumap'],
  cluster: ['obs:leiden'],
  transfer_metadata: ['obs:transferred_*'],
  doublet_detection: (p) => (p.flavor ? [`obs:${p.flavor}_*`] : []),
  combine_doublets: ['obs:doublet_*'],
  attach_metadata: ['obs:*'],
  guided_pseudotime: ['obs:pseudotime*'],
  subsample_cells: ['*'],
};

const keyHit = (w: string, r: string) => w === '*' || w === r || (w.endsWith('*') && r.startsWith(w.slice(0, -1)));

/** A history entry's step key: the schema whose description or name it records, else its description in snake case. */
function stepKey(h: HistoryEntry): string {
  const s = steps.list.find((x) => x.description === h.step || x.name === h.step);
  return s?.name ?? h.step.trim().toLowerCase().replace(/\s+/g, '_');
}

function writesOf(h: HistoryEntry): string[] {
  const w = WRITES[stepKey(h)];
  return typeof w === 'function' ? w(h.params ?? {}) : (w ?? []);
}

/** What a view reads: its data key (metadata: its two axis columns), the gene's layer or the color column, the size column. */
function reads(spec: ViewSpec): string[] {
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
const scaleOf = (v: unknown): Colorscale | null => (COLORSCALES.includes(v as Colorscale) ? (v as Colorscale) : null);

/** A view's plot controls (2D: a 1D or 3D notebook view shows its first two axes). */
export function controlsOf(spec: ViewSpec): PlotControls {
  const c = spec.controls;
  const gene = spec.source === 'gene' && spec.gene ? spec.gene : null;
  return {
    ...freshControls(String(c.data_key ?? 'metadata')),
    selected_axes_1: String(c.selected_axes_1 ?? ''),
    selected_axes_2: String(c.selected_axes_2 ?? ''),
    log_axes_1: !!c.log_axes_1,
    log_axes_2: !!c.log_axes_2,
    color: typeof c.color === 'string' && c.color ? c.color : null,
    gene: gene ? { gene: gene.gene, layer: gene.layer ?? null, colorscale: scaleOf(gene.colorscale) } : null,
    marker_size: num(c.marker_size, 1),
    marker_opacity: num(c.marker_opacity, 1),
    aspect_equal: !!c.aspect_equal,
    enable_hover_info: c.enable_hover_info !== false,
    emphasize_values: c.emphasize_values !== false,
    colorscale: scaleOf(spec.web?.colorscale),
  };
}

function specOf(p: PinState, base: { id: string; name: string; created: string }): ViewSpec {
  const c = p.controls;
  const z = p.zoom;
  const s = dataset.summary;
  return {
    v: 3,
    id: base.id,
    name: base.name,
    created: base.created,
    source: c.gene ? 'gene' : 'controls',
    // every control sclab's thumbnails and code read; the notebook keeps its own figure size (web.size is ours)
    controls: {
      data_key: c.data_key,
      n_dimensions: '2D',
      selected_axes_1: c.selected_axes_1,
      selected_axes_2: c.selected_axes_2,
      log_axes_1: c.log_axes_1,
      log_axes_2: c.log_axes_2,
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
    web: { history_success: successes(s), size: [Math.round(p.size[0]), Math.round(p.size[1])], colorscale: c.colorscale },
  };
}

const r6 = (v: number) => Number(v.toPrecision(6));

/** What a plot tab shows, for "changed since restore or pin": its controls and its zoom. */
export function stateKey(c: PlotControls, zoom: View | null): string {
  const z = zoom ? [zoom.x0, zoom.x1, zoom.y0, zoom.y1].map(r6) : null;
  const g = c.gene ? [c.gene.gene, c.gene.layer, c.gene.colorscale] : null;
  return JSON.stringify([c.data_key, c.selected_axes_1, c.selected_axes_2, c.log_axes_1, c.log_axes_2, c.color, g, c.marker_size, c.marker_opacity, c.aspect_equal, c.enable_hover_info, c.emphasize_values, c.colorscale, z]);
}

/** Whether a plot tab still shows the state `base` (a `stateKey`): the same controls, and the same zoom up to float noise
 *  and sub-pixel moves (VIEW_TOL). */
export function sameState(c: PlotControls, zoom: View | null, base: string): boolean {
  let b: unknown[];
  try {
    b = JSON.parse(base) as unknown[];
  } catch {
    return false;
  }
  const cur = JSON.parse(stateKey(c, null)) as unknown[];
  const n = cur.length - 1;
  if (b.length !== cur.length || JSON.stringify(b.slice(0, n)) !== JSON.stringify(cur.slice(0, n))) return false;
  const z = b[n] as number[] | null;
  if (!z || !zoom) return !z && !zoom;
  return sameView(zoom, { x0: z[0], x1: z[1], y0: z[2], y1: z[3] });
}

const firstLine = (e: unknown) => toErrorInfo(e).message.split('\n')[0];

type ViewData = { pos: Positions; color: PlotColor | null; colorError: string };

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

interface Thumb {
  /** data state and view state it was drawn for */
  key: string;
  url: string;
  /** the color could not be read ("gene 'XIST' missing") */
  colorError: string;
}

class Views {
  items = $state.raw<ViewItem[]>([]);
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
    if (!this.loaded || !s || steps.busy || runtime.status !== 'ready' || this.saving) return;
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

  /** "UMAP · 2D · leiden" */
  summary(v: ViewItem): string {
    if (v.kind === 'snapshot') return 'Snapshot · PNG only';
    const c = v.spec.controls;
    const color = v.spec.source === 'gene' ? v.spec.gene?.gene : c.color;
    return `${basisName(String(c.data_key))} · 2D · ${color || 'none'}`;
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

  /** The data the view needs is gone: Restore is disabled (data key missing, or a 1D view). */
  blocked(v: PinnedView): string {
    const c = v.spec.controls;
    if (c.n_dimensions === '1D') return '1D view · notebook only';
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

  badges(v: ViewItem): Badge[] {
    if (v.kind === 'snapshot') return [];
    const out: Badge[] = [];
    const b = (text: string, tip = '') => out.push({ text, tip });
    const spec = v.spec;
    const c = spec.controls;
    const s = dataset.summary;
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
      if (c.n_dimensions === '3D') b('3D shown in 2D');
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
  pin(p: PinState, tabId: string | null): PinnedView {
    const spec = specOf(p, { id: this.newId(), name: this.nextName(), created: new Date().toISOString().replace(/\.\d+Z$/, 'Z') });
    const v: PinnedView = { kind: 'view', id: spec.id, spec };
    this.items = [...this.items, v];
    if (tabId) plots.linkTab(tabId, { id: v.id, name: spec.name, base: stateKey(p.controls, p.zoom) });
    toasts.push('success', `${spec.name} pinned`, this.openAct());
    return v;
  }

  /** Update a view from the tab restored from it. */
  update(id: string, p: PinState, tabId: string) {
    const old = this.view(id);
    if (!old) return;
    const spec = specOf(p, { id, name: old.spec.name, created: old.spec.created ?? '' });
    this.items = this.items.map((v) => (v.id === id ? { kind: 'view', id, spec } : v));
    plots.linkTab(tabId, { id, name: spec.name, base: stateKey(p.controls, p.zoom) });
    toasts.push('success', `${spec.name} updated`);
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
    const controls = controlsOf(v.spec);
    const zoom = this.zoomOf(v);
    const { id: tabId, fresh } = plots.openView({ id, name: v.spec.name, base: stateKey(controls, zoom) }, controls);
    if (fresh) {
      const memo = plotData.zoomOf(tabId);
      memo.key = zoom ? ZOOM_PENDING : '';
      memo.view = zoom;
    }
    ui.section = 'analyze';
  }

  rename(id: string, name: string) {
    const clean = name.trim();
    const v = this.items.find((x) => x.id === id);
    if (!v || !clean || clean === this.nameOf(v)) return;
    this.items = this.items.map((x) => (x.id !== id ? x : x.kind === 'view' ? { ...x, spec: { ...x.spec, name: clean } } : { ...x, name: clean }));
    plots.renameView(id, clean);
  }

  move(id: string, d: -1 | 1) {
    const list = [...this.items];
    const i = list.findIndex((v) => v.id === id);
    const j = i + d;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    this.items = list;
  }

  /** Delete; Undo puts it back at its place. */
  remove(id: string) {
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
    return v ? viewCode(v.spec, dataset.summary) : '';
  }

  /** PNG at the Views dpi: a view drawn as the plot's Save draws it, at the size it was pinned at; a snapshot drawn again at that dpi. */
  async png(id: string) {
    const v = this.items.find((x) => x.id === id);
    if (!v) return;
    const dpi = this.dpi;
    const file = fileSafe(this.nameOf(v));
    try {
      if (v.kind === 'snapshot') {
        toasts.push('info', `Download started · ${file}.png · ${dpi} dpi`);
        saveBytes(`${file}.png`, new Uint8Array(await (await this.snapshotPng(v, dpi / 100)).arrayBuffer()), 'image/png');
        return;
      }
      const c = controlsOf(v.spec);
      const d = await fetchData(c);
      if ('missing' in d) throw new Error(d.missing);
      const zoom = this.zoomOf(v);
      const cc = v.spec.controls;
      const size: [number, number] = v.spec.web?.size ?? [num(cc.plot_width, 0) || 900, num(cc.plot_height, 0) || 600];
      toasts.push('info', `Download started · ${file}.png · ${dpi} dpi`);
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
    return `${plotData.dataId()}|${stateKey(controlsOf(v.spec), this.zoomOf(v))}`;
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
          const c = controlsOf(v.spec);
          const d = await fetchData(c);
          if ('missing' in d) thumb = { key, url: '', colorError: '' };
          else {
            const zoom = this.zoomOf(v);
            thumb = { key, url: drawThumb(c, d.pos, encodeView(c, d.pos, d.color), zoom, readTheme(el)), colorError: d.colorError };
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
