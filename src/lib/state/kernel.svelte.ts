// The Jupyter kernel connection as the app shows it (HANDOFF "Jupyter kernel connection", KernelConnect.dc.html,
// LayoutB.dc.html): the connection form's Test and Connect, their result lines, "Remember on this device", Disconnect;
// the connection's toasts (disconnected + Retry, reconnected, restarted + Reopen); the v1 limits' wording; the copyable
// install commands. The token lives in the form's input and in the backend's profile only: never in this store's
// state, a toast, the log, a bug report or the URL. Remember on this device keeps {url, token} in localStorage
// (REMEMBER_KEY) and nothing else does. Under a JupyterHub (setup 4, the page served by the user's own Hub server):
// the lapses' toasts (signed out + Sign in, the server stopped + Start server) and where those go.
import { untrack } from 'svelte';
import { gbNum } from '../sizing';
import { backendFactories, pageProfile, type Backend, type EnvInfo, type KernelOptions } from '../backend';
import { MIN_SCLAB, type PackageManager } from '../backend/kernel/version';
import { devKernelAddress, HUB_SIGNED_OUT, HUB_STOPPED, hubSignInUrl, hubSpawnUrl, kernelHost, typedProfile, type HubInfo, type KernelProfile } from '../backend/kernel/profile';
import { dataset } from './dataset.svelte';
import { datasets } from './datasets.svelte';
import { log } from './log.svelte';
import { runtime, toErrorInfo, type Connection } from './runtime.svelte';
import { steps } from './steps.svelte';
import { toasts } from './toasts.svelte';
import { ui } from './ui.svelte';
import { DATA_LOST } from './kernelRestart.svelte';
import { lab } from './lab.svelte';
import { LAB } from './labStrings';

export { KC_NA } from './kernelLock.svelte';
export const DEFAULT_ADDRESS = 'http://localhost:8888/';
/** localStorage: {url, token} when "Remember on this device" is checked at Connect; nothing otherwise */
export const REMEMBER_KEY = 'sclab-web:kernel-connection';
/** the dedupe key of the connection's toasts: a newer one replaces the last */
const CONN_KEY = 'kernel:connection';

/** "68.7 GB", "3.5 GB" (decimal, no-break space; one decimal, as the memory meter) */
export function gbText(bytes: number): string {
  return `${gbNum(bytes)} GB`;
}

// ---------------------------------------------------------------- install commands

/**
 * The command that installs `pkg` into a kernel's environment, by its package manager (hello's package_manager kind;
 * unknown: pip). conda: `python -m pip install` (whether conda-forge has it can't be known here); pixi: `pixi add
 * --pypi`; uv: `uv pip install`; pip, none or unknown: `pip install`. `min`: the oldest version that works, pinned the
 * same way in every form and quoted for the shell (`"sclab>=0.5.0.dev62"`). `upgrade`: -U where the tool has it (pixi
 * add updates the pin itself).
 */
export function installCommand(pkg: string, manager?: PackageManager['kind'] | null, min?: string | null, upgrade = false): string {
  const spec = min ? `"${pkg}>=${min}"` : pkg;
  const u = upgrade ? '-U ' : '';
  switch (manager) {
    case 'conda':
      return `python -m pip install ${u}${spec}`;
    case 'pixi':
      return `pixi add --pypi ${spec}`;
    case 'uv':
      return `uv pip install ${u}${spec}`;
    default:
      return `pip install ${u}${spec}`;
  }
}

/** The package manager of the kernel in use (null in Pyodide, or from an older kernel package). */
export function kernelManager(): PackageManager['kind'] | null {
  const b = runtime.backend as Backend & { packageManager?: PackageManager | null };
  return b.kind === 'kernel' ? (b.packageManager?.kind ?? null) : null;
}

// ---------------------------------------------------------------- results of Test and Connect

/** A Test or Connect outcome: one line, then its action (Retry, Start new kernel) or a command to copy. */
export interface KcResult {
  ok: boolean;
  id: 'ok' | 'unreachable' | 'origin' | 'token' | 'nosclab' | 'oldsclab' | 'tab' | 'other';
  text: string;
  act?: 'retry' | 'newkernel';
  actLabel?: string;
  code?: string;
}

