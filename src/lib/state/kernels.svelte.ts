// Running kernels (Settings → Backend, kernel mode; design spec 2026-12-15): the server's sclab kernels as rows ("This
// tab", "In another tab", "Free"), their datasets and idle time, and the actions: Attach (a free one; this tab's kernel
// keeps running), Take over (another tab's: that tab reads "This kernel moved to another tab"), Shut down (asks when
// datasets would close, warns about unsaved ones), Copy kernel ID. Also "Attach to a running kernel?" when a tab without
// a kernel starts one while free sclab kernels run (backend/kernel/running.ts kernelOffer), and the moved / shut down
// states' actions (Take it back, Start new kernel). Words: kernelsText.ts. The listing itself: backend/kernel/running.ts.
import { KernelBackend } from '../backend/kernel/client';
import { kernelOffer, type RunningKernel, type RunningList } from '../backend/kernel/running';
import { dataset } from './dataset.svelte';
import { datasets } from './datasets.svelte';
import { CULL_WARN_MS, KERNELS_TEXT as T } from './kernelsText';
import { log } from './log.svelte';
import { runtime, toErrorInfo } from './runtime.svelte';
import { steps } from './steps.svelte';
import { toasts } from './toasts.svelte';

/** A row as the list shows it. */
export interface KernelRowView {
  id: string;
  tag: RunningKernel['tag'];
  tagText: string;
  /** up to two names, then `more` */
  names: string[];
  more: number;
  /** the datasets' tooltip, one line each */
  tip: string;
  busy: boolean;
  /** line 2: "Idle 12 min · 3.1 GB", "Busy · UMAP", or amber "Shuts down in 12 min" */
  line: string;
  amber: boolean;
  act: 'attach' | 'takeover' | null;
}

export interface KernelConfirm {
  kind: 'attach' | 'takeover' | 'shutdown';
  id: string;
  title: string;
  line: string;
  go: string;
  danger: boolean;
  /** shut down with one unsaved dataset of this tab's kernel: Export… (its record id) */
  exportId: string | null;
}

interface DsView {
  name: string;
  n_obs: number;
  n_vars: number;
  unsaved: boolean;
}

const REFRESH_MS = 60_000;

class KernelsUi {
  list = $state.raw<RunningList | null>(null);
  loading = $state(false);
  error = $state('');
  confirm = $state<KernelConfirm | null>(null);
  /** the row whose ⋯ menu is open */
  menu = $state('');
  /** an action under way (its kernel id) */
  acting = $state('');
  /** "Attach to a running kernel?" on start: the free kernels */
  offer = $state.raw<RunningKernel[] | null>(null);
  now = $state(Date.now());
  private offerResolve: ((id: string | null) => void) | null = null;
  private seq = 0;

  constructor() {
    kernelOffer.choose = (rows) =>
      new Promise<string | null>((resolve) => {
        this.offerResolve?.(null);
        this.offerResolve = resolve;
        this.offer = rows;
      });
  }

  get backend(): KernelBackend | null {
    const b = runtime.backend;
    return b instanceof KernelBackend ? b : null;
  }

  /** List again (Settings → Backend shown, after an action, every minute while shown). */
  async refresh(): Promise<void> {
    const b = this.backend;
    if (!b) {
      this.list = null;
      return;
    }
    const n = ++this.seq;
    this.loading = true;
    try {
      const list = await b.runningKernels();
      if (n !== this.seq) return;
      this.list = list;
      this.error = '';
    } catch (e) {
      if (n === this.seq) this.error = T.failed(toErrorInfo(e).message.split('\n')[0]);
    } finally {
      if (n === this.seq) {
        this.loading = false;
        this.now = Date.now();
      }
    }
  }

  /** While a view shows the list: refresh now and every minute; returns the stop. */
  watch(): () => void {
    void this.refresh();
    const t = setInterval(() => void this.refresh(), REFRESH_MS);
    return () => clearInterval(t);
  }

