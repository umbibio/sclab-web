// The debug UMAP explorer (?debug=umap, state/debugFlags): UMAP over a grid of min_dist × spread × n_neighbors on copies
// (rpc debug.umap_grid; nothing written to the dataset), shown as small multiples colored by one obs column. One call per
// n_neighbors value (one graph in memory at a time; finished panels show as they land and stay after a Cancel). "Use
// these" runs the real Neighbors and UMAP steps with a panel's values (recorded as any run); "Export grid" saves a PNG
// and a JSON of the params and timings.
import { BackendError, type PlotColor, type UmapGrid, type UmapGridPanel, type UmapGridParams } from '../backend';
import { baseName, saveText } from '../download';
import { dataset } from './dataset.svelte';
import { datasets } from './datasets.svelte';
import { log } from './log.svelte';
import { colorColumns, embeddings } from './plots.svelte';
import { runtime, toErrorInfo } from './runtime.svelte';
import { steps } from './steps.svelte';
import { toasts } from './toasts.svelte';

export const GRID_TEXT = {
  title: 'UMAP explorer',
  button: 'UMAP grid',
  run: 'Run grid',
  cancel: 'Cancel',
  canceling: 'Canceling…',
  use: 'Use these',
  export: 'Export grid',
  close: 'Close',
  noColor: 'None',
  auto: 'auto',
  noRep: 'No representation · run PCA first',
  busy: 'A step is running',
  notReady: 'Python is not ready',
  noSteps: 'No Neighbors or UMAP step in this workflow',
  canceled: (done: number, total: number) => `Canceled · ${done} of ${total}`,
  done: (total: number, secs: number) => `${total} ${total === 1 ? 'layout' : 'layouts'} · ${fmtS(secs)}`,
  combos: (n: number) => `${n} ${n === 1 ? 'combination' : 'combinations'}`,
  tooMany: (n: number) => `${n} combinations · at most ${MAX_PANELS}`,
  used: (label: string) => `Neighbors and UMAP · ${label}`,
  /** why a panel's values can't be recorded: the UMAP step runs with its own fixed values */
  fixed: (s: UmapGrid['umap_step']) => `UMAP step runs min_dist ${num(s.min_dist)} · spread ${num(s.spread)} · ${s.init} · auto epochs · seed ${s.seed}`,
};

export const MAX_PANELS = 64;
const REP_SKIP = /umap|tsne|draw_graph|_trimmed|spatial|_path$/i;

const num = (v: number) => String(Number(v.toPrecision(6)));
const fmtS = (s: number) => `${s < 10 ? s.toFixed(1) : Math.round(s)}\u00a0s`;

export interface GridForm {
  minDist: string;
  spread: string;
  nNeighbors: string;
  init: 'spectral' | 'pca';
  /** '' = auto */
  nEpochs: string;
  seed: string;
  rep: string;
  color: string;
  capOn: boolean;
  cap: string;
}

export const DEFAULT_FORM: GridForm = {
  minDist: '0.05, 0.1, 0.3, 0.5',
  spread: '0.5, 1, 2',
  nNeighbors: '10, 15, 30, 50',
  init: 'spectral',
  nEpochs: '',
  seed: '0',
  rep: '',
  color: '',
  capOn: false,
  cap: '5000',
};

type Parsed = { values: number[]; error: string | null };

/** "0.05, 0.1 0.3;0.5" -> numbers (commas, spaces or semicolons between), each once, in the order given. `int`: whole
 *  numbers; `min` and `strict` (above, not at) bound them. */
export function parseList(text: string, o: { int?: boolean; min?: number; strict?: boolean } = {}): Parsed {
  const parts = text.split(/[\s,;]+/).filter(Boolean);
  if (!parts.length) return { values: [], error: 'Give at least one value' };
  const out: number[] = [];
  for (const s of parts) {
    const v = Number(s);
    if (!Number.isFinite(v)) return { values: [], error: `${s} is not a number` };
    if (o.int && !Number.isInteger(v)) return { values: [], error: `${s} is not a whole number` };
    const min = o.min ?? 0;
    if (v < min || (o.strict && v === min)) return { values: [], error: `${s} · ${o.strict ? 'above' : 'at least'} ${min}` };
    if (!out.includes(v)) out.push(v);
  }
  return { values: out, error: null };
}

/** One whole number ('' allowed: null when `empty` is true). */
function parseOne(text: string, min: number, empty: boolean): { value: number | null; error: string | null } {
  const t = text.trim();
  if (!t) return empty ? { value: null, error: null } : { value: null, error: 'Give a value' };
  const v = Number(t);
  if (!Number.isInteger(v)) return { value: null, error: `${t} is not a whole number` };
  if (v < min) return { value: null, error: `${t} · at least ${min}` };
  return { value: v, error: null };
}

