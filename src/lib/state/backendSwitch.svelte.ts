// Switching backends with a dataset open (HANDOFF "Jupyter kernel connection"; LayoutB.dc.html beRequest, beMove,
// beFallOpen, beSwitch, beSwitchBare, dsDlg): runtime.switchBackend(target) asks `backendSwitch.request(from, to)` before
// it swaps, and calls `backendSwitch.afterSwitch(to)` once `runtime.backend === to`.
//
// The move (decided by the user 2026-12-08): the dataset travels as a temporary .h5ad, so History, results and stored
// selections arrive as they are and nothing recomputes. One job, "Moving to Jupyter kernel" / "Moving to the browser":
//   to the kernel   (Loading into memory) → Saving <name> (dataset.export_h5ad in the worker) → Uploading to the kernel ·
//                   120 of 240 MB (contents API, chunked, into sclab-web-tmp/) → Opening in the kernel (dataset.open of the
//                   server path, then dataset.drop_temp)
//   to the browser  (Loading into memory) → Saving <name> (dataset.save_temp on the kernel) → Size check (dataset.inspect of
//                   the temp file, judged against the browser's 4 GB) → Downloading from the server · … (dataset.read_file) →
//                   Opening in the browser (staged as a local file)
// The dataset keeps its source link (dataset.open `origin`: the generated code still reads the original file). Cancel
// aborts the transfer or interrupts the backend that runs: "Switch canceled · pbmc stays in the browser".
//
// The fallback, when the move fails or is too large for the browser: "Couldn't move pbmc · <reason>", then reopen from
// the source in the other backend and replay History ("Replaying 2/6 · PCA"), stored selections carried over by
// remapping their ids (selection.masks from the old backend, selection.store in the new one, the ids in the replayed
// params rewritten). A URL source is probed from the destination first ("Checking source…"; source.probe on the kernel,
// fetch here; PROBE_SECONDS each). A replay step that fails stops the replay: the data is as of the step before, the
// failure is a History attempt. No source, or one the destination can't read: Export… or Switch without it.
import { followedResponse, linkGet } from '../urlArgs';
import type { Backend, DatasetInfo, DatasetOrigin, DatasetSource, DatasetSummary, HistoryEntry, StagedFile } from '../backend';
import { BackendError } from '../backend';
import { KernelBackend } from '../backend/kernel/client';
import { TEMP_DIR } from '../backend/kernel/contents';
import { gb, memoryLimit, setMemoryLimit, WASM_LIMIT } from '../sizing';
import { verdict, type Verdict } from '../ui/sizecheck/verdict';
import { fmtSize } from './clock.svelte';
import { dataset, inspectParams, plainSource } from './dataset.svelte';
import { carryFiles, checkEntryFiles, usedFiles } from './files.svelte';
import { isUsesR, replayRest, rMethods } from './rMethods.svelte';
import { FILES_TEXT, replayRefusal } from '../files';
import { datasets } from './datasets.svelte';
import { log } from './log.svelte';
import { s3conn } from './s3conn.svelte';
import { serverFiles } from './serverFiles.svelte';
import { steps } from './steps.svelte';
import { toasts } from './toasts.svelte';
import { offerDownload, REPLAY_DL_TEXT, replayDownloadFor, replayGoOn, type ReplayDownload } from './replayDownload';
import { toErrorInfo } from './runtime.svelte';
import { ui } from './ui.svelte';
import { workflows } from './workflows.svelte';

/** A source probe's timeout (each request: HEAD, then a 1-byte GET where HEAD is refused). */
export const PROBE_SECONDS = 4;
/** The moved .h5ad is gzip-compressed (dataset.export_h5ad, dataset.save_temp): about a third of the dataset's size in
 *  memory (dataset.bytes), which is what the confirm's "about N" estimates. */
export const TRANSFER_RATIO = 1 / 3;
/** Steps whose results can differ slightly after a replay in the other backend (LayoutB KC_DIFF), by History step. */
export const DIFF: Record<string, string> = { cluster: 'Leiden', leiden: 'Leiden', umap: 'UMAP' };

/** Can the destination read the open dataset's source: 'ok' · 'dl' (a Jupyter server file, going to the browser: it is
 *  downloaded, then size-checked) · 'no' (a file in this browser going to the kernel; S3 with credentials this browser
 *  no longer has; an unreachable URL) · 'nosrc' (a merge). S3 with credentials kept here is probed from the kernel
 *  through a presigned URL (KernelBackend signs it), like any URL. */
export type Reach = 'ok' | 'dl' | 'no' | 'nosrc';

export type SwitchDialog =
  | { kind: 'confirm'; bytes: number | null }
  | { kind: 'fallback'; reason: string; reach: Reach | null }
  | { kind: 'size'; file: string; v: Verdict };

