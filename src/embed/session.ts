// One dataset in the embed: the load checks of SPEC.md §2.6 (1 address, 2–4 the store's metadata, 5 size) as a
// state, then the arrays a view needs (cached for the dataset's life: a field changed back costs nothing).
import { TooMany } from './bounds';
import type { TextPart } from './text';
import { LinkRedirectError, URL_ARGS_TEXT, redirectFetch } from '../lib/urlArgs';
import { ByteLru, checkAddress, open, ZarrError, isNetwork, type Dataset, type Column, type Limits, type FetchLike } from '../../packages/anndata-zarr/src/index';

/** The failed states, by the code `error` posts (§2.9). */
export type FailCode = 'no-src' | 'not-https' | 'blocked' | 'unreachable' | 'timeout' | 'http' | 'not-zarr' | 'not-anndata' | 'too-large';

/** `redirect` (code `unreachable`): the address answered with a redirect that isn't followed, in its words. */
export type Failure = { code: FailCode; host: string; status?: number; h5ad?: boolean; consolidated?: false; cells?: number; cap?: number; redirect?: string };

export type Checked = { ok: true; url: string; host: string } | { ok: false; fail: Failure };

/** Check 1: the address, without a request. */
export function checkSrc(src: string | undefined, blocked: readonly string[]): Checked {
  const c = checkAddress(src ?? '', blocked);
  if (c.ok) return { ok: true, url: c.url.href, host: c.host };
  const host = c.host;
  switch (c.why) {
    case 'no-src':
      return { ok: false, fail: { code: 'no-src', host } };
    case 'not-https':
    case 'bad':
      return { ok: false, fail: { code: 'not-https', host } };
    case 'blocked':
      return { ok: false, fail: { code: 'blocked', host } };
    case 'not-zarr':
      return { ok: false, fail: { code: 'not-zarr', host, h5ad: /\.h5ad\/?$/i.test(new URL(src!).pathname) } };
    default:
      return { ok: false, fail: { code: 'no-src', host } };
  }
}

/** A redirect the reader's request refused: the reader's own refusal (no HEAD fallback, never passed to Python), the
 *  host and the words in its message, never an address. `why`: the words alone. */
export class ReaderRedirectError extends ZarrError {
  constructor(
    readonly why: string,
    host: string,
  ) {
    super('refused', URL_ARGS_TEXT.cantReach(host, why), { reason: 'redirect' });
  }
}

/** `f` under the link redirect rule (urlArgs.ts redirectFetch), as the reader takes it. A listed host's answer that
 *  isn't the browser's own stays a failed request (`unreachable`). */
export function readerFetch(f: FetchLike, blocked: readonly string[]): FetchLike {
  const ask = redirectFetch(f, blocked);
  return async (url, init) => {
    try {
      return await ask(url, init);
    } catch (e) {
      if (e instanceof LinkRedirectError && e.message !== URL_ARGS_TEXT.blocked) throw new ReaderRedirectError(e.message, new URL(url).host);
      throw e;
    }
  };
}

/** A network failure as its state (checks 2–3). */
export function failureOf(e: unknown, host: string): Failure {
  if (e instanceof ReaderRedirectError) return { code: 'unreachable', host, redirect: e.why };
  if (e instanceof ZarrError) {
    if (e.code === 'timeout') return { code: 'timeout', host };
    if (e.code === 'http') return { code: 'http', host, status: e.status };
    if (e.code === 'refused' && e.reason === 'address') return { code: 'blocked', host };
    if (isNetwork(e)) return { code: 'unreachable', host };
    return { code: 'not-zarr', host };
  }
  return { code: 'unreachable', host };
}

export type Opened = { ok: true; ds: Dataset } | { ok: false; fail: Failure };

/** Checks 2–5. */
export async function openDataset(url: string, host: string, o: { blocked: readonly string[]; limits?: Partial<Limits>; fetch?: FetchLike }): Promise<Opened> {
  try {
    const fetch = readerFetch(o.fetch ?? ((u, i) => globalThis.fetch(u, i)), o.blocked);
    const r = await open(url, { blocked: o.blocked, limits: o.limits, fetch });
    if (!r.ok) {
      if (r.why === 'not-anndata') return { ok: false, fail: { code: 'not-anndata', host } };
      return { ok: false, fail: { code: 'not-zarr', host, ...(r.why === 'not-consolidated' ? { consolidated: false as const } : {}) } };
    }
    const s = r.dataset.summary;
    if (s.tooLarge) return { ok: false, fail: { code: 'too-large', host, cells: s.nObs } };
    return { ok: true, ds: r.dataset };
  } catch (e) {
    return { ok: false, fail: failureOf(e, host) };
  }
}

export { TooMany } from './bounds';

