// Steps: the list from `steps.list`, each step's panel state (`step.panel_state`) and form values, run status,
// the running job (install, restore point, run, Cancel, then Stop) and restore after Stop, Cancel or failure.
// The Excel export of a result runs as a job too (Cancel, Stop, Run blocked), but adds nothing to History.
// The form renders from panel_state (docs/contracts/step-schema.md); values re-fetch it on change. Steps that
// can't run here (`available: false`) or need an install first get a panel built from the schema defaults.
import {
  BackendError,
  type BackendEvent,
  type DatasetSummary,
  type HistoryEntry,
  type ParamSchema,
  type PanelState,
  type ResultInfo,
  type StepSchema,
} from '../backend';
import { baseName, saveBytes, XLSX_MIME } from '../download';
import { stepEstimate, type StepEstimate } from '../sizing';
import { REPLAY_STEP_SECONDS, RESTART_SECONDS } from '../timings';
import { fmtSize } from './clock.svelte';
import { dataset } from './dataset.svelte';
import { log } from './log.svelte';
import { results, testedGroups } from './results.svelte';
import { runtime, toErrorInfo, type ErrorInfo } from './runtime.svelte';
import { toasts } from './toasts.svelte';
import { ui } from './ui.svelte';

export type StepStatus = 'ready' | 'ok' | 'running' | 'failed' | 'cancelled' | 'unavailable';

export interface RunRecord {
  st: 'ok' | 'failed' | 'cancelled';
  /** seconds; absent for steps found in the dataset history */
  time?: number;
  error?: ErrorInfo;
  /** the install before the run failed: the error is the whole line, the button reads Retry */
  install?: boolean;
  /** QC/Preprocess: the data was restored to before this step (label), not just left unchanged */
  restored?: string;
}

/** A run that did not change the data (Cancel, Stop, or an error). Shown in History & tables; never replayed or exported. */
export interface RunAttempt {
  /** history length before the run: the attempt sits before the entry at this index */
  at: number;
  /** sclab's step key ("QC") */
  step: string;
  params: Record<string, unknown>;
  status: 'cancelled' | 'failed' | 'stopped';
  /** wall-clock seconds */
  secs: number;
  error: string | null;
  /** ISO 8601, end of the run */
  time: string;
}

export type JobPhase = 'idle' | 'installing' | 'saving' | 'running' | 'cancelling' | 'native' | 'restoring';
export type RestoreStage = 'boot' | 'snapshot' | 'reopen' | 'replay';

/** How the data comes back (JobCard.dc.html restoring). */
export interface Restore {
  /** after Stop: Python restarts first */
  stop: boolean;
  kind: 'snapshot' | 'replay';
  stage: RestoreStage;
  /** label of the step the data returns to before */
  to: string;
  /** "2/3 · PCA" while replaying */
  replay: string;
}

export interface Job {
  phase: JobPhase;
  step: string;
  /** step.action name, '' for step.run */
  action: string;
  startedAt: number;
  lastLine: string;
  /** 0..1 when known (install bytes, progress events, tqdm "NN%|"), else null */
  progress: number | null;
  /** installing: what ("scrublet") */
  install: string;
  restore: Restore | null;
  /** an Excel export of a result (result.xlsx), not a step: `step` is '' */
  export: ExportJob | null;
}

export interface ExportJob {
  id: number;
  /** uns key */
  key: string;
  /** "DE · leiden · wilcoxon" */
  name: string;
  /** contrasts tested (sheets) */
  contrasts: number;
}

/** Label of the export job in logs, the job card and Stop ("Excel export"). */
export const EXPORT_LABEL = 'Excel export';

/** After Cancel, how long to wait for KeyboardInterrupt before offering Stop (JobCard "cannot be interrupted"). */
const CANCEL_GRACE_MS = 3500;
/** Debounce for re-fetching panel_state while typing. */
const PANEL_DEBOUNCE_MS = 200;

