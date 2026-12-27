// The reader's only way out: GET (and a HEAD fallback for a shard's size) with no credentials, no referrer, no cache
// reuse without revalidation, no redirects; a few requests in flight at once; a timeout per request (an idle one and a
// deadline); every response body read with a byte cap (the announced Content-Length first, then the bytes as they
// arrive) and counted against the view's budget (bytes, decoded bytes, requests).
import { refused, ZarrError } from './errors';

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

/** One view's budget: bytes received (`add`), bytes decoded (`addDecoded`), requests (`request`); each refuses past
 *  its cap. */
export class Budget {
  used = 0;
  decoded = 0;
  requests = 0;
  constructor(
    readonly max: number,
    readonly maxDecoded = Infinity,
    readonly maxRequests = Infinity,
  ) {}
  add(n: number) {
    this.used += n;
    if (this.used > this.max) throw refused('view-bytes', `more than ${this.max} bytes for one view`);
  }
  /** Decoded bytes, counted before the requests that bring them. */
  addDecoded(n: number) {
    if (this.decoded + n > this.maxDecoded) throw refused('decoded-bytes', `more than ${this.maxDecoded} decoded bytes for one view`);
    this.decoded += n;
  }
  /** Whether `n` more requests fit. */
  fits(n: number) {
    return this.requests + n <= this.maxRequests;
  }
  request() {
    if (this.requests + 1 > this.maxRequests) throw refused('requests', `more than ${this.maxRequests} requests for one view`);
    this.requests++;
  }
}

/** At most `max` requests in flight; the others wait their turn (or their signal). */
export class Gate {
  private active = 0;
  private queue: (() => void)[] = [];
  constructor(readonly max: number) {}
  async enter(signal?: AbortSignal): Promise<void> {
    if (this.active < this.max) {
      this.active++;
      return;
    }
    await new Promise<void>((res, rej) => {
      const go = () => {
        signal?.removeEventListener('abort', stop);
        this.active++;
        res();
      };
      const stop = () => {
        const i = this.queue.indexOf(go);
        if (i >= 0) this.queue.splice(i, 1);
        rej(new ZarrError('aborted', 'aborted'));
      };
      if (signal?.aborted) return stop();
      signal?.addEventListener('abort', stop, { once: true });
      this.queue.push(go);
    });
  }
  leave() {
    this.active--;
    const next = this.queue.shift();
    if (next) next();
  }
}

export interface HttpContext {
  fetch: FetchLike;
  timeoutMs: number;
  deadlineMs: number;
  maxRequestBytes: number;
  budget: Budget;
  gate: Gate;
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

/** The request's timers: limits.timeoutMs until the answer starts, then the same as the longest pause in its body (a
 *  large chunk on a slow link takes as long as it takes, a stalled one fails); and limits.requestDeadlineMs for all of
 *  it (a host that sends a byte now and then fails too). */
function withTimeout(ctx: HttpContext): { signal: AbortSignal; done: () => void; timedOut: () => 'idle' | 'deadline' | null; alive: () => void } {
  const ac = new AbortController();
  let late: 'idle' | 'deadline' | null = null;
  const fire = (why: 'idle' | 'deadline') => () => {
    late ??= why;
    ac.abort();
  };
  let t = setTimeout(fire('idle'), ctx.timeoutMs);
  const deadline = setTimeout(fire('deadline'), ctx.deadlineMs);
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
      clearTimeout(deadline);
      outer?.removeEventListener('abort', onAbort);
    },
    timedOut: () => late,
    alive: () => {
      clearTimeout(t);
      t = setTimeout(fire('idle'), ctx.timeoutMs);
    },
  };
}

function failure(e: unknown, timedOut: 'idle' | 'deadline' | null, ctx: HttpContext, url: string): ZarrError {
  if (e instanceof ZarrError) return e;
  if (timedOut === 'deadline') return new ZarrError('timeout', `not done in ${ctx.deadlineMs} ms: ${url}`);
  if (timedOut) return new ZarrError('timeout', `no answer in ${ctx.timeoutMs} ms: ${url}`);
  if (ctx.signal?.aborted) return new ZarrError('aborted', 'aborted');
  return new ZarrError('unreachable', `request failed: ${url}`);
}

/** Read a body with a cap: the announced length first, then the bytes as they arrive. */
async function readCapped(res: Response, cap: number, ctx: HttpContext, alive: () => void = () => {}, signal?: AbortSignal): Promise<Uint8Array> {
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
  // the timers' abort ends the body too, whatever fetch made it
  const stop = () => void reader.cancel().catch(() => {});
  signal?.addEventListener('abort', stop, { once: true });
  try {
    return await readParts(reader, cap, ctx, alive, signal);
  } finally {
    signal?.removeEventListener('abort', stop);
  }
}

async function readParts(reader: ReadableStreamDefaultReader<Uint8Array>, cap: number, ctx: HttpContext, alive: () => void, signal?: AbortSignal): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    if (signal?.aborted) throw new Error('aborted'); // failure() says why: a timer or the caller
    const { done, value } = await reader.read();
    if (signal?.aborted) throw new Error('aborted'); // failure() says why: a timer or the caller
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
  // a read that has failed (or a view that was left) asks for nothing more
  if (ctx.signal?.aborted) throw new ZarrError('aborted', 'aborted');
  ctx.budget.request();
  await ctx.gate.enter(ctx.signal);
  const t = withTimeout(ctx);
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
      const body = await readCapped(res, cap, ctx, t.alive, t.signal);
      if (body.length !== rangeLength(range) && !('suffix' in range && body.length < range.suffix)) throw new ZarrError('malformed', `range answered with ${body.length} bytes, asked ${rangeLength(range)}`);
      return body;
    }
    if (res.status === 200) {
      // a whole object: as asked, or a server that ignores Range (read whole within the cap, then sliced)
      const body = await readCapped(res, range ? ctx.maxRequestBytes : cap, ctx, t.alive, t.signal);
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
    ctx.gate.leave();
  }
}

/** The object's size from a HEAD (Content-Length is a CORS-safelisted response header); null when not given. */
export async function headSize(ctx: HttpContext, url: string): Promise<number | null> {
  if (ctx.signal?.aborted) throw new ZarrError('aborted', 'aborted');
  ctx.budget.request();
  await ctx.gate.enter(ctx.signal);
  const t = withTimeout(ctx);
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
    ctx.gate.leave();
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