export interface DialogButton {
  label: string;
  style: 'primary' | 'secondary' | 'danger';
  disabled?: boolean;
  run: () => void;
}

export interface DialogView {
  title: string;
  line: string;
  notes: string[];
  width: number;
  buttons: DialogButton[];
  /** the size verdict ('size' only) */
  verdict?: Verdict;
  /** a note's link, by the note's text (Export… of a dataset staying in the kernel) */
  links?: Record<string, { label: string; run: () => void }>;
}

export interface SwitchOptions {
  /** start the destination first (Python in the browser, or connect): shown as the job's first line */
  boot?: () => Promise<void>;
}

/** What afterSwitch commits once the runtime uses `to`. */
type Landing =
  | { kind: 'moved' | 'replayed'; to: Backend; from: Backend; summary: DatasetSummary; stop: ReplayStop | null }
  | { kind: 'bare'; to: Backend; from: Backend; id: string; name: string };

interface ReplayStop {
  entry: HistoryEntry;
  label: string;
  /** "data as of <prev>" */
  prev: string;
  error: string;
  /** the toast's text when a library file stopped it ("Replay stopped at scType · markers.csv changed") */
  toast?: string;
  /** the step ran and stays in History (sclab refused its replay after it ran: "replayed with other params than
   *  recorded"): no failed attempt is added, History shows it as it ran */
  landed: boolean;
  /** an entry recorded with an R backend while R is off (sclab dev76 UsesR): goes on from it once R is on */
  resumeR?: () => Promise<void>;
  /** a hosted file not in Files (gene info, specs gene-aliases.md §6): Download, then the rest replays (`resumeDl`) */
  dl?: ReplayDownload;
  resumeDl?: () => Promise<void>;
}

interface Ctx {
  from: Backend;
  to: Backend;
  opts: SwitchOptions;
  name: string;
  resolve: (r: 'switch' | 'cancel') => void;
}

/** A job's cancel state: an aborted transfer, and the backend whose call runs (interrupted on Cancel). */
interface Run {
  ac: AbortController;
  canceled: boolean;
  running: Backend | null;
}

const isKernel = (b: Backend) => b.kind === 'kernel';
const where = (b: Backend) => (isKernel(b) ? 'the kernel' : 'the browser');
const firstLine = (s: string) => s.split('\n')[0];
const isInterrupt = (t: string) => t === 'Cancelled' || t === 'KeyboardInterrupt';
const cancelled = () => new BackendError({ type: 'Cancelled', message: 'Canceled' });

import { fmtCount, sizePair } from '../nb';
export { sizePair };

/** Stored selection ids a value names: every string (or {id}) under a `mask` key, at any depth. */
export function maskIds(v: unknown, out: Set<string> = new Set()): Set<string> {
  if (Array.isArray(v)) for (const x of v) maskIds(x, out);
  else if (v && typeof v === 'object') {
    for (const [k, x] of Object.entries(v)) {
      if (k === 'mask') {
        if (typeof x === 'string') out.add(x);
        else if (x && typeof x === 'object' && typeof (x as { id?: unknown }).id === 'string') out.add((x as { id: string }).id);
      } else maskIds(x, out);
    }
  }
  return out;
}

/** A copy of `v` with each stored selection id under a `mask` key renamed by `map` (others kept). */
export function remapMasks<T>(v: T, map: Record<string, string>): T {
  if (Array.isArray(v)) return v.map((x) => remapMasks(x, map)) as T;
  if (!v || typeof v !== 'object') return v;
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) {
    if (k === 'mask' && typeof x === 'string') out[k] = map[x] ?? x;
    else if (k === 'mask' && x && typeof x === 'object' && typeof (x as { id?: unknown }).id === 'string')
      out[k] = { ...(x as object), id: map[(x as { id: string }).id] ?? (x as { id: string }).id };
    else out[k] = remapMasks(x, map);
  }
  return out as T;
}

/** The entries a replay runs: the successful ones after those the source file itself carried. */
export function replayEntries(history: HistoryEntry[], openHistLen: number): HistoryEntry[] {
  return history.slice(openHistLen).filter((h) => !h.status || h.status === 'success');
}

/** "Leiden, UMAP": what can differ after replaying these entries. */
export function diffNames(entries: HistoryEntry[]): string[] {
  const out: string[] = [];
  for (const h of entries) {
    const x = DIFF[h.step.toLowerCase()];
    if (x && !out.includes(x)) out.push(x);
  }
  return out;
}

/** A URL the browser can read: HEAD, or a 1-byte GET where HEAD is refused; PROBE_SECONDS each. CORS or network
 *  failures count as not reachable. `link`: a link's address, asked as every link request (linkGet). */