/** "Doublet Detection", "doublet-detection" -> "doublet_detection" */
const key = (s: string) => s.trim().toLowerCase().replace(/[\s-]+/g, '_');
/** Steps that save a restore point first (HANDOFF "Restore after Stop": long steps, plus QC and Preprocess). */
/** Long steps take a restore point first; short ones (QC, Preprocess) restore from the latest one and replay forward. */
const RESTORE_POINT = new Set(['pca', 'neighbors', 'umap', 'cluster', 'doublet_detection', 'integration', 'de', 'differential_expression']);
/** Not transactional (yet): after a Cancel or failure the data may be half-changed, so the app restores. */
const NOT_TRANSACTIONAL = new Set(['qc', 'preprocess']);

const stepKeys = (s: StepSchema) => [...new Set([key(s.name), key(s.description), key(s.label)])];
const isInterrupt = (t: string) => t === 'Cancelled' || t === 'KeyboardInterrupt' || t === 'Stopped';
const firstLine = (s: string) => s.split('\n')[0];
/** Only successful entries are replayed (cancelled and failed ones changed nothing). Older sclab has no status. */
const replayable = (h: HistoryEntry) => !h.status || h.status === 'success';
const lastLine = (text: string) =>
  text
    .split(/[\r\n]+/)
    .map((l) => l.trim())
    .filter(Boolean)
    .pop() ?? '';

const idleJob = (): Job => ({ phase: 'idle', step: '', action: '', startedAt: 0, lastLine: '', progress: null, install: '', restore: null, export: null });

class InstallError extends Error {
  constructor(
    readonly label: string,
    readonly info: ErrorInfo,
  ) {
    super(info.message);
  }
}

/** What a run needs if it has to be undone. */
interface RunCtx {
  name: string;
  label: string;
  /** history before the step (replay source) */
  before: HistoryEntry[];
  /** the latest restore point when the step started (null: restore by reopening the source) */
  snapId: string | null;
  /** step.run was called (before that the data is untouched) */
  started: boolean;
  /** an Excel export, not a step: Stop restores the data as it is, nothing goes to History */
  export?: boolean;
}

class Steps {
  list = $state.raw<StepSchema[]>([]);
  panels = $state<Record<string, PanelState>>({});
  values = $state<Record<string, Record<string, unknown>>>({});
  runs = $state<Record<string, RunRecord>>({});
  sel = $state('');
  /** Last step picked from the catalog that is not in the row (its chip sits right of All steps). */
  offId = $state('');
  job = $state<Job>(idleJob());
  /** A step changed the data since the dataset was opened (leaving loses it). */
  private changed = $state(false);
  /** A restore failed or the source is gone: the data in Python is not trustworthy until reopened. */
  stale = $state(false);

  private seq: Record<string, number> = {};
  private timers: Record<string, ReturnType<typeof setTimeout>> = {};
  private cancelTimer: ReturnType<typeof setTimeout> | null = null;
  private exportSeq = 0;
  private ctx: RunCtx | null = null;
  /** The latest restore point (the backend keeps only that one). */
  private snapId: string | null = null;
  /** History length when the latest restore point was saved (entries after it are replayed). */
  private snapAt = 0;
  private snapBytes = 0;
  /** Wall-clock seconds of the runs made here, by history index (history entries carry no duration). */
  private durations = new Map<number, number>();
  /** What the runs made here left behind, by history index: seconds and the shape after (for History & tables). */
  private runInfo = $state<Record<number, { secs: number; shape: [number, number] }>>({});
  /** Cancelled and failed runs of this session. sclab records them in the history too; the app keeps its own list
   *  because a restore (replay or restore point) drops them from the dataset's history. */
  attempts = $state<RunAttempt[]>([]);

  get pipeline(): StepSchema[] {
    return this.list.filter((s) => s.pipeline).sort((a, b) => a.order - b.order);
  }

  /** Catalog groups by sclab's category (Pipeline, Processing, Analysis, then any other). Pipeline steps are numbered like the chips. */
  get catalog(): { id: string; label: string; rows: { step: StepSchema; num: string }[] }[] {
    const nums = new Map(this.pipeline.map((s, i) => [s.name, String(i + 1)]));
    const order = ['pipeline', 'processing', 'analysis'];
    const groups = new Map<string, StepSchema[]>();
    for (const s of [...this.list].sort((a, b) => a.order - b.order)) {
      const c = (s.category || 'other').toLowerCase();
      if (!groups.has(c)) groups.set(c, []);
      groups.get(c)!.push(s);
    }
    const ids = [...groups.keys()].sort((a, b) => {
      const ia = order.indexOf(a);
      const ib = order.indexOf(b);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });
    return ids.map((id) => ({
      id,
      label: id.charAt(0).toUpperCase() + id.slice(1),
      rows: groups.get(id)!.map((step) => ({ step, num: nums.get(step.name) ?? '' })),
    }));
  }

