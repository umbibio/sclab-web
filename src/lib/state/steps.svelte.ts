// Steps: the list from `steps.list`, each step's panel state (`step.panel_state`) and form values, run status,
// the running job (Cancel, then Stop), and the workspace notice.
// The form renders from panel_state (docs/contracts/step-schema.md); values re-fetch it on change.
import type { PanelState, StepSchema } from '../backend';
import { dataset } from './dataset.svelte';
import { runtime, toErrorInfo, type ErrorInfo } from './runtime.svelte';
import { ui } from './ui.svelte';

export type StepStatus = 'ready' | 'ok' | 'running' | 'failed' | 'cancelled' | 'unavailable';

export interface RunRecord {
  st: 'ok' | 'failed' | 'cancelled';
  /** seconds; absent for steps found in the dataset history */
  time?: number;
  error?: ErrorInfo;
}

export type JobPhase = 'idle' | 'running' | 'cancelling' | 'native' | 'restoring';

export interface Job {
  phase: JobPhase;
  step: string;
  startedAt: number;
  lastLine: string;
  /** restoring: 'boot' (restart Python), then 'reopen' (read the dataset again) */
  stage: '' | 'boot' | 'reopen';
}

export interface Notice {
  text: string;
  tone: 'info' | 'danger';
}

/** After Cancel, how long to wait for KeyboardInterrupt before offering Stop (JobCard "cannot be interrupted"). */
const CANCEL_GRACE_MS = 3500;
/** Debounce for re-fetching panel_state while typing. */
const PANEL_DEBOUNCE_MS = 200;

const idleJob = (): Job => ({ phase: 'idle', step: '', startedAt: 0, lastLine: '', stage: '' });

export type CatalogGroup = { label: string; steps: StepSchema[]; numbered: boolean };

class Steps {
  list = $state.raw<StepSchema[]>([]);
  panels = $state<Record<string, PanelState>>({});
  values = $state<Record<string, Record<string, unknown>>>({});
  runs = $state<Record<string, RunRecord>>({});
  sel = $state('');
  /** Last step picked from the catalog that is not in the row (its chip sits right of All steps). */
  offId = $state('');
  job = $state<Job>(idleJob());
  notice = $state<Notice | null>(null);

  private seq: Record<string, number> = {};
  private timers: Record<string, ReturnType<typeof setTimeout>> = {};
  private cancelTimer: ReturnType<typeof setTimeout> | null = null;

  get pipeline(): StepSchema[] {
    return this.list.filter((s) => s.pipeline).sort((a, b) => a.order - b.order);
  }

  /**
   * Catalog groups: Pipeline (numbered like the chips), then the other steps. The schema has no category yet,
   * so order < 1000 counts as Processing and order >= 1000 as Analysis (contract: analysis steps are 1000).
   */
  get catalog(): CatalogGroup[] {
    const rest = this.list.filter((s) => !s.pipeline).sort((a, b) => a.order - b.order);
    return [
      { label: 'Pipeline', steps: this.pipeline, numbered: true },
      { label: 'Processing', steps: rest.filter((s) => s.order < 1000), numbered: false },
      { label: 'Analysis', steps: rest.filter((s) => s.order >= 1000), numbered: false },
    ].filter((g) => g.steps.length > 0);
  }

  get busy(): boolean {
    return this.job.phase !== 'idle';
  }

  schema(name: string): StepSchema | undefined {
    return this.list.find((s) => s.name === name);
  }

  label(name: string): string {
    return this.schema(name)?.label ?? name;
  }

  inRow(name: string): boolean {
    return this.pipeline.some((s) => s.name === name);
  }

  reason(name: string): string | null {
    return this.panels[name]?.reason ?? null;
  }

  status(name: string): StepStatus {
    if (this.busy && this.job.step === name && this.job.phase !== 'restoring') return 'running';
    const r = this.runs[name];
    if (r) return r.st;
    if (this.reason(name)) return 'unavailable';
    return 'ready';
  }

  /** Chip and catalog tooltip fragment ("Ran 9.7 s", "Ready", "Running 7 s"). */
  statusText(name: string, elapsed: number): string {
    const st = this.status(name);
    const r = this.runs[name];
    if (st === 'ok') return r?.time !== undefined ? `Ran ${fmtSec(r.time)}` : 'Ran';
    if (st === 'ready') return 'Ready';
    if (st === 'running') return `Running ${elapsed} s`;
    if (st === 'cancelled') return 'Cancelled';
    if (st === 'failed') return 'Failed';
    return this.reason(name) ?? '';
  }

  // ---------------------------------------------------------------- loading

  /** Load steps and every panel for the open dataset. Keeps form values the user changed. */
  async load() {
    const list = await runtime.backend.call('steps.list', {});
    this.list = list;
    this.runs = historyRuns(list);
    await Promise.all(list.map((s) => this.refreshPanel(s.name)));
    if (!this.sel || !this.schema(this.sel)) {
      const pipe = this.pipeline;
      const next = pipe.find((s) => this.status(s.name) === 'ready') ?? pipe[0] ?? list[0];
      this.sel = next?.name ?? '';
    }
  }

