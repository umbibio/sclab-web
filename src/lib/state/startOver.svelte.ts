// Start over (docs/contracts/start-over.md): the dataset reopened as first opened, from the dataset menu's and History's
// "Start over…". The dialog: Cell columns Keep some | Clear all; Keep some lists the cell columns added or changed since
// open (start_over.columns) in two groups, Yours (checked) and From steps (not), with a filter above 12 and All / None
// per group; "Keeps 3 columns"; the dropped-cells line. Start over: the source copied again (dataset.restage; gone: "Can't
// reopen …" with Open…), then read beside the open dataset with the kept columns re-joined (dataset.start_over): only
// then does it replace it, so any failure leaves it as it was. History keeps the earlier rows for this session (steps'
// BeforeGroup, the group "Before start over"); Restore on one of them undoes the start over.
import type { StartOverColumn } from '../backend';
import { dataset, sourceName } from './dataset.svelte';
import { datasets } from './datasets.svelte';
import { log } from './log.svelte';
import { runtime, toErrorInfo } from './runtime.svelte';
import { SO_FILTER_ABOVE, SO_TEXT } from './startOver';
import { steps } from './steps.svelte';
import { toasts } from './toasts.svelte';
import { workflows } from './workflows.svelte';

export type SoGroup = StartOverColumn['group'];

const firstLine = (s: string) => s.split('\n')[0];
const isInterrupt = (t: string) => t === 'Cancelled' || t === 'KeyboardInterrupt';

export class StartOverForm {
  readonly name: string;
  /** the shape at open: what the dataset reopens as */
  readonly shape: [number, number];
  /** cells dropped since open (a Keep / Drop): they come back */
  readonly dropped: number;
  readonly yours: string[];
  readonly steps: string[];
  mode = $state<'keep' | 'clear'>('keep');
  /** the checked columns (both groups) */
  checked = $state<string[]>([]);
  filter = $state('');

  constructor(o: { name: string; shape: [number, number]; dropped: number; columns: StartOverColumn[] }) {
    this.name = o.name;
    this.shape = o.shape;
    this.dropped = Math.max(0, o.dropped);
    this.yours = o.columns.filter((c) => c.group === 'yours').map((c) => c.name);
    this.steps = o.columns.filter((c) => c.group === 'steps').map((c) => c.name);
    this.checked = [...this.yours];
  }

  get body() {
    return SO_TEXT.body(this.name, this.shape);
  }
  /** columns to choose from: the Cell columns section shows */
  get hasColumns() {
    return this.yours.length + this.steps.length > 0;
  }
  get showFilter() {
    return this.yours.length + this.steps.length > SO_FILTER_ABOVE;
  }
  /** a group's columns the list shows (the filter, case-insensitive) */
  shown(g: SoGroup): string[] {
    const cols = g === 'yours' ? this.yours : this.steps;
    const q = this.showFilter ? this.filter.trim().toLowerCase() : '';
    return q ? cols.filter((c) => c.toLowerCase().includes(q)) : cols;
  }
  isOn(c: string) {
    return this.checked.includes(c);
  }
  toggle(c: string, on: boolean) {
    const set = new Set(this.checked.filter((x) => x !== c));
    if (on) set.add(c);
    this.checked = this.order(set);
  }
  /** All / None of a group: its shown (filtered) columns only */
  setGroup(g: SoGroup, on: boolean) {
    const shown = new Set(this.shown(g));
    const set = new Set(this.checked.filter((c) => !shown.has(c)));
    if (on) for (const c of shown) set.add(c);
    this.checked = this.order(set);
  }
  private order(set: Set<string>) {
    return [...this.yours, ...this.steps].filter((c) => set.has(c));
  }
  /** the columns Start over keeps */
  get kept(): string[] {
    return this.mode === 'clear' ? [] : [...this.checked];
  }
  get summary() {
    return SO_TEXT.keeps(this.kept.length);
  }
  /** "1,240 dropped cells come back · kept columns are empty for them": cells were dropped and a column is kept */
  get droppedLine(): string {
    return this.dropped > 0 && this.kept.length > 0 ? SO_TEXT.dropped(this.dropped) : '';
  }
}