  /** True when a step changed the data since the dataset was opened (leaving loses it). */
  get ranSinceOpen(): boolean {
    return this.changed;
  }

  /** History index the latest restore point sits right before (entries from there on are replayed on restore), or null
   *  without one (no browser storage, or no long step ran yet). */
  get restorePointAt(): number | null {
    return this.snapId ? this.snapAt : null;
  }

  /** Seconds a run made here took, by history index. */
  duration(i: number): number | undefined {
    return this.runInfo[i]?.secs;
  }

  /** Shape after a run made here, by history index. */
  shapeAfter(i: number): [number, number] | undefined {
    return this.runInfo[i]?.shape;
  }

  get busy(): boolean {
    return this.job.phase !== 'idle';
  }

  /** Stop restores from the restore point saved before the running step, else by replay. */
  get stopKind(): 'snapshot' | 'replay' {
    return this.ctx && this.useSnap(this.ctx) ? 'snapshot' : 'replay';
  }

  /** Restore from the latest restore point (then replay forward), not by reopening the source. */
  private useSnap(ctx: RunCtx): boolean {
    return !!ctx.snapId && ctx.snapId === this.snapId && this.snapAt <= ctx.before.length;
  }

  /** History index replay starts from: the restore point's position, else the source's. */
  private replayFrom(ctx: RunCtx, snap: boolean): number {
    return snap ? this.snapAt : dataset.openHistLen;
  }

  /** What Stop would take: the restart, plus the replayed steps (recorded duration, else the size model, else a default). */
  get stopSeconds(): number {
    const ctx = this.ctx;
    if (!ctx) return RESTART_SECONDS;
    const from = this.replayFrom(ctx, this.useSnap(ctx));
    let t = RESTART_SECONDS;
    ctx.before.forEach((h, i) => {
      if (i < from || !replayable(h)) return;
      const known = this.durations.get(i);
      if (known != null) {
        t += known;
        return;
      }
      const s = this.list.find((x) => x.description === h.step || x.name === h.step);
      t += (s && this.estimate(s.name)?.seconds) || REPLAY_STEP_SECONDS;
    });
    return t;
  }

  schema(name: string): StepSchema | undefined {
    return this.list.find((s) => s.name === name);
  }

  label(name: string): string {
    return this.schema(name)?.label ?? name;
  }

  /** A history entry's step (sclab key, e.g. "QC") as a label. */
  historyLabel(step: string): string {
    return this.list.find((s) => s.description === step || s.name === step)?.label ?? step;
  }

  inRow(name: string): boolean {
    return this.pipeline.some((s) => s.name === name);
  }

  /**
   * Why a step cannot run. `unavailable`: never here (steps.list `available: false` with no install offer):
   * grey chip, dashed in the catalog, muted line in the panel. `blocked`: not now (panel_state `reason`, e.g.
   * "Needs PCA", or `unavailable` for a parameter choice that can't run here): Run disabled, one line under Run.
   */
  reasons(name: string): { unavailable: string | null; blocked: string | null } {
    const s = this.schema(name);
    const p = this.panels[name];
    const unavailable = s && !s.available && !s.install ? (s.unavailable ?? 'Not available here') : null;
    return { unavailable, blocked: p?.unavailable ?? p?.reason ?? null };
  }

  reason(name: string): string | null {
    const r = this.reasons(name);
    return r.unavailable ?? r.blocked;
  }

  /** Memory and time estimate for the step on the open dataset (sizing.stepEstimate), null without a model. */
  estimate(name: string): StepEstimate | null {
    const s = this.schema(name);
    const cells = dataset.summary?.n_obs;
    const used = runtime.memory?.used;
    if (!s || cells == null || used == null) return null;
    for (const k of stepKeys(s)) {
      const e = stepEstimate(k, cells, used);
      if (e) return e;
    }
    return null;
  }

  status(name: string): StepStatus {
    if (this.busy && this.job.step === name && this.job.phase !== 'restoring') return 'running';
    const r = this.runs[name];
    if (r) return r.st;
    if (this.reasons(name).unavailable) return 'unavailable';
    return 'ready';
  }