/** "sclab 0.5.0 · Python 3.12" */
export function versionsLine(env: Pick<EnvInfo, 'sclab' | 'python'>): string {
  return `sclab ${env.sclab} · Python ${env.python}`;
}

/** What a failed Test or Connect says (KernelConnect.dc.html failures). The transport tells the causes apart
 *  (backend/kernel/diagnose.ts): KernelUnreachable, KernelOrigin (it answers, not to this origin), KernelAuth. */
export function failureOf(e: unknown, host: string, origin: string): KcResult {
  const info = toErrorInfo(e);
  switch (info.type) {
    case 'KernelOrigin':
      return { ok: false, id: 'origin', text: 'Origin not allowed · restart Jupyter with this option', code: `jupyter server --ServerApp.allow_origin=${origin}` };
    case 'KernelUnreachable':
      return { ok: false, id: 'unreachable', text: `Can't reach ${host} · start Jupyter there`, act: 'retry', actLabel: 'Retry' };
    case 'KernelAuth':
      return { ok: false, id: 'token', text: 'Wrong token · copy it from the Jupyter start-up output' };
    case 'SclabMissing':
      return { ok: false, id: 'nosclab', text: 'sclab not installed in this kernel', code: installCommand('sclab', null, MIN_SCLAB) };
    case 'SclabTooOld': {
      const v = /^sclab (\S+) in the kernel/.exec(info.message)?.[1] ?? 'unknown';
      return { ok: false, id: 'oldsclab', text: `sclab ${v} in this kernel · needs ${MIN_SCLAB} or newer`, code: installCommand('sclab', null, MIN_SCLAB, true) };
    }
    case 'KernelRefused':
      return { ok: false, id: 'tab', text: 'Kernel in use by another tab', act: 'newkernel', actLabel: 'Start new kernel' };
    default:
      return { ok: false, id: 'other', text: info.message.split('\n')[0] || info.type, act: 'retry', actLabel: 'Retry' };
  }
}

/** What "Remember on this device" kept. */
export interface Remembered {
  url: string;
  token: string;
}

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** The connection kept by "Remember on this device", or null. Read by the form when it opens (never kept in state). */
export function readRemembered(): Remembered | null {
  try {
    const v = JSON.parse(storage()?.getItem(REMEMBER_KEY) ?? 'null') as Partial<Remembered> | null;
    if (!v || typeof v.url !== 'string') return null;
    return { url: v.url, token: typeof v.token === 'string' ? v.token : '' };
  } catch {
    return null;
  }
}

/** Keep {url, token} on this device (remember), or forget what was kept. */
export function remember(on: boolean, url: string, token: string) {
  try {
    if (on) storage()?.setItem(REMEMBER_KEY, JSON.stringify({ url, token }));
    else storage()?.removeItem(REMEMBER_KEY);
  } catch {
    /* storage blocked: kept for this session only */
  }
}

class KernelUi {
  /** A Test or Connect is running: what ('test' | 'connect') and where ("localhost:8888") */
  running = $state<{ what: 'test' | 'connect'; host: string } | null>(null);
  /** The last Test or Connect outcome (no token in it) */
  result = $state<KcResult | null>(null);
  /** Settings → Backend's segment while the browser is in use: 'kernel' shows the form */
  seg = $state<'pyodide' | 'kernel'>('pyodide');
  /** The address the form starts with: the dev hint (?backend=kernel&kernel=), else the default */
  readonly startAddress: string;
  /** the address came from the dev hint (it wins over a remembered one) */
  readonly hinted: boolean;
  /** For tests in node: the kernel deps (fetch, WebSocket) Test and Connect use */
  options: KernelOptions = {};
  /** `?server=<address>` (state/urlArgs.svelte.ts): the address the form takes, focus in the token field and its hint;
   *  `n` changes with each one (a form already shown takes it too). Never a token. */
  prefill = $state<{ address: string; n: number } | null>(null);