class StartOver {
  form = $state<StartOverForm | null>(null);
  opening = $state(false);
  /** History's group "Before start over" expanded (collapsed after each start over) */
  beforeOpen = $state(false);

  /** Why Start over is off ('' = on): a job runs or Python isn't ready, no source (a merge), view only. */
  get block(): string {
    if (datasets.block) return datasets.block;
    if (!dataset.summary) return SO_TEXT.noSource;
    if (!dataset.source) return SO_TEXT.noSource;
    if (dataset.lazy) return 'Load into memory first';
    return '';
  }

  /** Start over…: the dialog, with the cell columns added or changed since open. */
  async open() {
    if (this.opening || this.form || this.block) return;
    const s = dataset.summary!;
    this.opening = true;
    try {
      const { columns } = await runtime.backend.call('start_over.columns', { since: dataset.openHistLen, open_obs: dataset.openObs ? [...dataset.openObs] : null });
      const shape = dataset.openShape ?? [s.n_obs, s.n_vars];
      this.form = new StartOverForm({ name: datasets.current?.name ?? s.name, shape: [shape[0], shape[1]], dropped: shape[0] - s.n_obs, columns });
    } catch (e) {
      const err = toErrorInfo(e);
      if (err.type !== 'Stopped') toasts.push('error', SO_TEXT.failed(firstLine(err.message) || err.type));
    } finally {
      this.opening = false;
    }
  }

  close() {
    this.form = null;
  }

  /** The dialog's Start over: the job "Starting over", then the dataset as first opened (toast "Started over · 3
   *  columns kept"), its earlier History in History's "Before start over". */
  async run() {
    const f = this.form;
    const id = datasets.currentId;
    const src = dataset.source;
    if (!f || !id || !src || this.block) return;
    const keep = f.kept;
    const file = sourceName(src);
    this.form = null;
    const t = steps.beginDatasetJob({ kind: 'startover', title: SO_TEXT.job, cancel: true }, SO_TEXT.reopening(file));
    log.event(`Start over · ${file} · ${keep.length ? `keeping ${keep.join(', ')}` : 'no columns kept'}`);
    let staged;
    try {
      staged = await dataset.restage();
    } catch (e) {
      const err = toErrorInfo(e);
      if (err.type === 'Stopped' || !steps.datasetJobIs(t)) return;
      steps.endDatasetJob();
      log.event(`Start over · source unavailable · ${err.type}: ${firstLine(err.message)}`);
      toasts.push('error', SO_TEXT.sourceGone(file), { label: SO_TEXT.open, run: () => datasets.add() });
      return;
    }
    const before = steps.captureBefore();
    try {
      dataset.summary = await runtime.backend.call('dataset.start_over', {
        path: staged.path,
        ...(staged.format ? { format: staged.format } : {}),
        keep: [...keep],
        max_barcodes: dataset.maxBarcodes,
        workflow: await workflows.refFor(),
        ...dataset.reopenChoice(),
      });
    } catch (e) {
      const err = toErrorInfo(e);
      if (err.type === 'Stopped' || !steps.datasetJobIs(t)) return; // Stop restores the dataset as it was
      steps.endDatasetJob();
      const why = isInterrupt(err.type) ? SO_TEXT.canceled : firstLine(err.message) || err.type;
      log.event(`Start over · failed · ${err.type}: ${why}`);
      toasts.push('error', SO_TEXT.failed(why));
      return;
    }
    await datasets.startedOver();
    steps.setBefore(id, before);
    this.beforeOpen = false;
    steps.endDatasetJob();
    toasts.push('success', SO_TEXT.done(keep.length));
  }

  /** History "Restore" on row `i` of "Before start over": back to that row, the start over undone. */
  restore(i: number) {
    const id = datasets.currentId;
    if (!id || steps.busy) return;
    steps.restoreBefore(id, i, () => datasets.historyReplaced());
  }
}

export const startOver = new StartOver();
