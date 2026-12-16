// The worker's Python queue (Python is single-threaded: one task at a time, in order) and the warm-up after boot:
// dataset.open's imports (sclab_web.warm.MODULES) one module per task, only while no request is queued, with a yield
// to the event loop before each, so a request that arrives waits at most for the module importing now. An open that
// comes mid-warm-up imports the rest itself; the later steps find them imported (no-ops).
// Plain TS (no Svelte, no DOM): the worker, the node checks and time:open use the same code.

/** Python's queue. `user`: a request's Python part (the warm-up waits for these); `add`: internal work. */
export class PyQueue {
  private tail: Promise<unknown> = Promise.resolve();
  private users = 0;

  /** After everything queued; never rejects the queue (the caller gets the rejection). */
  add<T>(task: () => T | Promise<T>): Promise<T> {
    const p = this.tail.then(task);
    this.tail = p.catch(() => {});
    return p;
  }

  /** A request's Python part: counted until it ends (the count drops before the queue moves on). */
  user<T>(task: () => T | Promise<T>): Promise<T> {
    this.users++;
    return this.add(async () => {
      try {
        return await task();
      } finally {
        this.users--;
      }
    });
  }

  /** Requests queued or running. */
  get busy(): boolean {
    return this.users > 0;
  }

  /** Settles once what is queued now has run. */
  drained(): Promise<unknown> {
    return this.tail;
  }
}

/** A macrotask turn: the worker's onmessage runs before the next step (a microtask would not let it). */
export const yieldToEvents = () => new Promise<void>((r) => setTimeout(r, 0));

export interface WarmResult {
  /** steps that ran (an imported module counts, at no cost) */
  steps: number;
  /** ms from start to end, waits for requests included */
  ms: number;
  /** ms in the steps themselves */
  importMs: number;
}

/**
 * Import `names` one per queue task with `step` (a synchronous Python call), each after a yield and only while no
 * request is queued (it waits for them to drain). `stop`: checked before each step.
 */
export async function warmUp(
  names: readonly string[],
  step: (name: string) => unknown,
  q: PyQueue,
  o: { yieldFn?: () => Promise<void>; stop?: () => boolean; onStep?: (name: string) => void } = {},
): Promise<WarmResult> {
  const yieldFn = o.yieldFn ?? yieldToEvents;
  const t0 = performance.now();
  let steps = 0;
  let importMs = 0;
  for (const name of names) {
    await yieldFn();
    while (q.busy) {
      await q.drained();
      await yieldFn();
    }
    if (o.stop?.()) break;
    await q.add(() => {
      const t = performance.now();
      o.onStep?.(name);
      try {
        step(name);
      } catch {
        // a failed import: the open reports it
      }
      importMs += performance.now() - t;
    });
    steps++;
  }
  return { steps, ms: performance.now() - t0, importMs };
}