export async function probeHere(url: string, fetchFn: typeof fetch = fetch, link = false): Promise<boolean> {
  const once = async (init: RequestInit) => {
    let res = await fetchFn(url, { ...(link ? linkGet(url) : {}), ...init, signal: AbortSignal.timeout(PROBE_SECONDS * 1000) });
    if (link) res = followedResponse(res, url);
    void res.body?.cancel().catch(() => {});
    return res.status;
  };
  try {
    const st = await once({ method: 'HEAD' });
    if (st >= 200 && st < 300) return true;
    if (st !== 403 && st !== 405 && st !== 501) return false;
    const g = await once({ method: 'GET', headers: { Range: 'bytes=0-0' } });
    return g >= 200 && g < 300;
  } catch {
    return false;
  }
}

/** A URL the source reads from (a URL, or a remote 10x mtx folder's matrix), or null. */
function sourceUrl(src: DatasetSource): string | null {
  if (src.kind === 'url') return src.url;
  if (src.kind === 'mtx' && src.files.length && src.files.every((f) => f.url && !f.file)) return src.files.find((f) => f.name.includes('matrix'))?.url ?? src.files[0].url ?? null;
  return null;
}

/** The size check of a file for the browser: the verdict against WebAssembly's 4 GB, whatever backend runs now. */
export function browserVerdict(info: DatasetInfo): Verdict {
  const prev = memoryLimit();
  setMemoryLimit(WASM_LIMIT);
  try {
    return verdict(info, null);
  } finally {
    setMemoryLimit(prev);
  }
}

class BackendSwitch {
  dialog = $state<SwitchDialog | null>(null);
  /** the switch's two backends while it is asked or runs (the dialog's words) */
  private ctx: Ctx | null = null;
  private landing: Landing | null = null;
  /** size dialog: what Open and Cancel do */
  private sizeNext: { open: (() => void) | null; close: () => void } | null = null;
  private probeSeq = 0;

  get busy(): boolean {
    return !!this.ctx;
  }

  /**
   * Switch `from` → `to` with the open dataset: the confirm, then the move, or the fallback. Resolves 'switch' when `to`
   * holds the dataset (or, Switch without it, when the dataset is to be closed): the caller swaps the backend, then calls
   * afterSwitch(to). 'cancel': nothing changed, `from` keeps the dataset. No dataset open: 'switch' at once.
   */
  request(from: Backend, to: Backend, opts: SwitchOptions = {}): Promise<'switch' | 'cancel'> {
    if (!dataset.summary || from === to) return Promise.resolve('switch');
    if (this.ctx || steps.busy) return Promise.resolve('cancel');
    const name = datasets.current?.name ?? dataset.summary.name;
    return new Promise((resolve) => {
      this.ctx = { from, to, opts, name, resolve };
      this.dialog = { kind: 'confirm', bytes: null };
      from
        .call('dataset.bytes', {})
        .then((r) => {
          if (this.dialog?.kind === 'confirm') this.dialog = { kind: 'confirm', bytes: r.bytes };
        })
        .catch(() => {});
    });
  }

  /** The runtime uses `to` now: the dataset the switch brought (summary, steps, results), or none (Switch without it). */
  async afterSwitch(to: Backend): Promise<void> {
    serverFiles.reset();
    const l = this.landing;
    this.landing = null;
    if (!l || l.to !== to) return;
    const toWhere = isKernel(to) ? 'Jupyter kernel' : 'the browser';
    if (l.kind === 'bare') {
      await datasets.discard(l.id);
      toasts.push('success', `Switched to ${toWhere} · ${l.name} closed`);
      return;
    }
    dataset.summary = l.summary;
    dataset.lazy = null;
    // where it lives now: its id in the kernel's memory, or none in the browser
    const cur = datasets.current;
    if (cur) cur.live = l.summary.live_id ?? null;
    steps.dropRestorePoint();
    steps.stale = false;
    if (l.stop && !l.stop.landed) {
      steps.attempts.push({
        at: l.summary.history.length,
        step: l.stop.entry.step,
        ...(l.stop.entry.slot ? { slot: l.stop.entry.slot } : {}),
        params: l.stop.entry.params,
        status: 'failed',
        secs: 0,
        error: l.stop.error,
        time: new Date().toISOString(),
      });
    }
    await steps.load().catch((e) => log.error('steps.list', toErrorInfo(e)));
  }

  // ---------------------------------------------------------------- the dialog

