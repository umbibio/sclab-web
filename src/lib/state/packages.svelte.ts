// Packages (Settings · Packages): what the bundle holds (`packages.list`: versions, core packages, the on-demand
// features with their install state and the steps that need them) and the one way to install a feature. The step flow
// ("Install and run") installs through `packages.install` here too, so both show the same status.
//
// The list is read again after boot (and after a Stop: Python restarts, installs are lost), after every install and
// after a dataset opens (`used_by` follows the open session). Per feature: installed · not-installed · installing
// (progress 0..1 from the download events) · failed (message; `retry`).
//
// With a Jupyter kernel an install changes the user's environment: it is confirmed first (`confirm`: InstallDialog shows
// packages.plan's exact command and where it installs, or why it can't: a system Python, a read-only environment with
// or without "Install for my user", no manager), then runs the environment's own manager in the kernel. Its output (log
// events) and outcome are the feature's `KernelRun` (KernelInstallCard: command name and elapsed time, the last line,
// the whole output, Stop; installed with its version; failed with the last error line; or installed while an old
// version was imported already: it takes effect after a kernel restart, status 'restart').
import { untrack } from 'svelte';
import type { InstallPlan, InstallRefusal, InstallResult, PackageFeature, PackageList } from '../backend';
import { LOCK_FILE } from '../backend/pyodide/runtimeCache';
import { bundleFeatures } from '../packagesView';
import { log } from './log.svelte';
import { runtime, toErrorInfo, type ErrorInfo } from './runtime.svelte';

export type PackageStatus = 'installed' | 'not-installed' | 'installing' | 'failed' | 'restart';

export interface FeatureState extends PackageFeature {
  status: PackageStatus;
  /** 0..1 while installing */
  progress: number;
  /** why it failed (first line), else '' */
  message: string;
}

/** A kernel install (KernelInstallCard): what runs, its output, how it ended. */
export interface KernelRun {
  state: 'installing' | 'done' | 'failed' | 'restart';
  startedAt: number;
  endedAt: number;
  /** "uv pip install" (the card's detail line) */
  tool: string;
  /** the exact command (copyable) */
  command: string;
  /** the manager's output, line by line (the last OUTPUT_MAX) */
  lines: string[];
  /** failed: the manager's last error line */
  message: string;
  /** done: the feature's own package's version now */
  version: string | null;
  /** distributions the kernel had imported already: a restart makes them take effect */
  restart: string[];
}

/** The kernel install confirm (InstallDialog): the plan once read; `user`: the install for this user is shown. */
export interface InstallAsk {
  id: number;
  feature: string;
  plan: InstallPlan | null;
  error: string;
  user: boolean;
}

/** What the confirm answered: Install, into the environment or (`user`) for this user. */
export interface InstallChoice {
  user: boolean;
  plan: InstallPlan;
}

/** An install that is running or failed; a feature without one reads its status from the list. */
interface Attempt {
  state: 'installing' | 'failed';
  progress: number;
  message: string;
}

// PROPOSAL, pending a user decision: "install at startup" per feature, remembered in localStorage and applied once
// Python is ready (each runs as an install, in the list's order). Off and not exposed in the UI until decided.
const STARTUP_ENABLED = false;
const STARTUP_KEY = 'sclab-web:packages-at-startup';
/** output lines kept per kernel install */
const OUTPUT_MAX = 2000;

/** Why a kernel install can't run from the app (InstallDialog; the command stays there to copy). */
export function refusalText(r: InstallRefusal, reason?: string | null): string {
  switch (r) {
    case 'external':
      return 'This Python is managed by the system · use a virtual environment or ask the administrator';
    case 'readonly-user':
      return 'The environment is read-only · install into your home folder instead';
    case 'readonly':
      return 'The environment is read-only · ask the administrator to add it to the image';
    case 'disabled':
      return 'Plugin installs turned off on this server';
    default:
      return `Can't install from the app${reason ? ` · ${reason}` : ''}`;
  }
}

/** "Into .venv (uv)", "Into /opt/conda/envs/sc (conda, with pip)", "Into ~/.local (pip --user)" */
export const targetLine = (t: InstallPlan['target']) => `Into ${t.path} (${t.how})`;