export type FormErrors = Partial<Record<'minDist' | 'spread' | 'nNeighbors' | 'nEpochs' | 'seed' | 'cap' | 'grid', string>>;

/** The rpc params of a form (null with errors), the errors by field, and how many combinations. */
export function gridParams(f: GridForm, rep: string): { params: UmapGridParams | null; errors: FormErrors; total: number } {
  const errors: FormErrors = {};
  const md = parseList(f.minDist, { min: 0 });
  const sp = parseList(f.spread, { min: 0, strict: true });
  const nn = parseList(f.nNeighbors, { int: true, min: 2 });
  const ep = parseOne(f.nEpochs, 1, true);
  const seed = parseOne(f.seed, 0, false);
  const cap = f.capOn ? parseOne(f.cap, 10, false) : { value: null, error: null };
  if (md.error) errors.minDist = md.error;
  if (sp.error) errors.spread = sp.error;
  if (nn.error) errors.nNeighbors = nn.error;
  if (ep.error) errors.nEpochs = ep.error;
  if (seed.error) errors.seed = seed.error;
  if (cap.error) errors.cap = cap.error;
  const total = md.values.length * sp.values.length * nn.values.length;
  if (total > MAX_PANELS) errors.grid = GRID_TEXT.tooMany(total);
  if (Object.keys(errors).length || !rep) return { params: null, errors, total };
  return {
    params: { use_rep: rep, n_neighbors: nn.values, min_dist: md.values, spread: sp.values, init: f.init, n_epochs: ep.value, seed: seed.value ?? 0, max_cells: cap.value },
    errors,
    total,
  };
}

/** A panel's values as its label: "k 15 · min_dist 0.1 · spread 1". */
export const panelLabel = (p: Pick<UmapGridPanel, 'n_neighbors' | 'min_dist' | 'spread'>) => `k ${p.n_neighbors} · min_dist ${num(p.min_dist)} · spread ${num(p.spread)}`;

export type GridMeta = Omit<UmapGrid, 'coords' | 'cells' | 'panels' | 'seconds'> & { cells: Uint32Array | null };

export interface GridPanel extends UmapGridPanel {
  x: Float32Array;
  y: Float32Array;
  xr: [number, number] | null;
  yr: [number, number] | null;
}

/** Why "Use these" can't record a panel (the UMAP step has no min_dist, spread, init, epochs nor seed of its own: it
 *  always runs with `umap_step`), null when it can. */
export function useReason(meta: Pick<GridMeta, 'umap_step' | 'init' | 'n_epochs_auto' | 'seed'>, p: Pick<UmapGridPanel, 'min_dist' | 'spread'>): string | null {
  const s = meta.umap_step;
  const same = p.min_dist === s.min_dist && p.spread === s.spread && meta.init === s.init && meta.n_epochs_auto && s.n_epochs === null && meta.seed === s.seed;
  return same ? null : GRID_TEXT.fixed(s);
}

function range(v: Float32Array): [number, number] | null {
  let lo = Infinity;
  let hi = -Infinity;
  for (const a of v) {
    if (a < lo) lo = a;
    if (a > hi) hi = a;
  }
  return lo <= hi ? [lo, hi] : null;
}

/** A call's interleaved coordinates (panels × n × 2) as one x and y array per panel. */
export function splitPanels(res: Pick<UmapGrid, 'panels' | 'coords' | 'n'>): GridPanel[] {
  const { n } = res;
  return res.panels.map((p, i) => {
    const x = new Float32Array(n);
    const y = new Float32Array(n);
    for (let j = 0; j < n; j++) {
      x[j] = res.coords[(i * n + j) * 2];
      y[j] = res.coords[(i * n + j) * 2 + 1];
    }
    return { ...p, x, y, xr: range(x), yr: range(y) };
  });
}

