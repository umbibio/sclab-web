// One writer of stored data at a time (storage in a folder, storage/moves.ts): a move holds the lock while it runs on the
// page; the worker's calls that read or write stored data (saves, loads, restore points, Files, the steps that read a
// library file) wait meanwhile, and a move waits for the calls under way (a save in Python) before it starts. So the
// page's and the worker's index writes (files.json, index.json) and copies never cross. The Pyodide client calls
// through it (backend/pyodide/client.ts); no Svelte, so the tests drive it directly.

/** The calls that read or write stored data. */
export const STORAGE_METHODS = new Set([
  'snapshot.save',
  'snapshot.restore',
  'snapshot.copy',
  'snapshot.delete',
  'snapshot.annotate',
  'snapshot.export',
  'memory.drop_restore_points',
  'merge.stage',
  's3.save',
  'dataset.start_over',
  'session.replay',
  'session.code',
  'step.run',
  'step.action',
  'step.panel_state',
  'table.preview',
  'gene_table.scan',
  'gene_table.preview',
  'gene_table.make',
]);

export const usesStorage = (method: string) => STORAGE_METHODS.has(method) || method.startsWith('files.');

export class StorageLock {
  private inflight = 0;
  private idle: (() => void)[] = [];
  private gate: Promise<void> | null = null;
  /** the calls waiting for a move to end */
  waiting = 0;
  /** called when `busy` or `waiting` change (the strip's note) */
  onChange: () => void = () => {};

  /** A storage call: waits while a move runs. */
  async call<T>(fn: () => Promise<T>): Promise<T> {
    if (this.gate) {
      this.waiting++;
      this.onChange();
      try {
        while (this.gate) await this.gate;
      } finally {
        this.waiting--;
        this.onChange();
      }
    }
    this.inflight++;
    try {
      return await fn();
    } finally {
      if (--this.inflight === 0) for (const r of this.idle.splice(0)) r();
    }
  }

  /** A move: new storage calls wait from now; it starts once the calls under way have ended (`onWait` meanwhile).
   *  `signal` aborted while it waits (Stop): it gives up its place, the calls held go on, `fn` never runs, and it
   *  rejects with an AbortError. */
  async exclusive<T>(fn: () => Promise<T>, onWait?: () => void, signal?: AbortSignal): Promise<T> {
    const aborted = () => Object.assign(new Error('Canceled'), { name: 'AbortError' });
    while (this.gate) {
      if (signal?.aborted) throw aborted();
      await this.gate;
    }
    if (signal?.aborted) throw aborted();
    let release!: () => void;
    this.gate = new Promise<void>((r) => (release = r));
    this.onChange();
    try {
      if (this.inflight) {
        onWait?.();
        await new Promise<void>((resolve, reject) => {
          const done = () => {
            signal?.removeEventListener('abort', stop);
            resolve();
          };
          const stop = () => {
            this.idle = this.idle.filter((r) => r !== done);
            reject(aborted());
          };
          this.idle.push(done);
          signal?.addEventListener('abort', stop, { once: true });
        });
      }
      if (signal?.aborted) throw aborted();
      return await fn();
    } finally {
      this.gate = null;
      release();
      this.onChange();
    }
  }

  /** a storage call is under way (a save in Python) */
  get busy(): boolean {
    return this.inflight > 0;
  }

  /** a move holds the lock */
  get held(): boolean {
    return this.gate != null;
  }
}

export const storageLock = new StorageLock();
