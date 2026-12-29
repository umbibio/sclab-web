// A link's dataset (`?open`, state/urlArgs.svelte.ts) under the worker's fetch: every request under its address (the
// .h5ad download, a Zarr's keys read by Python through pyfetch) goes without cookies or a referrer and refuses a
// redirect (LINK_GET without its cache rule: a Zarr's chunks may be cached). Nothing is refused here (the address was
// checked before any request, urlArgs linkHostRefusal); other requests pass as they are. Pure: tested in node by
// scripts/test-url-args.mjs.

/** What a link's request gets. */
export const LINK_INIT = { credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error' } as const satisfies RequestInit;

/** The address a link's requests are under: a Zarr's base (no query, no trailing slash: its keys), else the file's
 *  address itself (with its query). */
export const linkBase = (url: string, zarr: boolean): string => (zarr ? url.split(/[?#]/)[0].replace(/\/+$/, '') : url);

const urlOf = (input: RequestInfo | URL): string => (typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);

/** `url` is a link's (under one of `bases`). */
export const underLink = (url: string, bases: readonly string[]): boolean => bases.some((b) => url === b || url.startsWith(`${b}/`));

/** `f` with LINK_INIT on every request under a link's address. */
export function linkFetch(f: typeof fetch, bases: () => readonly string[]): typeof fetch {
  return (input: RequestInfo | URL, init?: RequestInit) => {
    const url = urlOf(input);
    if (!underLink(url, bases())) return f(input, init);
    const req = typeof input === 'string' || input instanceof URL ? undefined : input;
    return f(url, { method: req?.method, headers: req?.headers, signal: req?.signal, ...init, ...LINK_INIT });
  };
}

/** Put it under `scope.fetch`, once. */
export function installLinkFetch(scope: { fetch: typeof fetch }, bases: () => readonly string[]): void {
  const s = scope as { fetch: typeof fetch; __sclabLink?: boolean };
  if (s.__sclabLink) return;
  s.fetch = linkFetch(s.fetch.bind(scope), bases);
  s.__sclabLink = true;
}
