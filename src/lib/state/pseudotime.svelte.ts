// Guided Pseudotime (StepPanel.dc.html `pseudotime`, LayoutB drawing mode): the path, drawn on the main plot or "auto",
// is the step's `guide` param ({path, basis, dims}: sclab.tools.cellflow.drawn_path's arguments), set as a value the
// user changed so it goes with every panel_state and run. The basis is "Use representation": drawing switches the main
// plot to it and records its axes. While drawing, the plot controls and the View only switch are locked and the drag
// draws instead of panning; Finish turns the strokes into SVG path data in data coordinates.
// The notebook's buttons around the step are widget callbacks in sclab, not step actions: Plot signal (a plot tab),
// the fitted curve (drawn over the main plot) and Estimate start come from rpc's pseudotime.* methods.
import { BackendError, type PseudotimeCurve, type PseudotimeGuide, type PseudotimeSignal } from '../backend';
import { dataset } from './dataset.svelte';
import { log } from './log.svelte';
import { axisIndex, embeddings, MAIN, plots, type PlotControls } from './plots.svelte';
import { runtime, toErrorInfo } from './runtime.svelte';
import { steps } from './steps.svelte';
import { toasts } from './toasts.svelte';
import { ui } from './ui.svelte';

/** sclab's step name. */
export const GP = 'guided_pseudotime';

export type Pt = [number, number];

/** A line over the cell plot, in data coordinates. `draft`: dashed (being drawn); `dots`: the drawn path's vertices;
 *  `arrow`: an arrowhead at the end (the fitted curve's direction). */
export interface Overlay {
  pts: Pt[];
  draft?: boolean;
  dots?: boolean;
  arrow?: boolean;
}

interface Drawing {
  key: string;
  basis: string;
  dims: [number, number];
  strokes: Pt[][];
  /** the step's guide before: Abandon puts it back */
  prev: PseudotimeGuide | null;
}

/** sclab smooths a path of 5+ vertices and projects every cell on 100 points per vertex (cells x points in memory):
 *  a drawn path keeps at most this many vertices. */
const MAX_VERTICES = 24;

const isGuide = (g: unknown): g is PseudotimeGuide =>
  !!g && typeof g === 'object' && typeof (g as PseudotimeGuide).path === 'string' && Array.isArray((g as PseudotimeGuide).dims);

/** Strokes as SVG path data ("M x,y L x,y ..." per stroke), thinned to MAX_VERTICES; decimals by the values' size. */
export function pathData(strokes: Pt[][]): string {
  const kept = strokes.filter((s) => s.length >= 2);
  const total = kept.reduce((n, s) => n + s.length, 0);
  const step = Math.max(1, Math.ceil(total / MAX_VERTICES));
  const thin = kept.map((s) => {
    if (step === 1) return s;
    const out = s.filter((_, i) => i % step === 0);
    if (out[out.length - 1] !== s[s.length - 1]) out.push(s[s.length - 1]);
    return out;
  });
  let m = 0;
  for (const s of thin) for (const [x, y] of s) m = Math.max(m, Math.abs(x), Math.abs(y));
  const dec = Math.min(10, Math.max(2, 5 - Math.ceil(Math.log10(m || 1))));
  const f = (v: number) => {
    const t = v.toFixed(dec);
    return /^-0\.?0*$/.test(t) ? t.slice(1) : t;
  };
  // sclab joins the strokes with straight lines and fits splines over the cumulative length, which must grow at every
  // vertex: a vertex equal to the one before is left out (a stroke starting where the last one ended continues it),
  // and a stroke left with one vertex is dropped (svgpathtools needs a segment after each M)
  const out: string[][] = [];
  let last = '';
  for (const s of thin) {
    s.forEach(([x, y], i) => {
      const v = `${f(x)},${f(y)}`;
      if (v === last) return;
      if (i === 0 || !out.length) out.push([]);
      out[out.length - 1].push(v);
      last = v;
    });
    if (out.at(-1)?.length === 1) {
      out.pop();
      last = out.at(-1)?.at(-1) ?? '';
    }
  }
  return out
    .map((s) => s.map((v, i) => `${i ? 'L' : 'M'}${v}`).join(' '))
    .join(' ');
}

