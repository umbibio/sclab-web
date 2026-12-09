// Settings → Storage → "Python runtime" (LayoutB.dc.html "Runtime cache", approved 2026-12-09): the runtime cache this
// device holds (backend/pyodide/runtimeCache.ts; its real Cache Storage size), whether the browser keeps it
// (storagePersist), and Clear. Clear is safe while Python runs (the runtime is in memory; the next start downloads it
// again), not while a runtime download runs (the boot's, or a package install's). Shown with a Jupyter kernel too.
import { clearStored, storedBytes } from '../backend/pyodide/runtimeCache';
import { fmtSize } from './clock.svelte';
import { packages } from './packages.svelte';
import { runtime } from './runtime.svelte';
import { storagePersist } from './storagePersist.svelte';
import { toasts } from './toasts.svelte';

const cacheStorage = (): CacheStorage | null => (typeof caches !== 'undefined' ? caches : null);

class RuntimeStore {
  /** bytes stored; null until read */
  bytes = $state<number | null>(null);
  private seq = 0;
  /** Cache Storage (tests swap in a fake) */
  caches: () => CacheStorage | null = cacheStorage;

  /** A runtime download is running: the browser runtime's boot download, or a package install in it. */
  get downloading(): boolean {
    if (runtime.backend.kind === 'kernel') return false;
    return runtime.phases.download.status === 'running' || packages.installing;
  }

  /** "54 MB on this device" | "Nothing stored"; '' until read */
  get line(): string {
    if (this.bytes === null) return '';
    return this.bytes > 0 ? `${fmtSize(this.bytes)} on this device` : 'Nothing stored';
  }

  /** the muted line under it (none when nothing is stored): persist() granted, else false or null */
  get status(): { text: string; kept: boolean } | null {
    if (!this.bytes) return null;
    return storagePersist.persisted === true ? { text: 'Kept on this device', kept: true } : { text: 'The browser can clear it when space runs low', kept: false };
  }

  get canClear(): boolean {
    return !!this.bytes && !this.downloading;
  }

  /** Clear's title: why it is disabled during a download */
  get clearTitle(): string {
    return this.downloading ? 'Wait for the download to finish' : '';
  }

  /** Read the size again (Settings opened, a download ended). */
  async refresh(): Promise<void> {
    const seq = ++this.seq;
    const n = await storedBytes(this.caches());
    if (seq === this.seq) this.bytes = n;
  }

  async clear(): Promise<void> {
    if (!this.canClear) return;
    const before = this.bytes ?? 0;
    this.seq++; // a read running now must not bring the old size back
    try {
      await clearStored(this.caches());
    } catch {
      /* what was deleted is gone; read below */
    }
    this.bytes = await storedBytes(this.caches());
    toasts.push('info', `Runtime cache cleared · next start downloads ${fmtSize(before)}`);
  }
}

export const runtimeStore = new RuntimeStore();