  /** This tab's datasets in its kernel (the app's records: their names and edit state as this tab shows them). */
  private ownDatasets(): (DsView & { rec: string })[] {
    return datasets.liveRecs.map((r) => {
      const [n_obs, n_vars] = datasets.shapeOf(r);
      return { rec: r.id, name: r.name, n_obs, n_vars, unsaved: datasets.editOf(r) === 'Modified' };
    });
  }

  private datasetsOf(k: RunningKernel): DsView[] {
    if (k.tag === 'this') return this.ownDatasets();
    // the one used last first
    const ds = [...k.datasets].sort((a, b) => Number(b.id === k.active) - Number(a.id === k.active));
    return ds.map((d) => ({ name: d.name, n_obs: d.n_obs, n_vars: d.n_vars, unsaved: d.unsaved }));
  }

  /** The rows as shown: This tab first, then other tabs', then free ones. */
  get rows(): KernelRowView[] {
    const list = this.list;
    if (!list) return [];
    const order = { this: 0, other: 1, free: 2 } as const;
    return [...list.rows]
      .sort((a, b) => order[a.tag] - order[b.tag])
      .map((k) => {
        const ds = this.datasetsOf(k);
        const own = k.tag === 'this';
        const busy = own ? steps.busy || k.busy : k.busy;
        const label = own && steps.busy && steps.job.step ? steps.label(steps.job.step) : '';
        const idleMs = k.lastActivity != null ? Math.max(0, this.now - k.lastActivity) : null;
        const cull = list.cull;
        const left = cull && k.tag === 'free' && !busy && k.connections === 0 && idleMs != null ? cull.idle * 1000 - idleMs : null;
        const amber = left != null && left <= CULL_WARN_MS;
        const memory = own ? (runtime.memory?.used ?? k.memory) : k.memory;
        return {
          id: k.id,
          tag: k.tag,
          tagText: T.tag[k.tag],
          names: ds.slice(0, 2).map((d) => d.name),
          more: Math.max(0, ds.length - 2),
          tip: ds.map((d) => T.dsLine(d.name, d.n_obs, d.n_vars)).join('\n'),
          busy,
          line: busy ? T.busy(label) : amber ? T.cullSoon(left!) : T.idle(idleMs, memory),
          amber: !busy && amber,
          act: k.tag === 'free' ? 'attach' : k.tag === 'other' ? 'takeover' : null,
        };
      });
  }

  /** The header line: "3 running · idle kernels shut down after 2 h". */
  get header(): string {
    const l = this.list;
    return l ? T.count(l.rows.length, l.cull?.idle ?? null) : '';
  }

  /** Why the actions are off now ('' = on). */
  get block(): string {
    if (runtime.switching) return 'A backend switch is under way';
    if (steps.busy) return 'Unavailable while a step runs';
    if (this.acting) return 'Working…';
    return '';
  }

  private row(id: string): RunningKernel | undefined {
    return this.list?.rows.find((r) => r.id === id);
  }

  // ---------------------------------------------------------------- actions

  /** Attach (a free kernel): asks first when this tab's kernel holds datasets. */
  attach(id: string) {
    this.menu = '';
    if (this.block) return;
    if (this.ownDatasets().length && runtime.conn.state === 'connected')
      this.confirm = { kind: 'attach', id, title: T.attachTitle, line: T.attachLine, go: T.attach, danger: false, exportId: null };
    else void this.doAttach(id, false);
  }

  /** Take over (another tab's kernel), and "Take it back" (this tab's kernel moved): always asks. */
  takeOver(id: string) {
    this.menu = '';
    if (this.block) return;
    this.confirm = { kind: 'takeover', id, title: T.takeTitle, line: T.takeLine, go: T.takeOver, danger: false, exportId: null };
  }

  takeBack() {
    const id = this.backend?.kernelId;
    if (id) this.takeOver(id);
  }