  /** Chip and catalog tooltip fragment ("Ran 9.7 s", "Ready", "Running 7 s"). */
  statusText(name: string, elapsed: number): string {
    const st = this.status(name);
    const r = this.runs[name];
    if (st === 'ok') return r?.time !== undefined ? `Ran ${fmtSec(r.time)}` : 'Ran';
    if (st === 'ready') return this.reasons(name).blocked ?? 'Ready';
    if (st === 'running') return `Running ${elapsed} s`;
    if (st === 'cancelled') return 'Cancelled';
    if (st === 'failed') return 'Failed';
    return this.reason(name) ?? '';
  }

  // ---------------------------------------------------------------- loading

  /** Load steps and every panel for the open dataset, and its results. Keeps form values the user changed. */
  async load() {
    const list = await runtime.backend.call('steps.list', {});
    this.list = list;
    this.runs = historyRuns(list);
    await this.refreshAll();
    await results.reload(); // open and every restore come through here
    if (!this.sel || !this.schema(this.sel)) {
      const pipe = this.pipeline;
      const next = pipe.find((s) => this.status(s.name) === 'ready') ?? pipe[0] ?? list[0];
      this.sel = next?.name ?? '';
    }
  }

  private refreshAll() {
    return Promise.all(this.list.map((s) => this.refreshPanel(s.name)));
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
    const schema = this.schema(name);
    // unavailable or not installed yet: panel_state would raise, build the form from the schema
    if (schema && !schema.available) {
      const panel = defaultPanel(schema, this.values[name]);
      this.panels[name] = panel;
      this.values[name] = Object.fromEntries(Object.entries(panel.params).map(([k, p]) => [k, p.value]));
      return;
    }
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
        unavailable: prev?.unavailable ?? null,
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
    const r = this.reasons(name);
    return (
      !this.busy &&
      !ui.viewOnly &&
      !this.stale &&
      runtime.status === 'ready' &&
      !r.unavailable &&
      !r.blocked &&
      this.estimate(name)?.level !== 'over'
    );
  }

  canAction(name: string, action: string): boolean {
    const a = this.panels[name]?.actions[action];
    return !!a?.enabled && !this.busy && !ui.viewOnly && !this.stale && runtime.status === 'ready' && !this.reasons(name).unavailable;
  }

