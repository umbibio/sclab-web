// The viewer tier's temporary analyses (sclab-web-mockups/embed-viewer/SPEC.md §3.3, §3.4, §3.10): the Analyze tab's
// two forms (DE, Gene list score), Run through the Python queue, one analysis at a time, and Close (restart Python).
// Run before Python is ready: it starts Python (python.need) and the run waits, queued ("Starting Python…"); a second
// click cancels the queued run. Python failing to start drops it ("Needs Python · it didn't start", Retry).
// DE: computed in Python on a light copy (viewer.temp_de), listed first in Results (`temporary`), opened there.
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
import { python } from './python.svelte';
import { VIEWER_TEXT as T } from './text';

export type Form = 'de' | 'score';
export type DeMethod = 'wilcoxon' | 't-test';
export const DE_METHODS: DeMethod[] = ['wilcoxon', 't-test'];
/** Python's memory an analysis may take, in bytes: the matrices it loads (a lazily opened store loads X and its layers
 *  first, sclab's bytes_to_load, the summary's `load_bytes`) plus the analysis's working copy. Well under the wasm
 *  heap's 4 GB: decoding a chunk holds it twice, and Python's own heap and sclab take ~0.5 GB. (Replies above the 2 GB
 *  mark cross to JavaScript through MEMFS files, worker.ts: a score's values stay far below it.) Proposed. */
export const ANALYZE_MAX_BYTES = 1.5e9;
/** Genes a DE's working copy holds dense at once (scanpy ranks genes in blocks; float64) */
const DE_BLOCK_GENES = 1000;

/** What an analysis takes in Python's memory (ANALYZE_MAX_BYTES). Before Python has opened a store its load size is
 *  unknown: a dense X counts at float32, a sparse one only once Python says (the queued run checks again). */
export function memoryNeed(form: Form, s: Pick<DatasetSummary, 'n_obs' | 'n_vars' | 'lazy' | 'load_bytes' | 'x_sparse'> | null): number {
  if (!s) return 0;
  const load = !s.lazy ? 0 : s.load_bytes ? s.load_bytes : s.x_sparse ? 0 : s.n_obs * s.n_vars * 4;
  const block = Math.min(s.n_vars, DE_BLOCK_GENES);
  const work = form === 'de' ? s.n_obs * block * 8 : s.n_obs * block * 4;
  return load + work;
}
/** Over this estimate the line turns amber (SPEC §3.3, proposed: 1 min) */
export const LONG_RUN_SECS = 60;
/** The value of Group meaning every group */
export const ALL = '\u0000all';
export const REST = 'rest';

const firstLine = (e: unknown) => toErrorInfo(e).message.split('\n')[0] || 'Error';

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

class Analyze {
  form = $state<Form>('de');
  // DE
  compare = $state<'selection' | 'groups'>('selection');
  groupBy = $state('');
  group = $state('');
  reference = $state(REST);
  method = $state<DeMethod>('wilcoxon');
  /** '' : the default layer (Python's: the log-normalized unscaled data, as a gene is colored) */
  layer = $state('');
  // score
  genesText = $state('');
  scoreName = $state('');
  /** the score's own counter ("Score 1", "Score 2") */
  private scoreN = 1;
  /** the gene list scores added (temporary columns the reader keeps), listed in Results' Temporary group (SPEC §3.5) */
  scores = $state<{ name: string; found: number; asked: number }[]>([]);
  /** Run was clicked while Python wasn't ready: it runs when Python is */
  queued = $state(false);
  /** Python didn't start: the queued run was dropped */
  dropped = $state(false);
  running = $state.raw<Running | null>(null);
  /** the close dialog is open */
  asking = $state(false);
  /** seconds since the run started (the strip and the job chip) */
  secs = $state(0);
  private tick: ReturnType<typeof setInterval> | null = null;
  /** the run being closed (its failure is the Stopped toast, not Failed) */
  private closing = false;

  get autoScoreName(): string {
    return T.scoreName(this.scoreN);
  }

  /** Why Run is off, or '' (SPEC §3.3 table; a running analysis first). */
  offReason(sum: Parameters<typeof memoryNeed>[1], found: number): string {
    if (this.running) return T.isRunning(this.running.name);
    if (memoryNeed(this.form, sum) > ANALYZE_MAX_BYTES) return T.tooLargeAnalyze;
    if (this.form === 'de') {
      if (this.compare === 'selection' && !(selection.current?.count ?? 0)) return T.selectFirst;
      if (this.compare === 'groups' && (!this.groupBy || !this.group)) return T.chooseGroup;
      return '';
    }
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

  /** Run (or, while queued, cancel the queued run). `nGroups`: the Group by column's groups (the name of All groups). */
  run(nGroups: number, found?: string[]) {
    if (this.queued) {
      this.queued = false; // the second click: the queued run is canceled
      return;
    }
    if (this.running) return;
    this.dropped = false;
    const job = this.form === 'de' ? this.deJob(nGroups) : this.scoreJob(found);
    if (python.ready) {
      void job();
      return;
    }
    this.queued = true;
    const form = this.form;
    python.need().then(
      () => {
        if (!this.queued) return;
        this.queued = false;
        // Python's load size is known now: over the memory cap, not run
        if (memoryNeed(form, dataset.summary) > ANALYZE_MAX_BYTES) {
          toasts.push('error', T.tooLargeAnalyze);
          return;
        }
        void job();
      },
      () => {
        if (!this.queued) return;
        this.queued = false;
        this.dropped = true;
      },
    );
  }

  /** Retry where the dropped run was: Python again (the run isn't queued again). */
  retry() {
    this.dropped = false;
    void python.retry().catch(() => {});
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
    if (stopped) toasts.push('info', T.stopped(name));
    else toasts.push('error', T.failed(firstLine(e)));
  }

  private deJob(nGroups: number) {
    const name = this.deName(nGroups);
    const sel = selection.current;
    const params =
      this.compare === 'selection' && sel
        ? { name, method: this.method, layer: this.layer || null, indices: indicesOf(sel.mask) }
        : { name, method: this.method, layer: this.layer || null, group_key: this.groupBy, condition_group: this.group === ALL ? null : this.group, reference_group: this.reference };
    return async () => {
      this.start(name, T.de);
      try {
        const r = await runtime.backend.call('viewer.temp_de', params);
        await results.reload();
        results.pick(r.key);
        const here = ui.tab === 'analyze';
        if (here) ui.openTab('results');
        else toasts.push('success', T.finished(name), { label: T.viewResults, run: () => (results.pick(r.key), ui.openTab('results')) });
      } catch (e) {
        this.failed(name, e);
      } finally {
        this.closing = false;
        this.end();
      }
    };
  }

  /** `found`: the pasted genes as the dataset names them (the panel's match), else as pasted */
  private scoreJob(found?: string[]) {
    const name = this.scoreName.trim() || this.autoScoreName;
    const genes = found?.length ? found : parseGenes(this.genesText);
    const layer = this.layer || null;
    return async () => {
      this.start(name, T.score);
      try {
        const r = await runtime.backend.call('viewer.temp_score', { genes, name, layer });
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
    this.form = 'de';
    this.compare = 'selection';
    this.groupBy = this.group = '';
    this.reference = REST;
    this.method = 'wilcoxon';
    this.layer = '';
    this.genesText = this.scoreName = '';
    this.scoreN = 1;
    this.scores = [];
    this.queued = this.dropped = this.closing = false;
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
