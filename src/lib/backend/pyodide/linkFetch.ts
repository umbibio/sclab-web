// A link's dataset (`?open`, state/urlArgs.svelte.ts) under the worker's fetch: every request to its address's origin
// (the .h5ad download, a Zarr's keys read by Python through pyfetch, and sclab's FetchStore listing at a bucket's root,
// `https://h/bucket/?list-type=2&prefix=…`, outside the store's path) goes without cookies or a referrer and refuses a
// redirect (LINK_GET without its cache rule: a Zarr's chunks may be cached), except from the listed hosts (urlArgs
// REDIRECT_HOSTS): followed, the final address checked, the answer given under the address asked
// (followedResponse: Python never sees the final one). Keyed on the origin, as the viewer's
// fetchGuard is. The app's own origin is never touched (Pyodide's own loads). Nothing is refused here (the address was
// checked before any request, urlArgs linkHostRefusal); other requests pass as they are. Pure: tested in node by
// scripts/test-url-args.mjs.

import { followedResponse, mayRedirect } from '../../urlArgs';

/** What a link's request gets (`redirect: 'follow'` instead for a listed host). */
export const LINK_INIT = { credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error' } as const satisfies RequestInit;

/** The address a link's requests are under: a Zarr's base (no query, no trailing slash: its keys), else the file's
 *  address itself (with its query). Its origin is what counts (underLink). */
export const linkBase = (url: string, zarr: boolean): string => (zarr ? url.split(/[?#]/)[0].replace(/\/+$/, '') : url);

const urlOf = (input: RequestInfo | URL): string => (typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);

const originOf = (url: string, own?: string): string | null => {
  try {
    return new URL(url, own).origin;
  } catch {
    return null;
  }
};

/** `url` goes to the origin of one of `bases`, and not to `own` (the app's origin). */
export function underLink(url: string, bases: readonly string[], own?: string): boolean {
  const o = originOf(url, own);
  if (!o || o === 'null' || o === own) return false;
  return bases.some((b) => originOf(b) === o);
}

/** `f` with LINK_INIT on every request to a link's origin (`own`: the app's origin, never touched). */
export function linkFetch(f: typeof fetch, bases: () => readonly string[], own?: string): typeof fetch {
  return (input: RequestInfo | URL, init?: RequestInit) => {
    const url = urlOf(input);
    if (!underLink(url, bases(), own)) return f(input, init);
    const req = typeof input === 'string' || input instanceof URL ? undefined : input;
    const link = { ...LINK_INIT, ...(mayRedirect(url) ? { redirect: 'follow' as const } : {}) };
    return f(url, { method: req?.method, headers: req?.headers, signal: req?.signal, ...init, ...link }).then((res) => followedResponse(res, url));
  };
}

/** Put it under `scope.fetch`, once; the scope's own origin (`self.location`) exempt. */
export function installLinkFetch(scope: { fetch: typeof fetch; location?: { origin: string } }, bases: () => readonly string[]): void {
  const s = scope as { fetch: typeof fetch; location?: { origin: string }; __sclabLink?: boolean };
  if (s.__sclabLink) return;
  s.fetch = linkFetch(s.fetch.bind(scope), bases, s.location?.origin);
  s.__sclabLink = true;
}