/** The vertices of SVG path data written by pathData (M/L commands), one list per stroke. */
export function parsePath(path: string): Pt[][] {
  const out: Pt[][] = [];
  for (const m of path.matchAll(/([ML])\s*(-?[\d.eE+-]+)\s*[, ]\s*(-?[\d.eE+-]+)/g)) {
    const p: Pt = [Number(m[2]), Number(m[3])];
    if (m[1] === 'M' || !out.length) out.push([p]);
    else out[out.length - 1].push(p);
  }
  return out;
}

class Pseudotime {
  drawing = $state<Drawing | null>(null);
  /** the last drawn path per step item: Draw after Auto brings it back */
  private drawn: Record<string, PseudotimeGuide> = {};
  /** Plot signal per step item, shown in its plot tab */
  signal = $state.raw<Record<string, PseudotimeSignal>>({});
  /** the fitted curve over the main plot, and whether it shows */
  curve = $state.raw<PseudotimeCurve | null>(null);
  curveOn = $state(false);
  /** an action in flight ('' = none) */
  pending = $state('');

  /** The Guided Pseudotime item whose path the main plot shows: the selected one, else the step's first. */
  get key(): string {
    if (steps.schema(steps.sel)?.name === GP) return steps.sel;
    return steps.items.find((i) => i.step.name === GP)?.key ?? '';
  }

  guide(key: string): PseudotimeGuide | null {
    const g = steps.values[key]?.guide;
    return isGuide(g) ? g : null;
  }

  mode(key: string): 'draw' | 'auto' {
    return this.guide(key)?.path === 'auto' ? 'auto' : 'draw';
  }

  private useRep(key: string): string {
    const v = steps.values[key]?.use_rep;
    return typeof v === 'string' ? v : '';
  }

  /** Why the Path control can't start drawing or switch now ('' = it can). */
  lockReason(): string {
    if (ui.viewOnly) return 'Not available for view-only data';
    if (steps.busy) return 'Locked while running';
    return '';
  }

  /** Why the use_rep can't be drawn on ('' = it can). */
  basisProblem(key: string): string {
    const rep = this.useRep(key);
    const e = embeddings(dataset.summary).find((o) => o.key === rep);
    if (!rep || !e) return "Choose a 'Use representation'";
    return '';
  }

  /** Path: Draw keeps (or brings back) a drawn path; Auto fits a closed path around the cells of "Use representation". */
  setMode(key: string, mode: 'draw' | 'auto') {
    if (this.lockReason() || mode === this.mode(key)) return;
    if (this.drawing?.key === key) this.abandon(true);
    const g = this.guide(key);
    if (g && g.path !== 'auto') this.drawn[key] = g;
    if (mode === 'auto') steps.setValue(key, 'guide', { path: 'auto', basis: this.useRep(key), dims: [0, 1] });
    else steps.setValue(key, 'guide', this.drawn[key] ?? null);
  }

  /** Auto follows "Use representation". */
  followRep(key: string) {
    const g = this.guide(key);
    const rep = this.useRep(key);
    if (g?.path === 'auto' && rep && g.basis !== rep && !this.basisProblem(key)) steps.setValue(key, 'guide', { path: 'auto', basis: rep, dims: [0, 1] });
  }

  /** Start drawing: the main plot shows "Use representation" (its axes kept if it already does). */
  start(key: string) {
    if (this.lockReason() || this.basisProblem(key) || this.drawing) return;
    const rep = this.useRep(key);
    plots.focus(MAIN);
    if (plots.mainControls.data_key !== rep) plots.update({ data_key: rep });
    const c = plots.mainControls;
    const width = embeddings(dataset.summary).find((o) => o.key === rep)?.width ?? 2;
    const dims: [number, number] = [Math.max(0, axisIndex(rep, c.selected_axes_1, width)), Math.max(0, axisIndex(rep, c.selected_axes_2, width))];
    this.drawing = { key, basis: rep, dims, strokes: [], prev: this.guide(key) };
    this.curveOn = false;
    log.event('Guided Pseudotime · drawing a path');
  }

  addStroke(pts: Pt[]) {
    if (this.drawing && pts.length >= 2) this.drawing.strokes = [...this.drawing.strokes, pts];
  }

  /** Vertices drawn so far. */
  get vertices(): number {
    return this.drawing?.strokes.reduce((n, s) => n + s.length, 0) ?? 0;
  }

  clear() {
    if (this.drawing) this.drawing.strokes = [];
  }

