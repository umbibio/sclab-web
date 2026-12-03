import type { Backend } from './backend';
import { MockBackend } from './mock';
import { PyodideBackend } from './pyodide/client';

export type { Backend, BackendKind, CallOptions } from './backend';
export * from './protocol';

/** `?backend=mock` uses MockBackend (no Python); default is Pyodide. */
export function createBackend(search = location.search): Backend {
  const kind = new URLSearchParams(search).get('backend');
  if (kind === 'mock') return new MockBackend();
  // absolute against the page: a relative base ('./', the pages deploy) would otherwise resolve against the worker's URL
  return new PyodideBackend(new URL(`${import.meta.env.BASE_URL}pyodide/`, document.baseURI).href);
}
