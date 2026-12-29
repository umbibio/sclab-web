// The viewer tier's guard on the worker's fetch (security reviews, 2026-12-28): Python's reads of a dataset by address
// (sclab's FetchStore through pyfetch, which calls the worker's fetch) and the worker's .h5ad download follow the rules
// the embed's reader follows: redirects as a link's (urlArgs redirectFetch: followed only from a listed host, the final
// address checked and never given to Python; refused from any other, since a redirect to a private host would get past
// the address check), no cookies, no referrer, and a cap on the bytes of each response.
//
// A guard is keyed on the address's origin: every request to that host is guarded, and only the dataset's own requests
// are let through (a Zarr's keys under its address, without a query of their own; an .h5ad's one address). Anything
// else on that host is refused outright: a listing (`?list-type=2`, which sclab's FetchStore asks for a store without
// consolidated metadata) or any other path. The worker's own origin (the dev server's fixtures) is keyed on the path.
//
// A Zarr's metadata is the reader's: the root document the JavaScript reader fetched and validated (zarr.json, or
// .zmetadata for v2; consolidated) is answered from that copy, and every other metadata key (an array's zarr.json,
// .zarray, .zattrs, .zgroup) from the consolidated metadata in it, or 404. Python can't be shown other shapes than the
// reader checked, nor be led to list the store. Before staging, every array's decoded chunk is checked against the
// reader's cap (chunkProblem). A registered `query` (a signed store's signature, signed.ts) is added to each request
// under the address, so Python never holds it.
//
// Installed under the worker's fetch before Pyodide loads (pyodide.http keeps the fetch it finds when first imported).
// Registered by dataset.stage for a source sent with `viewer` (stageGuard). Everything on other hosts (Pyodide's
// files, the app's) passes as it is. Pure: tested in node by scripts/test-viewer-tier.mjs and, with Python's reads, by
// scripts/smoke-zarr.mjs (URL=1).
import { DEFAULT_LIMITS } from '../../../packages/anndata-zarr/src/limits';
import { redirectFetch } from '../urlArgs';
import { H5AD_MAX_BYTES } from './limits';
import { addQuery, withoutQuery } from './signed';

/** The root metadata document the reader validated: `zarr.json` (v3) or `.zmetadata` (v2), consolidated. */
export interface ZarrMeta {
  format: 2 | 3;
  /** the document's text, as fetched */
  root: string;
}

export interface Guard {
  /** the address (no query, no trailing slash) */
  base: string;
  /** its origin: every request to it is guarded (unless `pathOnly`) */
  origin: string;
  /** the worker's own origin (the dev server's fixtures): only requests under `base` are guarded */
  pathOnly: boolean;
  /** a Zarr: its keys under `base`; else an .h5ad: `exact` only */
  zarr: boolean;
  /** an .h5ad: the one address it is read from (with its query) */
  exact: string;
  /** added to each request under the address ('' for none; no `?`) */
  query: string;
  /** bytes one response may carry */
  maxBytes: number;
  /** the deploy's blocked hosts: a followed redirect's final address is checked against them too */
  blocked: readonly string[];
  /** a Zarr's validated metadata (null: metadata keys go to the host, guarded; the tier always sends it) */
  meta: ZarrMeta | null;
  /** the consolidated metadata by key ("X/zarr.json", "obs/.zattrs"), read from `meta` once */
  keys: Map<string, string> | null;
}

/** The request options every guarded request gets (the reader's own, anndata-zarr http.ts REQUEST_INIT); `redirect:
 *  'follow'` instead for a listed host (urlArgs linkRequest). */