  /** Leave drawing: the path drawn before stays. `quiet`: no toast (switching to Auto). */
  abandon(quiet = false) {
    const d = this.drawing;
    if (!d) return;
    this.drawing = null;
    if (!quiet) toasts.push('info', 'Drawing abandoned');
  }

  finish() {
    const d = this.drawing;
    if (!d) return;
    const path = pathData(d.strokes);
    // sclab needs 2 segments at least
    if (parsePath(path).reduce((n, st) => n + st.length, 0) < 3) {
      toasts.push('warning', 'Path too short · drag on the plot');
      return;
    }
    const guide: PseudotimeGuide = { path, basis: d.basis, dims: d.dims };
    this.drawing = null;
    this.drawn[d.key] = guide;
    steps.setValue(d.key, 'guide', guide);
    toasts.push('info', 'Path saved');
  }

  /** Why the step can't run now beyond sclab's reason ('' = it can): drawing, or Draw without a path (sclab would
   *  fall back to an obs["drawn_path"] left by an earlier run, which a replay can't rebuild). */
  runBlock(key: string): string {
    if (this.drawing?.key === key) return 'Finish or abandon drawing first';
    if (this.mode(key) === 'draw' && !this.guide(key)) return 'Draw a path first';
    return '';
  }

  // ---------------------------------------------------------------- overlays on the main plot

  /** What the main plot draws over the cells for `c` (its controls): the path being drawn, else the selected step's
   *  drawn path, and the fitted curve when shown, each only on the data and axes it belongs to. */
  overlays(c: PlotControls): Overlay[] {
    const width = embeddings(dataset.summary).find((o) => o.key === c.data_key)?.width ?? 0;
    const ax: [number, number] = [axisIndex(c.data_key, c.selected_axes_1, width), axisIndex(c.data_key, c.selected_axes_2, width)];
    const on = (basis: string, dims: [number, number]) => basis === c.data_key && dims[0] === ax[0] && dims[1] === ax[1];
    const out: Overlay[] = [];
    const d = this.drawing;
    if (d) {
      if (on(d.basis, d.dims)) for (const s of d.strokes) out.push({ pts: s, draft: true });
      return out;
    }
    const key = this.key;
    const g = key ? this.guide(key) : null;
    if (g && g.path !== 'auto' && on(g.basis, g.dims)) for (const s of parsePath(g.path)) out.push({ pts: s, dots: true });
    const cv = this.curve;
    if (this.curveOn && cv && cv.use_rep === c.data_key && ax[0] >= 0 && ax[1] >= 0 && this.fitted(cv.key)) {
      const pts = cv.points.filter((p) => p.length > Math.max(ax[0], ax[1])).map((p): Pt => [p[ax[0]], p[ax[1]]]);
      if (cv.periodic && pts.length) pts.push(pts[0]);
      if (pts.length >= 2) out.push({ pts, arrow: true });
    }
    return out;
  }

  /** The tag over the main plot naming its overlay ('' = none). */
  tag(c: PlotControls): string {
    const o = this.overlays(c);
    if (!o.length || this.drawing) return '';
    return o.some((x) => x.arrow) ? 'Fitted curve' : 'Drawn path';
  }

  // ---------------------------------------------------------------- actions

  /** The run of `key` left a pseudotime in the data (obs column and its fitted path). */
  fitted(name: string): boolean {
    const s = dataset.summary;
    return !!name && !!s?.obs.some((o) => o.name === name) && !!s.obsm.some((o) => o.key === `${name}_path`);
  }

  keyAdded(key: string): string {
    const v = steps.values[key]?.key_added;
    return typeof v === 'string' && v ? v : 'pseudotime';
  }

  /** Why an action is off ('' = on). */
  actionBlock(key: string, action: 'signal' | 'curve' | 'start'): string {
    if (ui.viewOnly) return 'Not available for view-only data';
    if (steps.busy || this.pending) return 'Locked while running';
    if (runtime.status !== 'ready') return 'Python not ready';
    if (this.drawing?.key === key) return 'Finish or abandon drawing first';
    if (action === 'signal') {
      if (!this.guide(key)) return 'Draw a path first';
      return this.basisProblem(key) || steps.reasons(key).blocked || '';
    }
    if (!this.fitted(this.keyAdded(key))) return 'Compute pseudotime first';
    if (action === 'start' && this.curve?.key === this.keyAdded(key) && !this.curve.periodic) return 'Closed paths only';
    return '';
  }