/** Why a read during a view failed: the host stopped answering (Retry), the data is refused (a cap, a codec), the
 *  host answered with a redirect that isn't followed (`why`), or the plot is over a bound (`text`). */
export type ReadFailure = { kind: 'network' | 'refused'; name: string } | { kind: 'redirect'; name: string; why: string } | { kind: 'limit'; name: string; text: string; parts: TextPart[] };

export function readFailure(e: unknown, name: string): ReadFailure {
  if (e instanceof TooMany) {
    const n = e.column || name;
    const parts = e.parts ?? [{ t: n, mono: true }, { t: ` · ${e.text}` }];
    return { kind: 'limit', name: n, text: parts.map((p) => p.t).join(''), parts };
  }
  if (e instanceof ReaderRedirectError) return { kind: 'redirect', name, why: e.why };
  return { kind: e instanceof ZarrError && !isNetwork(e) && e.code !== 'http' ? 'refused' : 'network', name };
}

/** The arrays of one dataset, each read once (a failed read is forgotten, so Retry reads it again). Reads belong to a
 *  view (`view()`: the dataset's new budget and an AbortController): starting one aborts the last, and a read still
 *  pending from an earlier view is read again rather than shared. */
/** Bytes of reads kept across views (the most recently used; the oldest dropped first). */
export const READ_CACHE_BYTES = 256_000_000;

/** About how many bytes a read's result holds (typed arrays by their length, strings at 2 bytes a character). */
export function bytesOf(v: unknown): number {
  if (ArrayBuffer.isView(v)) return v.byteLength;
  if (typeof v === 'string') return 16 + 2 * v.length;
  if (Array.isArray(v)) return v.reduce((n: number, x) => n + bytesOf(x), 16);
  if (v && typeof v === 'object') return Object.values(v).reduce((n: number, x) => n + bytesOf(x), 16);
  return 8;
}

export class Arrays {
  /** reads done, kept across views within READ_CACHE_BYTES */
  private done: ByteLru<string, unknown>;
  /** reads in progress: handed only to the view that started them */
  private pending = new Map<string, { p: Promise<unknown>; view: number }>();
  private ac: AbortController | null = null;
  private n = 0;
  constructor(
    readonly ds: Dataset,
    maxBytes = READ_CACHE_BYTES,
  ) {
    this.done = new ByteLru(maxBytes, bytesOf);
  }

  /** bytes and reads kept (tests) */
  get kept() {
    return { bytes: this.done.bytes, count: this.done.count };
  }

  /** A new view: aborts the last one's requests. */
  view(): AbortSignal {
    this.ac?.abort();
    this.ac = new AbortController();
    this.n++;
    this.ds.newView(this.ac.signal);
    return this.ac.signal;
  }

  /** Abort the current view's requests (a new address). */
  stop() {
    this.ac?.abort();
  }

  private once<T>(key: string, f: () => Promise<T>): Promise<T> {
    if (this.done.has(key)) return Promise.resolve(this.done.get(key) as T);
    const e = this.pending.get(key);
    if (e && e.view === this.n) return e.p as Promise<T>;
    const p = f();
    const entry = { p: p as Promise<unknown>, view: this.n };
    this.pending.set(key, entry);
    p.then(
      (v) => {
        if (this.pending.get(key) === entry) this.pending.delete(key);
        this.done.set(key, v);
      },
      () => this.pending.get(key) === entry && this.pending.delete(key),
    );
    return p;
  }

  embedding(key: string, dims: [number, number]) {
    return this.once(`e|${key}|${dims}`, () => this.ds.embedding(key, [dims[0] - 1, dims[1] - 1]));
  }
  /** three components (3D): x, y, z */
  embedding3(key: string, dims: [number, number, number]) {
    return this.once(`e|${key}|${dims}`, () => this.ds.embedding(key, [dims[0] - 1, dims[1] - 1, dims[2] - 1]));
  }
  column(name: string): Promise<Column> {
    return this.once(`c|${name}`, () => this.ds.column(name));
  }
  gene(j: number, layer: string | null) {
    return this.once(`g|${j}|${layer ?? ''}`, () => this.ds.gene(j, layer));
  }
  findGene(q: string) {
    return this.once(`f|${q}`, () => this.ds.findGene(q));
  }
}

/** The address Explore opens: `full` when it passes the same check as `src`, else `src`; a .h5ad address passes (the
 *  viewer opens it). Empty when neither passes: no Explore link. */
export function exploreSource(src: string | undefined, full: string | undefined, blocked: readonly string[]): string {
  const pass = (a: string | undefined) => {
    if (!a) return '';
    const c = checkAddress(a, blocked);
    if (c.ok) return c.url.href;
    return c.why === 'not-zarr' ? a.trim() : '';
  };
  return pass(full) || pass(src);
}