  get view(): DialogView | null {
    const d = this.dialog;
    const c = this.ctx;
    if (!d || !c) return null;
    const toK = isKernel(c.to);
    const title = toK ? 'Switch to Jupyter kernel?' : 'Switch to the browser?';
    const cancel: DialogButton = { label: 'Cancel', style: 'secondary', run: () => this.cancelDialog() };
    if (d.kind === 'confirm') {
      // leaving a kernel: the other datasets in its memory stay there (only this one moves)
      const others = toK ? [] : datasets.liveRecs.filter((r) => r.id !== datasets.currentId);
      const links: Record<string, { label: string; run: () => void }> = {};
      const stay = others.length
        ? [`${fmtCount(others.length, 'other dataset')} ${others.length === 1 ? 'stays' : 'stay'} in the kernel · ${gb(others.reduce((a, r) => a + r.bytes, 0))}`]
        : [];
      for (const r of others.filter((o) => datasets.editOf(o) === 'Modified')) {
        const note = `${r.name} has unsaved changes · they're lost if the kernel stops`;
        stay.push(note);
        links[note] = { label: 'Export…', run: () => this.exportOther(r.id) };
      }
      return {
        title,
        line: `${c.name} moves to ${where(c.to)}${d.bytes ? ` · about ${fmtSize(d.bytes * TRANSFER_RATIO)}` : ''}`,
        notes: toK ? [] : [`Size check first · browser limit ${gb(WASM_LIMIT)}`, ...stay],
        width: 480,
        buttons: [cancel, { label: 'Switch', style: 'primary', run: () => this.startMove() }],
        ...(Object.keys(links).length ? { links } : {}),
      };
    }
    if (d.kind === 'size') {
      return {
        title: `Size check · ${d.file}`,
        line: d.v.head,
        notes: [...d.v.items.map((i) => `${i.name} · ${i.text}`), `Checked against Python in this browser · ${gb(WASM_LIMIT)}`],
        width: 480,
        verdict: d.v,
        buttons: [
          { label: 'Cancel', style: 'secondary', run: () => this.sizeClose() },
          ...(d.v.openOk && this.sizeNext?.open ? [{ label: 'Open', style: 'primary' as const, run: () => this.sizeOpen() }] : []),
        ],
      };
    }
    const why = `Couldn't move ${c.name} · ${d.reason || 'transfer failed'}`;
    const r = d.reach;
    if (r === null || r === 'ok' || r === 'dl') {
      const entries = replayEntries(dataset.summary?.history ?? [], dataset.openHistLen);
      const diff = diffNames(entries);
      const n = `${entries.length} ${entries.length === 1 ? 'step' : 'steps'}`;
      return {
        title,
        line: why,
        notes: r === null ? ['Checking source…'] : [...(diff.length ? [`Results can differ slightly (${diff.join(', ')})`] : []), ...(r === 'dl' ? ['Downloads the source from the server · size check first'] : [])],
        width: 480,
        buttons: [cancel, { label: `Reopen from source and replay ${n}`, style: 'primary', disabled: r === null, run: () => this.startReplay(r === 'dl') }],
      };
    }
    const cur = datasets.current;
    const mod = !!cur && datasets.editOf(cur) === 'Modified';
    return {
      title,
      line: why,
      notes: [r === 'nosrc' ? 'It has no source' : `Its source isn't reachable from ${where(c.to)}`, `Switch without it closes ${c.name}${mod ? ' · changes since the last export are lost' : ''}`],
      width: 480,
      buttons: [
        cancel,
        { label: 'Switch without it', style: mod ? 'danger' : 'secondary', run: () => this.switchBare() },
        { label: 'Export…', style: 'primary', run: () => this.exportFirst() },
      ],
    };
  }

  /** Cancel, Escape or the close button: nothing changes. */
  cancelDialog() {
    if (this.dialog?.kind === 'size') {
      this.sizeClose();
      return;
    }
    this.dialog = null;
    this.finish('cancel');
  }

  private finish(r: 'switch' | 'cancel') {
    const c = this.ctx;
    this.ctx = null;
    this.dialog = null;
    this.sizeNext = null;
    this.probeSeq++;
    c?.resolve(r);
  }

  private sizeClose() {
    const n = this.sizeNext;
    this.sizeNext = null;
    this.dialog = null;
    n?.close();
  }

  private sizeOpen() {
    const n = this.sizeNext;
    this.sizeNext = null;
    this.dialog = null;
    n?.open?.();
  }

  /** Export…: the dataset's export dialog; the switch is off (switch again once it is saved). */
  private exportFirst() {
    const id = datasets.currentId;
    this.finish('cancel');
    void import('./s3save.svelte').then(({ s3save }) => s3save.open(id));
  }

  /** Export… of a dataset staying in the kernel: the switch is off, that dataset becomes current, its Export dialog. */
  private exportOther(id: string) {
    this.finish('cancel');
    void datasets.openExport(id);
  }

