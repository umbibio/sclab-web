// The viewer tier's temporary analyses (sclab-web-mockups/embed-viewer/SPEC.md §3.3, §3.4, §3.10; pseudobulk:
// layouts/specs/viewer-first-slice.md §2): the Analyze tab's two forms (DE, Gene list score), Run through the Python
// queue, one analysis at a time, and Close (restart Python). The layers read are the page's Layers picks.
// Run before Python is ready: it starts Python (python.need) and the run waits, queued ("Starting Python…", then
// "Loading <package>…" for a pseudobulk method's first use); a second click cancels the queued run. Python failing to
// start drops it ("Needs Python · it didn't start", Retry); a package failing to load, "Can't load <package> · …".
// DE: computed in Python on a light copy (viewer.temp_de), listed first in Results (`temporary`), opened there.
// Pseudobulk: the page counts the samples per side, sends only the contrasts that can run, and the others with why.
// Gene list score: its values come back to the page (viewer.temp_score) and the reader keeps them as a temporary
// column (jsReader.ts `temp`): a plot tab colored by it opens. Nothing is ever written.
import { BackendError, type DatasetSummary } from '../backend/protocol';
import { dataset } from '../state/dataset.svelte';
import { plotData } from '../state/plotData.svelte';
import { plots } from '../state/plots.svelte';
import { results } from '../state/results.svelte';
import { runtime, toErrorInfo } from '../state/runtime.svelte';
import { selection } from '../state/selection.svelte';
import { toasts } from '../state/toasts.svelte';
import { ui } from '../state/ui.svelte';
import { viewerLayers } from './layers.svelte';
import { bytesToLoad, countContrasts, isPseudobulk, isSampleName, PACKAGE, PSEUDOBULK, pseudobulkNeed, selectionCodes, type BundleFeature, type Codes, type Contrast, type PseudobulkMethod } from './pseudobulk';
import { python } from './python.svelte';
import { VIEWER_TEXT as T } from './text';

export type Form = 'de' | 'score';
export type DeMethod = 'wilcoxon' | 't-test' | PseudobulkMethod;
export const CELL_METHODS: DeMethod[] = ['wilcoxon', 't-test'];
export const DE_METHODS: DeMethod[] = [...CELL_METHODS, ...PSEUDOBULK];
/** Python's memory an analysis may take, in bytes: the matrices it loads (a lazily opened store loads X and its layers
 *  first, sclab's bytes_to_load, the summary's `load_bytes`) plus the analysis's working copy. Well under the wasm
 *  heap's 4 GB: decoding a chunk holds it twice, and Python's own heap and sclab take ~0.5 GB. (Replies above the 2 GB
 *  mark cross to JavaScript through MEMFS files, worker.ts: a score's values stay far below it.) Proposed. */
export const ANALYZE_MAX_BYTES = 1.5e9;
/** Genes a DE's working copy holds dense at once (scanpy ranks genes in blocks; float64) */
const DE_BLOCK_GENES = 1000;

/** What an analysis takes in Python's memory (ANALYZE_MAX_BYTES). Before Python has opened a store its load size is
 *  unknown: a dense X counts at float32, a sparse one only once Python says (the queued run checks again).
 *  `work`: the method's own need, when it has a model (pseudobulk). */
export function memoryNeed(form: Form, s: Pick<DatasetSummary, 'n_obs' | 'n_vars' | 'lazy' | 'load_bytes' | 'x_sparse'> | null, work?: number): number {
  if (!s) return 0;
  const load = !s.lazy ? 0 : s.load_bytes ? s.load_bytes : s.x_sparse ? 0 : s.n_obs * s.n_vars * 4;
  const block = Math.min(s.n_vars, DE_BLOCK_GENES);
  return load + (work ?? (form === 'de' ? s.n_obs * block * 8 : s.n_obs * block * 4));
}
/** Over this estimate the line turns amber (SPEC §3.3, proposed: 1 min) */
export const LONG_RUN_SECS = 60;
/** From this estimate it says the run can't be stopped (viewer-first-slice.md §2.3) */
export const CANT_STOP_SECS = 20;
/** The value of Group meaning every group */
export const ALL = '\u0000all';
export const REST = 'rest';

const firstLine = (e: unknown) => toErrorInfo(e).message.split('\n')[0] || 'Error';