  constructor() {
    let hint: string | null = null;
    try {
      hint = typeof location !== 'undefined' ? devKernelAddress(location.search, location.href) : null;
    } catch {
      hint = null;
    }
    this.startAddress = hint ?? DEFAULT_ADDRESS;
    this.hinted = !!hint;
    if (hint) this.seg = 'kernel';
    // a dataset a kernel can't read (a folder from this browser): its toast's way back to the browser, none on a page
    // the Jupyter server serves (no Python in it)
    datasets.toBrowser = () => (this.local ? null : () => void this.disconnect());
  }

  /** The page is the local app (served by sclab-web's Jupyter server extension): its kernel, no form. */
  get local(): boolean {
    return !!pageProfile();
  }

  /** The page is served by a JupyterHub single-user server: the Hub's facts (its control panel, login), else null. */
  get hub(): HubInfo | null {
    return pageProfile()?.hub ?? null;
  }

  /** Sign in again (signed out of the Hub): the Hub's login, back to this page after it (a reload: it reattaches this
   *  tab's kernel, its data kept). */
  signIn() {
    const hub = this.hub;
    if (hub && typeof location !== 'undefined') location.assign(hubSignInUrl(hub, location.href));
  }

  /** Start the server again (the Hub stopped it): the Hub's spawn page, back to this page once it runs. */
  startServer() {
    const hub = this.hub;
    if (hub && typeof location !== 'undefined') location.assign(hubSpawnUrl(hub, location.href));
  }

  /** This page's origin, for the allow_origin command. */
  get origin(): string {
    return typeof location !== 'undefined' ? location.origin : '';
  }

  private pageHref(): string {
    return typeof location !== 'undefined' ? location.href : 'http://localhost/';
  }

  /** The profile of what was typed; null for an address that isn't one. */
  profile(address: string, token: string): KernelProfile | null {
    try {
      return typedProfile(address || DEFAULT_ADDRESS, token, this.pageHref());
    } catch {
      return null;
    }
  }

  /** Test: start a kernel there, hello and env.info, then shut that kernel down; nothing switches. */
  async test(address: string, token: string): Promise<KcResult | null> {
    return this.attempt('test', address, token, async (p) => {
      // its own kernel: no sessionStorage (this tab's kernel id stays as it is)
      const b = backendFactories.kernel(p, { ...this.options, deps: { ...this.options.deps, storage: null } });
      try {
        const env = await b.boot(() => {});
        return { ok: true, id: 'ok', text: `Can connect · ${versionsLine(env)}` };
      } finally {
        void b.dispose?.().catch(() => {});
      }
    });
  }

  /**
   * Connect: the kernel becomes the backend (runtime.switchBackend; a dataset open goes through backendSwitch). On
   * success `remember` keeps {url, token} on this device, unchecked forgets them. Resolves the outcome; a canceled
   * switch resolves null.
   */
  async connect(address: string, token: string, keep: boolean): Promise<KcResult | null> {
    let canceled = false;
    const r = await this.attempt('connect', address, token, async (p) => {
      const out = await runtime.switchBackend({ kind: 'kernel', profile: p }, this.options);
      if (out === 'cancel') {
        canceled = true;
        return null;
      }
      remember(keep, address.trim() || DEFAULT_ADDRESS, keep ? token.trim() : '');
      return { ok: true, id: 'ok', text: `Connected · ${kernelHost(p)}` };
    });
    if (canceled || r?.ok) this.result = null;
    return canceled ? null : r;
  }

  private async attempt(what: 'test' | 'connect', address: string, token: string, run: (p: KernelProfile) => Promise<KcResult | null>): Promise<KcResult | null> {
    if (this.running || runtime.switching) return null;
    const p = this.profile(address, token);
    if (!p) {
      this.result = { ok: false, id: 'other', text: 'Not a server address' };
      return this.result;
    }
    const host = kernelHost(p);
    this.running = { what, host };
    this.result = null;
    try {
      const r = await run(p);
      this.result = r;
      return r;
    } catch (e) {
      this.result = failureOf(e, host, this.origin);
      log.event(`Kernel · ${what === 'test' ? 'test' : 'connect'} · ${host} · ${this.result.text}`);
      return this.result;
    } finally {
      this.running = null;
    }
  }

