// The step queue (designer spec 2026-12-17): while a step runs, Run on another step reads Queue; queued steps run one at
// a time in the same Python, in order. Each is re-checked just before it starts (a fresh panel for its values against the
// data then: steps.recheck): if an input is missing or doesn't match it doesn't run ("Not run · X_pca missing") and keeps
// its settings. A step can choose what a queued or running step will write (its promises, queueModel.ts): Neighbors on
// the X_pca PCA will write. When a step fails, is stopped or canceled, the queued steps that need it (transitively) don't
// run ("Not run · PCA failed"); the others go on. History stays linear (runs land in run order; a step not run adds
// nothing). The queue lives in this tab: a reload or a Python restart drops it ("3 queued steps were dropped").
import { dataset } from './dataset.svelte';
import { hostLock } from './kernelLock.svelte';
import { log } from './log.svelte';
import { anyPromise, dependents, moved, moveRefusal, promised, QUEUE_TEXT, sourceSlot, type QStep, type StepOutput } from './queueModel';
import { runtime, toErrorInfo } from './runtime.svelte';
import { steps, type RunEnd } from './steps.svelte';
import { toasts } from './toasts.svelte';
import { ui } from './ui.svelte';
import { dimN } from './umapDims';
import { swapMethod } from './doubletMulti';
import { KeyReorder } from './keyReorder.svelte';

/** sessionStorage: how many steps were queued, for the toast after a reload. */
const DROPPED_KEY = 'sclab-web.queue.dropped';

export interface NotRun {
  key: string;
  label: string;
  /** "PCA failed", "X_pca missing" (the panel and the tray say "Not run · <why>") */
  why: string;
}

const session = (): Storage | null => {
  try {
    return typeof sessionStorage !== 'undefined' ? sessionStorage : null;
  } catch {
    return null;
  }
};

class StepQueue {
  /** queued, not started, in order */
  keys = $state<string[]>([]);
  /** the keyboard reorder of the cards (a handle focused: Space, ↑ ↓, Space or Enter; Esc cancels) */
  readonly kbd = new KeyReorder('y');
  /** taken off the queue: being re-checked, then running ('' none) */
  starting = $state('');
  /** steps the queue didn't run, with why (the tray's dimmed cards, the panels' amber line), oldest first */
  notRun = $state<NotRun[]>([]);
  private pumping = false;

  constructor() {
    steps.endHooks.push((key, end) => this.ended(key, end));
    steps.resetHooks.push(() => this.forget());
    steps.promisedTo = (key, param, value) => this.promisedTo(key, param, value);
    steps.holds = (key) => this.keys.includes(key) || this.starting === key || this.notRun.some((n) => n.key === key);
    // a Python restart that isn't Stop's (Stop keeps the queue: the stopped step's dependents don't run, the rest go on)
    runtime.onReady(() => {
      const r = steps.job.restore;
      if (this.keys.length && !(steps.job.phase === 'restoring' && r?.stop && !r.reopen)) this.drop(true);
    });
    // a reload dropped the queue of this tab
    const st = session();
    const n = Number(st?.getItem(DROPPED_KEY) ?? 0);
    if (n > 0) {
      st?.removeItem(DROPPED_KEY);
      toasts.push('warning', QUEUE_TEXT.dropped(n, false));
    }
  }

  // ---------------------------------------------------------------- the model

  /** The step running now (a step job, or the one the queue is starting), '' none. */
  get head(): string {
    const j = steps.job;
    if (j.phase !== 'idle' && j.step && !j.action && !j.export && !j.load && !j.dataset && steps.item(j.step)) return j.step;
    return this.starting;
  }

  /** The running step (if any), then the queued ones. */
  get order(): string[] {
    const h = this.head;
    return h ? [h, ...this.keys.filter((k) => k !== h)] : [...this.keys];
  }

  /** A step as the model sees it, from its panel and values now (settings stay editable until it starts). */
  qstep(key: string): QStep {
    const it = steps.item(key);
    const p = steps.panelOf(key);
    let outputs: StepOutput[] = p?.outputs ?? [];
    // UMAP runs once per checked dimension: X_2Dumap, X_3Dumap (sclab's names, its outputs for n_components)
    if (steps.isUmap(key) && outputs.length) {
      const dims = steps.dims(key).map(dimN);
      outputs = dims.flatMap((n) =>
        outputs.map((o) => ({
          ...o,
          location: Object.fromEntries(
            Object.entries(o.location).map(([s, v]) => [s, Array.isArray(v) ? v.map((x) => x.replace(/^X_\dDumap$/, `X_${n}Dumap`)) : v.replace(/^X_\dDumap$/, `X_${n}Dumap`)]),
          ),
        })),
      );
    }
    // Doublet detection runs once per checked method: its label, score and cluster columns each
    if (steps.isDetection(key) && outputs.length) {
      const methods = steps.detChecked(key);
      outputs = methods.flatMap((m) =>
        outputs.map((o) => ({ ...o, location: Object.fromEntries(Object.entries(o.location).map(([s, v]) => [s, Array.isArray(v) ? v.map((x) => swapMethod(x, m)) : swapMethod(v, m)])) })),
      );
    }
    const refs: QStep['refs'] = [];
    const vals = steps.values[key] ?? {};
    for (const q of it?.step.params ?? []) {
      const slot = sourceSlot(q.options);
      if (!slot) continue;
      const v = vals[q.name];
      for (const name of Array.isArray(v) ? v : [v]) if (typeof name === 'string' && name) refs.push({ slot, name });
    }
    const label = steps.label(key);
    return {
      key,
      label,
      names: [label, it?.short ?? '', it?.step.label ?? '', it?.step.description ?? ''].filter(Boolean),
      outputs,
      refs,
      inputs: p?.inputs ?? [],
      reason: p?.reason ?? null,
    };
  }