/** Why a package didn't load, as one fragment: what is left once Pyodide's "The following error occurred while loading
 *  x:" and an error's class name are dropped ("Failed to fetch"; '' when nothing else was said). */
export function packageDetail(message: string): string {
  const fragments = message.split(/\n|; /).map((l) => l.replace(/^(?:The following error occurred while loading [\w.-]+:\s*)?(?:\w*Error: )?/, '').trim().replace(/[.:]$/, ''));
  return fragments.find(Boolean) ?? '';
}

/** Split pasted genes: lines, commas, spaces, tabs; duplicates once. */
export function parseGenes(text: string): string[] {
  return [...new Set(text.split(/[\s,;]+/).map((g) => g.trim()).filter(Boolean))];
}

/** The estimate's seconds: computed from the data's size (proposed rates, measured on the synthetic data). */
export function estimateSecs(form: Form, cells: number, genes: number, lazy: boolean): number {
  const work = cells * genes;
  const load = lazy ? work / 2e8 : 0; // reading the store's matrix first
  return load + (form === 'de' ? work / 3e7 : work / 1e8);
}

/** "Under 5 s", "About 40 s · in the browser" (the enrichment form's way), with what follows it. */
export function estimateText(secs: number): string {
  if (secs < 5) return T.under5;
  const text = secs < 90 ? `${Math.round(secs / 5) * 5}\u00a0s` : `${Math.round(secs / 60)}\u00a0min`;
  return T.aboutSecs(text);
}

interface Running {
  name: string;
  /** the job chip's word */
  kind: string;
  t0: number;
}

/** The comparison as set: the groups, the ones tested and what against (null: the rest). */
export interface Comparison {
  groups: Codes;
  conditions: number[];
  ref: number | null;
}

class Analyze {
  form = $state<Form>('de');
  // DE
  compare = $state<'selection' | 'groups'>('selection');
  groupBy = $state('');
  group = $state('');
  reference = $state(REST);
  method = $state<DeMethod>('wilcoxon');
  /** the Samples column as chosen ('' none); `sampleTouched`: the user chose, no suggestion any more */
  sampleCol = $state('');
  sampleTouched = $state(false);
  /** categorical columns read for the counting, by name */
  columns = $state.raw<Record<string, Codes>>({});
  private reading = new Map<string, Promise<void>>();
  // score
  genesText = $state('');
  scoreName = $state('');
  /** the score's own counter ("Score 1", "Score 2") */
  private scoreN = 1;
  /** the gene list scores added (temporary columns the reader keeps), listed in Results' Temporary group (SPEC §3.5) */
  scores = $state<{ name: string; found: number; asked: number }[]>([]);
  /** Run was clicked while Python wasn't ready, or its package isn't loaded: what it waits for ('' none) */
  queued = $state<'' | 'python' | 'package'>('');
  /** Python didn't start: the queued run was dropped */
  dropped = $state(false);
  /** a method's package didn't load: in place of Run */
  loadFailed = $state.raw<{ method: PseudobulkMethod; detail: string } | null>(null);
  /** the build's optional features (their download sizes); null until read */
  bundle = $state.raw<Record<string, BundleFeature> | null>(null);
  private bundleRead = false;
  /** the methods' packages loaded in the running Python (`gen`: which one) */
  private loaded = $state.raw<{ gen: number; features: string[] }>({ gen: -1, features: [] });
  running = $state.raw<Running | null>(null);
  /** the close dialog is open */
  asking = $state(false);
  /** seconds since the run started (the strip and the job chip) */
  secs = $state(0);
  private tick: ReturnType<typeof setInterval> | null = null;
  /** the run being closed (its failure is the Stopped toast, not Failed) */
  private closing = false;
  /** the queued run's number: a canceled one does nothing */
  private token = 0;

  get autoScoreName(): string {
    return T.scoreName(this.scoreN);
  }

  // ---------------------------------------------------------------- Samples

  private get cats() {
    return (dataset.summary?.obs ?? []).filter((c) => c.kind === 'categorical' && (c.n_categories ?? 0) >= 2);
  }

  /** The columns the Samples select lists: categories with 2 or more (the Group by column listed, but off). */
  get sampleColumns(): { name: string; n: number; off: boolean }[] {
    return this.cats.map((c) => ({ name: c.name, n: this.columns[c.name]?.names.length ?? c.n_categories ?? 0, off: this.compare === 'groups' && c.name === this.groupBy }));
  }