  /**
   * Run a step (or one of its actions): install what it needs, save a restore point before long steps, run.
   * Cancel or failure: transactional steps leave the data unchanged; QC and Preprocess restore.
   */
  async run(name: string, action = '') {
    if (action ? !this.canAction(name, action) : !this.canRun(name)) return;
    clearTimeout(this.timers[name]);
    const schema = this.schema(name);
    const label = action ? (schema?.actions.find((a) => a.name === action)?.label ?? action) : this.label(name);
    const before = (dataset.summary?.history ?? []).map((h) => JSON.parse(JSON.stringify(h)) as HistoryEntry);
    const ctx: RunCtx = { name, label, before, snapId: null, started: false };
    this.ctx = ctx;
    const started = Date.now();
    this.job = { ...idleJob(), phase: 'running', step: name, action, startedAt: started };
    log.event(`${label} · started`);
    const onEvent = (e: BackendEvent) => {
      if (this.ctx !== ctx) return;
      if (e.type === 'log' && e.text.trim()) {
        this.job.lastLine = lastLine(e.text);
        const pct = [...e.text.matchAll(/(\d{1,3})%\|/g)].pop();
        if (pct) this.job.progress = Math.min(100, Number(pct[1])) / 100;
      } else if (e.type === 'progress') {
        if (!this.job.lastLine) this.job.lastLine = e.label;
        if (e.total) this.job.progress = (e.done ?? 0) / e.total;
      }
    };
    try {
      if (schema?.install && !action) {
        await this.install(name, schema.install.feature, schema.install.label);
        if (!this.canRunAfterInstall(name)) {
          this.endJob(); // still blocked (the panel says why)
          return;
        }
      }
      if (!action && stepKeys(schema ?? ({ name, description: name, label } as StepSchema)).some((k) => RESTORE_POINT.has(k))) {
        await this.saveRestorePoint(ctx);
        // Cancel pressed while the restore point was being written
        if (this.job.phase !== 'saving' && this.job.phase !== 'running') throw new BackendError({ type: 'Cancelled', message: 'Cancelled' });
      }
      ctx.snapId = this.snapId; // the latest restore point, from before this step or earlier
      Object.assign(this.job, { phase: 'running', progress: null, lastLine: '' });
      ctx.started = true;
      const params = this.params(name) ?? {};
      const res = action
        ? await runtime.backend.call('step.action', { step: name, action, params }, { onEvent })
        : await runtime.backend.call('step.run', { step: name, params }, { onEvent });
      const secs = (Date.now() - started) / 1000;
      dataset.summary = res.summary;
      this.durations.set(res.summary.history.length - 1, secs);
      this.runInfo[res.summary.history.length - 1] = { secs, shape: [res.summary.n_obs, res.summary.n_vars] };
      this.runs[name] = { st: 'ok', time: secs };
      this.changed = true;
      this.endJob();
      log.event(`${label} · done · ${fmtSec(secs)}`);
      toasts.push('success', `${label} done · ${fmtSec(secs)}`);
      await this.refreshAll();
      await results.reload();
    } catch (e) {
      if (this.ctx !== ctx) return;
      const info = toErrorInfo(e);
      if (info.type === 'Stopped' || this.job.phase === 'restoring') return; // stop() takes over
      if (e instanceof InstallError) {
        const why = typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : firstLine(e.info.message);
        this.runs[name] = { st: 'failed', error: { type: e.info.type, message: `Can't install ${e.label} · ${why}` }, install: true };
        log.event(`${label} · install of ${e.label} failed · ${why}`);
        this.endJob();
        return;
      }
      const cancelled = info.type === 'Cancelled' || info.type === 'KeyboardInterrupt';
      const record: RunRecord = cancelled ? { st: 'cancelled' } : { st: 'failed', error: info };
      const errText = `${info.type}: ${firstLine(info.message)}`;
      log.event(`${label} · ${cancelled ? 'cancelled' : `failed · ${errText}`}`);
      this.attempts.push({
        at: before.length,
        step: schema?.description || name,
        params: this.params(name) ?? {},
        status: cancelled ? 'cancelled' : 'failed',
        secs: (Date.now() - started) / 1000,
        error: cancelled ? null : errText,
        time: new Date().toISOString(),
      });
      if (!ctx.started || !this.restoresAfter(name)) {
        this.runs[name] = record;
        this.endJob();
        if (cancelled) toasts.push('info', `${label} cancelled · data unchanged`);
        else toasts.push('error', `${label} failed · data unchanged · ${errText}`);
        return;
      }
      await this.restore(ctx, { stop: false, outcome: cancelled ? 'cancelled' : 'failed', errText, record });
    }
  }

  /** Excel export can start: nothing running, Python ready, data trustworthy (View only allowed: it changes nothing). */
  get canExport(): boolean {
    return !this.busy && !this.stale && runtime.status === 'ready';
  }