  private async act<T>(what: string, label: string, fn: () => Promise<T>): Promise<T | null> {
    this.pending = what;
    try {
      return await fn();
    } catch (e) {
      const info = toErrorInfo(e);
      if (info.type !== 'Stopped') {
        const why = info.message.split('\n')[0] || info.type;
        log.event(`Guided Pseudotime · ${label} failed · ${info.type}: ${why}`);
        toasts.push('error', `Can't ${label.toLowerCase()} · ${why}`);
      }
      return null;
    } finally {
      this.pending = '';
    }
  }

  /** Plot signal: each component along the path, in a plot tab. */
  async plotSignal(key: string) {
    if (this.actionBlock(key, 'signal')) return;
    const v = steps.values[key] ?? {};
    const num = (x: unknown, d: number) => (typeof x === 'number' && Number.isFinite(x) ? x : d);
    const res = await this.act('signal', 'Plot signal', () =>
      runtime.backend.call('pseudotime.signal', {
        use_rep: this.useRep(key),
        guide: $state.snapshot(this.guide(key)!) as PseudotimeGuide,
        residue_threshold: num(v.residue_threshold, 1),
        roughness: num(v.roughness, 0),
        min_snr: num(v.min_snr, 0.25),
      }),
    );
    if (!res) return;
    this.signal = { ...this.signal, [key]: res };
    plots.openSignal(key);
  }

  /** The fitted curve over the main plot, which shows "Use representation" colored by the pseudotime. */
  async showCurve(key: string) {
    const name = this.keyAdded(key);
    const res = await this.act('curve', 'Plot fitted curve', () => runtime.backend.call('pseudotime.curve', { key: name }));
    if (!res) return;
    this.curve = res;
    this.curveOn = true;
    plots.focus(MAIN);
    const c = plots.mainControls;
    const patch: Partial<PlotControls> = {};
    if (res.use_rep && c.data_key !== res.use_rep && embeddings(dataset.summary).some((o) => o.key === res.use_rep)) patch.data_key = res.use_rep;
    if (c.color !== name || c.gene) Object.assign(patch, { color: name, gene: null });
    if (Object.keys(patch).length) plots.update(patch);
  }

  /** Plot fitted curve: show it, or hide it when it shows. */
  toggleCurve(key: string) {
    if (this.curveOn && this.curve?.key === this.keyAdded(key)) this.curveOn = false;
    else void this.showCurve(key);
  }

  curveShown(key: string): boolean {
    return this.curveOn && this.curve?.key === this.keyAdded(key);
  }

  /** Estimate start: a periodic pseudotime shifted so 0 sits at a density minimum (not in History: sclab records no
   *  entry for it). */
  async estimateStart(key: string) {
    if (this.actionBlock(key, 'start')) return;
    const name = this.keyAdded(key);
    const res = await this.act('start', 'Estimate start', async () => {
      const s = await runtime.backend.call('pseudotime.estimate_start', { key: name });
      if (!s) throw new BackendError({ type: 'Error', message: 'No result' });
      return s;
    });
    if (!res) return;
    dataset.summary = res;
    log.event(`Guided Pseudotime · start estimated · ${name}`);
    toasts.push('success', 'Pseudotime start estimated · not in History');
  }

  /** After a run of the step: the main plot shows the fit (as the notebook does). */
  ran(key: string) {
    if (steps.schema(key)?.name === GP) void this.showCurve(key);
  }

  reset() {
    this.drawing = null;
    this.drawn = {};
    this.signal = {};
    this.curve = null;
    this.curveOn = false;
  }
}

export const pseudotime = new Pseudotime();
steps.ranHooks.push((key) => pseudotime.ran(key));

// a new or closed dataset (steps.reset empties the list) starts over; a drawing whose data went away ends; Auto follows
// Use representation
$effect.root(() => {
  $effect(() => {
    if (!steps.list.length) pseudotime.reset();
  });
  $effect(() => {
    const d = pseudotime.drawing;
    if (d && !embeddings(dataset.summary).some((o) => o.key === d.basis)) pseudotime.abandon(true);
  });
  $effect(() => {
    for (const it of steps.items) if (it.step.name === GP) pseudotime.followRep(it.key);
  });
});
