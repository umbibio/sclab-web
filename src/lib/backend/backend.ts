// The Backend interface the UI talks to. Implementations: PyodideBackend (Web Worker),
// MockBackend (no Python, for UI work), KernelBackend (a Jupyter kernel, kernel/client.ts).
import type { StoredCopies } from '../storage/copies';
import type { S3Auth } from '../storage/s3auth';
import type { BackendEvent, EnvInfo, Method, ParamsOf, ResultOf } from './protocol';

export type BackendKind = 'pyodide' | 'kernel' | 'mock';

export interface CallOptions {
  /** progress/log events tied to this call */
  onEvent?: (e: BackendEvent) => void;
}

export interface Backend {
  readonly kind: BackendKind;
  /** The mock's browser copies, in place of this origin's storage (storage/copies.ts listStoredCopies). */
  storedCopies?(): Promise<StoredCopies>;
  /** Where stored data goes (storage/place.ts): the connected folder's sclab folder and the active place. The browser
   *  backend's worker gets the handle; others keep their own storage. */
  setStorageRoot?(folder: FileSystemDirectoryHandle | null, active: 'browser' | 'folder', name: string): void;
  /** Shown in the top bar: "Pyodide" or "Kernel · host:port". */
  readonly label: string;
  /** True when Cancel can interrupt running Python (needs cross-origin isolation). */
  readonly canInterrupt: boolean;

  /** Start the runtime. Boot events go to `onEvent`. Resolves when Python and sclab are loaded. */
  boot(onEvent: (e: BackendEvent) => void): Promise<EnvInfo>;

  call<M extends Method>(method: M, params: ParamsOf<M>, opts?: CallOptions): Promise<ResultOf<M>>;

  /** Ask running Python to stop (KeyboardInterrupt), and abort a running table download (table.upload). The call
   *  rejects with type 'Cancelled'. Python: no-op if !canInterrupt. */
  cancel(): void;

  /** Abort the running `packages.install` (its downloads): the call rejects with type 'Cancelled', nothing is installed. */
  cancelInstall(): void;

  /** The credentialed S3 buckets the host side signs requests to (dataset downloads, Zarr reads, tables, uploads). Kept
   *  across restarts. Never passed to Python. */
  setS3Auth(list: S3Auth[]): void;

  /** Abort the running `s3.save` upload: the call rejects with type 'Cancelled', nothing is written. */
  cancelUpload(): void;

  /**
   * Hard stop: discard the runtime and start a fresh one. Pending calls reject with type
   * 'Stopped'. The caller restores state (e.g. reopens the dataset) after it resolves.
   */
  stop(onEvent: (e: BackendEvent) => void): Promise<EnvInfo>;

  /** Global events not tied to a call (memory, stray logs, the kernel connection). Returns an unsubscribe function. */
  subscribe(fn: (e: BackendEvent) => void): () => void;

  /** Secrets the backend holds (the kernel token), redacted from bug reports. */
  secrets?(): string[];

  /** Discard the runtime for good (another backend took over): the worker ends, a kernel the app started is shut down.
   *  Pending calls reject with type 'Stopped'. */
  dispose?(): Promise<void>;
}
