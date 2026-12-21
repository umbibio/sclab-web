// The app's version and the deployed one (HANDOFF "Version label and update notice"). The rail's footer shows
// "v<version>" (" · pinned" on a pinned address) and opens Settings › About; About copies the versions and, on a pinned
// address, links the live one.
//
// Addresses (lib/version.ts addressKind): a deployed build gets the live address (a URL, or a path such as "/index.html" on the page's own origin)
// (VITE_SCLAB_LIVE_URL, from scripts/deploy-pages.mjs). This page is the live address when its own base URL is that one,
// else pinned (a version's or a deploy's own copy). Without it (dev server, the kernel build, other hosts) the label only.
//
// The live address looks at the deployed version file (<live>/version.json, written by the deploy) on load, every 30 min
// and on return after more than 10 min hidden; a newer version shows "New version · Reload" in the top bar until × (kept
// in browser storage: dismissed until a still newer one). It never reloads by itself. Reload asks first when a dataset in
// the browser has unsaved changes (datasets' "Modified": changed since opened or last exported); with a kernel it reloads
// at once (the tab attaches to its kernel again). A pinned address looks once, for About's "· latest is <v>".
// Failures are silent.
import { addressKind, baseOf, resolveLive, isNewer, parseSemver, scheduleChecks, type AddressKind, type ScheduleDeps } from '../version';
import type { EnvInfo } from '../backend';
import { KERNELS_TEXT } from './kernelsText';
import { datasets } from './datasets.svelte';
import { runtime } from './runtime.svelte';
import { toasts } from './toasts.svelte';
import { ui } from './ui.svelte';

export const VERSION_TEXT = {
  label: (v: string, pinned: boolean) => `v${v}${pinned ? ' · pinned' : ''}`,
  labelTip: 'About this version',
  notice: 'New version · Reload',
  noticeTip: (v: string) => `${v} is out`,
  dismiss: 'Dismiss',
  copy: 'Copy versions',
  copied: 'Versions copied',
  copyBlocked: "Can't copy · clipboard blocked",
  pinned: 'Pinned version',
  openLatest: 'Open latest',
  latestIs: (v: string) => `latest is ${v}`,
  reloadTitle: 'Reload now?',
  /** "pbmc-12k has unsaved changes · they're lost" / "2 datasets have unsaved changes · they're lost" */
  reloadLine: KERNELS_TEXT.shutUnsaved,
  cancel: 'Cancel',
  export: 'Export…',
  reload: 'Reload',
};

/** browser storage: the newest version whose notice was dismissed */
export const DISMISS_KEY = 'sclab.versionDismissed';
/** the deploy's version file, at the deploy's root */
export const VERSION_FILE = 'version.json';

/** About's "Copy versions": one per line, sclab-web, sclab, the backend (with the kernel's Python), then the other
 *  versions About shows (Pyodide, the browser's Python). */
export function versionLines(app: string, env: EnvInfo | null, kernel: boolean): string[] {
  const py = env?.python ?? '';
  const lines = [`sclab-web ${app}`, `sclab ${env?.sclab ?? 'unknown'}`];
  lines.push(kernel ? `Backend: kernel${py ? ` · Python ${py.split('.').slice(0, 2).join('.')}` : ''}` : 'Backend: browser');
  if (env?.pyodide) lines.push(`Pyodide ${env.pyodide}`);
  if (!kernel && py) lines.push(`Python ${py}`);
  return lines;
}

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function ownBase(): string {
  try {
    return new URL(import.meta.env.BASE_URL || './', document.baseURI).href;
  } catch {
    return '';
  }
}

export interface ReloadAsk {
  names: string[];
  /** one unsaved dataset: Export… opens its export */
  exportId: string | null;
}