  /** Params to send: current values, minus hidden params marked omit_hidden. */
  private params(name: string): Record<string, unknown> | undefined {
    const vals = this.values[name];
    if (!vals) return undefined;
    const schema = this.schema(name);
    const panel = this.panels[name];
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(vals)) {
      const p = schema?.params.find((q) => q.name === k);
      if (p?.omit_hidden && panel?.params[k] && !panel.params[k].visible) continue;
      out[k] = $state.snapshot(v);
    }
    return out;
  }

  async refreshPanel(name: string) {
    const n = (this.seq[name] = (this.seq[name] ?? 0) + 1);
    try {
      const st = await runtime.backend.call('step.panel_state', { step: name, params: this.params(name) });
      if (this.seq[name] !== n) return; // a newer request is on its way
      this.panels[name] = st;
      const vals: Record<string, unknown> = {};
      for (const [k, p] of Object.entries(st.params)) vals[k] = p.value;
      this.values[name] = vals;
    } catch (e) {
      if (this.seq[name] !== n) return;
      const info = toErrorInfo(e);
      if (info.type === 'Stopped') return;
      const prev = this.panels[name];
      this.panels[name] = {
        params: prev?.params ?? {},
        reason: prev?.reason ?? null,
        warning: prev?.warning ?? null,
        error: `${info.type}: ${info.message}`,
        tool: prev?.tool ?? null,
        running: false,
        actions: prev?.actions ?? {},
      };
    }
  }

  setValue(name: string, key: string, value: unknown) {
    (this.values[name] ??= {})[key] = value;
    // a failed run's error stays until an input changes (States: step failed)
    if (this.runs[name]?.st === 'failed') delete this.runs[name];
    clearTimeout(this.timers[name]);
    this.timers[name] = setTimeout(() => this.refreshPanel(name), PANEL_DEBOUNCE_MS);
  }

  // ---------------------------------------------------------------- selection

  pick(name: string) {
    this.sel = name;
    if (!this.inRow(name)) this.offId = name;
    ui.openTab('step');
  }

  // ---------------------------------------------------------------- running

  canRun(name: string): boolean {
    return !this.busy && !ui.viewOnly && !this.reason(name) && runtime.status === 'ready';
  }

  async run(name: string) {
    if (!this.canRun(name)) return;
    clearTimeout(this.timers[name]);
    this.notice = null;
    const params = this.params(name) ?? {};
    const started = Date.now();
    this.job = { phase: 'running', step: name, startedAt: started, lastLine: '', stage: '' };
    try {
      const summary = await runtime.backend.call(
        'step.run',
        { step: name, params },
        {
          onEvent: (e) => {
            if (this.job.step !== name) return;
            if (e.type === 'log' && e.text.trim()) this.job.lastLine = e.text.trim().split('\n').pop() ?? '';
            else if (e.type === 'progress' && !this.job.lastLine) this.job.lastLine = e.label;
          },
        },
      );
      const secs = (Date.now() - started) / 1000;
      dataset.summary = summary;
      this.runs[name] = { st: 'ok', time: secs };
      this.endJob();
      this.notice = { text: `${this.label(name)} done, ${fmtSec(secs)}.`, tone: 'info' };
      await Promise.all(this.list.map((s) => this.refreshPanel(s.name)));
    } catch (e) {
      const info = toErrorInfo(e);
      if (info.type === 'Stopped' || this.job.phase === 'restoring') return; // stop() takes over
      this.endJob();
      if (info.type === 'Cancelled' || info.type === 'KeyboardInterrupt') {
        this.runs[name] = { st: 'cancelled' };
        this.notice = { text: `${this.label(name)} cancelled. Data unchanged.`, tone: 'info' };
      } else {
        this.runs[name] = { st: 'failed', error: info };
      }
    }
  }

  private endJob() {
    if (this.cancelTimer) clearTimeout(this.cancelTimer);
    this.cancelTimer = null;
    this.job = idleJob();
  }

  /** Cancel: KeyboardInterrupt at the next Python instruction. If nothing happens, offer Stop. */
  cancel() {
    if (this.job.phase !== 'running') return;
    this.job.phase = 'cancelling';
    runtime.backend.cancel();
    this.cancelTimer = setTimeout(() => {
      if (this.job.phase === 'cancelling') this.job.phase = 'native';
    }, CANCEL_GRACE_MS);
  }

  /** Keep waiting: back to the running card. */
  wait() {
    if (this.job.phase === 'native') this.job.phase = 'running';
  }

  /** Stop: restart Python, then reopen the dataset from its source and reload the panels. */
  async stop() {
    if (!this.busy || this.job.phase === 'restoring') return;
    if (this.cancelTimer) clearTimeout(this.cancelTimer);
    const name = this.job.step;
    this.job.phase = 'restoring';
    this.job.stage = 'boot';
    try {
      await runtime.restart();
      this.job.stage = 'reopen';
      const summary = await dataset.reopen();
      await this.load();
      this.endJob();
      this.notice = { text: `Python restarted. ${summary.name} reopened; ${this.label(name)} not applied.`, tone: 'info' };
    } catch (e) {
      const info = toErrorInfo(e);
      this.endJob();
      this.notice = { text: `Restore failed. ${info.type}: ${info.message}`, tone: 'danger' };
    }
  }

  reset() {
    this.list = [];
    this.panels = {};
    this.values = {};
    this.runs = {};
    this.sel = '';
    this.offId = '';
    this.notice = null;
    this.job = idleJob();
  }
}

/** Steps in the dataset history count as run (no time known); the latest entry per step wins. */
function historyRuns(list: StepSchema[]): Record<string, RunRecord> {
  const out: Record<string, RunRecord> = {};
  for (const h of dataset.summary?.history ?? []) {
    if (!list.some((s) => s.name === h.step)) continue;
    out[h.step] =
      h.status === 'failed'
        ? { st: 'failed', error: { type: 'Error', message: h.error ?? 'Failed.' } }
        : { st: 'ok' };
  }
  return out;
}

/** "9.7 s" under 10 s, whole seconds above (mock: "Ran 9.7 s", "UMAP done, 12 s"). */
export function fmtSec(s: number): string {
  return s < 10 ? `${s.toFixed(1)} s` : `${Math.round(s)} s`;
}

export const steps = new Steps();
