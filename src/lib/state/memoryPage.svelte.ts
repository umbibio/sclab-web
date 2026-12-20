// Settings › Memory (docs/contracts/packages-memory.md §2): the backend's memory.report, read when the page opens and
// every 10 s while it is visible (MemorySection drives the timer), and its actions: Unload a dataset held in memory (the
// Datasets page's Unload with its asks and toast), Keep latest only (restore points; asked first), Clear (caches; at
// once). Keep latest only and Clear toast "Freed 0.3 GB"; each action reads the report again.
import type { MemoryReport } from '../backend';
import { dropConfirm, MEM_TEXT, memRows, type MemRow } from '../memory';
import { datasets } from './datasets.svelte';
import { runtime, toErrorInfo } from './runtime.svelte';
import { toasts } from './toasts.svelte';

const firstLine = (s: string) => s.split('\n')[0];

class MemoryPage {
  report = $state<MemoryReport | null>(null);
  /** the last read failed: why */
  error = $state('');
  /** Keep latest only asks first: the confirm is open */
  asking = $state(false);
  /** an action running */
  busy = $state(false);
  /** the backend the report came from (a switch reads it again) */
  private gen = -1;
  private reading: Promise<void> | null = null;

  /** Read memory.report again (one read at a time: a call while one runs waits for it). */
  refresh(): Promise<void> {
    if (this.reading) return this.reading;
    const gen = runtime.gen;
    if (gen !== this.gen) this.report = null;
    this.reading = (async () => {
      try {
        const r = await runtime.backend.call('memory.report', {});
        if (runtime.gen !== gen) return;
        this.report = r;
        this.gen = gen;
        this.error = '';
      } catch (e) {
        if (runtime.gen === gen) this.error = firstLine(toErrorInfo(e).message);
      } finally {
        this.reading = null;
      }
    })();
    return this.reading;
  }

  get kernel(): boolean {
    return this.report ? this.report.environment === 'kernel' : runtime.backend.kind === 'kernel';
  }

  /** "Browser memory" or "Kernel memory" */
  get label(): string {
    return this.kernel ? MEM_TEXT.kernel : MEM_TEXT.browser;
  }

  get rows(): MemRow[] {
    return this.report ? memRows(this.report, (id) => this.recOf(id)?.name ?? null) : [];
  }

  /** the app's record of a dataset in memory (by its id there) */
  recOf(id: string) {
    return datasets.list.find((d) => datasets.liveOf(d) === id) ?? (this.report?.datasets.find((d) => d.id === id)?.active ? datasets.current : undefined);
  }

  /** why Unload is off for a dataset ('' = on): the Datasets page's rule */
  unloadBlock(id: string): string {
    const r = this.recOf(id);
    return r ? datasets.unloadBlock(r) : 'Not in this session';
  }

  /** Unload: the Datasets page's (unsaved changes or no source ask first; "Unloaded … · … freed"). */
  unload(id: string) {
    const r = this.recOf(id);
    if (!r || datasets.unloadBlock(r)) return;
    void datasets.unload(r.id)?.then(() => this.refresh());
  }

  /** Keep latest only's line (the confirm). */
  get confirmText(): string {
    return dropConfirm(this.report?.restore.count ?? 0);
  }

  ask() {
    this.asking = true;
  }

  cancel() {
    this.asking = false;
  }

  async keepLatest() {
    this.asking = false;
    await this.act(() => runtime.backend.call('memory.drop_restore_points', { keep_latest: true }));
  }

  async clearCaches() {
    await this.act(() => runtime.backend.call('memory.clear_caches', {}));
  }

  private async act(run: () => Promise<{ freed: number }>) {
    if (this.busy) return;
    this.busy = true;
    try {
      const res = await run();
      this.freed(res.freed);
    } catch (e) {
      toasts.push('error', firstLine(toErrorInfo(e).message));
    } finally {
      this.busy = false;
    }
  }

  private freed(bytes: number) {
    toasts.push('success', MEM_TEXT.freed(bytes));
    void this.refresh();
  }
}

export const memoryPage = new MemoryPage();
