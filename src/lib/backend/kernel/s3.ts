// S3 with a Jupyter kernel (docs/contracts/kernel-backends.md "S3 with a kernel"): files move between the bucket and
// the kernel machine, the credentials stay in this browser. The browser signs short-lived URLs (SigV4 query auth,
// storage/s3auth.ts presign; X-Amz-Security-Token for temporary credentials) and hands them to the kernel, which
// downloads (dataset.fetch_url, dataset.fetch_files) or uploads (s3.put_object, s3.put_parts) with them. A multipart
// upload is the browser's own: it starts it (CreateMultipartUpload), signs the UploadPart URLs PART_BATCH at a time
// as the kernel asks for more (each s3.put_parts call returns the ETags of its batch), completes or aborts it.
//
// A presigned URL is a secret too: it goes into a kernel call's params and nowhere else (not History, not the dataset's
// recorded source, not the session log; the kernel never puts one into an error). An expired link is signed again once
// and the transfer continues (a download from where it stopped, an upload from the part that failed); expiring again
// is the error: 'LinkExpired' ("Download link expired"), or an upload failure of kind 'link' ("Upload link expired").
import type { CallOptions } from '../backend';
import { authFor, presign, type S3Auth } from '../../storage/s3auth';
import type { FetchLike } from '../../storage/s3';
import { abortMultipart, failKind, partSizeFor, refused, send, UploadError, type MultipartState } from '../../storage/s3upload';
import { BackendError, type BackendEvent, type KernelPutFailure, type Method, type ParamsOf, type ResultOf, type StagedFile } from '../protocol';

/** Seconds a URL handed to the kernel stays valid. It has to outlast one kernel call: a whole download, or a batch of
 *  PART_BATCH parts (8 × 16 MiB). An expired one is signed again once (see above). */
export const KERNEL_PRESIGN_SECONDS = 3600;
/** UploadPart URLs signed per s3.put_parts call. */
export const PART_BATCH = 8;

export type KernelRpc = <M extends Method>(method: M, params: ParamsOf<M>, opts?: CallOptions) => Promise<ResultOf<M>>;

const TEMP = 'sclab-web-tmp';

/** A random hex id: the kernel names a download's temp file by it, so the second try after an expired link continues
 *  the same file. */
