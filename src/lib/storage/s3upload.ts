// Writing to S3 ("Save to S3"): one object (PutObject, or a multipart upload in parts of 16 MiB or more), a folder of
// files (a .zarr store: small files one PUT each, large ones multipart), HEAD for the overwrite warning, a "New folder"
// marker, deleting what a cancelled or refused save wrote. Requests go to plain object URLs through `opts.fetch` (the
// app's global fetch signs them: storage/s3auth.ts signingFetch), so nothing here sees a credential.
//
// A failed save keeps what it needs to resume (the UploadId and the parts done, or the files done): Retry continues
// from there instead of starting over. Each part is retried a few times before the save gives up as "network lost".
// Cancel (the AbortSignal) aborts the multipart upload and deletes the files a folder upload wrote: nothing written.
import { objectUrl, type FetchLike, type S3Location } from './s3';
import { errorCode } from './s3auth';

const MiB = 2 ** 20;
/** S3's smallest part (all but the last). */
export const MIN_PART = 5 * MiB;
export const DEFAULT_PART = 16 * MiB;
/** S3 allows 10,000 parts per upload. */
const MAX_PARTS = 10_000;

/** Bytes to upload, read a slice at a time (a MEMFS file in the worker; a Buffer in tests). */
export interface ByteSource {
  size: number;
  read(offset: number, length: number): Uint8Array | Promise<Uint8Array>;
}

export interface MultipartState {
  url: string;
  uploadId: string;
  partSize: number;
  /** parts done, in order: number and ETag */
  parts: { n: number; etag: string }[];
}

/** A folder upload: the files written so far (relative paths), and the multipart upload of the file in progress. */
export interface TreeState {
  done: string[];
  current: { rel: string; mp: MultipartState } | null;
}

/** Why a save failed. `network`: the connection dropped (after retries); resumable. `denied`: AccessDenied (no write
 *  permission). `quota`: QuotaExceeded or EntityTooLarge. `expired`: the credentials stopped working (ExpiredToken, or a
 *  signature refused); resumable after reconnecting. `cancelled`: Cancel. */
export type FailKind = 'network' | 'denied' | 'quota' | 'expired' | 'cancelled' | 'other';

export class UploadError extends Error {
  constructor(
    readonly kind: FailKind,
    message: string,
    /** bytes uploaded (parts or files done) when it stopped */
    readonly done: number,
    readonly code?: string,
    /** what Retry resumes from (network, expired) */
    readonly resume?: MultipartState | TreeState,
  ) {
    super(message);
    this.name = 'UploadError';
  }
}

export interface UploadOpts {
  fetch?: FetchLike;
  signal?: AbortSignal;
  /** at least MIN_PART; default 16 MiB, more when needed to stay under 10,000 parts */
  partSize?: number;
  /** attempts per request after the first (default 3) */
  retries?: number;
  /** before retry i (0-based): ms to wait (default 500 · 2^i) */
  backoff?: (i: number) => number;
  /** bytes done so far (after each part or file) */
  onProgress?: (done: number) => void;
  contentType?: string;
}

const fetchOf = (o: UploadOpts): FetchLike => o.fetch ?? ((u, i) => fetch(u, i));
const aborted = (o: UploadOpts) => !!o.signal?.aborted;
const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((res) => {
    if (ms <= 0) return res();
    const t = setTimeout(res, ms);
    signal?.addEventListener('abort', () => (clearTimeout(t), res()), { once: true });
  });

/** Transient: worth retrying the same request. */
const TRANSIENT = new Set(['InternalError', 'ServiceUnavailable', 'SlowDown', 'RequestTimeout', 'RequestTimeoutException']);

export function failKind(status: number, code: string | undefined): FailKind {
  if (code === 'AccessDenied' || code === 'AllAccessDisabled') return 'denied';
  if (code === 'QuotaExceeded' || code === 'EntityTooLarge' || status === 507) return 'quota';
  if (code === 'ExpiredToken' || code === 'TokenRefreshRequired' || code === 'SignatureDoesNotMatch' || code === 'InvalidAccessKeyId' || code === 'InvalidToken') return 'expired';
  if (code === 'RequestTimeTooSkewed') return 'expired';
  if (status === 403) return 'denied';
  return 'other';
}

type Sent = { res: Response; text: string };

/**
 * One request with retries: a dropped connection or a 5xx (InternalError, SlowDown, …) is tried again `retries` times.
 * Returns the response (any status but a transient one). Throws UploadError 'network' (connection lost every time),
 * 'cancelled', or the kind of a transient error that persisted.
 */