  /** The comparison as set, once its column is read (null: not set). */
  get comparison(): Comparison | null {
    if (this.compare === 'selection') {
      const mask = selection.current?.count ? selection.current.mask : null;
      return mask ? { groups: selectionCodes(mask, T.selectionSide, T.restSide), conditions: [0], ref: 1 } : null;
    }
    const groups = this.group ? this.columns[this.groupBy] : undefined;
    if (!groups) return null;
    const ref = this.reference === REST ? null : groups.names.indexOf(this.reference);
    if (ref !== null && ref < 0) return null;
    const conditions = this.group === ALL ? groups.names.map((_, i) => i).filter((i) => i !== ref) : [groups.names.indexOf(this.group)];
    return conditions.every((i) => i >= 0) ? { groups, conditions, ref } : null;
  }

  private count(sample: Codes, c: Comparison) {
    return countContrasts(c.groups, sample, c.conditions, c.ref);
  }

  /** The sample-like columns giving 2 samples per side (by name alone until a comparison is set). */
  get suggested(): string[] {
    const c = this.comparison;
    return this.sampleColumns
      .filter((s) => !s.off && isSampleName(s.name))
      .filter((s) => {
        if (!c) return true;
        const codes = this.columns[s.name];
        return !!codes && this.count(codes, c).contrasts.some((x) => !x.why);
      })
      .map((s) => s.name);
  }

  /** The Samples column: the user's, else the only suggested one ('' none). */
  get sample(): string {
    if (this.sampleTouched) return this.sampleColumns.some((s) => !s.off && s.name === this.sampleCol) ? this.sampleCol : '';
    const s = this.suggested;
    return s.length === 1 ? s[0] : '';
  }

  /** The contrasts of the comparison with the Samples column (null: not both set and read). */
  get counted(): { contrasts: Contrast[]; withoutSample: number } | null {
    const c = this.comparison;
    const s = this.columns[this.sample];
    return c && s ? this.count(s, c) : null;
  }

  chooseSample(name: string) {
    this.sampleCol = name;
    this.sampleTouched = true;
  }

  /** Read a categorical column's codes (the reader's, else Python's), once. */
  read(column: string): Promise<void> {
    if (!column || this.columns[column]) return Promise.resolve();
    let p = this.reading.get(column);
    if (!p) {
      p = runtime.backend
        .call('plot.color', { column })
        .then((r) => {
          if (r.kind === 'categorical') this.columns = { ...this.columns, [column]: { codes: r.codes, names: r.categories } };
        })
        .catch(() => {})
        .finally(() => this.reading.delete(column));
      this.reading.set(column, p);
    }
    return p;
  }

  /** The columns the counting needs: Group by and the sample-like ones (and the one chosen). */
  readColumns(): Promise<unknown> {
    const names = [this.compare === 'groups' ? this.groupBy : '', ...this.sampleColumns.filter((s) => !s.off && isSampleName(s.name)).map((s) => s.name), this.sampleTouched ? this.sampleCol : ''];
    return Promise.all(names.map((n) => this.read(n)));
  }

  // ---------------------------------------------------------------- packages

  /** The build's optional features, read once (the estimate's "<package> loads first, n MB"). */
  readBundle() {
    if (this.bundleRead || typeof document === 'undefined') return;
    this.bundleRead = true;
    const url = new URL(`${import.meta.env.BASE_URL}pyodide/manifest.json`, document.baseURI).href;
    void fetch(url)
      .then((r) => r.json())
      .then((m) => (this.bundle = m.optional ?? {}))
      .catch(() => (this.bundleRead = false));
  }

  private get pythonGen(): number {
    return python.lazy?.created ?? 0;
  }

  private get loadedFeatures(): string[] {
    // `python.ready` is read so a restart is seen
    return python.ready && this.loaded.gen === this.pythonGen ? this.loaded.features : [];
  }

  hasPackage(method: PseudobulkMethod): boolean {
    return this.loadedFeatures.includes(PACKAGE[method]);
  }

  /** What `method`'s package still has to download (0: loaded, or unknown). */
  packageBytes(method: PseudobulkMethod): number {
    return this.bundle ? bytesToLoad(this.bundle, PACKAGE[method], this.loadedFeatures) : 0;
  }