  /**
   * All contrasts of a result as .xlsx (`result.xlsx`), run as a job: the job card with elapsed time and Cancel, Run
   * blocked meanwhile. Not a step: nothing in History; the log's Events record it. Saves the file when done.
   */
  async exportExcel(info: ResultInfo) {
    if (!this.canExport) return;
    const id = ++this.exportSeq;
    const n = testedGroups(info).length;
    const what = `${n} ${n === 1 ? 'contrast' : 'contrasts'}`;
    const before = (dataset.summary?.history ?? []).map((h) => JSON.parse(JSON.stringify(h)) as HistoryEntry);
    // Stop restarts Python: the restore brings the data back as it is now
    const ctx: RunCtx = { name: '', label: EXPORT_LABEL, before, snapId: this.snapId, started: true, export: true };
    this.ctx = ctx;
    const started = Date.now();
    this.job = { ...idleJob(), phase: 'running', startedAt: started, export: { id, key: info.key, name: info.name, contrasts: n } };
    log.event(`${EXPORT_LABEL} · ${info.name} · started · ${what}`);
    const mine = () => this.ctx === ctx && this.job.export?.id === id && this.job.phase !== 'restoring';
    const onEvent = (e: BackendEvent) => {
      if (mine() && e.type === 'log' && e.text.trim()) this.job.lastLine = lastLine(e.text);
    };
    try {
      const res = await runtime.backend.call('result.xlsx', { key: info.key }, { onEvent });
      if (!mine()) return; // stopped, or the dataset was closed
      this.endJob();
      const secs = (Date.now() - started) / 1000;
      saveBytes(`${baseName(dataset.summary?.name)}.${res.filename || `${info.key}.xlsx`}`, res.bytes, XLSX_MIME);
      log.event(`${EXPORT_LABEL} · ${info.name} · done · ${fmtSec(secs)} · ${fmtSize(res.bytes.byteLength)}`);
      toasts.push('success', `${info.name} saved as Excel`);
    } catch (e) {
      const err = toErrorInfo(e);
      if (err.type === 'Stopped' || !mine()) return; // stop() takes over
      this.endJob();
      if (err.type === 'Cancelled' || err.type === 'KeyboardInterrupt') {
        log.event(`${EXPORT_LABEL} · cancelled`);
        toasts.push('info', 'Excel export cancelled · nothing saved');
      } else {
        const why = firstLine(err.message) || err.type;
        log.event(`${EXPORT_LABEL} · failed · ${err.type}: ${why}`);
        toasts.push('error', `Can't export Excel · ${why}`, { label: 'Open log', run: () => ui.openLog('errors') });
      }
    }
  }

  /** QC and Preprocess are not transactional: after a Cancel or failure the app restores the data. */
  restoresAfter(name: string): boolean {
    const s = this.schema(name);
    return !!s && stepKeys(s).some((k) => NOT_TRANSACTIONAL.has(k));
  }

  /** packages.install, then steps.list again (the step is available now) and its real panel. */
  private async install(name: string, feature: string, what: string) {
    Object.assign(this.job, { phase: 'installing', install: what, progress: 0, lastLine: `Installing ${what}` });
    try {
      await runtime.backend.call(
        'packages.install',
        { feature },
        {
          onEvent: (e) => {
            if (e.type === 'progress' && e.total) this.job.progress = (e.done ?? 0) / e.total;
          },
        },
      );
    } catch (e) {
      const info = toErrorInfo(e);
      if (info.type === 'Stopped') throw e;
      throw new InstallError(what, info);
    }
    this.list = await runtime.backend.call('steps.list', {});
    await this.refreshPanel(name);
  }

  private canRunAfterInstall(name: string): boolean {
    const r = this.reasons(name);
    const s = this.schema(name);
    return !!s?.available && !r.unavailable && !r.blocked && this.estimate(name)?.level !== 'over';
  }

  /** Restore point before a long step, when browser storage is usable. Skipped silently otherwise (replay is the fallback). */
  private async saveRestorePoint(ctx: RunCtx): Promise<string | null> {
    try {
      const st = await runtime.backend.call('snapshot.status', {});
      if (!st.available) return null;
      if (st.quota_bytes != null && st.usage_bytes != null && st.quota_bytes - st.usage_bytes < this.snapBytes) return null;
    } catch (e) {
      if (isInterrupt(toErrorInfo(e).type)) throw e;
      return null;
    }
    const s = this.schema(ctx.name);
    const id = `before-${ctx.before.length}-${key(s?.description || ctx.name)}`;
    this.job.phase = 'saving';
    try {
      const info = await runtime.backend.call('snapshot.save', { id });
      this.snapId = id;
      this.snapAt = ctx.before.length;
      this.snapBytes = info.bytes;
      log.event(`Restore point saved · before ${ctx.label} · ${fmtSize(info.bytes)}`);
      return id;
    } catch (e) {
      if (isInterrupt(toErrorInfo(e).type)) throw e;
      return null;
    }
  }