async function send(url: string, init: RequestInit, o: UploadOpts, done: number, resume?: () => MultipartState | TreeState | undefined): Promise<Sent> {
  const f = fetchOf(o);
  const tries = 1 + (o.retries ?? 3);
  let last: UploadError | null = null;
  for (let i = 0; i < tries; i++) {
    if (aborted(o)) throw new UploadError('cancelled', 'Upload cancelled', done);
    if (i > 0) await sleep(o.backoff ? o.backoff(i - 1) : 500 * 2 ** (i - 1), o.signal);
    if (aborted(o)) throw new UploadError('cancelled', 'Upload cancelled', done);
    let res: Response;
    try {
      res = await f(url, { ...init, credentials: 'omit', signal: o.signal });
    } catch (e) {
      if (aborted(o) || (e as { name?: string } | null)?.name === 'AbortError') throw new UploadError('cancelled', 'Upload cancelled', done);
      last = new UploadError('network', 'Network lost', done, undefined, resume?.());
      continue;
    }
    const text = await res.text().catch(() => '');
    if (res.ok) {
      // CompleteMultipartUpload can answer 200 with an error in the body
      const err = /<Error[\s>]/.test(text) ? errorCode(text) : null;
      if (!err) return { res, text };
      if (TRANSIENT.has(err.code ?? '')) {
        last = new UploadError('other', `S3 error · ${err.code}`, done, err.code, resume?.());
        continue;
      }
      throw new UploadError(failKind(200, err.code), `S3 error · ${err.code}`, done, err.code, resume?.());
    }
    const code = errorCode(text).code;
    if (res.status >= 500 && res.status !== 507 && (!code || TRANSIENT.has(code) || res.status === 503)) {
      last = new UploadError('network', `HTTP ${res.status}${code ? ` ${code}` : ''}`, done, code, resume?.());
      continue;
    }
    return { res, text };
  }
  throw last ?? new UploadError('network', 'Network lost', done, undefined, resume?.());
}

/** The error a non-2xx answer means. */
async function refused(s: Sent, what: string, done: number, resume?: MultipartState | TreeState): Promise<UploadError> {
  const { code } = errorCode(s.text);
  const kind = failKind(s.res.status, code);
  return new UploadError(kind, `${what} · ${code ?? `HTTP ${s.res.status}`}`, done, code, kind === 'expired' || kind === 'network' ? resume : undefined);
}

/** The part size for `size` bytes: `want` (at least 5 MiB), larger if 10,000 parts would not hold it. */
export function partSizeFor(size: number, want = DEFAULT_PART): number {
  const p = Math.max(MIN_PART, want);
  return Math.max(p, Math.ceil(size / MAX_PARTS / MiB) * MiB);
}

/** Abort a multipart upload (best effort: its parts are freed; an already gone upload is fine). */
export async function abortMultipart(state: Pick<MultipartState, 'url' | 'uploadId'>, f: FetchLike = (u, i) => fetch(u, i)): Promise<void> {
  try {
    await f(`${state.url}?uploadId=${encodeURIComponent(state.uploadId)}`, { method: 'DELETE', credentials: 'omit' });
  } catch {
    // offline: the bucket's lifecycle rules clean it up
  }
}

/**
 * Upload `src` to `url` as a multipart upload, or continue `resume` (its UploadId, its parts done). Parts are sent one
 * at a time, each retried; progress counts finished parts. On Cancel, AccessDenied or a quota error the upload is
 * aborted (nothing written); a dropped connection or expired credentials keep it for Retry (UploadError.resume).
 */
