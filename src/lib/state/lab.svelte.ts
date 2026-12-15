// JupyterLab next to the app and a notebook on the app's kernel (strings: labStrings.ts; the server side: kernel/lab.ts,
// sclab_web.live). The kernel status menu in the top bar (kernel mode, same origin only: a cross-origin kernel's Lab
// URLs would need the token, so the items are hidden there): "Open in JupyterLab" opens Lab on the dataset's folder in
// a new tab; "Open a notebook on this kernel" writes `<dataset>-live.ipynb` next to the dataset (-2, -3 when taken),
// binds it to the app's kernel (a session) and opens it. A server without Lab: both disabled with the reason.
//
// While a notebook shares the kernel: the top bar's tag "Notebook attached" (the sessions API, asked every 15 s and when
// the notebook's code runs), "Kernel busy · notebook running" while its code runs, a job's "Waiting for the notebook"
// while an app call waits for it, a Cancel that asks first (it interrupts the notebook's cell too). A dataset the
// notebook changed (the kernel's `outside` event, or live.check once the notebook's code is done): the app reads the
// summary again (History has the row "Changed outside the app") and says so. The kernel restarted by the notebook: its
// toast, then the data-lost path (state/kernel.svelte.ts).
import { KernelBackend } from '../backend/kernel/client';
import { baseName, createLiveNotebook, folderOf, labTreeUrl, notebookSessions } from '../backend/kernel/lab';
import type { BackendEvent } from '../backend';
import { dataset } from './dataset.svelte';
import { datasets } from './datasets.svelte';
import { LAB } from './labStrings';
import { log } from './log.svelte';
import { runtime, toErrorInfo } from './runtime.svelte';
import { steps } from './steps.svelte';
import { toasts } from './toasts.svelte';

export interface LabItem {
  id: 'lab' | 'notebook';
  label: string;
  /** why it can't be used ('' = it can) */
  disabled: string;
}

/** The kernel menu's Lab items: none in the browser or for a cross-origin kernel; disabled without Lab. */
export function labMenu(o: { kernel: boolean; sameOrigin: boolean; lab: string | null; dataset: boolean }): LabItem[] {
  if (!o.kernel || !o.sameOrigin) return [];
  const why = o.lab ? '' : LAB.noLab;
  return [
    { id: 'lab', label: LAB.openLab, disabled: why },
    { id: 'notebook', label: LAB.openNotebook, disabled: why || (o.dataset ? '' : LAB.noDataset) },
  ];
}

/** A new tab (a window to navigate later, or null when blocked). */
export interface TabLike {
  location: { href: string };
  opener: unknown;
  close(): void;
}

const ATTACHED_POLL_MS = 15_000;

class Lab {
  /** the notebook sharing the app's kernel (its file name); null: none known */
  attached = $state<string | null>(null);
  /** a notebook is being made */
  opening = $state(false);
  /** Cancel of a job while the notebook's code runs: the confirm */
  ask = $state<{ title: string; run: () => void } | null>(null);
  /** tests: how a tab opens (the browser's window.open by default) */
  openTab: (url: string) => TabLike | null = (url) => {
    if (typeof window === 'undefined') return null;
    const w = window.open(url, '_blank');
    if (w) w.opener = null;
    return w as unknown as TabLike | null;
  };
  private timer: ReturnType<typeof setInterval> | null = null;
  private refreshing = false;
  private told: string | null = null;

  /** The kernel backend in use, else null. */
  get kernel(): KernelBackend | null {
    const b = runtime.backend;
    return b instanceof KernelBackend ? b : null;
  }

  get items(): LabItem[] {
    const k = this.kernel;
    return labMenu({ kernel: !!k, sameOrigin: !!k?.sameOrigin, lab: k?.labPath ?? null, dataset: !!dataset.summary });
  }

  /** The kernel's status menu: shown (kernel mode, same origin). */
  get menu(): boolean {
    return this.items.length > 0;
  }

  /** The open dataset's folder under the server root ('' for the root: a URL or S3 source, none). */
  folder(): string {
    const src = dataset.source;
    return src?.kind === 'server' ? folderOf(src.path) : '';
  }

  private datasetName(): string {
    return datasets.current?.name || dataset.summary?.name || 'dataset';
  }

  /** Open in JupyterLab: Lab on the dataset's folder, a new tab. */
  openLab() {
    const lab = this.kernel?.labPath;
    if (!lab) return;
    this.openTab(labTreeUrl(lab, this.folder()));
  }

