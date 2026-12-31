// The PCA view (docs/contracts/pca-tools.md): the numbers it reads (pca.summary / pca.loadings / pca.enrichment,
// computed on demand), the PC subset field, and the three runs that write (Save subset, Delete, Enrich), each a job
// with its History entry (steps.runBasic). The inspector's compact view and the full one share this state.
import type { GeneSetWire, PanelState, PcaEnrichment, PcaLoadings, PcaSummary, PcSubset } from '../backend';
import { MATCH_PARAM } from '../matchOn';
import { parsePcs, PCA_TEXT, pcsRanges } from '../pcs';
import { dataset } from './dataset.svelte';
import { openEnrichment } from './enrichmentView.svelte';
import { enrichUi, refContext, type CollOption } from './geneSetSteps.svelte';
import { plots, widthOf } from './plots.svelte';
import { results } from './results.svelte';
import { runtime, toErrorInfo } from './runtime.svelte';
import { steps } from './steps.svelte';
import { toasts } from './toasts.svelte';
import { ui } from './ui.svelte';

export const SUBSET_STEP = 'pc_subset';
export const DROP_STEP = 'drop_pc_subset';
export const ENRICH_STEP = 'pc_enrichment';
/** the History step's name (sclab's description) */
const SUBSET_TITLE = 'PC subset';

export type PcChoice = 'one' | 'subset' | 'all';

/** Why Save subset and Enrich are off, '' when they can run. */
export function writeLock(): string {
  if (ui.viewOnly) return PCA_TEXT.viewOnly;
  return steps.canRunBasic ? '' : PCA_TEXT.busy;
}

/** The open dataset's saved PC subsets. */
export const pcSubsets = (): PcSubset[] => dataset.summary?.pc_subsets ?? [];

/** The subset saved last (its History entry), else the last listed; null without one. */
export function lastSubset(): PcSubset | null {
  const all = pcSubsets();
  const history = dataset.summary?.history ?? [];
  for (let i = history.length - 1; i >= 0; i--) {
    const e = history[i];
    if (e.step !== SUBSET_TITLE || (e.status ?? 'success') !== 'success') continue;
    const found = all.find((s) => s.key === e.params?.key_added);
    if (found) return found;
  }
  return all[all.length - 1] ?? null;
}

class PcaViews {
  /** the component the detail shows (1-based) */
  pc = $state(1);
  /** genes per pole in Loadings */
  top = $state(20);
  /** the subset field as edited; null: the saved subset. Kept for the session when the view is left. */
  edit = $state<string | null>(null);
  summary = $state.raw<PcaSummary | null>(null);
  loads = $state.raw<PcaLoadings | null>(null);
  found = $state.raw<PcaEnrichment | null>(null);
  error = $state('');
  loading = $state(false);
  // the Gene sets block's fields
  choice = $state<PcChoice>('one');
  nTop = $state(100);
  alpha = $state('0.05');
  /** collections ticked by id; null: the GO BP ones */
  coll = $state<Record<string, boolean> | null>(null);
  /** the PCA panel lists every saved subset ("Show all 5"; "Show fewer" undoes it) */
  allSaved = $state(false);
  /** "Match on" of the next run: the column picked (null: the var_names), undefined while not picked (Auto, or what a
   *  replay holds), and the step panel's answer for the collections chosen */
  matchPick = $state<string | null | undefined>(undefined);
  matchPanel = $state.raw<PanelState | null>(null);
  private matchSeq = 0;
  private staged = new Set<string>();
  /** a term row open: "<sign>|<set_id>" */
  open = $state('');
  /** the Enrich job running (its start, ms), or how long a stopped one ran (s) */
  running = $state<number | null>(null);
  stopped = $state<number | null>(null);
  private tag = '';
  private seq = 0;
  private loadTag = '';

  get n(): number {
    return this.summary?.n ?? widthOf(dataset.summary, 'X_pca');
  }

  // ---- reading