  /** Load a method's package in Python; false (and `loadFailed`) when it can't. */
  private async loadPackage(method: PseudobulkMethod): Promise<boolean> {
    this.loadFailed = null;
    try {
      await runtime.backend.call('viewer.load_method', { method });
    } catch (e) {
      this.loadFailed = { method, detail: packageDetail(toErrorInfo(e).message) };
      return false;
    }
    const gen = this.pythonGen;
    this.loaded = { gen, features: [...(this.loaded.gen === gen ? this.loaded.features : []), PACKAGE[method]] };
    return true;
  }

  // ---------------------------------------------------------------- estimate, Run off

  /** sclab's model of a pseudobulk run as set (contrasts that can run; unknown parts assumed). */
  pseudobulkModel(sum: DatasetSummary | null, method: PseudobulkMethod) {
    if (!sum) return { secs: 0, bytes: 0 };
    const counted = this.counted;
    const column = (name: string) => this.columns[name]?.names.length ?? sum.obs.find((c) => c.name === name)?.n_categories;
    const groups = this.compare === 'selection' ? 2 : (column(this.groupBy) ?? 2);
    const contrasts = counted ? counted.contrasts.filter((c) => !c.why).length : this.group === ALL ? groups : 1;
    return pseudobulkNeed(method, { cells: sum.n_obs, genes: sum.n_vars, sparse: true, groups, samples: (this.sample && column(this.sample)) || 4, contrasts: Math.max(1, contrasts) });
  }

  private need(sum: DatasetSummary | null): number {
    return memoryNeed(this.form, sum, this.form === 'de' && isPseudobulk(this.method) ? this.pseudobulkModel(sum, this.method).bytes : undefined);
  }

  /** The layer the run reads: pseudobulk the Raw counts pick, else Plot and test with (null: none). */
  get layer(): string | null {
    return this.form === 'de' && isPseudobulk(this.method) ? viewerLayers.counts.layer : viewerLayers.plot.layer;
  }

  /** Why the chosen layer refuses the run ('' none). */
  private layerReason(): string {
    const pb = this.form === 'de' && isPseudobulk(this.method);
    const layer = this.layer;
    const known = !!viewerLayers.facts;
    if (pb) {
      if (!layer) return known ? T.needsRaw : '';
      return viewerLayers.counts.misfit;
    }
    if (!layer) return viewerLayers.waiting || viewerLayers.noMatrix ? viewerLayers.noMatrix : T.setLayersFirst;
    if (this.form === 'de' && viewerLayers.kind(layer) === 'counts') return T.needsLog;
    return viewerLayers.plot.misfit;
  }

  /** Why the pseudobulk comparison can't run ('' it can, or its columns aren't read yet). */
  private samplesReason(): string {
    if (!this.sampleColumns.some((s) => !s.off)) return T.noSampleColumn;
    if (!this.sample) return T.chooseSamples;
    const counted = this.counted;
    if (!counted) return '';
    const { contrasts } = counted;
    if (this.compare === 'groups' && this.group === ALL) return contrasts.some((c) => !c.why) ? '' : T.noContrast;
    const c = contrasts[0];
    if (!c?.why) return '';
    const sel = this.compare === 'selection';
    const side = sel ? T.selectionSide : c.group;
    const ref = sel || this.reference === REST ? null : this.reference;
    if (c.why === 'cells') return c.cells < 30 ? T.fewCells(side, c.cells) : T.fewCells(ref ?? T.restSide, c.refCells);
    const other = ref ?? T.restSide.toLowerCase();
    if (c.samples < 2 && c.refSamples < 2) return T.fewSamplesBoth(side, c.samples, other, c.refSamples);
    return c.samples < 2 ? T.fewSamples(side, c.samples) : T.fewSamples(other, c.refSamples);
  }

  /** Why Run is off, or '' (viewer-first-slice.md §2.4, the first that applies). */
  offReason(sum: DatasetSummary | null, found: number): string {
    if (this.running) return T.isRunning(this.running.name);
    if (this.need(sum) > ANALYZE_MAX_BYTES) return T.tooLargeAnalyze;
    if (this.form === 'de') {
      if (this.compare === 'selection' && !(selection.current?.count ?? 0)) return T.selectFirst;
      if (this.compare === 'groups' && (!this.groupBy || !this.group)) return T.chooseGroup;
      return this.layerReason() || (isPseudobulk(this.method) ? this.samplesReason() : '');
    }
    const why = this.layerReason();
    if (why) return why;
    if (!parseGenes(this.genesText).length) return T.pasteFirst;
    if (found === 0) return T.noGenesFound;
    return '';
  }