  /** Switch without it: the dataset is closed (Not loaded when it has a source; a merge leaves the list). */
  private switchBare() {
    const c = this.ctx;
    const id = datasets.currentId;
    if (!c) return;
    if (id) this.landing = { kind: 'bare', to: c.to, from: c.from, id, name: c.name };
    log.event(`Backend switch · ${c.name} left behind`);
    this.finish('switch');
  }

  /** The fallback dialog: the reason, then whether the destination can read the source (a URL is probed). */
  openFallback(reason: string) {
    const c = this.ctx;
    if (!c) return;
    const src = dataset.source;
    const toK = isKernel(c.to);
    let reach: Reach | null;
    let url: string | null = null;
    if (!src) reach = 'nosrc';
    else if (src.kind === 'server') reach = toK ? 'ok' : 'dl';
    else if (!toK) reach = (url = sourceUrl(src)) ? null : 'ok';
    else if (src.kind === 'file' || src.kind === 'dir') reach = 'no';
    else if (src.kind === 'url' || src.kind === 'mtx') {
      url = sourceUrl(src);
      // S3 with credentials: reachable while this browser has them (it presigns the kernel's URLs); gone after a reload
      // of a session-only connection
      reach = !url || (src.s3 && s3conn.isLost(src.s3)) ? 'no' : null;
    } else reach = 'no';
    this.dialog = { kind: 'fallback', reason, reach };
    log.event(`Backend switch · couldn't move ${c.name} · ${reason}`);
    if (reach !== null || !url) return;
    const seq = ++this.probeSeq;
    const trusted = !(src?.kind === 'url' && src.linked);
    const probe = toK ? c.to.call('source.probe', { url, timeout: PROBE_SECONDS, trusted }).then((r) => r.ok) : probeHere(url, fetch, !trusted);
    void probe
      .catch(() => false)
      .then((ok) => {
        if (seq !== this.probeSeq || this.dialog?.kind !== 'fallback') return;
        this.dialog = { kind: 'fallback', reason, reach: ok ? 'ok' : 'no' };
      });
  }

  // ---------------------------------------------------------------- jobs

  /** A dataset job of the switch: Cancel aborts the transfer and interrupts the backend whose call runs. */
  private beginJob(title: string, cancelNote: string, line: string): { run: Run; t: number } {
    const run: Run = { ac: new AbortController(), canceled: false, running: null };
    const onCancel = () => {
      run.canceled = true;
      run.ac.abort();
      run.running?.cancel();
    };
    const t = steps.beginDatasetJob({ kind: 'backend', title, cancel: true, cancelNote, onCancel }, line);
    return { run, t };
  }

  private line(t: number, text: string, progress: number | null = null) {
    if (!steps.datasetJobIs(t)) return;
    steps.job.lastLine = text;
    steps.job.progress = progress;
  }

  /** `b.call`, interruptible by the job's Cancel. */
  private async call<R>(run: Run, b: Backend, fn: () => Promise<R>): Promise<R> {
    if (run.canceled) throw cancelled();
    run.running = b;
    try {
      return await fn();
    } finally {
      run.running = null;
    }
  }

  /** The library files History names go along ("Moving 3 files · 12 MB"); one that can't is logged, the move goes on
   *  (its steps then find it missing). */
  private async carry(run: Run, t: number, from: Backend, to: Backend, history: HistoryEntry[]) {
    try {
      const list = await usedFiles(from, history);
      if (run.canceled) throw cancelled();
      await carryFiles(from, to, list, (l) => this.line(t, l));
    } catch (e) {
      if (run.canceled) throw cancelled();
      log.error('backend switch · files', toErrorInfo(e));
    }
  }

  private startMove() {
    if (!this.ctx) return;
    this.dialog = null;
    void this.move();
  }