  /** The view's numbers for the data as it is now (results.gen) and the selected PC. A busy Python keeps what shows. */
  async load() {
    if (steps.busy || !this.n) return;
    const tag = `${dataset.summary?.name ?? ''}|${results.gen}`;
    const pc = Math.min(Math.max(1, this.pc), this.n);
    const loadTag = `${tag}|${pc}|${this.top}`;
    if (tag === this.tag && loadTag === this.loadTag) return;
    const n = ++this.seq;
    this.loading = true;
    this.error = '';
    try {
      const summary = tag === this.tag && this.summary ? this.summary : await runtime.backend.call('pca.summary', {});
      if (n !== this.seq) return;
      this.summary = summary;
      this.pc = Math.min(Math.max(1, this.pc), summary.n);
      const [loads, found] = await Promise.all([
        summary.loadings ? runtime.backend.call('pca.loadings', { pc: this.pc, n: this.top }) : Promise.resolve(null),
        runtime.backend.call('pca.enrichment', { pc: this.pc }),
      ]);
      if (n !== this.seq) return;
      this.loads = loads;
      this.found = found;
      this.tag = tag;
      this.loadTag = `${tag}|${this.pc}|${this.top}`;
    } catch (e) {
      if (n === this.seq) this.error = toErrorInfo(e).message.split('\n')[0];
    } finally {
      if (n === this.seq) this.loading = false;
    }
  }

  select(pc: number) {
    if (pc === this.pc) return;
    this.pc = pc;
    this.open = '';
    this.stopped = null;
    void this.load();
  }

  setTop(n: number) {
    this.top = n;
    void this.load();
  }

  // ---- the subset field

  /** the field's text */
  get text(): string {
    if (this.edit !== null) return this.edit;
    const s = lastSubset();
    return s ? pcsRanges(s.pcs) : '';
  }

  get parsed(): { pcs: number[]; error: string } {
    return parsePcs(this.text, this.n);
  }

  /** edited and not one of the saved subsets */
  get notApplied(): boolean {
    if (this.edit === null) return false;
    const { pcs } = this.parsed;
    if (!pcs.length) return !!this.edit.trim();
    return !pcSubsets().some((s) => !s.stale && s.pcs.join() === pcs.join());
  }

  setText(text: string) {
    this.edit = text;
  }

  /** The list's checkbox: the same value as the field. An unreadable field starts over from the box ticked. */
  toggle(pc: number) {
    const had = new Set(this.parsed.pcs);
    if (!had.delete(pc)) had.add(pc);
    this.edit = pcsRanges([...had]);
  }

  /** New subset: an empty field to choose in. */
  newSubset() {
    this.edit = '';
  }

  // ---- the writes

  async save(): Promise<boolean> {
    const { pcs, error } = this.parsed;
    if (error || !pcs.length || writeLock()) return false;
    const ok = await steps.runBasic(SUBSET_STEP, { pcs }, SUBSET_TITLE);
    if (!ok) return false;
    this.edit = null;
    toasts.push('success', PCA_TEXT.saved(pcs));
    return true;
  }

  async remove(s: PcSubset): Promise<boolean> {
    if (s.used_by.length || writeLock()) return false;
    const ok = await steps.runBasic(DROP_STEP, { key: s.key, pcs: s.pcs }, 'Delete PC subset');
    if (ok) this.edit = null;
    return ok;
  }

  // ---- gene sets

  collections() {
    return enrichUi.collections(refContext());
  }
  collOn(c: CollOption): boolean {
    return this.coll ? !!this.coll[c.id] : c.bp;
  }
  chosen(): CollOption[] {
    return this.collections()
      .flatMap((g) => g.items)
      .filter((c) => this.collOn(c));
  }
  setColls(ids: string[], on: boolean) {
    const all = this.collections().flatMap((g) => g.items);
    this.coll = Object.fromEntries(all.map((c) => [c.id, ids.includes(c.id) ? on : this.collOn(c)]));
  }

  /** the significance field as a probability, null when it isn't one */
  get alphaValue(): number | null {
    const v = Number(this.alpha.trim());
    return this.alpha.trim() && Number.isFinite(v) && v >= 0 && v <= 1 ? v : null;
  }