  /**
   * Bring the data back to before `ctx`'s step: from its restore point, else reopen the source and replay
   * the history before it, one entry at a time. After Stop, Python restarts first.
   */
  private async restore(
    ctx: RunCtx,
    o: { stop: boolean; outcome: 'cancelled' | 'failed' | 'stopped' | 'reopened'; errText?: string; record?: RunRecord },
  ) {
    if (this.cancelTimer) clearTimeout(this.cancelTimer);
    this.cancelTimer = null;
    this.ctx = ctx;
    const useSnap = this.useSnap(ctx);
    this.job = {
      ...this.job,
      phase: 'restoring',
      step: ctx.name,
      progress: null,
      restore: { stop: o.stop, kind: useSnap ? 'snapshot' : 'replay', stage: o.stop ? 'boot' : useSnap ? 'snapshot' : 'reopen', to: ctx.label, replay: '' },
    };
    const r = this.job.restore!;
    log.event(`Restore · before ${ctx.label} · ${useSnap ? 'from restore point' : 'reopen and replay'}${o.stop ? ' · after Stop' : ''}`);
    try {
      if (o.stop) await runtime.restart();
      let summary: DatasetSummary | null = null;
      let from = this.replayFrom(ctx, false);
      if (useSnap) {
        r.stage = 'snapshot';
        try {
          summary = await runtime.backend.call('snapshot.restore', { id: ctx.snapId! });
          from = this.replayFrom(ctx, true);
        } catch (e) {
          if (toErrorInfo(e).type === 'Stopped') throw e;
          r.kind = 'replay'; // restore point gone or unreadable: reopen and replay instead
        }
      }
      if (!summary) {
        r.stage = 'reopen';
        let staged;
        try {
          staged = await dataset.restage();
        } catch (e) {
          if (toErrorInfo(e).type === 'Stopped') throw e;
          this.sourceLost(ctx, o.stop);
          return;
        }
        summary = await dataset.reopen(staged);
      }
      // replay forward to just before the step (from the restore point, or from the source)
      const entries = ctx.before.slice(from).filter(replayable);
      let lostFrom = -1;
      if (entries.length) {
        r.stage = 'replay';
        for (let i = 0; i < entries.length; i++) {
          r.replay = `${i + 1}/${entries.length} · ${this.historyLabel(entries[i].step)}`;
          try {
            summary = await runtime.backend.call('session.replay', { entries: [entries[i]] });
          } catch (e) {
            if (toErrorInfo(e).type === 'Stopped') throw e;
            lostFrom = i;
            break;
          }
        }
      }
      dataset.summary = summary;
      this.stale = false;
      await this.load();
      const to = lostFrom >= 0 ? this.historyLabel(entries[lostFrom].step) : ctx.label;
      if (o.record) this.runs[ctx.name] = { ...o.record, restored: to };
      this.endJob();

      const lost = lostFrom >= 0 ? entries.length - lostFrom : 0;
      const tail = lost ? ` · ${lost} later ${lost === 1 ? 'step' : 'steps'} lost` : '';
      if (o.outcome === 'cancelled') toasts.push(lost ? 'warning' : 'info', `${ctx.label} cancelled · restored to before ${to}${tail}`);
      else if (o.outcome === 'failed') toasts.push('error', `${ctx.label} failed · restored to before ${to}${tail} · ${o.errText}`);
      else if (ctx.export && o.outcome === 'stopped') toasts.push('warning', `${EXPORT_LABEL} stopped · nothing saved${tail}`);
      else toasts.push('warning', `Restored to before ${to}${tail}`);
    } catch (e) {
      const info = toErrorInfo(e);
      this.stale = true;
      this.endJob();
      toasts.push('error', `Restore failed · ${info.type}: ${firstLine(info.message)}`, {
        label: 'Reopen dataset',
        run: () => this.reopenAfterLoss(ctx),
      });
    }
  }

  /** The source can't be read again: the data is not trustworthy until the user reopens it. */
  private sourceLost(ctx: RunCtx, restarted: boolean) {
    this.stale = true;
    this.endJob();
    // without a restart, only QC/Preprocess restore: they may have half-modified the data
    const reopen = { label: 'Reopen dataset', run: () => this.reopenAfterLoss(ctx) };
    if (restarted) toasts.push('warning', 'Python restarted · source unavailable', reopen);
    else toasts.push('error', `Can't restore ${ctx.label} · source unavailable · data may be incomplete`, reopen);
  }

  /** Toast "Reopen dataset": reopen the source and replay (Python already restarted, no restore point). */
  private reopenAfterLoss(ctx: RunCtx) {
    if (this.busy) return;
    this.restore({ ...ctx, snapId: null }, { stop: false, outcome: 'reopened' });
  }