  /** Open a notebook on this kernel: write it, bind it to the kernel, open it (the tab opens first: a popup blocker
   *  allows only a tab opened by the click itself). Toast "Opened <name> in JupyterLab". */
  async openNotebook(): Promise<string | null> {
    const k = this.kernel;
    const lab = k?.labPath;
    if (!k || !lab || !k.kernelId || this.opening || !dataset.summary) return null;
    this.opening = true;
    const tab = this.openTab('about:blank');
    try {
      const nb = await createLiveNotebook(k.rest, { dir: this.folder(), base: baseName(this.datasetName()), kernelId: k.kernelId, kernelName: k.kernelName, dataset: this.datasetName() });
      const url = labTreeUrl(lab, nb.path);
      if (tab) tab.location.href = url;
      else this.openTab(url);
      this.setAttached(nb.name);
      toasts.push('success', LAB.opened(nb.name));
      log.event(`Kernel · notebook ${nb.path} on this kernel`);
      return nb.path;
    } catch (e) {
      tab?.close();
      toasts.push('error', LAB.openFailed(toErrorInfo(e).message.split('\n')[0]));
      return null;
    } finally {
      this.opening = false;
    }
  }

  /** The notebook sharing the kernel: the tag, and its name in the kernel's History rows (live.notebook). */
  private setAttached(name: string | null) {
    this.attached = name;
    if (name !== this.told && this.kernel && runtime.status === 'ready') {
      this.told = name;
      void runtime.backend.call('live.notebook', { name }).catch(() => {});
    }
  }

  /** Which notebook uses the app's kernel (the sessions API). */
  async refreshAttached(): Promise<void> {
    const k = this.kernel;
    if (!k?.labPath || !k.kernelId || this.refreshing || runtime.conn.state !== 'connected') return;
    this.refreshing = true;
    try {
      const list = await notebookSessions(k.rest, k.kernelId);
      if (this.kernel === k) this.setAttached(list[0]?.name ?? null);
    } catch {
      /* the next poll */
    } finally {
      this.refreshing = false;
    }
  }

  /** Poll the sessions while the kernel serves Lab (started once the app is up; stop() in tests). */
  start() {
    if (this.timer) return;
    this.timer = setInterval(() => void this.refreshAttached(), ATTACHED_POLL_MS);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Cancel of a running job: asks first while the notebook's code runs (it is interrupted too). */
  cancel(label: string, run: () => void) {
    if (!runtime.activity.busy) {
      run();
      return;
    }
    this.ask = { title: LAB.cancelTitle(label), run };
  }

  /** The confirm's Cancel both. */
  cancelBoth() {
    const a = this.ask;
    this.ask = null;
    a?.run();
  }

  /** The confirm's Keep running (and Escape). */
  keep() {
    this.ask = null;
  }

  /** The notebook's code is done: did it change a dataset (the kernel tells too; this covers a missed event)? */
  async check(): Promise<void> {
    void this.refreshAttached();
    if (!this.kernel || !dataset.summary || runtime.status !== 'ready' || steps.busy) return;
    try {
      const r = await runtime.backend.call('live.check', {});
      for (const f of r.found) await this.changed({ type: 'outside', ...f });
    } catch {
      /* an older kernel package, or the kernel went away: nothing to say */
    }
  }

  /** A dataset changed outside the app: the active one's summary read again (History has the row), and a toast. */
  async changed(e: Extract<BackendEvent, { type: 'outside' }>) {
    if (!this.attached) void this.refreshAttached();
    const cur = dataset.summary;
    if (!cur || (cur.live_id && cur.live_id !== e.id)) return; // another live dataset: read again when activated
    const name = this.datasetName();
    try {
      dataset.summary = await runtime.backend.call('dataset.summary', {});
    } catch {
      return;
    }
    // the steps' states, results, tables follow the new data (a failure here leaves them as they were)
    if (!steps.busy) await steps.load().catch(() => {});
    log.event(`${name} · changed outside the app · ${e.changes}`);
    toasts.push('info', LAB.changed(name), null, `lab:outside:${e.id}`);
  }
}

export const lab = new Lab();

runtime.onOutside = (e) => void lab.changed(e);
runtime.onNotebookIdle = () => void lab.check();
runtime.onNotebookBusy = () => {
  if (!lab.attached) void lab.refreshAttached();
};