  /** The PCs Enrich tests (null: all), or undefined when the choice has none (a subset not chosen). */
  testedPcs(): number[] | null | undefined {
    if (this.choice === 'all') return null;
    if (this.choice === 'one') return [this.pc];
    const { pcs, error } = this.parsed;
    return error || !pcs.length ? undefined : pcs;
  }

  /** The "Match on" options and counts of the collections chosen (step.panel_state); the block runs without them. */
  async refreshMatch(unset: string[] = []): Promise<void> {
    const n = ++this.matchSeq;
    const chosen = this.chosen();
    if (!chosen.length || !this.n || steps.busy || runtime.status !== 'ready') return;
    try {
      for (const c of chosen) {
        if (this.staged.has(c.stage)) continue;
        await runtime.backend.call('gene_sets.stage', { key: c.stage, item: c.item as unknown as GeneSetWire });
        this.staged.add(c.stage);
      }
      const params = { collections: chosen.map((c) => ({ $staged: c.stage })), ...(this.matchPick !== undefined ? { [MATCH_PARAM]: this.matchPick } : {}) };
      const st = await runtime.backend.call('step.panel_state', { step: ENRICH_STEP, params, ...(unset.length ? { unset } : {}) });
      if (n === this.matchSeq) this.matchPanel = st;
    } catch {
      this.staged.clear(); // a restarted Python has lost what was staged
    }
  }
  /** a column, or undefined for Auto */
  pickMatch(v: string | null | undefined) {
    this.matchPick = v;
    const m = this.matchPanel?.match_on;
    if (m) this.matchPanel = { ...this.matchPanel!, match_on: { ...m, set: v !== undefined } };
    void this.refreshMatch(v === undefined ? [MATCH_PARAM] : []);
  }

  async enrich(): Promise<void> {
    const pcs = this.testedPcs();
    const chosen = this.chosen();
    const alpha = this.alphaValue;
    if (pcs === undefined || !chosen.length || alpha === null || writeLock()) return;
    this.stopped = null;
    const started = Date.now();
    this.running = started;
    const attempts = steps.attempts.length;
    try {
      // staged anew each time: a restarted Python has lost what was staged
      for (const c of chosen) await runtime.backend.call('gene_sets.stage', { key: c.stage, item: c.item as unknown as GeneSetWire });
      const collections = chosen.map((c) => ({ $staged: c.stage }));
      const match = this.matchPick !== undefined ? { [MATCH_PARAM]: this.matchPick } : {};
      const ok = await steps.runBasic(ENRICH_STEP, { collections, pcs, n: this.nTop, alpha, ...match }, 'PCA enrichment');
      if (!ok) {
        const last = steps.attempts.length > attempts ? steps.attempts[steps.attempts.length - 1] : null;
        if (last?.status !== 'failed') this.stopped = Math.floor((Date.now() - started) / 1000);
        return;
      }
      const at = (dataset.summary?.history.length ?? 0) - 1;
      const info = results.list.find((r) => r.kind === 'enrichment' && r.history_id === at);
      if (info?.enrichment) toasts.push('success', PCA_TEXT.enriched(info.enrichment.n_sig));
      await this.load();
    } catch (e) {
      toasts.push('error', toErrorInfo(e).message.split('\n')[0]);
    } finally {
      this.running = null;
    }
  }

  openEnrichment() {
    if (this.found) openEnrichment(this.found.key);
  }

  reset() {
    this.pc = 1;
    this.edit = null;
    this.summary = null;
    this.loads = null;
    this.found = null;
    this.error = '';
    this.coll = null;
    this.matchPick = undefined;
    this.matchPanel = null;
    this.matchSeq++;
    this.staged.clear();
    this.open = '';
    this.allSaved = false;
    this.choice = 'one';
    this.running = null;
    this.stopped = null;
    this.tag = '';
    this.loadTag = '';
    this.seq++;
    this.loading = false;
  }
}

export const pcaViews = new PcaViews();

/** The PCA view in its plot tab ("PCA · components"), shown; the inspector's Results tab follows. */
export function openPca() {
  plots.openPca();
  if (results.list.some((r) => r.kind === 'pca')) results.pick('pca');
  ui.section = 'analyze';
}

steps.resetHooks.push(() => pcaViews.reset());