  /** The name a DE gets (its result's name). */
  deName(nGroups: number): string {
    if (this.compare === 'selection') return T.deSelName;
    if (this.group === ALL) return T.deAllName(this.groupBy, nGroups, this.reference);
    return T.deGroupName(this.groupBy, this.group, this.reference);
  }

  // ---------------------------------------------------------------- Run

  /** Run (or, while queued, cancel the queued run). `nGroups`: the Group by column's groups (the name of All groups). */
  run(nGroups: number, found?: string[]) {
    if (this.queued) {
      this.queued = ''; // the second click: the queued run is canceled (a package goes on loading)
      this.token++;
      return;
    }
    if (this.running) return;
    this.dropped = false;
    this.loadFailed = null;
    const form = this.form;
    const method = this.method;
    const pb = form === 'de' && isPseudobulk(method) ? method : null;
    // what was clicked (the layer picks are read when it runs: before Python they aren't all known)
    const job = form === 'de' ? this.deJob(nGroups) : this.scoreJob(found);
    if (python.ready && !pb) {
      void job();
      return;
    }
    const token = ++this.token;
    if (!python.ready) this.queued = 'python';
    void this.queue(token, pb, found?.length).then((go) => {
      if (go) void job();
    });
  }

  /** What a queued run waits for: Python, the layer kinds and the columns, the method's package. True: run it. */
  private async queue(token: number, pb: PseudobulkMethod | null, found: number | undefined): Promise<boolean> {
    const stale = () => token !== this.token;
    const waited = !python.ready;
    if (waited) {
      try {
        await python.need();
      } catch {
        if (!stale()) {
          this.queued = '';
          this.dropped = true;
        }
        return false;
      }
      if (stale()) return false;
    }
    if (waited || pb) await viewerLayers.load();
    if (stale()) return false;
    if (pb) await this.readColumns();
    if (stale()) return false;
    // what Python said (its load size, the layer kinds) may refuse it now
    const why = this.offReason(dataset.summary, found ?? 1);
    if (why && (waited || pb)) {
      this.queued = '';
      toasts.push('error', why);
      return false;
    }
    if (pb && !this.hasPackage(pb)) {
      this.queued = 'package';
      const ok = await this.loadPackage(pb);
      if (stale()) return false;
      if (!ok) {
        this.queued = '';
        return false;
      }
    }
    this.queued = '';
    return true;
  }

  /** Retry where the dropped run was: Python again, or the package (the run isn't queued again). */
  retry() {
    this.dropped = false;
    const failed = this.loadFailed;
    if (failed) void this.loadPackage(failed.method);
    else void python.retry().catch(() => {});
  }

  private start(name: string, kind: string) {
    this.running = { name, kind, t0: Date.now() };
    this.secs = 0;
    this.tick = setInterval(() => (this.secs = this.running ? (Date.now() - this.running.t0) / 1000 : 0), 1000);
  }

  private end() {
    if (this.tick) clearInterval(this.tick);
    this.tick = null;
    this.running = null;
    this.asking = false;
  }

  private failed(name: string, e: unknown) {
    const stopped = this.closing || (e instanceof BackendError && e.type === 'Stopped') || toErrorInfo(e).type === 'Stopped';
    const line = firstLine(e);
    if (stopped) toasts.push('info', T.stopped(name));
    else toasts.push('error', T.failed(line));
  }