  /** The move: one job (see the top of the file). */
  private async move(resume?: { path: string; bytes: number; origin: DatasetOrigin }) {
    const c = this.ctx!;
    const { from, to } = c;
    const toK = isKernel(to);
    const summary = dataset.summary!;
    const { run, t } = this.beginJob(toK ? 'Moving to Jupyter kernel' : 'Moving to the browser', `${c.name} stays in ${where(from)}`, `Saving ${c.name}`);
    let temp: { path: string; on: KernelBackend } | null = null;
    let opened = false;
    try {
      if (c.opts.boot) {
        this.line(t, toK ? `Connecting to ${(to as KernelBackend).host ?? ''}` : 'Starting Python in the browser');
        await this.call(run, to, c.opts.boot);
      }
      let res: DatasetSummary;
      if (toK) {
        const k = to as KernelBackend;
        if (dataset.lazy) {
          this.line(t, 'Loading into memory');
          const wf = await workflows.refFor(from);
          const s = await this.call(run, from, () => from.call('dataset.load', { workflow: wf }));
          dataset.loaded(s);
        }
        this.line(t, `Saving ${c.name}`);
        const origin = await this.call(run, from, () => from.call('dataset.origin', {}));
        const out = await this.call(run, from, () => from.call('dataset.export_h5ad', {}));
        const blob = new Blob([out.bytes as Uint8Array<ArrayBuffer>], { type: 'application/x-hdf5' });
        const path = `${TEMP_DIR}/${crypto.randomUUID()}.h5ad`;
        temp = { path, on: k };
        this.line(t, `Uploading to the kernel · ${sizePair(0, blob.size)}`, 0);
        await k.files().upload(path, blob, {
          signal: run.ac.signal,
          onProgress: (done, total) => this.line(t, `Uploading to the kernel · ${sizePair(done, total)}`, total ? done / total : null),
        });
        await this.carry(run, t, from, to, summary.history);
        this.line(t, 'Opening in the kernel');
        // the workflow chosen, or Standard where the kernel lacks it (the choice is kept)
        const wf = await workflows.refFor(to);
        res = await this.call(run, to, () =>
          to.call('dataset.open', { staged: { path, name: summary.name, bytes: blob.size }, max_barcodes: null, workflow: wf, origin: { source: origin.source, max_barcodes: origin.max_barcodes, source_format: origin.source_format ?? null } }),
        );
        opened = true;
      } else {
        const k = from as KernelBackend;
        let saved = resume;
        if (!saved) {
          if (dataset.lazy) this.line(t, 'Loading into memory');
          else this.line(t, `Saving ${c.name}`);
          const s = await this.call(run, from, () =>
            from.call('dataset.save_temp', {}, { onEvent: (e) => e.type === 'progress' && this.line(t, `Saving ${c.name}`) }),
          );
          saved = { path: s.path, bytes: s.bytes, origin: { source: s.source, max_barcodes: s.max_barcodes, source_format: s.source_format ?? null } };
          temp = { path: s.path, on: k };
          this.line(t, 'Size check');
          const info = await this.call(run, from, () => from.call('dataset.inspect', { path: s.path }));
          const v = browserVerdict(info);
          if (v.level !== 'ok') {
            // the verdict shows; Open (may run out of memory) goes on, Cancel (or too large) is the fallback
            steps.endDatasetJob();
            const keep = saved;
            const file = `${summary.name.replace(/\.h5ad$/i, '')}.h5ad`;
            this.sizeNext = {
              open: v.openOk ? () => void this.move(keep) : null,
              close: () => {
                void k.call('dataset.drop_temp', { path: keep.path }).catch(() => {});
                this.openFallback('too large for the browser');
              },
            };
            this.dialog = { kind: 'size', file, v };
            return;
          }
        } else temp = { path: saved.path, on: k };
        const sv = saved;
        this.line(t, `Downloading from the server · ${sizePair(0, sv.bytes)}`, 0);
        const blob = await k.download(sv.path, {
          signal: run.ac.signal,
          onProgress: (done, total) => this.line(t, `Downloading from the server · ${sizePair(done, total || sv.bytes)}`, (total || sv.bytes) ? done / (total || sv.bytes) : null),
        });
        await k.call('dataset.drop_temp', { path: sv.path }).catch(() => {});
        temp = null;
        await this.carry(run, t, from, to, summary.history);
        this.line(t, 'Opening in the browser');
        const file = new File([blob], `${summary.name.replace(/\.h5ad$/i, '')}.h5ad`, { type: 'application/x-hdf5' });
        const staged = await this.call(run, to, () => to.call('dataset.stage', { source: { kind: 'file', file } }));
        const wf = await workflows.refFor(to); // Standard where the browser lacks the choice (a kernel plugin's)
        res = await this.call(run, to, () =>
          to.call('dataset.open', { staged: { path: staged.path, name: summary.name, bytes: staged.bytes }, max_barcodes: null, workflow: wf, origin: sv.origin }),
        );
        opened = true;
      }
      if (run.canceled) throw cancelled();
      // the dataset is in memory now: the temp file goes (the kernel would delete it at shutdown anyway)
      if (temp) await to.call('dataset.drop_temp', { path: temp.path }).catch(() => {});
      temp = null;
      steps.endDatasetJob();
      this.landing = { kind: 'moved', to, from, summary: res, stop: null };
      log.event(`${c.name} moved to ${where(to)}`);
      toasts.push('success', `${c.name} moved to ${where(to)}`);
      this.finish('switch');
    } catch (e) {
      const err = toErrorInfo(e);
      if (temp) {
        const tp = temp;
        void tp.on.call('dataset.drop_temp', { path: tp.path }).catch(() => tp.on.files().remove(tp.path).catch(() => {}));
      }
      if (opened) void to.call('dataset.close', {}).catch(() => {});
      steps.endDatasetJob();
      if (run.canceled || isInterrupt(err.type)) {
        log.event(`Backend switch · canceled · ${c.name} stays in ${where(from)}`);
        toasts.push('info', `Switch canceled · ${c.name} stays in ${where(from)}`);
        this.finish('cancel');
        return;
      }
      log.error('backend switch', err);
      this.openFallback(firstLine(err.message) || err.type);
    }
  }