  /** Shut down: no datasets, at once; else asks (saved: what closes; unsaved: they're lost, Export… for one of this
   *  tab's). */
  shutDown(id: string) {
    this.menu = '';
    if (this.block) return;
    const k = this.row(id);
    const ds = k ? this.datasetsOf(k) : [];
    if (!ds.length) {
      void this.doShutdown(id);
      return;
    }
    const unsaved = ds.filter((d) => d.unsaved);
    const own = k?.tag === 'this' ? this.ownDatasets().filter((d) => d.unsaved) : [];
    this.confirm = unsaved.length
      ? { kind: 'shutdown', id, title: T.shutTitle, line: T.shutUnsaved(unsaved.map((d) => d.name)), go: T.shutDown, danger: true, exportId: unsaved.length === 1 && own.length === 1 ? own[0].rec : null }
      : { kind: 'shutdown', id, title: T.shutTitle, line: T.shutSaved(ds.map((d) => d.name)), go: T.shutDown, danger: false, exportId: null };
  }

  cancel() {
    this.confirm = null;
  }

  /** The confirm's go button. */
  go() {
    const c = this.confirm;
    this.confirm = null;
    if (!c) return;
    if (c.kind === 'shutdown') void this.doShutdown(c.id);
    else void this.doAttach(c.id, c.kind === 'takeover');
  }

  /** Export… from the shut-down confirm: that dataset's Export dialog (nothing is shut down). */
  exportFirst() {
    const id = this.confirm?.exportId;
    this.confirm = null;
    if (id) void datasets.exportRow(id);
  }

  async doAttach(id: string, takeover: boolean) {
    this.acting = id;
    try {
      await runtime.attachKernel(id, takeover);
    } catch (e) {
      const info = toErrorInfo(e);
      const text = info.type === 'KernelRefused' ? T.attachRefused : T.attachFailed(info.message.split('\n')[0] || info.type);
      toasts.push('error', text);
      log.event(`Kernel · ${text}`);
    } finally {
      this.acting = '';
      void this.refresh();
    }
  }

  async doShutdown(id: string) {
    const b = this.backend;
    if (!b) return;
    this.acting = id;
    try {
      await b.shutdownKernel(id);
      toasts.push('success', T.shutDone);
      log.event(`Kernel · shut down · ${id.slice(0, 8)}`);
    } catch (e) {
      toasts.push('error', T.shutFailed(toErrorInfo(e).message.split('\n')[0]));
    } finally {
      this.acting = '';
      void this.refresh();
    }
  }

  copyId(id: string) {
    this.menu = '';
    try {
      void navigator.clipboard?.writeText(id);
    } catch {
      /* clipboard refused */
    }
    toasts.push('success', T.copied);
  }

  /** "Start new kernel" (moved, shut down): a new kernel for this tab. */
  async startNew() {
    if (this.acting) return;
    this.acting = 'new';
    try {
      await runtime.newKernel();
    } catch (e) {
      toasts.push('error', toErrorInfo(e).message.split('\n')[0]);
    } finally {
      this.acting = '';
    }
  }

  /** The answer to "Attach to a running kernel?": a kernel id, or null (Start new kernel). */
  pick(id: string | null) {
    const r = this.offerResolve;
    this.offerResolve = null;
    this.offer = null;
    r?.(id);
  }

  /** The offer's rows, compact: "pbmc-12k, Bladder" and "Idle 12 min · 3.1 GB". */
  offerRows(): { id: string; names: string; line: string }[] {
    const now = Date.now();
    return (this.offer ?? []).map((k) => ({
      id: k.id,
      names: k.datasets.length ? k.datasets.map((d) => d.name).join(', ') : T.noDatasets,
      line: T.idle(k.lastActivity != null ? now - k.lastActivity : null, k.memory),
    }));
  }

  /** The moved / shut down banner (null: the kernel is fine). */
  get banner(): { title: string; line: string; takeBack: boolean } | null {
    const c = runtime.conn;
    if (c.state === 'moved') return { title: T.moved, line: '', takeBack: true };
    if (c.state !== 'gone') return null;
    const cull = this.backend?.cull;
    const title = c.reason === 'elsewhere' ? T.goneElsewhere : c.reason === 'culled' && cull ? T.goneCulled(cull.idle) : T.shutDone;
    return { title, line: dataset.summary ? T.goneLine : '', takeBack: false };
  }
}

export const kernels = new KernelsUi();