  private deJob(nGroups: number): () => Promise<void> {
    const name = this.deName(nGroups);
    const sel = selection.current;
    const method = this.method;
    const pb = isPseudobulk(method);
    const bySelection = this.compare === 'selection';
    const all = !bySelection && this.group === ALL;
    const base =
      bySelection && sel
        ? { name, method, indices: indicesOf(sel.mask) }
        : { name, method, group_key: this.groupBy, condition_group: all ? null : this.group, reference_group: this.reference };
    const sample = pb ? this.sample : '';
    const counted = pb ? this.counted : null;
    return async () => {
      const params: Record<string, unknown> = { ...base, layer: pb ? viewerLayers.counts.layer : viewerLayers.plot.layer };
      if (pb) {
        // only the contrasts that can run; the others with why
        const contrasts = (counted ?? this.counted)?.contrasts ?? [];
        params.sample_key = sample || this.sample;
        if (all && contrasts.length) {
          params.condition_group = contrasts.filter((c) => !c.why).map((c) => c.group);
          params.not_tested = contrasts.filter((c) => c.why).map((c) => ({ group: c.group, reason: c.why }));
        }
      }
      this.start(name, T.de);
      try {
        const r = await runtime.backend.call('viewer.temp_de', params as never);
        viewerLayers.loaded = true;
        await results.reload();
        results.pick(r.key);
        const here = ui.tab === 'analyze';
        const tail = r.not_tested?.length ? T.notTestedTail(r.not_tested.length) : '';
        if (here) ui.openTab('results');
        else toasts.push('success', T.finished(name) + tail, { label: T.viewResults, run: () => (results.pick(r.key), ui.openTab('results')) });
      } catch (e) {
        this.failed(name, e);
      } finally {
        this.closing = false;
        this.end();
      }
    };
  }

  /** `found`: the pasted genes as the dataset names them (the panel's match), else as pasted */
  private scoreJob(found?: string[]): () => Promise<void> {
    const name = this.scoreName.trim() || this.autoScoreName;
    const genes = found?.length ? found : parseGenes(this.genesText);
    return async () => {
      const layer = viewerLayers.plot.layer;
      this.start(name, T.score);
      try {
        const r = await runtime.backend.call('viewer.temp_score', { genes, name, layer });
        viewerLayers.loaded = true;
        addTempColumn(name, r.values);
        this.scores = [...this.scores.filter((x) => x.name !== name), { name, found: r.found.length, asked: r.found.length + r.missing.length }];
        if (!this.scoreName.trim()) this.scoreN++;
        this.scoreName = '';
        // its plot tab comes to the front (SPEC §3.3)
        this.showScore(name);
        toasts.push('success', T.scoreAdded(name));
      } catch (e) {
        this.failed(name, e);
      } finally {
        this.closing = false;
        this.end();
      }
    };
  }

  /** A score's plot tab, opened or brought to the front (Results' Temporary row, the run's end). */
  showScore(name: string) {
    const tab = plots.pickColumn(name, true);
    if (tab) plots.current = tab.id;
  }

  /** Close and restart (SPEC §3.4): Python discarded and started again; the store reopens in the background. */
  async closeAndRestart() {
    const r = this.running;
    this.asking = false;
    if (!r) return;
    this.closing = true;
    const b = python.lazy;
    if (b) await b.restartPython().catch(() => {});
  }

  /** An entry point (SPEC §3.3: the + menu, `DE vs rest`): Analyze opens with `form` (and Selection vs rest). */
  openFor(form: Form, compare?: 'selection' | 'groups') {
    this.form = form;
    if (compare) this.compare = compare;
    ui.openTab('analyze');
  }

  /** Tests: back to the start. */
  reset() {
    this.end();
    this.token++;
    this.form = 'de';
    this.compare = 'selection';
    this.groupBy = this.group = '';
    this.reference = REST;
    this.method = 'wilcoxon';
    this.sampleCol = '';
    this.sampleTouched = false;
    this.columns = {};
    this.reading.clear();
    this.genesText = this.scoreName = '';
    this.scoreN = 1;
    this.scores = [];
    this.queued = '';
    this.dropped = this.closing = false;
    this.loadFailed = null;
    this.bundle = null;
    this.bundleRead = false;
    this.loaded = { gen: -1, features: [] };
  }
}

/** The selected cells' positions. */
export function indicesOf(mask: Uint8Array): number[] {
  const out: number[] = [];
  for (let i = 0; i < mask.length; i++) if (mask[i]) out.push(i);
  return out;
}

/** A temporary column in the page (the reader keeps it); the summary gains it without reading anything again. */
export function addTempColumn(name: string, values: Float32Array) {
  const js = python.lazy?.js;
  const old = dataset.summary;
  if (!js || !old) return;
  js.temp.set(name, { name, values });
  const next = { ...old, obs: [...old.obs.filter((c) => c.name !== name), { name, kind: 'numeric' as const, dtype: 'float32' }] };
  plotData.carry(old, next);
  dataset.summary = next;
}

export const analyze = new Analyze();
