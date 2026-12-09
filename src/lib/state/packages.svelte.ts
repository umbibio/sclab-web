// Packages (Settings · Packages): what the bundle holds (`packages.list`: versions, core packages, the on-demand
// features with their install state and the steps that need them) and the one way to install a feature. The step flow
// ("Install and run") installs through `packages.install` here too, so both show the same status.
//
// The list is read again after boot (and after a Stop: Python restarts, installs are lost), after every install and
// after a dataset opens (`used_by` follows the open session). Per feature: installed · not-installed · installing
// (progress 0..1 from the download events) · failed (message; `retry`).
import { untrack } from 'svelte';
import type { PackageFeature, PackageList } from '../backend';
import { log } from './log.svelte';
import { runtime, toErrorInfo, type ErrorInfo } from './runtime.svelte';

export type PackageStatus = 'installed' | 'not-installed' | 'installing' | 'failed';

export interface FeatureState extends PackageFeature {
  status: PackageStatus;
  /** 0..1 while installing */
  progress: number;
  /** why it failed (first line), else '' */
  message: string;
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
  private running = new Map<string, Promise<void>>();
  /** features installing, in the order the backend gets them (the first is the one downloading) */
  private order = $state<string[]>([]);
  private seq = 0;

  /** The features with their status; [] until the list is read. */
  get features(): FeatureState[] {
    return (this.info?.features ?? []).map((f) => {
      const a = this.attempts[f.feature];
      const status: PackageStatus = a?.state ?? (f.installed ? 'installed' : 'not-installed');
      return { ...f, status, progress: a?.progress ?? (f.installed ? 1 : 0), message: a?.state === 'failed' ? a.message : '' };
    });
  }

  feature(feature: string): FeatureState | undefined {
    return this.features.find((f) => f.feature === feature);
  }

  /** Read `packages.list`. A failure keeps the last list (Settings is informational). */
  async refresh(): Promise<void> {
    const seq = ++this.seq;
    try {
      const info = await runtime.backend.call('packages.list', {});
      if (seq === this.seq) this.info = info;
    } catch (e) {
      log.event(`Packages · list failed · ${firstLine(toErrorInfo(e).message)}`);
    }
  }

  /**
   * Download and load a feature's packages (`packages.install`), then read the list again. Resolves when installed;
   * rejects with the backend's error (type 'Stopped' when Python restarted: nothing is installed then). `onProgress`:
   * 0..1 as bytes come in. A second call for a feature already installing shares that install.
   */
  install(feature: string, onProgress?: (p: number) => void): Promise<void> {
    const running = this.running.get(feature);
    if (running) return running;
    this.order.push(feature);
    const p = this.run(feature, onProgress).finally(() => {
      this.running.delete(feature);
      this.order = this.order.filter((f) => f !== feature);
    });
    this.running.set(feature, p);
    return p;
  }

  /**
   * Cancel the install that is running: its downloads stop, nothing is installed and the status goes back to "not
   * installed" (the install rejects with type 'Cancelled'). Only the one the backend is on can be cancelled; one waiting
   * behind it can't (`canCancel`).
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
    return this.install(feature).catch(() => {});
  }

  private async run(feature: string, onProgress?: (p: number) => void): Promise<void> {
    this.attempts[feature] = { state: 'installing', progress: 0, message: '' };
    try {
      await runtime.backend.call(
        'packages.install',
        { feature },
        {
          onEvent: (e) => {
            if (e.type !== 'progress' || !e.total) return;
            const p = (e.done ?? 0) / e.total;
            if (this.attempts[feature]?.state === 'installing') this.attempts[feature].progress = p;
            onProgress?.(p);
          },
        },
      );
    } catch (e) {
      const info = toErrorInfo(e);
      if (interrupted(info.type)) delete this.attempts[feature];
      else this.attempts[feature] = { state: 'failed', progress: 0, message: firstLine(info.message) || info.type };
      throw e;
    }
    // installed now: show it at once, the list read below has the packages' versions
    if (this.info) this.info = { ...this.info, features: this.info.features.map((f) => (f.feature === feature ? { ...f, installed: true } : f)) };
    delete this.attempts[feature];
    void this.refresh();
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

  /** Python restarted (a Stop, Retry), or another backend took over (`gen`): what was installed is gone until it is
   *  ready and read again. */
  sync(status: typeof runtime.status, gen = this.gen) {
    if (gen !== this.gen) {
      this.gen = gen;
      this.seq++;
      this.info = null;
      this.attempts = {};
    }
    if (status === 'booting') {
      this.seq++;
      this.info = null;
      this.attempts = {};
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
