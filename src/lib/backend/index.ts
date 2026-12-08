import type { Backend } from './backend';
import { KernelBackend } from './kernel/client';
import { devProfile, profileFromPage } from './kernel/profile';
import { appSources } from './kernel/sources';
import { MockBackend } from './mock';
import { PyodideBackend } from './pyodide/client';

export type { Backend, BackendKind, CallOptions } from './backend';
export * from './protocol';

/**
 * The page's backend. A page served by sclab-web's Jupyter server extension (it injects `<script id="sclab-kernel">`,
 * same origin, cookie login) uses that server's kernel. Dev shortcut `?backend=kernel&kernel=<baseUrl>`: the token is
 * typed in a prompt (never in the URL, never stored). `?backend=mock`: MockBackend (no Python). Default: Pyodide.
 */
export function createBackend(search = location.search): Backend {
  const kind = new URLSearchParams(search).get('backend');
  if (kind === 'mock') return new MockBackend();
  const profile = profileFromPage(document, location.origin) ?? devProfile(search, location.href, (m) => window.prompt(m));
  if (profile) return new KernelBackend(profile, { appVersion: __APP_VERSION__, sources: appSources });
  // absolute against the page: a relative base ('./', the pages deploy) would otherwise resolve against the worker's URL
  return new PyodideBackend(new URL(`${import.meta.env.BASE_URL}pyodide/`, document.baseURI).href);
}