  model(): QStep[] {
    return this.order.map((k) => this.qstep(k));
  }

  /** Steps can be queued now: a step runs (not an export, a load or a dataset job) or the queue holds steps. */
  get open(): boolean {
    return !!this.head || this.keys.length > 0;
  }

  /** 1-based place in the order (the running step is 1st), 0 when not in it. */
  position(key: string): number {
    return this.order.indexOf(key) + 1;
  }

  isQueued(key: string): boolean {
    return this.keys.includes(key);
  }

  /** The label of the step before `key` in the order ('' first or not in it). */
  after(key: string): string {
    const o = this.order;
    const i = o.indexOf(key);
    return i > 0 ? steps.label(o[i - 1]) : '';
  }

  /** The label of the last step in the order: a step queued now runs after it. */
  get last(): string {
    const o = this.order;
    return o.length ? steps.label(o[o.length - 1]) : '';
  }

  /** What a step ahead of `key` will write for its param `param`: value → the writer's label. */
  promisedFor(key: string, param: string): Map<string, string> {
    const q = steps.schema(key)?.params.find((x) => x.name === param);
    const slot = q ? sourceSlot(q.options) : '';
    if (!slot) return new Map();
    const m = this.model();
    const i = m.findIndex((s) => s.key === key);
    return promised(m, i < 0 ? m.length : i).get(slot) ?? new Map();
  }

  promisedTo(key: string, param: string, value: unknown): string | null {
    if (typeof value !== 'string' || !this.open) return null;
    return this.promisedFor(key, param).get(value) ?? null;
  }

  /** Why `key` was not run ('' it wasn't left out). */
  notRunOf(key: string): string {
    return this.notRun.find((n) => n.key === key)?.why ?? '';
  }

  /** Whether `key` can be queued now (its button reads Queue while the queue is open). A step blocked by its inputs may
   *  wait for what the steps ahead promise; the re-check at start decides. */
  canQueue(key: string): boolean {
    if (!this.open || this.isQueued(key) || key === this.head || key === this.starting) return false;
    const it = steps.item(key);
    if (!it || !it.active || it.step.name === 'gene_expression') return false;
    if (ui.viewOnly || steps.stale || hostLock() || runtime.status !== 'ready') return false;
    const r = steps.reasons(key);
    if (r.unavailable) return false;
    if (r.blocked && !anyPromise(this.model())) return false;
    return steps.estimate(key)?.level !== 'over';
  }

  /** Settings of `key` can change now: not the running step's (a queued step's apply when it starts). */
  editable(key: string): boolean {
    return this.open && key !== this.head;
  }

  // ---------------------------------------------------------------- changes

  /** Queue `key` (Queue, the tray's Run again); with nothing running, it starts at once. */
  add(key: string) {
    if (this.isQueued(key) || key === this.head) return;
    this.notRun = this.notRun.filter((n) => n.key !== key);
    this.keys = [...this.keys, key];
    log.event(`${steps.label(key)} · queued · ${this.keys.length} queued`);
    this.sync();
    void this.pump();
  }

  /** Remove `key` from the queue. Steps that use its output stay queued (the re-check at start decides); the toast offers
   *  "Remove them too". */
  remove(key: string) {
    if (!this.isQueued(key)) return;
    const m = this.model();
    const i = m.findIndex((s) => s.key === key);
    const deps = dependents(m, i).map((j) => m[j].key).filter((k) => this.isQueued(k));
    this.keys = this.keys.filter((k) => k !== key);
    this.sync();
    if (deps.length) {
      toasts.push('info', QUEUE_TEXT.removed(steps.label(key), deps.length), {
        label: QUEUE_TEXT.removeToo,
        run: () => {
          this.keys = this.keys.filter((k) => !deps.includes(k));
          this.sync();
        },
      });
    }
  }