export function newKey(): string {
  return Array.from(globalThis.crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** `url` as the kernel gets it: presigned (`method`) when it is in a credentialed bucket, else as it is. */
export function signFor(auths: readonly S3Auth[], url: string, method = 'GET', now?: Date): Promise<string> {
  const a = authFor(auths, url);
  return a ? presign(a, url, method, KERNEL_PRESIGN_SECONDS, now) : Promise.resolve(url);
}

const isType = (e: unknown, ...types: string[]) => e instanceof BackendError && types.includes(e.type);

/** The temp path the kernel uses for download `key` (kernel.py fetch_url / fetch_files): to drop it after a failure. */
function tempOf(key: string, name: string | null): string {
  if (name == null) return `${TEMP}/${key}`;
  const m = /(\.[^./\\]+)$/.exec(name);
  return `${TEMP}/${key}${m ? m[1] : '.h5ad'}`;
}

/**
 * Download to the kernel through signed URLs: one file (`url`), or a folder's files (an mtx folder: each under the name
 * sclab reads). `sign` gives the URL the kernel gets (signFor; asked again for the second try). The kernel's progress
 * events reach `opts.onEvent`. An expired link: signed again once, the download continues; a second expiry or any
 * other failure drops what the kernel kept and throws (types 'LinkExpired', 'Unreachable', 'HTTPError', 'Cancelled').
 */
export async function fetchSigned(
  rpc: KernelRpc,
  sign: (url: string) => Promise<string>,
  src: ({ url: string } | { files: { name: string; url: string; bytes?: number }[] }) & { name: string; trusted: boolean },
  opts?: CallOptions,
): Promise<StagedFile> {
  const key = newKey();
  const one = 'url' in src;
  for (let attempt = 0; ; attempt++) {
    try {
      if (one) return await rpc('dataset.fetch_url', { url: await sign(src.url), name: src.name, key, trusted: src.trusted }, opts);
      const files = await Promise.all(src.files.map(async (f) => ({ name: f.name, url: await sign(f.url), ...(f.bytes ? { bytes: f.bytes } : {}) })));
      return await rpc('dataset.fetch_files', { files, name: src.name, key, trusted: src.trusted }, opts);
    } catch (e) {
      if (isType(e, 'LinkExpired') && attempt === 0) continue;
      // the kernel keeps a download whose link expired (for the second try): it is not coming
      if (isType(e, 'LinkExpired')) await rpc('dataset.drop_temp', { path: tempOf(key, one ? src.name : null) }).catch(() => {});
      throw e;
    }
  }
}

/** What an upload from the kernel needs. `fetch` is the browser's (Create, Complete and Abort are its own requests; it
 *  signs requests to `auth`'s bucket). */
export interface KernelUpload {
  rpc: KernelRpc;
  auth: S3Auth;
  fetch: FetchLike;
  /** the file on the kernel (a contents path in its temp folder) */
  path: string;
  size: number;
  /** the object's plain URL */
  url: string;
  partSize?: number;
  contentType?: string;
  signal: AbortSignal;
  /** bytes done (after each part, and before the first) */
  onProgress: (done: number) => void;
  /** the kernel calls' own progress events (bytes as they are sent) */
  onEvent?: (e: BackendEvent) => void;
  /** signing time (tests) */
  now?: () => Date;
}

/** A failed PUT of the kernel as the browser path's UploadError. */
function putError(f: KernelPutFailure, what: string, done: number, resume?: MultipartState): UploadError {
  const code = f.code ?? undefined;
  if (f.kind === 'expired') return new UploadError('link', 'Upload link expired', done, code, resume);
  if (f.kind === 'network') return new UploadError('network', f.status ? `HTTP ${f.status}${code ? ` ${code}` : ''}` : 'Network lost', done, code, resume);
  const kind = failKind(f.status ?? 0, code);
  return new UploadError(kind, `${what} · ${code ?? `HTTP ${f.status}`}`, done, code, kind === 'expired' || kind === 'network' ? resume : undefined);
}

/**
 * Upload the kernel's file `u.path` to `u.url` as storage/s3upload.ts uploadObject does from the browser (the same part
 * size, failure kinds, resume state and messages): a single PUT up to one part's size, else a multipart upload, or
 * continue `resume`. The browser creates, completes and aborts the multipart upload; the kernel PUTs the parts, a batch
 * of PART_BATCH presigned UploadPart URLs per call. Cancel (`u.signal`; the caller also interrupts the kernel's PUT)
 * aborts the multipart upload: nothing written. A dropped connection, expired credentials or an expired link keep the
 * upload for Retry (UploadError.resume).
 */
export async function uploadFromKernel(u: KernelUpload, resume: MultipartState | null = null): Promise<void> {
  const now = u.now ?? (() => new Date());
  const sign = (url: string) => presign(u.auth, url, 'PUT', KERNEL_PRESIGN_SECONDS, now());
  const kcall = async <M extends Method>(method: M, params: ParamsOf<M>, done: number): Promise<ResultOf<M>> => {
    if (u.signal.aborted) throw new UploadError('cancelled', 'Upload canceled', done);
    try {
      return await u.rpc(method, params, u.onEvent ? { onEvent: u.onEvent } : undefined);
    } catch (e) {
      if (u.signal.aborted || isType(e, 'Cancelled', 'KeyboardInterrupt')) throw new UploadError('cancelled', 'Upload canceled', done);
      throw e;
    }
  };

  if (!resume && u.size <= partSizeFor(u.size, u.partSize)) {
    u.onProgress(0);
    for (let resigned = false; ; resigned = true) {
      const r = await kcall('s3.put_object', { path: u.path, url: await sign(u.url), content_type: u.contentType ?? 'application/octet-stream', base: 0, total: u.size }, 0);
      if (!r.failed) break;
      if (r.failed.kind === 'expired' && !resigned) continue;
      throw putError(r.failed, 'PutObject', 0);
    }
    u.onProgress(u.size);
    return;
  }

  const o = { fetch: u.fetch, signal: u.signal };
  let st: MultipartState;
  if (resume && resume.url === u.url) st = { ...resume, parts: [...resume.parts] };
  else {
    const s = await send(`${u.url}?uploads`, { method: 'POST', headers: u.contentType ? { 'content-type': u.contentType } : undefined }, o, 0);
    if (!s.res.ok) throw await refused(s, 'CreateMultipartUpload', 0);
    const id = /<UploadId>([^<]+)<\/UploadId>/.exec(s.text)?.[1];
    if (!id) throw new UploadError('other', 'CreateMultipartUpload · no UploadId', 0);
    st = { url: u.url, uploadId: id, partSize: partSizeFor(u.size, u.partSize), parts: [] };
  }
  const q = `uploadId=${encodeURIComponent(st.uploadId)}`;
  const nParts = Math.max(1, Math.ceil(u.size / st.partSize));
  const doneBytes = () => Math.min(u.size, st.parts.length * st.partSize);
  const snap = () => ({ ...st, parts: [...st.parts] });
  const keep = (k: string) => k === 'network' || k === 'expired' || k === 'link';
  try {
    u.onProgress(doneBytes());
    const resigned = new Set<number>();
    while (st.parts.length < nParts) {
      const first = st.parts.length + 1;
      const batch = Array.from({ length: Math.min(PART_BATCH, nParts - first + 1) }, (_, i) => first + i);
      const urls = await Promise.all(batch.map((n) => sign(`${u.url}?partNumber=${n}&${q}`)));
      const r = await kcall('s3.put_parts', { path: u.path, part_size: st.partSize, parts: batch.map((n, i) => ({ n, url: urls[i] })), base: doneBytes(), total: u.size }, doneBytes());
      for (const p of r.parts) {
        if (!p.etag) throw new UploadError('other', 'UploadPart · no ETag (the bucket must expose ETag)', doneBytes());
        st.parts.push({ n: p.n, etag: p.etag });
      }
      u.onProgress(doneBytes());
      if (r.failed) {
        // an expired link: signed again once for that part (the batch goes on from it)
        if (r.failed.kind === 'expired' && !resigned.has(r.failed.n)) {
          resigned.add(r.failed.n);
          continue;
        }
        throw putError(r.failed, `UploadPart ${r.failed.n}`, doneBytes(), snap());
      }
    }
    const xml = `<CompleteMultipartUpload>${st.parts.map((p) => `<Part><PartNumber>${p.n}</PartNumber><ETag>${p.etag.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</ETag></Part>`).join('')}</CompleteMultipartUpload>`;
    const s = await send(`${u.url}?${q}`, { method: 'POST', headers: { 'content-type': 'application/xml' }, body: xml }, o, doneBytes(), snap);
    if (!s.res.ok) throw await refused(s, 'CompleteMultipartUpload', doneBytes(), snap());
  } catch (e) {
    if (e instanceof UploadError) {
      if (!keep(e.kind)) await abortMultipart(st, u.fetch);
      throw keep(e.kind) ? new UploadError(e.kind, e.message, doneBytes(), e.code, e.resume ?? snap()) : new UploadError(e.kind, e.message, doneBytes(), e.code);
    }
    // the kernel failed (it restarted, the file is gone, …): nothing to resume
    await abortMultipart(st, u.fetch);
    throw e;
  }
}