export const GUARD_INIT = { credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error' } as const satisfies RequestInit;

/** The embed reader's cap on one response (anndata-zarr limits.ts maxRequestBytes, 64 MB) × 4: Python reads whole
 *  chunks (and shards) where the reader reads ranges. */
export const PY_RESPONSE_MAX_BYTES = 256_000_000;

/** A decoded chunk (an inner chunk of a shard) Python may read: the reader's cap (limits.ts maxChunkBytes). */
export const PY_CHUNK_MAX_BYTES = DEFAULT_LIMITS.maxChunkBytes;

/** A response over its cap (the worker's download says it in the viewer's words). */
export class TooLargeError extends Error {
  /** `bytes`: received so far, or (`whole`) the size the response said */
  constructor(
    readonly bytes: number,
    readonly max: number,
    url: string,
    readonly whole = false,
  ) {
    super(`Too large · over ${max} bytes from ${withoutQuery(url)}`);
    this.name = 'TooLargeError';
  }
}

/** A request the guard doesn't let through (another path on the dataset's host, a listing). */
export class RefusedError extends Error {
  constructor(url: string) {
    super(`Not read in the viewer · ${withoutQuery(url)}`);
    this.name = 'RefusedError';
  }
}

const trim = (u: string) => u.replace(/\/+$/, '');
const originOf = (u: string) => {
  try {
    return new URL(u).origin;
  } catch {
    return '';
  }
};

/** A bucket listing's query (S3's ListObjects; sclab's FetchStore lists a store without consolidated metadata). */
const LISTING = /[?&](list-type|prefix|delimiter|continuation-token|marker|max-keys)=/i;

const META_NAME = /(^|\/)(zarr\.json|\.zarray|\.zattrs|\.zgroup|\.zmetadata)$/;

/** The consolidated metadata of `meta` by key (v3: "<path>/zarr.json"; v2: the .zmetadata's own keys). */
function metaKeys(meta: ZarrMeta): Map<string, string> {
  const doc = JSON.parse(meta.root) as Record<string, unknown>;
  const out = new Map<string, string>();
  if (meta.format === 3) {
    const cm = (doc.consolidated_metadata as { metadata?: Record<string, unknown> } | undefined)?.metadata;
    if (!cm || typeof cm !== 'object') throw new Error('No consolidated metadata · the viewer reads consolidated stores only');
    out.set('zarr.json', meta.root);
    for (const [k, v] of Object.entries(cm)) out.set(`${k}/zarr.json`, JSON.stringify(v));
  } else {
    const md = doc.metadata as Record<string, unknown> | undefined;
    if (!md || typeof md !== 'object') throw new Error('No consolidated metadata · the viewer reads consolidated stores only');
    out.set('.zmetadata', meta.root);
    for (const [k, v] of Object.entries(md)) out.set(k, JSON.stringify(v));
  }
  return out;
}

/** A guard for `address`: a Zarr (its query kept apart: Python is given the address without it; `meta` the root
 *  document the reader validated) or, `zarr` false, an .h5ad read from `address` itself (its query kept). `selfOrigin`:
 *  the worker's own (keyed on the path there). */
export function guardOf(
  address: string,
  o: { zarr?: boolean; maxBytes?: number; query?: string; meta?: ZarrMeta | null; selfOrigin?: string; blocked?: readonly string[] } = {},
): Guard {
  const zarr = o.zarr ?? true;
  const base = trim(zarr ? address : withoutQuery(address));
  const origin = originOf(base);
  const meta = o.meta ?? null;
  return {
    base,
    origin,
    pathOnly: !!o.selfOrigin && origin === o.selfOrigin,
    zarr,
    exact: zarr ? '' : address,
    query: o.query ?? '',
    maxBytes: o.maxBytes ?? (zarr ? PY_RESPONSE_MAX_BYTES : H5AD_MAX_BYTES),
    blocked: o.blocked ?? [],
    meta,
    keys: meta ? metaKeys(meta) : null,
  };
}

const under = (url: string, base: string) => url === base || url.startsWith(`${base}/`) || url.startsWith(`${base}?`);

/** The guard of `url`: one keyed on its origin (or, on the worker's own origin, on the address's path). */
export function guardFor(url: string, guards: readonly Guard[]): Guard | null {
  const o = originOf(url);
  return guards.find((g) => under(url, g.base)) ?? guards.find((g) => !g.pathOnly && o === g.origin) ?? null;
}

/** What `url` is to its guard: the dataset's key (a Zarr's, relative to its address), its .h5ad, or refused. */
function scope(url: string, g: Guard): { kind: 'key'; key: string } | { kind: 'file' } | { kind: 'refused' } {
  if (!g.zarr) return url === g.exact || (!g.exact.includes('?') && url === g.base) ? { kind: 'file' } : { kind: 'refused' };
  // a Zarr's keys have no query of their own (a listing has one)
  if (url.includes('?') || url.includes('#')) return { kind: 'refused' };
  if (url === g.base) return { kind: 'key', key: '' };
  if (!url.startsWith(`${g.base}/`)) return { kind: 'refused' };
  const key = url.slice(g.base.length + 1);
  // the browser resolves `%2e%2e` (and `.%2E`, `%2E.`) as `..` and a backslash as `/`: none of those in a key, and the
  // path as the browser will ask it must still be under the address
  if (/%2e|\\/i.test(key) || key.split('/').some((s) => s === '..' || s === '.')) return { kind: 'refused' };
  let path: string;
  let basePath: string;
  try {
    path = new URL(url).pathname;
    basePath = new URL(g.base).pathname.replace(/\/+$/, '');
  } catch {
    return { kind: 'refused' };
  }
  return path.startsWith(`${basePath}/`) ? { kind: 'key', key } : { kind: 'refused' };
}

/** `res` with its body counted: an error past `max` bytes (a Content-Length over it fails at once). */
export function capBody(res: Response, max: number, url: string): Response {
  const said = Number(res.headers.get('Content-Length'));
  if (said > max) {
    void res.body?.cancel().catch(() => {});
    throw new TooLargeError(said, max, url, true);
  }
  if (!res.body) return res;
  let n = 0;
  const counted = res.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, ctl) {
        n += chunk.byteLength;
        if (n > max) ctl.error(new TooLargeError(n, max, url));
        else ctl.enqueue(chunk);
      },
    }),
  );
  return new Response(counted, { status: res.status, statusText: res.statusText, headers: res.headers });
}

