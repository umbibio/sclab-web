// One dataset in the embed: the load checks of SPEC.md §2.6 (1 address, 2–4 the store's metadata, 5 size) as a
// state, then the arrays a view needs (cached for the dataset's life: a field changed back costs nothing).
import { checkAddress, open, ZarrError, isNetwork, type Dataset, type Column, type Limits, type FetchLike } from '../../packages/anndata-zarr/src/index';

/** The failed states, by the code `error` posts (§2.9). */
export type FailCode = 'no-src' | 'not-https' | 'blocked' | 'unreachable' | 'timeout' | 'http' | 'not-zarr' | 'not-anndata' | 'too-large';

export type Failure = { code: FailCode; host: string; status?: number; h5ad?: boolean; consolidated?: false; cells?: number; cap?: number };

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

/** A network failure as its state (checks 2–3). */
export function failureOf(e: unknown, host: string): Failure {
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
    const r = await open(url, { blocked: o.blocked, limits: o.limits, fetch: o.fetch });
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

/** Why a read during a view failed: the host stopped answering (Retry), or the data is refused (a cap, a codec). */
export type ReadFailure = { kind: 'network' | 'refused'; name: string };

export function readFailure(e: unknown, name: string): ReadFailure {
  return { kind: e instanceof ZarrError && !isNetwork(e) && e.code !== 'http' ? 'refused' : 'network', name };
}

/** The arrays of one dataset, each read once (a failed read is forgotten, so Retry reads it again). */
export class Arrays {
  private cache = new Map<string, Promise<unknown>>();
  constructor(readonly ds: Dataset) {}

  private once<T>(key: string, f: () => Promise<T>): Promise<T> {
    let p = this.cache.get(key) as Promise<T> | undefined;
    if (!p) {
      p = f();
      this.cache.set(key, p);
      p.catch(() => this.cache.delete(key));
    }
    return p;
  }

  embedding(key: string, dims: [number, number]) {
    return this.once(`e|${key}|${dims}`, () => this.ds.embedding(key, [dims[0] - 1, dims[1] - 1]));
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