  private startReplay(download: boolean) {
    if (!this.ctx) return;
    this.dialog = null;
    void this.replay(download);
  }

  /** The fallback switch: reopen from the source in `to` and replay History (stored selections remapped). */
  private async replay(download: boolean, downloaded?: StagedFile) {
    const c = this.ctx!;
    const { from, to } = c;
    const toK = isKernel(to);
    const src = dataset.source!;
    const host = (isKernel(to) ? (to as KernelBackend) : (from as KernelBackend)).host ?? '';
    const other = where(from);
    const { run, t } = this.beginJob(toK ? 'Switching to Jupyter kernel' : 'Switching to the browser', `Stays on ${other}`, `Reopening ${c.name}`);
    const history = dataset.summary?.history ?? [];
    const entries = replayEntries(history, dataset.openHistLen);
    let opened = false;
    try {
      // stored selections the History names, from the old backend (carried by id remapping)
      const masks = await from
        .call('selection.masks', {})
        .then((r) => r.masks)
        .catch(() => ({}) as Record<string, number[]>);
      if (c.opts.boot) {
        this.line(t, toK ? `Connecting to ${host}` : 'Starting Python in the browser');
        await this.call(run, to, c.opts.boot);
      }
      let staged = downloaded;
      if (download && !staged && src.kind === 'server') {
        const k = from as KernelBackend;
        const total = src.bytes ?? 0;
        this.line(t, `Downloading ${c.name} from ${host}`, total ? 0 : null);
        const blob = await k.download(src.path, {
          signal: run.ac.signal,
          onProgress: (done, tot) => (tot || total) && this.line(t, `Downloading ${c.name} from ${host} · ${sizePair(done, tot || total)}`, done / (tot || total)),
        });
        this.line(t, 'Size check');
        const file = new File([blob], src.name, { type: 'application/octet-stream' });
        staged = await this.call(run, to, () => to.call('dataset.stage', { source: { kind: 'file', file } }));
        const info = await this.call(run, to, () => to.call('dataset.inspect', inspectParams(staged!)));
        const v = browserVerdict(info);
        if (v.level !== 'ok') {
          steps.endDatasetJob();
          const keep = staged;
          this.sizeNext = {
            open: v.openOk ? () => void this.replay(true, keep) : null,
            close: () => {
              toasts.push('info', `Switch canceled · stays on ${other}`);
              this.finish('cancel');
            },
          };
          this.dialog = { kind: 'size', file: src.name, v };
          return;
        }
      }
      await this.carry(run, t, from, to, history);
      this.line(t, `Reopening ${c.name}`);
      if (!staged) staged = await this.call(run, to, () => to.call('dataset.stage', { source: plainSource(src) }));
      const st = staged;
      const lazy = !!dataset.lazy;
      const wf = await workflows.refFor(to);
      let summary = await this.call(run, to, () =>
        lazy
          ? to.call('dataset.view', { staged: { path: st.path, name: st.name, bytes: st.bytes, ...(st.format ? { format: st.format } : {}) }, workflow: wf })
          : to.call('dataset.open', { staged: { path: st.path, name: st.name, bytes: st.bytes, ...(st.format ? { format: st.format } : {}) }, max_barcodes: dataset.maxBarcodes, workflow: wf }),
      );
      opened = true;
      const ids: Record<string, string> = {};
      let stop: ReplayStop | null = null;
      for (let i = 0; i < entries.length; i++) {
        const e = entries[i];
        const label = steps.historyLabel(e.step, e.slot, e.slot_label);
        this.line(t, `Replaying ${i + 1}/${entries.length} · ${label}`, entries.length ? i / entries.length : null);
        for (const id of maskIds(e.params)) {
          if (ids[id] || !masks[id]) continue;
          ids[id] = (await this.call(run, to, () => to.call('selection.store', { indices: masks[id] }))).id;
        }
        // the library files it names: the destination's copies, or the replay stops here ("changed", "missing")
        const fc = await checkEntryFiles(to, e);
        if (fc.problem) {
          const last = summary.history.at(-1);
          const prev = summary.history.length > dataset.openHistLen && last ? steps.historyLabel(last.step, last.slot, last.slot_label) : 'load';
          // a hosted file not in Files: Download fetches it, then the rest replays on the backend switched to
          const dl = await replayDownloadFor(e, fc.problem);
          const toast = dl ? REPLAY_DL_TEXT.notInFiles(label, dl.what) : FILES_TEXT.replayStopped(label, fc.problem.name, fc.problem.status);
          const rest = entries.slice(i);
          const resumeDl = dl
            ? () =>
                replayGoOn(to, rest, {
                  label: (x) => steps.historyLabel(x.step, x.slot, x.slot_label),
                  map: async (x) => {
                    for (const id of maskIds(x.params)) if (!ids[id] && masks[id]) ids[id] = (await to.call('selection.store', { indices: masks[id] })).id;
                    return remapMasks(x, ids);
                  },
                  done: async (s) => {
                    if (s) dataset.summary = s;
                    await steps.load();
                  },
                })
            : undefined;
          stop = { entry: e, label, prev, error: toast, toast, landed: false, ...(dl && resumeDl ? { dl, resumeDl } : {}) };
          break;
        }
        try {
          summary = await this.call(run, to, () => to.call('session.replay', { entries: [remapMasks(fc.entry, ids)] }));
        } catch (err) {
          const info = toErrorInfo(err);
          if (run.canceled || isInterrupt(info.type)) throw err;
          log.error(`session.replay · ${e.step}`, info);
          // what the data is now: sclab may have run the step before refusing it (other params than recorded)
          const before = summary.history.length;
          summary = (await to.call('dataset.summary', {}).catch(() => null)) ?? summary;
          const last = summary.history.at(-1);
          const prev = summary.history.length > dataset.openHistLen && last ? steps.historyLabel(last.step, last.slot, last.slot_label) : 'load';
          // sclab refused the entry before applying it (a file it read missing or changed, a gene table's source): that
          // is the reason
          const why = replayRefusal(info.message);
          // R off (sclab dev76): "Turn on R methods" goes on with the rest, on the backend switched to
          const rest = entries.slice(i);
          const resumeR = isUsesR(err)
            ? async () => {
                const b = to;
                const s = await replayRest(b, rest, {
                  label: (x) => steps.historyLabel(x.step, x.slot, x.slot_label),
                  map: async (x) => {
                    for (const id of maskIds(x.params)) if (!ids[id] && masks[id]) ids[id] = (await b.call('selection.store', { indices: masks[id] })).id;
                    return remapMasks(x, ids);
                  },
                });
                if (s) dataset.summary = s;
                await steps.load();
              }
            : undefined;
          stop = {
            entry: e,
            label,
            prev,
            error: why ?? `${info.type}: ${firstLine(info.message)}`,
            ...(why ? { toast: FILES_TEXT.replayRefused(label, why) } : {}),
            landed: summary.history.length > before,
            ...(resumeR ? { resumeR } : {}),
          };
          break;
        }
      }
      if (run.canceled) throw cancelled();
      steps.endDatasetJob();
      this.landing = { kind: 'replayed', to, from, summary, stop };
      const toWhere = toK ? 'Jupyter kernel' : 'the browser';
      log.event(`Switched to ${toWhere} · ${c.name} reopened${stop ? ` · replay stopped at ${stop.label}` : ''}`);
      if (stop?.dl && stop.resumeDl) offerDownload(stop.label, stop.dl, stop.resumeDl);
      else if (stop && !stop.resumeR) toasts.push('warning', stop.toast ?? `Replay stopped at ${stop.label} · data as of ${stop.prev}`, { label: 'Open log', run: () => ui.openLog('errors') });
      else if (!stop) toasts.push('success', `Switched to ${toWhere}`);
      this.finish('switch');
      if (stop?.resumeR) rMethods.replayStopped(stop.label, stop.resumeR);
    } catch (e) {
      const err = toErrorInfo(e);
      if (opened) void to.call('dataset.close', {}).catch(() => {});
      steps.endDatasetJob();
      if (run.canceled || isInterrupt(err.type)) {
        log.event(`Backend switch · canceled · stays on ${other}`);
        toasts.push('info', `Switch canceled · stays on ${other}`);
      } else {
        log.error('backend switch', err);
        toasts.push('error', `Can't reopen ${c.name} · ${firstLine(err.message) || err.type}`, { label: 'Open log', run: () => ui.openLog('errors') });
      }
      this.finish('cancel');
    }
  }
}

export const backendSwitch = new BackendSwitch();