const urlOf = (input: RequestInfo | URL): string => (typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);

/** `f` with the guard in front: a guarded host's dataset requests get GUARD_INIT, the query and the byte cap, its
 *  metadata comes from the validated copy, anything else there is refused. */
export function guardedFetch(f: typeof fetch, guards: () => readonly Guard[]): typeof fetch {
  return async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = urlOf(input);
    const gs = guards();
    const g = gs.length ? guardFor(url, gs) : null;
    if (!g) {
      // the worker's own origin, a dataset there: no listing of it anywhere on that host
      if (gs.length && LISTING.test(url) && gs.some((x) => x.pathOnly && originOf(url) === x.origin)) throw new RefusedError(url);
      return f(input, init);
    }
    const s = scope(url, g);
    if (s.kind === 'refused') throw new RefusedError(url);
    if (s.kind === 'key' && g.keys && META_NAME.test(s.key)) {
      // the reader's metadata, never the host's again; a key it doesn't list doesn't exist
      const doc = g.keys.get(s.key);
      return doc === undefined ? new Response(null, { status: 404 }) : new Response(doc, { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    const req = typeof input === 'string' || input instanceof URL ? undefined : input;
    const opts: RequestInit = { method: req?.method, headers: req?.headers, signal: req?.signal, ...init, ...GUARD_INIT };
    // the query is added under the rule: a followed answer is given under the address without it
    const ask = redirectFetch((u, i) => f(g.zarr ? addQuery(u, g.query) : u, i), g.blocked);
    const res = await ask(url, opts);
    return capBody(res, g.maxBytes, url);
  };
}

/** Put the guard under `scope.fetch`, once (the worker's global scope). */
export function installGuard(scope: { fetch: typeof fetch }, guards: () => readonly Guard[]): void {
  const s = scope as { fetch: typeof fetch; __sclabGuard?: boolean };
  if (s.__sclabGuard) return;
  s.fetch = guardedFetch(s.fetch.bind(scope), guards);
  s.__sclabGuard = true;
}

// ---------------------------------------------------------------- decoded chunks

const V3_BYTES: Record<string, number> = { bool: 1, int8: 1, uint8: 1, int16: 2, uint16: 2, int32: 4, uint32: 4, float32: 4, int64: 8, uint64: 8, float64: 8, complex64: 8, complex128: 16, float16: 2, string: 8, variable_length_bytes: 8, bytes: 8, 'numpy.datetime64': 8, 'numpy.timedelta64': 8 };

/** Bytes of one element of a v3 data type: a named one, a variable-length string (8: the reader's count), or a
 *  configured one with `length_bytes` (fixed_length_utf32, fixed-length bytes); null when it isn't known (refused). */
function v3Bytes(t: unknown): number | null {
  if (typeof t === 'string') return V3_BYTES[t] ?? null;
  const o = t as { name?: unknown; configuration?: { length_bytes?: unknown } } | null;
  const n = o?.configuration?.length_bytes;
  if (n !== undefined) return typeof n === 'number' && Number.isInteger(n) && n >= 0 ? n : null;
  return typeof o?.name === 'string' ? (V3_BYTES[o.name] ?? null) : null;
}

/** Bytes of one element of a v2 dtype: "<f4", "|b1", "<U12" (4 a character), "|S8", "|O" (8: the reader's count for
 *  a string), or a structured dtype (its fields' sum, nested and with subarray shapes); null when it isn't known. */
function v2Bytes(dtype: unknown): number | null {
  if (typeof dtype === 'string') {
    const m = /^[<>|=]?([biufcmMOSUV])(\d*)(?:\[\w+\])?$/.exec(dtype);
    if (!m) return null;
    if (m[1] === 'O') return 8;
    if ((m[1] === 'M' || m[1] === 'm') && m[2] === '8') return 8;
    if (!m[2]) return null;
    const n = Number(m[2]);
    return m[1] === 'U' ? 4 * n : n;
  }
  if (!Array.isArray(dtype) || !dtype.length) return null;
  let sum = 0;
  for (const f of dtype) {
    if (!Array.isArray(f) || f.length < 2 || typeof f[0] !== 'string') return null;
    const one = v2Bytes(f[1]);
    if (one === null) return null;
    const shape = f[2] === undefined ? [] : f[2];
    if (!Array.isArray(shape) || !shape.every((d) => Number.isInteger(d) && d >= 0)) return null;
    sum += one * (shape as number[]).reduce((a, b) => a * b, 1);
  }
  return sum;
}

/** Why a store's arrays can't be read by Python here ('' = they can): an array whose decoded chunk (a shard's inner
 *  chunk) is over the reader's cap, or whose data type isn't sized here. Variable-length strings count 8 bytes an
 *  element (their text comes on top, as the reader counts). */
export function chunkProblem(meta: ZarrMeta, max = PY_CHUNK_MAX_BYTES): string {
  for (const [key, text] of metaKeys(meta)) {
    let doc: Record<string, unknown>;
    try {
      doc = JSON.parse(text);
    } catch {
      continue;
    }
    let shape: unknown = null;
    let item: number | null = null;
    let path = '';
    if (meta.format === 3 && key.endsWith('zarr.json') && doc.node_type === 'array') {
      path = key.slice(0, -'/zarr.json'.length);
      shape = (doc.chunk_grid as { configuration?: { chunk_shape?: unknown } } | undefined)?.configuration?.chunk_shape;
      const shard = (doc.codecs as { name?: string; configuration?: { chunk_shape?: unknown } }[] | undefined)?.find((c) => c?.name === 'sharding_indexed');
      if (shard?.configuration?.chunk_shape) shape = shard.configuration.chunk_shape;
      item = v3Bytes(doc.data_type);
    } else if (meta.format === 2 && key.endsWith('.zarray')) {
      path = key.slice(0, -'/.zarray'.length);
      shape = doc.chunks;
      item = v2Bytes(doc.dtype);
    } else continue;
    if (!Array.isArray(shape) || !shape.every((n) => Number.isFinite(n) && n >= 0)) return `${path || 'an array'}: no chunk shape`;
    if (item === null) return `${path || 'an array'}: a data type the viewer doesn't size`;
    const bytes = (shape as number[]).reduce((a, b) => a * b, 1) * item;
    if (bytes > max) return `${path}: chunks of ${Math.round(bytes / 1e6)} MB decoded · limit ${Math.round(max / 1e6)} MB`;
  }
  return '';
}

// ---------------------------------------------------------------- the reader's metadata

type Fetcher = (input: string, init: RequestInit) => Promise<Response>;

/** The reader's fetch, keeping a copy of the store's root metadata as the reader reads it (`base`'s zarr.json, or its
 *  .zmetadata; at most `max` bytes, the reader's metadata cap): what Python is shown later (stageGuard). Nothing is
 *  fetched twice and nothing more is read than the reader reads. */
export function captureMeta(f: Fetcher, base: string, max = DEFAULT_LIMITS.maxMetadataBytes): { fetch: Fetcher; meta: () => ZarrMeta | null } {
  const b = trim(base);
  const got: { v3: string | null; v2: string | null } = { v3: null, v2: null };
  const fetch: Fetcher = async (input, init) => {
    const res = await f(input, init);
    const at = withoutQuery(input);
    const which = at === `${b}/zarr.json` ? 'v3' : at === `${b}/.zmetadata` ? 'v2' : null;
    if (!which || res.status !== 200 || !res.body) return res;
    const parts: Uint8Array[] = [];
    let n = 0;
    const copied = res.body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, ctl) {
          n += chunk.byteLength;
          if (n <= max) parts.push(chunk.slice());
          ctl.enqueue(chunk);
        },
        flush() {
          if (n > max) return;
          const all = new Uint8Array(n);
          let o = 0;
          for (const p of parts) all.set(p, (o += p.byteLength) - p.byteLength);
          got[which] = new TextDecoder().decode(all);
        },
      }),
    );
    const out = new Response(copied, { status: res.status, statusText: res.statusText, headers: res.headers });
    // the answer's own: the redirect rule reads them above this (urlArgs followedResponse checks where it ended)
    Object.defineProperties(out, { url: { value: res.url }, type: { value: res.type }, redirected: { value: res.redirected } });
    return out;
  };
  const meta = (): ZarrMeta | null => {
    if (got.v3 !== null) {
      try {
        if ((JSON.parse(got.v3) as { zarr_format?: unknown }).zarr_format === 3) return { format: 3, root: got.v3 };
      } catch {
        /* not the store's */
      }
    }
    return got.v2 !== null ? { format: 2, root: got.v2 } : null;
  };
  return { fetch, meta };
}

