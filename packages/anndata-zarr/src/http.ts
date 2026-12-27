// The reader's only way out: GET (and a HEAD fallback for a shard's size) with no credentials, no referrer, no cache
// reuse without revalidation, no redirects; a timeout per request; every response body read with a byte cap (the
// announced Content-Length first, then the bytes as they arrive) and counted against the view's byte budget.
import { refused, ZarrError } from './errors';

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

/** Bytes received for one view; `add` refuses past `max`. */
export class Budget {
  used = 0;
  requests = 0;
  constructor(readonly max: number) {}
  add(n: number) {
    this.used += n;
    if (this.used > this.max) throw refused('view-bytes', `more than ${this.max} bytes for one view`);
  }
}

export interface HttpContext {
  fetch: FetchLike;
  timeoutMs: number;
  maxRequestBytes: number;
  budget: Budget;
  signal?: AbortSignal;
}

/** A byte range: [start, end] inclusive, or the last `suffix` bytes. */
export type Range = { start: number; end: number } | { suffix: number };

/** The request options every request carries (docs: README.md, "Requests"). */
export const REQUEST_INIT: Readonly<RequestInit> = Object.freeze({
  method: 'GET',
  mode: 'cors',
  credentials: 'omit',
  referrerPolicy: 'no-referrer',
  cache: 'no-cache',
  redirect: 'error',
});

/** The request's timer: limits.timeoutMs until the answer starts, then the same as the longest pause in its body
 *  (a large chunk on a slow link takes as long as it takes, a stalled one fails). */
function withTimeout(ctx: HttpContext): { signal: AbortSignal; done: () => void; timedOut: () => boolean; alive: () => void } {
  const ac = new AbortController();
  let late = false;
  const fire = () => {
    late = true;
    ac.abort();
  };
  let t = setTimeout(fire, ctx.timeoutMs);
  const outer = ctx.signal;
  const onAbort = () => ac.abort();
  if (outer) {
    if (outer.aborted) ac.abort();
    else outer.addEventListener('abort', onAbort, { once: true });
  }
  return {
    signal: ac.signal,
    done: () => {
      clearTimeout(t);
      outer?.removeEventListener('abort', onAbort);
    },
    timedOut: () => late,
    alive: () => {
      clearTimeout(t);
      t = setTimeout(fire, ctx.timeoutMs);
    },
  };
}

function failure(e: unknown, timedOut: boolean, ctx: HttpContext, url: string): ZarrError {
  if (e instanceof ZarrError) return e;
  if (timedOut) return new ZarrError('timeout', `no answer in ${ctx.timeoutMs} ms: ${url}`);
  if (ctx.signal?.aborted) return new ZarrError('aborted', 'aborted');
  return new ZarrError('unreachable', `request failed: ${url}`);
}

/** Read a body with a cap: the announced length first, then the bytes as they arrive. */
async function readCapped(res: Response, cap: number, ctx: HttpContext, alive: () => void = () => {}): Promise<Uint8Array> {
  const announced = Number(res.headers.get('content-length'));
  if (Number.isFinite(announced) && announced > cap) {
    await res.body?.cancel().catch(() => {});
    throw refused('request-bytes', `response of ${announced} bytes over the cap of ${cap}`);
  }
  if (!res.body) {
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.length > cap) throw refused('request-bytes', `response over the cap of ${cap} bytes`);
    ctx.budget.add(buf.length);
    return buf;
  }
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    alive();
    n += value.length;
    if (n > cap) {
      await reader.cancel().catch(() => {});
      throw refused('request-bytes', `response over the cap of ${cap} bytes`);
    }
    try {
      ctx.budget.add(value.length);
    } catch (e) {
      await reader.cancel().catch(() => {});
      throw e;
    }
    parts.push(value);
  }
  if (parts.length === 1) return parts[0];
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

const rangeHeader = (r: Range) => ('suffix' in r ? `bytes=-${r.suffix}` : `bytes=${r.start}-${r.end}`);
const rangeLength = (r: Range) => ('suffix' in r ? r.suffix : r.end - r.start + 1);

