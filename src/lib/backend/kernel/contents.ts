// Files on the Jupyter server through its contents API (docs/contracts/kernel-backends.md): the Server files listing,
// and the backend switch's transfers of a temporary .h5ad (state/backendSwitch.svelte.ts).
//
//   list      GET    api/contents/<dir>?content=1            folders and files of one folder (hidden ones: never)
//   upload    PUT    api/contents/<path>  {type: 'file', format: 'base64', chunk: 1, 2, …, -1, content}
//                                          Jupyter's LargeFileManager: chunk 1 creates the file, the next ones append,
//                                          -1 is the last; the folder is made first (PUT {type: 'directory'})
//   download  GET    files/<path>                             streamed, progress from Content-Length
//   remove    DELETE api/contents/<path>
//
// Auth as every REST call (profile.ts): the token in the Authorization header, or same-origin cookie + X-XSRFToken.
// One exception: a cross-origin download. Jupyter answers no CORS preflight on files/ (only its API handlers do), so
// that GET must be a "simple" request without an Authorization header: the token goes into its query (Jupyter's own
// `?token=`, which its request log redacts), as for the kernel socket. That URL is never logged, shown or put in an
// error. Abort: an AbortSignal; the call rejects with type 'Cancelled' (a partial upload is deleted).
import { BackendError } from '../protocol';
import { restCredentials, restHeaders, restUrl, scrub, type KernelProfile } from './profile';

/** The server folder the backend switch's temporary files go to (under the server root; not hidden: Jupyter's
 *  files/ serves no hidden path). The kernel deletes what it wrote or opened there at the latest when it shuts down. */
export const TEMP_DIR = 'sclab-web-tmp';
/** Upload chunk: 8 MB of file (about 11 MB of base64 JSON per request; Jupyter's body limit is 512 MB). */
export const CHUNK_BYTES = 8 * 2 ** 20;

export interface ContentsEntry {
  name: string;
  /** contents path from the server root ("data/pbmc.h5ad") */
  path: string;
  type: 'directory' | 'file' | 'notebook';
  /** bytes; null for a folder (and when the server doesn't say) */
  size: number | null;
  /** ISO 8601 */
  last_modified: string;
}

export interface Listing {
  path: string;
  dirs: ContentsEntry[];
  files: ContentsEntry[];
}

export interface TransferOptions {
  /** bytes done, of total (0: unknown) */
  onProgress?: (done: number, total: number) => void;
  signal?: AbortSignal;
}

/** What JupyterFiles needs from the page (tests pass their own fetch). */
export interface FilesDeps {
  fetch: typeof fetch;
  /** document.cookie (cookie mode's _xsrf) */
  cookie: () => string;
}

/** "data/My file.h5ad" -> "data/My%20file.h5ad" (each segment encoded, slashes kept). */
export function encodePath(path: string): string {
  return path
    .split('/')
    .filter(Boolean)
    .map((s) => encodeURIComponent(s))
    .join('/');
}

/** base64 of bytes (btoa over a binary string, in slices: no spread of millions of arguments). */
export function toBase64(bytes: Uint8Array): string {
  let bin = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + step) as unknown as number[]);
  return btoa(bin);
}

const cancelled = () => new BackendError({ type: 'Cancelled', message: 'Canceled' });
const isAbort = (e: unknown) => (e as { name?: string })?.name === 'AbortError';

export class JupyterFiles {
  private readonly host: string;

  constructor(
    readonly profile: KernelProfile,
    private readonly deps: FilesDeps,
  ) {
    this.host = new URL(profile.baseUrl).host;
  }

  // ------------------------------------------------------------------ listing

  /** One folder ('' the root): its folders and files by name. */
  async list(dir: string, signal?: AbortSignal): Promise<Listing> {
    const path = encodePath(dir);
    const model = await this.json<{ path?: string; type?: string; content?: unknown }>('GET', `api/contents${path ? `/${path}` : ''}?content=1`, undefined, signal);
    if (model?.type !== 'directory' || !Array.isArray(model.content))
      throw new BackendError({ type: 'KernelHTTPError', message: `Not a folder on ${this.host}: ${dir || '/'}` });
    const entries = (model.content as Record<string, unknown>[]).map(
      (e): ContentsEntry => ({
        name: String(e.name ?? ''),
        path: String(e.path ?? ''),
        type: e.type === 'directory' ? 'directory' : e.type === 'notebook' ? 'notebook' : 'file',
        size: typeof e.size === 'number' ? e.size : null,
        last_modified: String(e.last_modified ?? ''),
      }),
    );
    const byName = (a: ContentsEntry, b: ContentsEntry) => a.name.localeCompare(b.name);
    return {
      path: String(model.path ?? dir),
      dirs: entries.filter((e) => e.type === 'directory').sort(byName),
      files: entries.filter((e) => e.type !== 'directory').sort(byName),
    };
  }

  // ------------------------------------------------------------------ upload

  /** Make a folder (no error when it exists). */
  async mkdir(path: string): Promise<void> {
    await this.json('PUT', `api/contents/${encodePath(path)}`, { type: 'directory' });
  }

