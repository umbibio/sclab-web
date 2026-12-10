// Files on the Jupyter server through its contents API (docs/contracts/kernel-backends.md): the Server files listing,
// and the backend switch's transfers of a temporary .h5ad (state/backendSwitch.svelte.ts).
//
//   list      GET    api/contents/<dir>?content=1            folders and files of one folder (hidden ones: never)
//   upload    PUT    api/contents/<path>  {type: 'file', format: 'base64', chunk: 1, 2, …, -1, content}
//                                          Jupyter's LargeFileManager: chunk 1 creates the file, the next ones append,
//                                          -1 is the last; the folder is made first (PUT {type: 'directory'})
//   remove    DELETE api/contents/<path>
//
// Auth as every REST call (profile.ts): the token in the Authorization header, or same-origin cookie + X-XSRFToken;
// never in a URL. A download (server → browser) doesn't use Jupyter's files/: that handler answers no CORS preflight, so
// a cross-origin page could only reach it with the token in the query. The kernel reads the file in pieces over the
// comm instead (KernelBackend.download, `dataset.read_file`). Abort: an AbortSignal; the call rejects with type
// 'Cancelled' (a partial upload is deleted).
import { BackendError, type LostCause } from '../protocol';
import { diagnose, type ReachProbe } from './diagnose';
import { lapseError, lapseOf } from './jupyter';
import { restCredentials, restHeaders, restUrl, scrub, type KernelProfile } from './profile';

/** The server folder the backend switch's temporary files go to (under the server root; not hidden: Jupyter's
 *  contents API refuses hidden paths). The kernel deletes what it wrote or opened there at the latest when it shuts down. */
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
  /** does anything answer at a URL (diagnose.ts); null: can't tell */
  reach?: ReachProbe;
  /** a JupyterHub lapse (signed out, the server stopped) seen here: the kernel connection ends with it */
  onLapse?: (cause: LostCause, message: string) => void;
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
      // nothing readable (diagnose.ts): cross-origin, an error answer (a wrong token's 403, a 404) reads like this too
      const cause = this.profile.sameOrigin ? 'unreachable' : await diagnose(this.profile, this.deps.fetch, this.deps.reach);
      if (cause === 'unreadable' && missingOk) return null;
      throw this.failure(cause);
    }
    const lapse = await lapseOf(this.profile, res, this.deps.fetch, this.deps.cookie);
    if (lapse) {
      const err = lapseError(lapse);
      this.deps.onLapse?.(lapse, err.message);
      throw err;
    }
    if (res.status === 404 && missingOk) return null;
    if (!res.ok) throw await this.httpError(res, decodeURIComponent(path.replace(/\?.*$/, '')));
    if (res.status === 204) return null;
    const text = await res.text();
    return (text ? JSON.parse(text) : null) as T | null;
  }

  /** A request that got nothing readable, by its cause. */
  private failure(cause: Awaited<ReturnType<typeof diagnose>>): BackendError {
    if (cause === 'token') return new BackendError({ type: 'KernelAuth', message: `The Jupyter server at ${this.host} refused the token` });
    if (cause === 'origin') return new BackendError({ type: 'KernelOrigin', message: `The Jupyter server at ${this.host} doesn't allow this page` });
    if (cause === 'unreadable') return new BackendError({ type: 'KernelHTTPError', message: `Jupyter server at ${this.host} · the request failed · no readable answer` });
    return new BackendError({ type: 'KernelUnreachable', message: `Can't reach the Jupyter server at ${this.host}` });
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