  /** "Use a kernel" (size notices): Settings → Backend, the kernel form shown. */
  useKernel() {
    ui.openSettings('backend');
    if (runtime.backend.kind !== 'kernel') this.seg = 'kernel';
  }

  /** `?server=`: the Kernel connect form shown (the picker's Backend card, else Settings → Backend) with this address. */
  prefillServer(address: string) {
    this.prefill = { address, n: (this.prefill?.n ?? 0) + 1 };
    if (runtime.backend.kind !== 'kernel') this.seg = 'kernel';
    if (ui.screen === 'workspace') ui.openSettings('backend');
  }

  /** Edit of a field: a stale result goes. */
  edited() {
    if (!this.running) this.result = null;
  }

  /** Disconnect, or Browser in the segment while a kernel is in use: back to the browser (through backendSwitch). */
  async disconnect(): Promise<void> {
    if (runtime.backend.kind !== 'kernel' || runtime.switching) return;
    try {
      const out = await runtime.switchBackend({ kind: 'pyodide' }, this.options);
      if (out === 'switch') this.seg = 'pyodide';
    } catch (e) {
      toasts.push('error', `Can't switch to the browser · ${toErrorInfo(e).message.split('\n')[0]}`);
    }
  }

  /** Retry after the connection was lost (toast, Settings): the attempts again. */
  async retry(): Promise<void> {
    await runtime.reconnect();
  }

  /** Reopen after the kernel restarted with no data: reopen the source and replay History. */
  reopen() {
    if (!dataset.summary) {
      runtime.dataBack();
      return;
    }
    steps.reopenAll();
  }

  /** The connection changed: toasts (LayoutB kcGaveUp, kcReconnect, kcRestarted). */
  onConnection(c: Connection, prev: Connection) {
    const host = runtime.kernelHost;
    if (c.state === 'disconnected' && c.cause && this.hub) {
      if (c.cause === prev.cause && prev.state === 'disconnected') return;
      if (c.cause === 'signedOut') toasts.push('error', HUB_SIGNED_OUT, { label: 'Sign in', run: () => this.signIn() }, CONN_KEY);
      else toasts.push('error', HUB_STOPPED, { label: 'Start server', run: () => this.startServer() }, CONN_KEY);
    } else if (c.state === 'disconnected' && prev.state !== 'disconnected') {
      toasts.push('error', `Kernel disconnected · ${host}`, { label: 'Retry', run: () => void this.retry() }, CONN_KEY);
    } else if (c.state === 'connected' && (prev.state === 'reconnecting' || prev.state === 'disconnected')) {
      toasts.push('success', `Reconnected to ${host}`, null, CONN_KEY);
    } else if (c.state === 'restarted') {
      // the notebook (another client) restarted it: says so, then the data-lost path (Reopen: reopen and replay)
      if (c.elsewhere) toasts.push('info', lab.attached ? LAB.restarted : LAB.restartedElsewhere);
      if (!dataset.summary) {
        // nothing was lost: the kernel is usable as it is
        runtime.dataBack();
        return;
      }
      if (c.elsewhere) toasts.push('warning', DATA_LOST, { label: 'Reopen', run: () => this.reopen() }, CONN_KEY);
      else toasts.push('error', 'Kernel restarted · no data', { label: 'Reopen', run: () => this.reopen() }, CONN_KEY);
    }
  }
}

export const kernelUi = new KernelUi();

runtime.onConnection = (c, prev) => kernelUi.onConnection(c, prev);
runtime.datasetOpen = () => !!dataset.summary;

// a kernel that restarted: another dataset (opened, switched to, or none after Close) is not the one it lost
$effect.root(() => {
  let last = datasets.currentId;
  $effect(() => {
    const id = datasets.currentId;
    if (id !== last) untrack(() => runtime.dataBack());
    last = id;
  });
});