export async function multipartUpload(url: string, src: ByteSource, o: UploadOpts = {}, resume: MultipartState | null = null): Promise<void> {
  const f = fetchOf(o);
  let st: MultipartState;
  if (resume && resume.url === url) st = { ...resume, parts: [...resume.parts] };
  else {
    const s = await send(`${url}?uploads`, { method: 'POST', headers: o.contentType ? { 'content-type': o.contentType } : undefined }, o, 0);
    if (!s.res.ok) throw await refused(s, 'CreateMultipartUpload', 0);
    const id = /<UploadId>([^<]+)<\/UploadId>/.exec(s.text)?.[1];
    if (!id) throw new UploadError('other', 'CreateMultipartUpload · no UploadId', 0);
    st = { url, uploadId: id, partSize: partSizeFor(src.size, o.partSize), parts: [] };
  }
  const q = `uploadId=${encodeURIComponent(st.uploadId)}`;
  const nParts = Math.max(1, Math.ceil(src.size / st.partSize));
  const doneBytes = () => Math.min(src.size, st.parts.length * st.partSize);
  const snap = () => ({ ...st, parts: [...st.parts] });
  const giveUp = async (e: UploadError) => {
    if (e.kind === 'cancelled' || e.kind === 'denied' || e.kind === 'quota' || e.kind === 'other') await abortMultipart(st, f);
    return e.kind === 'network' || e.kind === 'expired' ? new UploadError(e.kind, e.message, doneBytes(), e.code, snap()) : new UploadError(e.kind, e.message, doneBytes(), e.code);
  };
  try {
    o.onProgress?.(doneBytes());
    for (let n = st.parts.length + 1; n <= nParts; n++) {
      const at = (n - 1) * st.partSize;
      const body = await src.read(at, Math.min(st.partSize, src.size - at));
      const s = await send(`${url}?partNumber=${n}&${q}`, { method: 'PUT', body: body as BodyInit }, o, doneBytes(), snap);
      if (!s.res.ok) throw await refused(s, `UploadPart ${n}`, doneBytes(), snap());
      const etag = s.res.headers.get('etag');
      if (!etag) throw new UploadError('other', 'UploadPart · no ETag (the bucket must expose ETag to this site)', doneBytes());
      st.parts.push({ n, etag });
      o.onProgress?.(doneBytes());
    }
    const xml = `<CompleteMultipartUpload>${st.parts.map((p) => `<Part><PartNumber>${p.n}</PartNumber><ETag>${p.etag.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</ETag></Part>`).join('')}</CompleteMultipartUpload>`;
    const s = await send(`${url}?${q}`, { method: 'POST', headers: { 'content-type': 'application/xml' }, body: xml }, o, doneBytes(), snap);
    if (!s.res.ok) throw await refused(s, 'CompleteMultipartUpload', doneBytes(), snap());
  } catch (e) {
    if (e instanceof UploadError) throw await giveUp(e);
    throw e;
  }
}

/** PutObject of a whole (small) body, retried like a part. */
export async function putObject(url: string, body: Uint8Array, o: UploadOpts = {}, done = 0): Promise<void> {
  const s = await send(url, { method: 'PUT', body: body as BodyInit, headers: o.contentType ? { 'content-type': o.contentType } : undefined }, o, done);
  if (!s.res.ok) throw await refused(s, 'PutObject', done);
}

/** One object: a single PUT up to one part's size, else multipart (resumable). */
export async function uploadObject(url: string, src: ByteSource, o: UploadOpts = {}, resume: MultipartState | null = null): Promise<void> {
  if (!resume && src.size <= partSizeFor(src.size, o.partSize)) {
    await putObject(url, await src.read(0, src.size), o);
    o.onProgress?.(src.size);
    return;
  }
  await multipartUpload(url, src, o, resume);
}

export interface TreeFile {
  /** path inside the folder ("X/data/c/0") */
  rel: string;
  src: ByteSource;
}

const keyUrl = (base: string, rel: string) => `${base}/${rel.split('/').map(encodeURIComponent).join('/')}`;

/**
 * A folder of files (a .zarr store) under `base` (the folder's URL, no trailing slash): each file a PUT, or multipart
 * when larger than a part. Continues `resume` (files done, the file in progress). On Cancel, AccessDenied or quota, the
 * files written are deleted again (nothing written); a dropped connection or expired credentials keep them for Retry.
 */
export async function uploadTree(base: string, files: TreeFile[], o: UploadOpts = {}, resume: TreeState | null = null): Promise<void> {
  const f = fetchOf(o);
  const st: TreeState = resume ? { done: [...resume.done], current: resume.current } : { done: [], current: null };
  const sizes = new Map(files.map((x) => [x.rel, x.src.size]));
  const base0 = () => st.done.reduce((s, r) => s + (sizes.get(r) ?? 0), 0);
  const snap = (): TreeState => ({ done: [...st.done], current: st.current });
  o.onProgress?.(base0());
  try {
    for (const file of files) {
      if (st.done.includes(file.rel)) continue;
      const url = keyUrl(base, file.rel);
      const before = base0();
      const sub: UploadOpts = { ...o, onProgress: (d) => o.onProgress?.(before + d) };
      const cur = st.current?.rel === file.rel ? st.current.mp : null;
      try {
        await uploadObject(url, file.src, sub, cur);
      } catch (e) {
        if (e instanceof UploadError && e.resume && 'uploadId' in e.resume) st.current = { rel: file.rel, mp: e.resume };
        throw e;
      }
      st.current = null;
      st.done.push(file.rel);
      o.onProgress?.(base0());
    }
  } catch (e) {
    if (!(e instanceof UploadError)) throw e;
    if (e.kind === 'network' || e.kind === 'expired') throw new UploadError(e.kind, e.message, base0() + (e.done ?? 0), e.code, snap());
    await deleteAll(st.done.map((r) => keyUrl(base, r)), f);
    throw new UploadError(e.kind, e.message, base0(), e.code);
  }
}

/** Give up on a resumable save: abort its multipart upload, delete the files a folder upload wrote. */
export async function discard(base: string, state: MultipartState | TreeState, f: FetchLike = (u, i) => fetch(u, i)): Promise<void> {
  if ('uploadId' in state) return abortMultipart(state, f);
  if (state.current) await abortMultipart(state.current.mp, f);
  await deleteAll(state.done.map((r) => keyUrl(base, r)), f);
}

async function deleteAll(urls: string[], f: FetchLike): Promise<void> {
  for (const u of urls) {
    try {
      await f(u, { method: 'DELETE', credentials: 'omit' });
    } catch {
      // best effort
    }
  }
}

/** HEAD of an object: its size and date, null when there is none (404, or 403 from a bucket that hides missing keys). */
export async function headObject(url: string, f: FetchLike = (u, i) => fetch(u, i)): Promise<{ size: number; modified: string } | null> {
  const res = await f(url, { method: 'HEAD', credentials: 'omit', cache: 'no-store' });
  if (!res.ok) return null;
  const lm = res.headers.get('last-modified');
  const d = lm ? new Date(lm) : null;
  return { size: Number(res.headers.get('content-length')) || 0, modified: d && !isNaN(+d) ? d.toISOString() : '' };
}

/** Every key under `prefix` (no delimiter; all pages). */
export async function listKeys(loc: Pick<S3Location, 'endpoint' | 'bucket' | 'style'>, prefix: string, f: FetchLike = (u, i) => fetch(u, i)): Promise<{ key: string; size: number; modified: string }[]> {
  const root = loc.style === 'path' ? `${loc.endpoint}/${encodeURIComponent(loc.bucket)}` : loc.endpoint;
  const out: { key: string; size: number; modified: string }[] = [];
  let token = '';
  for (let page = 0; page < 1000; page++) {
    const res = await f(`${root}?list-type=2&encoding-type=url&prefix=${encodeURIComponent(prefix)}${token ? `&continuation-token=${encodeURIComponent(token)}` : ''}`, { credentials: 'omit' });
    const xml = await res.text();
    if (!res.ok) throw new UploadError(failKind(res.status, errorCode(xml).code), `ListObjectsV2 · ${errorCode(xml).code ?? res.status}`, 0, errorCode(xml).code);
    const url = /<EncodingType>url<\/EncodingType>/i.test(xml);
    for (const m of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
      const raw = /<Key>([^<]*)<\/Key>/.exec(m[1])?.[1] ?? '';
      const key = url ? decodeURIComponent(raw.replace(/\+/g, ' ')) : raw.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'");
      out.push({ key, size: Number(/<Size>(\d+)<\/Size>/.exec(m[1])?.[1] ?? 0), modified: /<LastModified>([^<]*)<\/LastModified>/.exec(m[1])?.[1] ?? '' });
    }
    token = /<IsTruncated>true<\/IsTruncated>/.test(xml) ? (/<NextContinuationToken>([^<]+)<\/NextContinuationToken>/.exec(xml)?.[1] ?? '') : '';
    if (!token) break;
  }
  return out;
}

/** After replacing a .zarr store: delete the keys under it that the new store does not have (old chunks). */
export async function prune(loc: Pick<S3Location, 'endpoint' | 'bucket' | 'style'>, prefix: string, keep: Set<string>, f: FetchLike = (u, i) => fetch(u, i)): Promise<number> {
  const stale = (await listKeys(loc, prefix, f)).filter((k) => !keep.has(k.key));
  await deleteAll(
    stale.map((k) => objectUrl({ ...loc, prefix: '' }, k.key)),
    f,
  );
  return stale.length;
}

/** "New folder": S3 has none, so an empty `name/` object marks it (as the AWS console does). */
export async function makeFolder(loc: S3Location, name: string, f: FetchLike = (u, i) => fetch(u, i)): Promise<void> {
  const s = await send(objectUrl(loc, `${loc.prefix}${name}/`), { method: 'PUT', body: new Uint8Array(0) as BodyInit }, { fetch: f, retries: 1, backoff: () => 200 }, 0);
  if (!s.res.ok) throw await refused(s, 'PutObject', 0);
}

/** A ByteSource over bytes in memory. */
export const bytesSource = (b: Uint8Array): ByteSource => ({ size: b.byteLength, read: (at, n) => b.subarray(at, at + n) });