  /** ⋯ "Remove this and later steps". */
  removeFrom(key: string) {
    const i = this.keys.indexOf(key);
    if (i < 0) return;
    this.keys = this.keys.slice(0, i);
    this.sync();
  }

  /** "Clear queue": no confirm; the settings stay in the panels. The running step goes on. */
  clear() {
    this.keys = [];
    this.sync();
  }

  /** Move the queued step at `from` to `to` (indices in `keys`). Refused when a step would come before what it needs:
   *  the reason ("UMAP needs Neighbors first"), else ''. */
  move(from: number, to: number): string {
    if (from === to || from < 0 || from >= this.keys.length) return '';
    const off = this.head && this.keys[0] !== this.head ? 1 : 0;
    const why = moveRefusal(this.model(), from + off, to + off);
    if (why) return why;
    this.keys = moved(this.keys, from, to);
    return '';
  }

  /** A key on the handle of queued step `key` for the keyboard reorder: true if it was the pattern's (the caller
   *  prevents its default). A drop that would put a step before what it needs is refused and says why. */
  reorderKey(key: string, e: { key: string; altKey?: boolean; ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean; repeat?: boolean }): boolean {
    const i = this.keys.indexOf(key);
    if (i < 0) return false;
    return !!this.kbd.onKey(key, e, { index: i, count: this.keys.length, label: steps.label(key) }, (from, to) => this.move(from, to));
  }

  /** A not-run card's ×. */
  dismiss(key: string) {
    this.notRun = this.notRun.filter((n) => n.key !== key);
  }

  // ---------------------------------------------------------------- running

  private sync() {
    steps.queueHold = this.keys.length + (this.starting ? 1 : 0);
    const st = session();
    try {
      if (this.keys.length) st?.setItem(DROPPED_KEY, String(this.keys.length));
      else st?.removeItem(DROPPED_KEY);
    } catch {
      // storage full or off: the reload toast is lost, nothing else
    }
  }

  private markNotRun(key: string, why: string) {
    const label = steps.label(key);
    this.notRun = [...this.notRun.filter((n) => n.key !== key), { key, label, why }];
    log.event(`${label} · ${QUEUE_TEXT.notRun(why)}`);
  }

  /** A step's run ended (queued or not): a failure, Stop or Cancel leaves out the queued steps that need it. */
  private ended(key: string, end: RunEnd) {
    if (end === 'ok') {
      this.notRun = this.notRun.filter((n) => n.key !== key);
      return;
    }
    if (end === 'blocked') {
      if (key === this.starting) this.markNotRun(key, steps.reason(key) ?? QUEUE_TEXT.failed(steps.label(key)));
      return;
    }
    const m = [this.qstep(key), ...this.keys.filter((k) => k !== key).map((k) => this.qstep(k))];
    const out = dependents(m, 0).map((j) => m[j].key);
    if (!out.length) return;
    const label = steps.label(key);
    const why = end === 'failed' ? QUEUE_TEXT.failed(label) : QUEUE_TEXT.stopped(label); // Cancel and Stop: "was stopped"
    this.keys = this.keys.filter((k) => !out.includes(k));
    for (const k of out) this.markNotRun(k, why);
    this.sync();
  }

  /** Run the queue, one step at a time, each after the job before it (and a Stop's restore) ended. */
  private async pump() {
    if (this.pumping) return;
    this.pumping = true;
    try {
      while (this.keys.length) {
        await steps.idle();
        if (!this.keys.length) break;
        if (!dataset.summary || hostLock() || steps.stale || runtime.status !== 'ready') {
          this.drop(true); // Python lost the data (a kernel restarted on its own, a failed restore)
          break;
        }
        const key = this.keys[0];
        this.keys = this.keys.slice(1);
        this.starting = key;
        this.sync();
        let why: string | null;
        try {
          why = await steps.recheck(key);
        } catch (e) {
          const info = toErrorInfo(e);
          why = info.message.split('\n')[0] || info.type;
        }
        if (this.starting !== key) continue; // dropped or reset meanwhile
        if (why) this.markNotRun(key, why);
        else await steps.run(key);
        this.starting = '';
        this.sync();
      }
    } finally {
      this.pumping = false;
      this.starting = '';
      this.sync();
    }
  }

  /** Drop the queue (a Python restart, the data lost): toast "3 queued steps were dropped · their settings are kept". */
  private drop(kept: boolean) {
    const n = this.keys.length;
    this.keys = [];
    this.sync();
    if (n) {
      log.event(QUEUE_TEXT.dropped(n, kept));
      toasts.push('warning', QUEUE_TEXT.dropped(n, kept));
    }
  }

  /** The open dataset's steps were forgotten (Close, another dataset): nothing queued, nothing not run. */
  private forget() {
    this.keys = [];
    this.starting = '';
    this.notRun = [];
    this.sync();
  }
}

export const queue = new StepQueue();
