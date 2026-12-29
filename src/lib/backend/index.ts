import type { Backend } from './backend';
import { KernelBackend } from './kernel/client';
import type { KernelDeps } from './kernel/jupyter';
import { profileFromPage, type KernelProfile } from './kernel/profile';
import { appSources } from './kernel/sources';
import { MockBackend } from './mock';
import { PyodideBackend } from './pyodide/client';
import { BackendError } from './protocol';
import { viewerMode } from '../viewer/mode';
import { LazyBackend } from '../viewer/lazyBackend';

export type { Backend, BackendKind, CallOptions } from './backend';
export type { KernelProfile } from './kernel/profile';
export * from './protocol';

/** Where Python runs, as runtime.switchBackend takes it: the browser (Pyodide) or a Jupyter kernel. */
export type BackendTarget = { kind: 'pyodide' } | { kind: 'kernel'; profile: KernelProfile };

export interface KernelOptions {
  /** browser APIs (tests: their own fetch, WebSocket, storage); defaults to the page's */
  deps?: Partial<KernelDeps>;
  /** ms for the kernel's first answers */
  timeout?: number;
}

/**
 * How each backend is made. The page uses these; tests replace them (a MockBackend for the browser, kernel deps for
 * node). `pyodide`: Python in this browser (the worker under public/pyodide). `kernel`: a Jupyter kernel.
 */
export const backendFactories = {
  // absolute against the page: a relative base ('./', the pages deploy) would otherwise resolve against the worker's URL
  pyodide: (): Backend => new PyodideBackend(new URL(`${import.meta.env.BASE_URL}pyodide/`, document.baseURI).href),
  kernel: (profile: KernelProfile, o: KernelOptions = {}): Backend =>
    new KernelBackend(profile, { appVersion: __APP_VERSION__, sources: appSources, browserPython: !pageProfile(), ...(o.deps ? { deps: o.deps } : {}), ...(o.timeout ? { timeout: o.timeout } : {}) }),
};

export function createFor(t: BackendTarget, o: KernelOptions = {}): Backend {
  // the published viewer runs in the browser only (viewer/mode.ts)
  if (t.kind === 'kernel' && viewerMode.on) throw new BackendError({ type: 'NotInViewer', message: 'No Jupyter kernel in the viewer' });
  return t.kind === 'kernel' ? backendFactories.kernel(t.profile, o) : backendFactories.pyodide();
}

/** The page served by sclab-web's Jupyter server extension (it injects `<script id="sclab-kernel">`, same origin, cookie
 *  login): that server's profile; null for any other page. */
export function pageProfile(): KernelProfile | null {
  if (typeof document === 'undefined' || typeof location === 'undefined') return null;
  return profileFromPage(document, location.origin);
}

/**
 * The page's first backend. A page served by sclab-web's Jupyter server extension uses that server's kernel (the
 * local app). `?backend=mock`: MockBackend (no Python). Default: Pyodide. A cross-origin kernel is chosen in the
 * connection form (Settings → Backend, the picker's Backend card): `?backend=kernel&kernel=<baseUrl>` only fills in its
 * address (devKernelAddress).
 */
export function createBackend(search = location.search): Backend {
  const kind = new URLSearchParams(search).get('backend');
  if (kind === 'mock') return new MockBackend();
  // the viewer tier: JavaScript first, Python created when it starts (viewer/lazyBackend.ts, SPEC §3.10)
  if (viewerMode.byAddress) return new LazyBackend(() => backendFactories.pyodide());
  const profile = viewerMode.on ? null : pageProfile();
  if (profile) return backendFactories.kernel(profile);
  return backendFactories.pyodide();
}