// ---------------------------------------------------------------- dataset.stage

export interface ViewerStage {
  query?: string;
  maxBytes?: number;
  meta?: ZarrMeta | null;
  blocked?: readonly string[];
}

/** The guard dataset.stage registers for the tier's dataset (a source with `viewer`): a Zarr must come with the
 *  reader's validated, consolidated metadata and pass chunkProblem; each response capped as the reader's are (×4); an
 *  .h5ad's one download capped at H5AD_MAX_BYTES (or less). `own`: the worker's own origins (its page's, Pyodide's),
 *  guarded on the address's path only. Throws, in the viewer's words, when it can't be read. */
export function stageGuard(url: string, zarr: boolean, v: ViewerStage, own: readonly string[] = []): Guard {
  const cap = (n: number) => (v.maxBytes && v.maxBytes > 0 ? Math.min(v.maxBytes, n) : n);
  const selfOrigin = own.find((o) => o === originOf(url));
  if (!zarr) return guardOf(url, { zarr: false, maxBytes: cap(H5AD_MAX_BYTES), selfOrigin, blocked: v.blocked });
  if (!v.meta) throw new Error('No consolidated metadata · the viewer reads consolidated stores only');
  let why: string;
  try {
    why = chunkProblem(v.meta);
  } catch (e) {
    why = e instanceof Error ? e.message : 'metadata not readable';
  }
  if (why) throw new Error(`Can't read in the browser · ${why}`);
  return guardOf(url, { maxBytes: cap(PY_RESPONSE_MAX_BYTES), query: v.query ?? '', meta: v.meta, selfOrigin, blocked: v.blocked });
}