/** pixi: "Adds scrublet to pixi.toml in ~/projects/atlas"; '' for the other managers */
export function manifestLine(plan: InstallPlan): string {
  if (plan.route !== 'pixi' || !plan.manifest) return '';
  return `Adds ${plan.packages.join(', ')} to ${plan.manifest.split('/').pop()} in ${plan.project}`;
}

const interrupted = (type: string) => type === 'Cancelled' || type === 'KeyboardInterrupt' || type === 'Stopped';
const firstLine = (s: string) => s.split('\n')[0];

function readStartup(): string[] {
  if (!STARTUP_ENABLED) return [];
  try {
    const v = JSON.parse(localStorage.getItem(STARTUP_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((f): f is string => typeof f === 'string') : [];
  } catch {
    return [];
  }
}

class Packages {
  /** null until the first `packages.list` of this Python (also after a Stop) */
  info = $state<PackageList | null>(null);
  private attempts = $state<Record<string, Attempt>>({});
  /** features to install at startup (STARTUP_ENABLED only) */
  startup = $state<string[]>(readStartup());
  private running = new Map<string, Promise<InstallResult>>();
  /** features installing, in the order the backend gets them (the first is the one downloading) */
  private order = $state<string[]>([]);
  private seq = 0;
  /** kernel installs by feature (KernelInstallCard), until Python restarts */
  runs = $state<Record<string, KernelRun>>({});
  /** the kernel install confirm open now, else null */
  ask = $state<InstallAsk | null>(null);
  private askResolve: ((c: InstallChoice | null) => void) | null = null;
  private askSeq = 0;

  /** The features with their status; [] until the list is read. */
  get features(): FeatureState[] {
    return (this.info?.features ?? []).map((f) => {
      const a = this.attempts[f.feature];
      const restart = this.runs[f.feature]?.state === 'restart';
      const status: PackageStatus = a?.state ?? (restart ? 'restart' : f.installed ? 'installed' : 'not-installed');
      return { ...f, status, progress: a?.progress ?? (f.installed ? 1 : 0), message: a?.state === 'failed' ? a.message : '' };
    });
  }

  feature(feature: string): FeatureState | undefined {
    return this.features.find((f) => f.feature === feature);
  }

  /** The browser's list (Packages' Browser while a kernel is in use): the last `packages.list` of Python in this browser,
   *  else the bundle's features (loadBundle); nothing is installed there once another backend took over. */
  browserFeatures = $state<PackageFeature[] | null>(null);
  /** Packages' Browser | Server picked by hand (null: the backend in use); back to null when another backend takes over */
  view = $state<'browser' | 'server' | null>(null);
  private bundleLoad: Promise<void> | null = null;

  /** The browser bundle's optional features from its manifest and lock (Python in this browser never ran here). */
  loadBundle(): Promise<void> {
    if (this.browserFeatures || this.bundleLoad) return this.bundleLoad ?? Promise.resolve();
    const base = new URL(`${import.meta.env.BASE_URL}pyodide/`, document.baseURI).href;
    this.bundleLoad = (async () => {
      try {
        const [m, l] = await Promise.all([fetch(`${base}manifest.json`).then((r) => r.json()), fetch(`${base}${LOCK_FILE}`).then((r) => r.json())]);
        if (!this.browserFeatures) this.browserFeatures = bundleFeatures(m.optional ?? {}, l.packages ?? {});
      } catch (e) {
        log.event(`Packages · browser list failed · ${firstLine(String((e as Error)?.message ?? e))}`);
      } finally {
        this.bundleLoad = null;
      }
    })();
    return this.bundleLoad;
  }

  /** Read `packages.list`. A failure keeps the last list (Settings is informational). */
  async refresh(): Promise<void> {
    const seq = ++this.seq;
    try {
      const info = await runtime.backend.call('packages.list', {});
      if (seq === this.seq) this.info = info;
      if (runtime.backend.kind !== 'kernel') this.browserFeatures = info.features;
    } catch (e) {
      log.event(`Packages · list failed · ${firstLine(toErrorInfo(e).message)}`);
    }
  }

  /**
   * Download and load a feature's packages (`packages.install`), then read the list again. Resolves when installed;
   * rejects with the backend's error (type 'Stopped' when Python restarted: nothing is installed then). `onProgress`:
   * 0..1 as bytes come in. A second call for a feature already installing shares that install. Kernel: `choice` is the
   * confirm's answer (its plan's command and tool for the card; `user`: install for this user).
   */
  install(feature: string, onProgress?: (p: number) => void, choice?: InstallChoice): Promise<InstallResult> {
    const running = this.running.get(feature);
    if (running) return running;
    this.order.push(feature);
    const p = this.run(feature, onProgress, choice).finally(() => {
      this.running.delete(feature);
      this.order = this.order.filter((f) => f !== feature);
    });
    this.running.set(feature, p);
    return p;
  }

  /**
   * Cancel the install that is running: its downloads stop, nothing is installed and the status goes back to "not
   * installed" (the install rejects with type 'Cancelled'). Only the one the backend is on can be cancelled; one waiting
   * behind it can't (`canCancel`). Kernel: the manager's process tree ends (the environment may be partly installed).
   */
  cancel(feature: string) {
    if (this.canCancel(feature)) runtime.backend.cancelInstall();
  }

  /** An install is downloading or waiting (Settings → Storage keeps the runtime cache until it ends). */
  get installing(): boolean {
    return this.order.length > 0;
  }

  canCancel(feature: string): boolean {
    return this.attempts[feature]?.state === 'installing' && this.order[0] === feature;
  }

  /** Install again after a failure; the status carries the error. */
  retry(feature: string): Promise<void> {
    return this.install(feature).then(
      () => {},
      () => {},
    );
  }

  private async run(feature: string, onProgress?: (p: number) => void, choice?: InstallChoice): Promise<InstallResult> {
    this.attempts[feature] = { state: 'installing', progress: 0, message: '' };
    const kernel = runtime.backend.kind === 'kernel';
    if (kernel) {
      const how = choice?.user ? choice.plan.user : choice?.plan;
      this.runs[feature] = { state: 'installing', startedAt: Date.now(), endedAt: 0, tool: how?.tool ?? 'pip install', command: how?.command ?? '', lines: [], message: '', version: null, restart: [] };
    }
    let res: InstallResult;
    try {
      res = await runtime.backend.call('packages.install', choice?.user ? { feature, user: true } : { feature }, {
        onEvent: (e) => {
          // a kernel install: the manager's output, a log event per line
          if (e.type === 'log') return this.output(feature, e.text);
          if (e.type !== 'progress' || !e.total) return;
          const p = (e.done ?? 0) / e.total;
          if (this.attempts[feature]?.state === 'installing') this.attempts[feature].progress = p;
          onProgress?.(p);
        },
      });
    } catch (e) {
      const info = toErrorInfo(e);
      const r = this.runs[feature];
      if (interrupted(info.type)) {
        delete this.attempts[feature];
        if (r) delete this.runs[feature];
      } else {
        const message = firstLine(info.message) || info.type;
        this.attempts[feature] = { state: 'failed', progress: 0, message };
        if (r) Object.assign(r, { state: 'failed', message, endedAt: Date.now() });
      }
      // kernel: a stopped or failed install may have changed some packages; read the list again (not after a Stop:
      // the next boot reads it)
      if (kernel && info.type !== 'Stopped') void this.refresh();
      throw e;
    }
    // installed now: show it at once, the list read below has the packages' versions
    if (this.info) this.info = { ...this.info, features: this.info.features.map((f) => (f.feature === feature ? { ...f, installed: true } : f)) };
    delete this.attempts[feature];
    const r = this.runs[feature];
    if (r) Object.assign(r, { state: res.restart?.length ? 'restart' : 'done', version: res.version ?? null, restart: res.restart ?? [], endedAt: Date.now() });
    void this.refresh();
    return res;
  }

  /** A kernel install's output (a log event's text): its lines, kept for the card. */
  private output(feature: string, text: string) {
    const r = this.runs[feature];
    if (!r) return;
    const lines = text
      .split(/\r?\n/)
      .map((l) => l.trimEnd())
      .filter(Boolean);
    if (!lines.length) return;
    r.lines.push(...lines);
    if (r.lines.length > OUTPUT_MAX) r.lines.splice(0, r.lines.length - OUTPUT_MAX);
  }

  /** Forget a finished kernel install's card (installed or failed; not one that still needs a restart). */
  dismiss(feature: string) {
    const r = this.runs[feature];
    if (r && (r.state === 'done' || r.state === 'failed')) delete this.runs[feature];
  }

  /**
   * Kernel: ask before installing (InstallDialog); the plan (packages.plan) is read while it is open. Resolves the
   * choice (Install, or Install for my user then Install), or null (Cancel, a refusal closed, another ask replaced it).
   */
  confirm(feature: string): Promise<InstallChoice | null> {
    this.answer(null);
    const id = ++this.askSeq;
    this.ask = { id, feature, plan: null, error: '', user: false };
    const p = new Promise<InstallChoice | null>((resolve) => (this.askResolve = resolve));
    runtime.backend.call('packages.plan', { feature }).then(
      (plan) => {
        if (this.ask?.id === id) this.ask.plan = plan;
      },
      (e) => {
        const info = toErrorInfo(e);
        if (this.ask?.id === id) this.ask.error = firstLine(info.message) || info.type;
      },
    );
    return p;
  }

  /** The confirm's buttons: Install (`user`: the install for this user), Cancel (null). */
  answer(choice: { user: boolean } | null) {
    const a = this.ask;
    const resolve = this.askResolve;
    this.ask = null;
    this.askResolve = null;
    if (!resolve) return;
    // only what the plan allows: its own install when it can run, the user's when it offers one
    const allowed = !!choice && !!a?.plan && (choice.user ? !!a.plan.user && a.user : a.plan.ok);
    resolve(allowed ? { user: choice!.user, plan: $state.snapshot(a!.plan) as InstallPlan } : null);
  }

  /** "Install for my user" (the environment is read-only): the confirm shows the install for this user. */
  forUser() {
    if (this.ask?.plan?.user) this.ask.user = true;
  }

  /** Install at startup is a proposal: see STARTUP_ENABLED. */
  setStartup(feature: string, on: boolean) {
    if (!STARTUP_ENABLED) return;
    this.startup = on ? [...new Set([...this.startup, feature])] : this.startup.filter((f) => f !== feature);
    try {
      localStorage.setItem(STARTUP_KEY, JSON.stringify(this.startup));
    } catch {
      // storage blocked: the choice lasts for this page only
    }
  }

  private async applyStartup() {
    if (!STARTUP_ENABLED) return;
    for (const f of this.features) {
      if (!this.startup.includes(f.feature) || f.status !== 'not-installed') continue;
      try {
        await this.install(f.feature);
      } catch (e) {
        const info: ErrorInfo = toErrorInfo(e);
        if (interrupted(info.type)) return; // Python restarted: the next boot applies it again
        log.event(`Install ${f.feature} at startup · failed · ${firstLine(info.message)}`);
      }
    }
  }

  private gen = 0;

  /** Python restarted (a Stop, Retry, a kernel restart), or another backend took over (`gen`): what was installed is
   *  gone (Pyodide) or read again (a kernel), and so are the kernel installs' cards and an open confirm. */
  sync(status: typeof runtime.status, gen = this.gen) {
    if (gen !== this.gen) {
      this.gen = gen;
      this.seq++;
      this.view = null;
      this.info = null;
      this.attempts = {};
      this.runs = {};
      this.answer(null);
    }
    if (status === 'booting') {
      this.seq++;
      this.info = null;
      this.attempts = {};
      this.runs = {};
    } else if (status === 'ready') {
      void this.refresh().then(() => this.applyStartup());
    }
  }
}

export const packages = new Packages();

// Python booting (first boot, Stop, Retry) or ready
$effect.root(() => {
  $effect(() => {
    const status = runtime.status;
    const gen = runtime.gen;
    untrack(() => packages.sync(status, gen));
  });
});