/**
 * GET `url` (all of it, or `range`). 404 and 410 give null (a missing key: a chunk of fill values, or no such
 * document). A server that ignores the Range and answers 200 with the whole object is read whole (within the cap)
 * and sliced. `cap`: the body's byte cap (default the context's maxRequestBytes).
 */
export async function get(ctx: HttpContext, url: string, range?: Range, cap = ctx.maxRequestBytes): Promise<Uint8Array | null> {
  if (range && rangeLength(range) > cap) throw refused('request-bytes', `range of ${rangeLength(range)} bytes over the cap of ${cap}`);
  const t = withTimeout(ctx);
  ctx.budget.requests++;
  try {
    const init: RequestInit = { ...REQUEST_INIT, signal: t.signal };
    if (range) init.headers = { Range: rangeHeader(range) };
    const res = await ctx.fetch(url, init);
    t.alive();
    if (res.type === 'opaqueredirect' || res.redirected) throw refused('redirect', `redirected: ${url}`);
    if (res.status === 404 || res.status === 410) {
      await res.body?.cancel().catch(() => {});
      return null;
    }
    if (res.status === 206 && range) {
      const body = await readCapped(res, cap, ctx, t.alive);
      if (body.length !== rangeLength(range) && !('suffix' in range && body.length < range.suffix)) throw new ZarrError('malformed', `range answered with ${body.length} bytes, asked ${rangeLength(range)}`);
      return body;
    }
    if (res.status === 200) {
      // a whole object: as asked, or a server that ignores Range (read whole within the cap, then sliced)
      const body = await readCapped(res, range ? ctx.maxRequestBytes : cap, ctx, t.alive);
      if (!range) return body;
      if ('suffix' in range) return body.subarray(Math.max(0, body.length - range.suffix));
      if (range.end >= body.length) throw new ZarrError('malformed', `range past the end of ${url}`);
      return body.subarray(range.start, range.end + 1);
    }
    await res.body?.cancel().catch(() => {});
    throw new ZarrError('http', `HTTP ${res.status}: ${url}`, { status: res.status });
  } catch (e) {
    throw failure(e, t.timedOut(), ctx, url);
  } finally {
    t.done();
  }
}

/** The object's size from a HEAD (Content-Length is a CORS-safelisted response header); null when not given. */
export async function headSize(ctx: HttpContext, url: string): Promise<number | null> {
  const t = withTimeout(ctx);
  ctx.budget.requests++;
  try {
    const res = await ctx.fetch(url, { ...REQUEST_INIT, method: 'HEAD', signal: t.signal });
    if (res.status === 404 || res.status === 410) return null;
    if (res.status !== 200) throw new ZarrError('http', `HTTP ${res.status}: ${url}`, { status: res.status });
    const n = Number(res.headers.get('content-length'));
    return Number.isFinite(n) && n >= 0 && res.headers.get('content-length') !== null ? n : null;
  } catch (e) {
    throw failure(e, t.timedOut(), ctx, url);
  } finally {
    t.done();
  }
}

/**
 * The last `n` bytes of `url`. A suffix range (`bytes=-n`) is not a CORS-safelisted Range value, so it needs a
 * preflight; a host that allows GET but not the Range header in a preflight fails it. Then the size comes from a HEAD
 * and the bytes from a plain range (safelisted). null: no such object.
 */
export async function getTail(ctx: HttpContext, url: string, n: number): Promise<Uint8Array | null> {
  try {
    return await get(ctx, url, { suffix: n });
  } catch (e) {
    if (!(e instanceof ZarrError) || e.code !== 'unreachable') throw e;
    const size = await headSize(ctx, url);
    if (size === null) throw e;
    if (size < n) throw new ZarrError('malformed', `object of ${size} bytes shorter than its index`);
    return get(ctx, url, { start: size - n, end: size - 1 });
  }
}