/** A color of all cells (plot.color) for the subsample `cells` (null: all). */
export function subsetColor(c: PlotColor, cells: Uint32Array | null): PlotColor {
  if (!cells) return c;
  if (c.kind === 'numeric') {
    const values = Float32Array.from(cells, (i) => c.values[i]);
    let lo = Infinity;
    let hi = -Infinity;
    let nan = 0;
    for (const v of values) {
      if (Number.isNaN(v)) nan++;
      else {
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    }
    return { ...c, values, range: lo <= hi ? [lo, hi] : null, n_nan: nan };
  }
  const codes = c.codes instanceof Uint8Array ? Uint8Array.from(cells, (i) => c.codes[i]) : Uint16Array.from(cells, (i) => c.codes[i]);
  const counts = c.categories.map(() => 0);
  let na = 0;
  for (const k of codes) {
    if (k === c.na_code) na++;
    else counts[k]++;
  }
  return { ...c, codes, counts, n_na: na };
}

/** The JSON of Export grid: what ran, on what, and how long each layout took. */
export function exportJson(o: { dataset: string; backend: string; meta: GridMeta; panels: GridPanel[]; color: string; seconds: number }) {
  const m = o.meta;
  return {
    sclab_web: 'umap_grid',
    dataset: o.dataset,
    backend: o.backend,
    cells: m.n,
    n_obs: m.n_obs,
    subsampled: !!m.cells,
    use_rep: m.use_rep,
    neighbors: { ...m.neighbors, function: 'sclab.preprocess.neighbors' },
    umap: { init: m.init, n_epochs: m.n_epochs, n_epochs_auto: m.n_epochs_auto, seed: m.seed, function: 'sclab.tools.embedding._umap_port.umap' },
    color: o.color || null,
    seconds: Number(o.seconds.toFixed(3)),
    panels: o.panels.map((p) => ({ n_neighbors: p.n_neighbors, min_dist: p.min_dist, spread: p.spread, a: p.a, b: p.b, seconds: p.seconds, graph_seconds: p.graph_seconds })),
  };
}

class UmapGridState {
  open = $state(false);
  form = $state<GridForm>({ ...DEFAULT_FORM });
  running = $state(false);
  cancelling = $state(false);
  progress = $state<{ done: number; total: number } | null>(null);
  error = $state<string | null>(null);
  /** the last run's outcome line ("24 layouts · 61 s", "Canceled · 8 of 24") */
  note = $state('');
  meta = $state.raw<GridMeta | null>(null);
  panels = $state.raw<GridPanel[]>([]);
  /** the panels' color (for the run's cells) and its column */
  color = $state.raw<PlotColor | null>(null);
  colorOf = $state('');
  /** the values the last run was asked for (the grid's columns: min_dist × spread) */
  asked = $state.raw<UmapGridParams | null>(null);
  seconds = $state(0);
  /** the dataset the panels belong to (another one clears them) */
  private owner = '';
  private stop = false;

  /** Representations the graph can use: obsm entries of 2+ columns that are not embeddings for display; X_pca first. */
  get reps(): string[] {
    const keys = embeddings(dataset.summary)
      .map((o) => o.key)
      .filter((k) => !REP_SKIP.test(k));
    return keys.includes('X_pca') ? ['X_pca', ...keys.filter((k) => k !== 'X_pca')] : keys;
  }

  get rep(): string {
    const r = this.reps;
    return r.includes(this.form.rep) ? this.form.rep : (r[0] ?? '');
  }

  get columns(): string[] {
    return colorColumns(dataset.summary);
  }

  get parsed() {
    return gridParams(this.form, this.rep);
  }

  /** Why Run grid is off, null when it can run. */
  get blocked(): string | null {
    if (this.running) return null;
    if (runtime.status !== 'ready') return GRID_TEXT.notReady;
    if (steps.busy) return GRID_TEXT.busy;
    if (!this.rep) return GRID_TEXT.noRep;
    const p = this.parsed;
    return p.params ? null : (p.errors.grid ?? null) || 'Fix the values above';
  }

  toggle() {
    this.open = !this.open;
  }

  /** The panels of another dataset are dropped (on open and before a run). */
  sync() {
    const key = `${datasets.currentId ?? ''}|${dataset.summary?.name ?? ''}|${dataset.summary?.n_obs ?? 0}`;
    if (key === this.owner) return;
    this.owner = key;
    if (this.running) {
      // another dataset while the grid runs: it stops after the layout running, its panels are dropped
      this.stop = true;
      this.cancelling = true;
    }
    this.meta = null;
    this.panels = [];
    this.color = null;
    this.colorOf = '';
    this.note = '';
    this.error = null;
  }

  async run(): Promise<boolean> {
    this.sync();
    const { params, total } = this.parsed;
    if (!params || this.blocked) return false;
    this.running = true;
    this.cancelling = false;
    this.stop = false;
    this.error = null;
    this.note = '';
    this.meta = null;
    this.panels = [];
    this.color = null;
    this.colorOf = '';
    this.asked = params;
    this.progress = { done: 0, total };
    const t0 = Date.now();
    const own = this.owner;
    log.event(`UMAP grid · started · ${GRID_TEXT.combos(total)}`);
    try {
      for (const k of params.n_neighbors) {
        if (this.stop) throw new BackendError({ type: 'Cancelled', message: 'Canceled' });
        const base = this.panels.length;
        const res = await runtime.backend.call('debug.umap_grid', { ...params, n_neighbors: [k] }, {
          onEvent: (e) => {
            if (e.type === 'progress' && e.label === 'UMAP grid' && e.total) this.progress = { done: base + (e.done ?? 0), total };
          },
        });
        if (this.owner !== own) throw new BackendError({ type: 'Cancelled', message: 'Canceled' });
        const { coords: _c, cells, panels: _p, seconds: _s, ...rest } = res;
        this.meta ??= { ...rest, cells: cells ?? null };
        this.panels = [...this.panels, ...splitPanels(res)];
        this.progress = { done: this.panels.length, total };
        if (!this.color && this.form.color) await this.loadColor();
      }
      this.seconds = (Date.now() - t0) / 1000;
      this.note = GRID_TEXT.done(total, this.seconds);
      log.event(`UMAP grid · done · ${this.note}`);
      return true;
    } catch (e) {
      const info = toErrorInfo(e);
      this.seconds = (Date.now() - t0) / 1000;
      if (this.owner !== own) {
        this.meta = null;
        this.panels = [];
        this.color = null;
        this.colorOf = '';
      } else if (info.type === 'Cancelled' || info.type === 'KeyboardInterrupt') {
        this.note = GRID_TEXT.canceled(this.panels.length, total);
        log.event(`UMAP grid · ${this.note}`);
      } else if (info.type !== 'Stopped') {
        this.error = `${info.type}: ${info.message.split('\n')[0]}`;
        log.event(`UMAP grid · failed · ${this.error}`);
      }
      return false;
    } finally {
      this.running = false;
      this.cancelling = false;
      this.progress = null;
    }
  }

  /** Stop the grid: the layout running is interrupted (or, without interrupts, the grid stops after it); the finished
   *  panels stay. */
  cancel() {
    if (!this.running) return;
    this.stop = true;
    this.cancelling = true;
    if (runtime.backend.canInterrupt) runtime.backend.cancel();
  }

  /** The color of the chosen column for the panels' cells ('' = none). */
  async loadColor(): Promise<void> {
    const col = this.form.color;
    if (!col) {
      this.color = null;
      this.colorOf = '';
      return;
    }
    if (!this.meta) return; // fetched with the first panels
    try {
      const c = await runtime.backend.call('plot.color', { column: col });
      if (this.form.color !== col) return;
      this.color = subsetColor(c, this.meta.cells);
      this.colorOf = col;
    } catch (e) {
      const info = toErrorInfo(e);
      this.color = null;
      this.colorOf = '';
      toasts.push('error', `Can't color by ${col} · ${info.message.split('\n')[0]}`);
    }
  }

  setColor(col: string) {
    this.form.color = col;
    if (!this.running) void this.loadColor();
  }

  /** The Neighbors and UMAP steps of the workflow (their item keys), null without both. */
  get stepKeys(): { neighbors: string; umap: string } | null {
    const nb = steps.items.find((i) => i.step.name === 'neighbors');
    const um = steps.items.find((i) => i.step.name === 'umap');
    return nb && um ? { neighbors: nb.key, umap: um.key } : null;
  }

  /** Why "Use these" is off for panel `i`, null when it can run. */
  useBlocked(i: number): string | null {
    const p = this.panels[i];
    if (!p || !this.meta) return null;
    if (!this.stepKeys) return GRID_TEXT.noSteps;
    if (this.running) return GRID_TEXT.busy;
    if (steps.busy) return GRID_TEXT.busy;
    return useReason(this.meta, p);
  }

  /** "Use these": the real Neighbors step with the panel's graph values, then the real UMAP step (both recorded in
   *  History as any run). The explorer closes so the runs show as usual. */
  async use(i: number): Promise<boolean> {
    const p = this.panels[i];
    const keys = this.stepKeys;
    if (!p || !this.meta || !keys || this.useBlocked(i)) return false;
    this.open = false;
    log.event(`UMAP grid · use ${panelLabel(p)}`);
    const ok = await steps.run(keys.neighbors, '', { ...this.meta.neighbors_params, n_neighbors: p.n_neighbors });
    if (!ok) return false;
    return steps.run(keys.umap);
  }

  /** The file names of Export grid (without extension). */
  fileBase(): string {
    return `${baseName(dataset.summary?.name)}_umap_grid`;
  }

  exportJson(): ReturnType<typeof exportJson> | null {
    if (!this.meta || !this.panels.length) return null;
    return exportJson({ dataset: dataset.summary?.name ?? '', backend: runtime.backend.kind, meta: this.meta, panels: this.panels, color: this.colorOf, seconds: this.seconds });
  }

  saveJson(): boolean {
    const j = this.exportJson();
    if (!j) return false;
    saveText(`${this.fileBase()}.json`, JSON.stringify(j, null, 2), 'application/json');
    return true;
  }
}

export const umapGrid = new UmapGridState();