class AppVersion {
  /** this build's version */
  current = $state(__APP_VERSION__);
  /** the live address as configured ('' when none): About's "Open latest" */
  live = $state('');
  /** its base URL, where the version file is */
  liveBase = $state('');
  kind = $state<AddressKind>('plain');
  /** the deployed version, once looked at */
  latest = $state<string | null>(null);
  dismissed = $state<string | null>(null);
  /** the Reload confirm */
  ask = $state<ReloadAsk | null>(null);
  /** what Reload does (tests replace it) */
  reloadPage: () => void = () => location.reload();
  /** how the version file is read (tests replace it) */
  fetchFile: (url: string) => Promise<unknown> = async (url) => {
    const r = await fetch(url, { cache: 'no-cache' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  };
  private stopChecks: (() => void) | null = null;

  constructor() {
    this.configure({});
  }

  /** Where this page is: `live` (the configured live address), `base` (this page's base URL), `current` (the build's
   *  version). Defaults: the build's. */
  configure(o: { live?: string; base?: string; current?: string }) {
    this.live = resolveLive(o.live ?? (import.meta.env.VITE_SCLAB_LIVE_URL as string | undefined), typeof location === 'undefined' ? '' : location.origin);
    this.liveBase = baseOf(this.live);
    if (!this.liveBase) this.live = '';
    this.kind = addressKind(this.live, o.base ?? ownBase());
    this.current = o.current ?? __APP_VERSION__;
    this.latest = null;
    this.ask = null;
    try {
      this.dismissed = storage()?.getItem(DISMISS_KEY) ?? null;
    } catch {
      this.dismissed = null;
    }
  }

  get pinned(): boolean {
    return this.kind === 'pinned';
  }

  get label(): string {
    return VERSION_TEXT.label(this.current, this.pinned);
  }

  /** the deployed version when it is newer than this one */
  get newer(): string | null {
    return isNewer(this.latest, this.current) ? this.latest : null;
  }

  /** the top bar's notice (live address only): the newer version, unless dismissed (until a still newer one) */
  get notice(): string | null {
    const v = this.newer;
    if (this.kind !== 'live' || !v) return null;
    return this.dismissed && !isNewer(v, this.dismissed) ? null : v;
  }

  /** Start the checks for this address (none without a live address). `deps`: the timers, clock and document. */
  start(deps: Partial<Omit<ScheduleDeps, 'check'>> = {}) {
    this.stop();
    if (this.kind === 'plain') return;
    this.stopChecks = scheduleChecks(this.kind, {
      check: () => void this.check(),
      now: deps.now ?? (() => Date.now()),
      setInterval: deps.setInterval ?? ((fn, ms) => setInterval(fn, ms)),
      clearInterval: deps.clearInterval ?? ((h) => clearInterval(h as ReturnType<typeof setInterval>)),
      doc: deps.doc !== undefined ? deps.doc : typeof document === 'undefined' ? null : document,
    });
  }

  stop() {
    this.stopChecks?.();
    this.stopChecks = null;
  }

  /** Read the deployed version file; silent on any failure. */
  async check(): Promise<string | null> {
    if (!this.liveBase) return null;
    try {
      const j = (await this.fetchFile(`${this.liveBase}${VERSION_FILE}`)) as { version?: unknown } | null;
      const v = typeof j?.version === 'string' ? j.version : null;
      if (!v || !parseSemver(v)) return null;
      this.latest = v;
      return v;
    } catch {
      return null;
    }
  }

  /** × on the notice: hidden until a still newer version */
  dismiss() {
    const v = this.newer;
    if (!v) return;
    this.dismissed = v;
    try {
      storage()?.setItem(DISMISS_KEY, v);
    } catch {
      /* storage full or blocked: dismissed for this page only */
    }
  }

  /** The notice's Reload: with a kernel, at once; in the browser, asks first when datasets have unsaved changes. */
  reload() {
    if (runtime.isKernel) return this.reloadPage();
    const unsaved = datasets.list.filter((r) => datasets.editOf(r) === 'Modified');
    if (!unsaved.length) return this.reloadPage();
    this.ask = { names: unsaved.map((r) => r.name), exportId: unsaved.length === 1 ? unsaved[0].id : null };
  }

  cancel() {
    this.ask = null;
  }

  go() {
    this.ask = null;
    this.reloadPage();
  }

  /** Export… (one unsaved dataset): its export, as the dataset menu's Export… (nothing reloads) */
  exportFirst() {
    const id = this.ask?.exportId;
    this.ask = null;
    if (id) void datasets.exportRow(id);
  }

  /** the rail's version label: Settings › About */
  openAbout() {
    ui.openSettings('about');
  }

  /** About's "Copy versions" */
  async copyVersions(env: EnvInfo | null): Promise<boolean> {
    try {
      await navigator.clipboard.writeText(versionLines(this.current, env, runtime.isKernel).join('\n'));
      toasts.push('info', VERSION_TEXT.copied);
      return true;
    } catch {
      toasts.push('error', VERSION_TEXT.copyBlocked);
      return false;
    }
  }
}

export const appVersion = new AppVersion();
