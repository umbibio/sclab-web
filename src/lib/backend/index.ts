import type { Backend } from './backend';
import { MockBackend } from './mock';
import { PyodideBackend } from './pyodide/client';

export type { Backend, BackendKind, CallOptions } from './backend';
export * from './protocol';

/** `?backend=mock` uses MockBackend (no Python); default is Pyodide. */
export function createBackend(search = location.search): Backend {
  const kind = new URLSearchParams(search).get('backend');
  if (kind === 'mock') return new MockBackend();
  return new PyodideBackend(`${import.meta.env.BASE_URL}pyodide/`);
}