  private endJob() {
    if (this.cancelTimer) clearTimeout(this.cancelTimer);
    this.cancelTimer = null;
    this.ctx = null;
    this.job = idleJob();
  }

  /** Cancel: KeyboardInterrupt at the next Python instruction. If nothing happens, offer Stop. */
  cancel() {
    if (this.job.phase !== 'running' && this.job.phase !== 'saving') return;
    this.job.phase = 'cancelling';
    log.event(`${this.ctx?.label || this.job.step} · cancel requested`);
    runtime.backend.cancel();
    this.cancelTimer = setTimeout(() => {
      if (this.job.phase === 'cancelling') this.job.phase = 'native';
    }, CANCEL_GRACE_MS);
  }

  /** Keep waiting: back to the running card. */
  wait() {
    if (this.job.phase === 'native') this.job.phase = 'running';
  }

  /** Stop: restart Python, then restore to before the running step. */
  async stop() {
    const ctx = this.ctx;
    if (!ctx || !this.busy || this.job.phase === 'restoring' || this.job.phase === 'installing') return;
    log.event(`${ctx.label} · stop requested · restarting Python`);
    if (!ctx.export) {
      this.attempts.push({
        at: ctx.before.length,
        step: this.schema(ctx.name)?.description || ctx.name,
        params: this.params(ctx.name) ?? {},
        status: 'stopped',
        secs: (Date.now() - this.job.startedAt) / 1000,
        error: null,
        time: new Date().toISOString(),
      });
    }
    await this.restore(ctx, { stop: true, outcome: 'stopped' });
  }

  reset() {
    for (const t of Object.values(this.timers)) clearTimeout(t);
    if (this.cancelTimer) clearTimeout(this.cancelTimer);
    this.cancelTimer = null;
    this.list = [];
    this.panels = {};
    this.values = {};
    this.runs = {};
    this.sel = '';
    this.offId = '';
    this.ctx = null;
    this.snapId = null;
    this.snapAt = 0;
    this.snapBytes = 0;
    this.durations.clear();
    this.runInfo = {};
    this.attempts = [];
    this.changed = false;
    this.stale = false;
    this.job = idleJob();
  }
}

const isRef = (v: unknown) => typeof v === 'object' && v !== null && 'source' in v;

/** A panel from the schema defaults, for steps without panel_state (unavailable, or not installed yet). */
function defaultPanel(schema: StepSchema, values: Record<string, unknown> | undefined): PanelState {
  const params: PanelState['params'] = {};
  for (const p of schema.params as ParamSchema[]) {
    const options = Array.isArray(p.options)
      ? (p.options as unknown[]).map((o): [string, unknown] => (Array.isArray(o) ? [String(o[0]), o[1]] : [String(o), o]))
      : undefined;
    params[p.name] = {
      value: values && p.name in values ? values[p.name] : isRef(p.default) ? null : p.default,
      visible: p.visible !== false,
      enabled: p.enabled !== false,
      ...(options && { options }),
      ...(typeof p.min === 'number' && { min: p.min }),
      ...(typeof p.max === 'number' && { max: p.max }),
    };
  }
  return { params, unavailable: null, reason: null, warning: null, error: null, tool: null, running: false, actions: {} };
}

/** Steps in the dataset history count as run (no time known); the latest successful or failed entry per step wins. */
function historyRuns(list: StepSchema[]): Record<string, RunRecord> {
  const out: Record<string, RunRecord> = {};
  for (const h of dataset.summary?.history ?? []) {
    const s = list.find((x) => x.name === h.step || x.description === h.step);
    const status = h.status as string | undefined;
    if (!s || status === 'cancelled') continue;
    out[s.name] = status === 'failed' ? { st: 'failed', error: { type: 'Error', message: h.error ?? 'Failed' } } : { st: 'ok' };
  }
  return out;
}

/** "9.7 s" under 10 s, whole seconds above (mock: "Ran 9.7 s", "UMAP done · 12 s"). */
export function fmtSec(s: number): string {
  return s < 10 ? `${s.toFixed(1)} s` : `${Math.round(s)} s`;
}

/** Download size, "12 MB" (rounded). */
export function mb(bytes: number): string {
  return `${Math.max(1, Math.round(bytes / 2 ** 20))} MB`;
}

export const steps = new Steps();
