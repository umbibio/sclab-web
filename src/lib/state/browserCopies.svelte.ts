// The Datasets page's "In this browser" section and Settings → Storage's line of it: the browser copies read from storage
// (storage/copies.ts), not the session's list, and whether the browser keeps them. Open and Delete are the session's
// (state/datasets.svelte.ts); Download is the .h5ad export of the stored copy.
import { sizeText } from '../memory';
import { BROWSER_TEXT as T, listStoredCopies, type StoredCopies, type StoredCopy } from '../storage/copies';
import { datasets } from './datasets.svelte';
import { runtime, toErrorInfo } from './runtime.svelte';
import { requestPersistent } from './storagePersist.svelte';
import { steps } from './steps.svelte';
import { storagePlace } from './storagePlace.svelte';
import { toasts } from './toasts.svelte';

/** "Dec 20, 14:02" */
export function savedText(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
}

class BrowserCopies {
  /** null: not read yet */
  data = $state.raw<StoredCopies | null>(null);
  error = $state<string | null>(null);
  /** the section is open */
  open = $state(true);
  /** the row whose ⋯ menu is open */
  menu = $state<string | null>(null);
  private seq = 0;
  /** where the copies are read from: this origin's storage, or the mock's */
  read: () => Promise<StoredCopies> = () => runtime.backend.storedCopies?.() ?? listStoredCopies();
  /** the connected folder was read with the last refresh (its copies are in `copies`) */
  folderRead = $state(false);
  /** the folder whose copies the last refresh read ('' none): its entries are keyed by it */
  folderKey = '';

  async refresh(): Promise<void> {
    const seq = ++this.seq;
    try {
      // browser storage's copies, then the folder's (storage/folderCopies.ts; none while it can't be read)
      const own = await this.read();
      const read = storagePlace.granted;
      const key = storagePlace.key;
      const read_ = await storagePlace.folderCopies();
      // the folder changed while it was read (Stop using, another folder): its copies are no longer listed
      const same = storagePlace.key === key;
      const folder = same ? read_ : [];
      // both places may hold a copy of one id (a copy, a move that found one there): each is listed with its place
      const data: StoredCopies = { ...own, copies: [...folder, ...own.copies].sort((a, b) => b.saved_at.localeCompare(a.saved_at)) };
      if (seq !== this.seq) return;
      this.folderRead = read && same && storagePlace.granted;
      this.folderKey = storagePlace.key;
      this.data = data;
      this.error = null;
    } catch (e) {
      if (seq !== this.seq) return;
      this.data = null;
      this.error = T.readError(toErrorInfo(e).message);
    }
  }

  get copies(): StoredCopy[] {
    return this.data?.copies ?? [];
  }

  /** "3 datasets · 2.1 GB of 290 GB" ('' not read) */
  get usage(): string {
    const d = this.data;
    if (!d) return '';
    const size = d.usage_bytes != null && d.quota_bytes != null ? T.usage(sizeText(d.usage_bytes), sizeText(d.quota_bytes)) : null;
    return [T.count(d.copies.filter((c) => c.place !== 'folder').length), ...(size ? [size] : [])].join(' · ');
  }

  /** "Keep them": ask the browser to keep this site's storage */
  async keep(): Promise<void> {
    const ok = await requestPersistent();
    if (ok && this.data) this.data = { ...this.data, persisted: true };
    toasts.push(ok ? 'success' : 'warning', ok ? T.granted : T.refused);
  }

  name(c: StoredCopy): string {
    return c.name ?? T.unnamed;
  }

  toggleMenu(id: string) {
    this.menu = this.menu === id ? null : id;
  }

  /** Why Open is off ('' on). */
  openBlock(c: StoredCopy): string {
    const used = datasets.sessionOf(c.id);
    if (used && used.id === datasets.currentId) return 'Already open';
    return datasets.block;
  }

  get downloadBlock(): string {
    return steps.exportCopyBlock;
  }

  get deleteBlock(): string {
    return steps.busy || steps.queueHold ? datasets.block : '';
  }

  openCopy(c: StoredCopy) {
    this.menu = null;
    if (!this.openBlock(c)) void datasets.openStored(c);
  }

  /** "Download .h5ad": the stored copy itself, as Export… of a dataset kept in browser storage. */
  async download(c: StoredCopy): Promise<void> {
    this.menu = null;
    if (this.downloadBlock) return;
    const used = datasets.sessionOf(c.id);
    const own = used && datasets.copyOf(used.id);
    await steps.exportH5ad(own || { id: c.id, dir: 'datasets', name: used?.name ?? c.name ?? 'dataset', done: () => {} });
    void this.refresh();
  }

  askDelete(c: StoredCopy) {
    this.menu = null;
    if (!this.deleteBlock) datasets.askDeleteCopy(c);
  }
}

export const browserCopies = new BrowserCopies();