  /** Upload `blob` to `path` in chunks (the folder made first). Progress after each chunk. Abort or a failure deletes
   *  the partial file. */
  async upload(path: string, blob: Blob, o: TransferOptions & { chunkBytes?: number } = {}): Promise<void> {
    const step = o.chunkBytes ?? CHUNK_BYTES;
    const dir = path.split('/').slice(0, -1).join('/');
    if (dir) await this.mkdir(dir);
    const total = blob.size;
    const url = `api/contents/${encodePath(path)}`;
    let sent = 0;
    let started = false;
    try {
      o.onProgress?.(0, total);
      for (let i = 1; ; i++) {
        if (o.signal?.aborted) throw cancelled();
        const end = Math.min(total, sent + step);
        const last = end >= total;
        const bytes = new Uint8Array(await blob.slice(sent, end).arrayBuffer());
        started = true;
        await this.json('PUT', url, { type: 'file', format: 'base64', chunk: last ? -1 : i, content: toBase64(bytes) }, o.signal);
        sent = end;
        o.onProgress?.(sent, total);
        if (last) return;
      }
    } catch (e) {
      if (started) await this.remove(path).catch(() => {});
      throw isAbort(e) || o.signal?.aborted ? cancelled() : e;
    }
  }

  // ------------------------------------------------------------------ download

  /** The URL of files/<path> and how to fetch it (see the top: a cross-origin token goes into the query). */
  private fileRequest(path: string): { url: string; init: RequestInit } {
    const p = this.profile;
    const url = new URL(restUrl(p, `files/${encodePath(path)}`));
    const init: RequestInit = { method: 'GET', cache: 'no-store', credentials: restCredentials(p) };
    if (p.auth.kind === 'token' && p.auth.token) {
      if (p.sameOrigin) init.headers = { Authorization: `token ${p.auth.token}` };
      else url.searchParams.set('token', p.auth.token);
    }
    return { url: url.href, init };
  }

  /** Download files/<path>, streamed (progress against Content-Length). */
  async download(path: string, o: TransferOptions = {}): Promise<Blob> {
    const { url, init } = this.fileRequest(path);
    let res: Response;
    try {
      res = await this.deps.fetch(url, { ...init, signal: o.signal });
    } catch (e) {
      if (isAbort(e) || o.signal?.aborted) throw cancelled();
      throw new BackendError({ type: 'KernelUnreachable', message: `Can't reach the Jupyter server at ${this.host}` });
    }
    if (!res.ok) throw await this.httpError(res, `files/${path}`);
    const total = Number(res.headers.get('Content-Length')) || 0;
    const parts: Uint8Array<ArrayBuffer>[] = [];
    let done = 0;
    o.onProgress?.(0, total);
    try {
      if (!res.body) {
        const b = new Uint8Array(await res.arrayBuffer());
        parts.push(b);
        done = b.length;
      } else {
        const reader = res.body.getReader();
        for (;;) {
          if (o.signal?.aborted) {
            void reader.cancel().catch(() => {});
            throw cancelled();
          }
          const { done: end, value } = await reader.read();
          if (end) break;
          parts.push(value as Uint8Array<ArrayBuffer>);
          done += value.length;
          o.onProgress?.(done, total);
        }
      }
    } catch (e) {
      if (isAbort(e) || o.signal?.aborted) throw cancelled();
      if (e instanceof BackendError) throw e;
      throw new BackendError({ type: 'KernelHTTPError', message: `Download from ${this.host} broke off · ${scrub(String((e as Error)?.message ?? e), this.profile)}` });
    }
    if (total && done !== total) throw new BackendError({ type: 'KernelHTTPError', message: `Download from ${this.host} incomplete · ${done} of ${total} bytes` });
    return new Blob(parts, { type: 'application/x-hdf5' });
  }

  // ------------------------------------------------------------------ delete

  /** Delete a file (gone already: fine). */
  async remove(path: string): Promise<void> {
    await this.json('DELETE', `api/contents/${encodePath(path)}`, undefined, undefined, true);
  }

  // ------------------------------------------------------------------ REST

  private async json<T>(method: string, path: string, body?: unknown, signal?: AbortSignal, missingOk = false): Promise<T | null> {
    let res: Response;
    try {
      res = await this.deps.fetch(restUrl(this.profile, path), {
        method,
        headers: restHeaders(this.profile, this.deps.cookie()),
        credentials: restCredentials(this.profile),
        cache: 'no-store',
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        ...(signal ? { signal } : {}),
      });
    } catch (e) {
      if (isAbort(e) || signal?.aborted) throw cancelled();
      throw new BackendError({ type: 'KernelUnreachable', message: `Can't reach the Jupyter server at ${this.host}` });
    }
    if (res.status === 404 && missingOk) return null;
    if (!res.ok) throw await this.httpError(res, decodeURIComponent(path.replace(/\?.*$/, '')));
    if (res.status === 204) return null;
    const text = await res.text();
    return (text ? JSON.parse(text) : null) as T | null;
  }

  /** An HTTP error as a BackendError without the token: auth, not found, the disk full (DiskFull), else the status. */
  private async httpError(res: Response, what: string): Promise<BackendError> {
    if (res.status === 401 || res.status === 403)
      return new BackendError({ type: 'KernelAuth', message: this.profile.auth.kind === 'cookie' ? `Not logged in to the Jupyter server at ${this.host}` : `The Jupyter server at ${this.host} refused the token` });
    let detail = '';
    try {
      const j = (await res.json()) as { message?: unknown; reason?: unknown };
      detail = String(j.message || j.reason || '');
    } catch {
      /* not JSON */
    }
    detail = scrub(detail.split('\n')[0], this.profile);
    if (res.status === 507 || /no space left|disk quota|ENOSPC|EDQUOT/i.test(detail))
      return new BackendError({ type: 'DiskFull', message: "the server's disk is full" });
    if (res.status === 404) return new BackendError({ type: 'NotFound', message: `Not on the Jupyter server at ${this.host}: ${scrub(what, this.profile)}` });
    return new BackendError({ type: 'KernelHTTPError', message: `Jupyter server at ${this.host} · HTTP ${res.status}${detail ? ` · ${detail}` : ''}` });
  }
}
