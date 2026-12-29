// Export dialog (LayoutB.dc.html svOpen/svDerive, "Export · S3 destination") and the "Saving to S3" job. The top bar's
// Export and the switcher row's Export… open the dialog for a dataset: Download keeps what Export did (the .h5ad file),
// S3 saves into a writable connection's folder as .h5ad (gzip) or .zarr. The save is an export job (steps.svelte.ts
// beginS3Save): Python writes the file into the worker's memory, the worker uploads it ("Uploading 120 of 480 MB", a
// determinate bar), Cancel aborts it and nothing is written. A failure leaves the job card in its error mode with Resume
// (network lost: the upload continues where it stopped) or Reconnect (credentials expired: the dialog, then the upload
// continues), and Dismiss. Done: "Saved to s3://… · Open in S3" (the picker's S3 tab at the folder). With a kernel the
// dialog leads with Server files (serverSave.svelte.ts: the kernel writes into the Jupyter server's folders).
//
// What goes to the worker is the bucket and key only: the credentials are the connection store's (s3conn.svelte.ts),
// signed in the worker's fetch. The recorded text (log, toasts) names s3:// paths, never a presigned URL.
import { baseName } from '../download';
import { listFolder, objectUrl, type S3Location } from '../storage/s3';
import { keySuffix } from '../storage/s3auth';
import { bucketId, connLabel, type Connection } from '../storage/s3conn';
import { headObject } from '../storage/s3upload';
import { BackendError, type BackendEvent, type S3UploadFailure } from '../backend/protocol';
import { MB, sizePair } from '../nb';
import { fmtSize } from './clock.svelte';
import { datasets } from './datasets.svelte';
import { log } from './log.svelte';
import { picker } from './picker.svelte';
import { runtime, toErrorInfo } from './runtime.svelte';
import { s3 } from './s3.svelte';
import { s3conn } from './s3conn.svelte';
import { s3connect } from './s3connect.svelte';
import { serverHome, serverSave, ServerDest } from './serverSave.svelte';
import { steps } from './steps.svelte';
import { toasts } from './toasts.svelte';
import { ui } from './ui.svelte';

export type SaveFormat = 'h5ad' | 'zarr';

/** The file name for a format: its extension follows it (`.h5ad`, or `.zarr` for a folder of chunks). */
export function exName(name: string, fmt: SaveFormat): string {
  const n = name.trim().replace(/\.(h5ad|zarr)$/i, '');
  return n ? n + (fmt === 'zarr' ? '.zarr' : '.h5ad') : '';
}

/** "120 of 480" (MB): whole MB from 10 MB up, one decimal below. A MB is 10^6 bytes, as in fmtSize, gb and sizePair (the
 *  app's one convention for file sizes: decimal). */
export function mbPair(done: number, total: number): string {
  const d = total >= 10 * MB ? 0 : 1;
  const mb = (x: number) => (x / MB).toFixed(d);
  return `${mb(Math.min(done, total))} of ${mb(total)}`;
}

/** What a save writes: the dataset (current, or a browser copy), the bucket, the folder and file name, the format. */
export interface SaveSpec {
  dsId: string;
  conn: Pick<Connection, 'endpoint' | 'bucket' | 'style'>;
  /** '' or ending in '/' */
  folder: string;
  file: string;
  fmt: SaveFormat;
  /** the name exists (Replace was confirmed): a .zarr's stale chunks are removed after */
  replace: boolean;
}

/** A failed save, as the job card's error mode shows it. */
export interface SaveFailure {
  text: string;
  action: 'Resume' | 'Reconnect' | 'Retry' | '';
  /** the worker's job id (s3.resume, s3.discard) */
  job: string;
  spec: SaveSpec;
  /** the worker kept the file and the upload state */
  resumable: boolean;
}

/** While a kernel uploads, closing or reloading the tab asks first (the browser's leave-page prompt): the tab signs the
 *  parts. Returns the release. */
function holdTab(): () => void {
  const w = globalThis as typeof globalThis & { addEventListener?: Window['addEventListener']; removeEventListener?: Window['removeEventListener'] };
  if (typeof w.addEventListener !== 'function' || typeof (globalThis as { document?: unknown }).document === 'undefined') return () => {};
  const ask = (e: BeforeUnloadEvent) => {
    e.preventDefault();
    e.returnValue = '';
  };
  w.addEventListener('beforeunload', ask);
  return () => w.removeEventListener?.('beforeunload', ask);
}

const s3Path = (spec: SaveSpec) => `s3://${spec.conn.bucket}/${spec.folder}${spec.file}`;

/** The job card's text and action for a failed upload (LayoutB EX_FAILS). */
export function failureOf(u: S3UploadFailure): { text: string; action: SaveFailure['action'] } {
  switch (u.kind) {
    case 'network':
      return u.resumable ? { text: `Network lost at ${mbPair(u.done, u.total)}\u00a0MB`, action: 'Resume' } : { text: 'Network lost · nothing written', action: '' };
    case 'denied':
      return { text: 'No write permission · bucket is read only for this key', action: '' };
    case 'quota':
      return { text: 'Quota exceeded · nothing written', action: '' };
    case 'expired':
      return { text: 'Credentials expired', action: 'Reconnect' };
    case 'link':
      // a kernel's upload: a part's signed link expired again after the silent re-sign
      return { text: 'Upload link expired · Retry to continue', action: 'Retry' };
    default:
      return { text: `Can't save to S3 · ${u.code ?? 'upload failed'}`, action: '' };
  }
}

// ---------------------------------------------------------------- the Export dialog's form

/** Folders made with New folder, by bucket and parent folder: S3 has none until something is saved in one, so they last
 *  the session (as in the mock). */
const made = new Map<string, string[]>();

export type ExportDest = 'server' | 'download' | 's3';

export class ExportForm {
  readonly id: string;
  /** with a kernel: Server files (the default), Download, S3; else Download, S3 */
  dest = $state<ExportDest>('download');
  /** the Server files destination (kernel only; serverSave.svelte.ts) */
  readonly sv: ServerDest | null = null;
  /** bucketId of the chosen connection, '' none */
  bucket = $state('');
  /** folder, '' or ending in '/' */
  path = $state('');
  name = $state('');
  fmt = $state<SaveFormat>('h5ad');
  newOn = $state(false);
  newName = $state('');
  newErr = $state('');
  /** the folder's sub-folders, listed; `listErr`: why not */
  folders = $state.raw<string[]>([]);
  /** files in the folder (only folders are listed): the empty line says so; `moreFiles`: the listing has another page */
  files = $state(0);
  moreFiles = $state(false);
  listing = $state(false);
  listErr = $state('');
  /** the target exists (HEAD): its size (null for a .zarr folder) and date */
  hit = $state<{ size: number | null; modified: string } | null>(null);
  /** Replace asked: the confirm shows */
  confirm = $state(false);
  private listSeq = 0;
  private headSeq = 0;
  private headT: ReturnType<typeof setTimeout> | undefined;

  constructor(id: string, name: string) {
    this.id = id;
    this.name = `${baseName(name)}.h5ad`;
    const w = s3conn.list.find((c) => s3conn.writable(c));
    if (w) this.bucket = bucketId(w);
    if (runtime.isKernel) {
      this.sv = new ServerDest(this, serverHome(datasets.rec(id)?.source) ?? '');
      this.dest = 'server';
      void this.sv.start(id === datasets.currentId);
    }
  }

  get conn(): Connection | undefined {
    return s3conn.list.find((c) => bucketId(c) === this.bucket);
  }

  get writable(): boolean {
    const c = this.conn;
    return !!c && s3conn.writable(c);
  }

  get anyWritable(): boolean {
    return s3conn.list.some((c) => s3conn.writable(c));
  }

  /** The Bucket select: every connection, writable ones choosable; "Choose a bucket" until one is; then "Connect with
   *  credentials…". */
  get options(): { value: string; label: string; disabled: boolean }[] {
    const out = s3conn.list.map((c) => {
      const lost = s3conn.isLost(c);
      const w = s3conn.writable(c);
      return { value: bucketId(c), label: connLabel(c) + (lost ? ' · Reconnect' : w ? ` · ${keySuffix(c.auth!.keyId)}` : ' · Read only'), disabled: !w && !lost };
    });
    if (!this.bucket) out.unshift({ value: '', label: 'Choose a bucket', disabled: false });
    out.push({ value: CONNECT, label: 'Connect with credentials…', disabled: false });
    return out;
  }

  /** The name with the format's extension; '' when empty. */
  get file(): string {
    return exName(this.name, this.fmt);
  }

  /** Why Save can't go ('' = it can). */
  get nameError(): string {
    if (!this.file) return 'Name required';
    if (this.file.includes('/')) return 'No slashes in a name';
    return '';
  }

  /** `s3://bucket/folder/name`, '' until a bucket and a name. */
  get preview(): string {
    const c = this.conn;
    return c && this.file ? `s3://${c.bucket}/${this.path}${this.file}` : '';
  }

  /** "pbmc.h5ad exists · 412 MB · 2026-11-28" */
  get hitText(): string {
    const h = this.hit;
    if (!h) return '';
    return [`${this.file} exists`, h.size != null ? fmtSize(h.size) : '', h.modified.slice(0, 10)].filter(Boolean).join(' · ');
  }

  /** The Replace confirm's line: "Overwrites s3://… · 412 MB · 2026-11-28". */
  get overwriteText(): string {
    const h = this.hit;
    return [`Overwrites ${this.preview}`, h?.size != null ? fmtSize(h.size) : '', h?.modified.slice(0, 10) ?? ''].filter(Boolean).join(' · ');
  }

  private loc(prefix = this.path): S3Location | null {
    const c = this.conn;
    return c ? { endpoint: c.endpoint, bucket: c.bucket, style: c.style, prefix } : null;
  }

  /** The S3 destination shows: list the folder, look for the name. */
  refresh() {
    void this.list();
    this.checkName();
  }

  setDest(d: ExportDest) {
    if (d === 'server' && !this.sv) return;
    this.dest = d;
    if (d === 's3') this.refresh();
  }

  /** A choice in the Bucket select: a lost connection asks to reconnect, "Connect with credentials…" opens the dialog. */
  pickBucket(v: string) {
    if (v === CONNECT) {
      s3connect.open({ mode: 'new', done: (loc, access) => access === 'rw' && this.useBucket(bucketId(loc)) });
      return;
    }
    const c = s3conn.list.find((x) => bucketId(x) === v);
    if (c && s3conn.isLost(c)) {
      s3connect.reconnect(c, (_l, access) => access === 'rw' && this.useBucket(v));
      return;
    }
    this.useBucket(v);
  }

  private useBucket(v: string) {
    this.bucket = v;
    this.path = '';
    this.newOn = false;
    this.newErr = '';
    this.refresh();
  }

  go(path: string) {
    this.path = path;
    this.newOn = false;
    this.newErr = '';
    this.refresh();
  }

  setName(v: string) {
    this.name = v;
    this.checkName();
  }

  setFmt(f: SaveFormat) {
    this.fmt = f;
    this.name = exName(this.name, f) || this.name;
    this.checkName();
  }

  async list() {
    const loc = this.loc();
    const n = ++this.listSeq;
    this.folders = [];
    this.files = 0;
    this.moreFiles = false;
    this.listErr = '';
    if (!loc || !this.writable) return;
    this.listing = true;
    const res = await listFolder(loc).catch(() => null);
    if (n !== this.listSeq) return;
    this.listing = false;
    const extra = made.get(`${this.bucket}|${this.path}`) ?? [];
    if (!res || !res.ok) {
      this.listErr = res && !res.ok ? res.error.message : "Can't list";
      this.folders = [...extra];
      return;
    }
    const names = res.folders.map((f) => f.name);
    this.files = res.files.length;
    this.moreFiles = res.next != null;
    this.folders = [...new Set([...names, ...extra])].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    if (this.fmt === 'zarr' && names.includes(this.file) && !this.hit) this.hit = { size: null, modified: '' };
  }

  /** The browser's empty line: "No folders here", with the files it does not list ("· 3 files"). */
  get emptyText(): string {
    return this.files ? `No folders here · ${this.files}${this.moreFiles ? '+' : ''}\u00a0${this.files === 1 && !this.moreFiles ? 'file' : 'files'}` : 'No folders here';
  }

  /** The name in this folder exists? (HEAD of the file, or of a .zarr's zarr.json), a moment after the last edit. */
  checkName() {
    clearTimeout(this.headT);
    const n = ++this.headSeq;
    this.hit = null;
    const loc = this.loc('');
    if (this.dest !== 's3' || !loc || !this.writable || this.nameError) return;
    const key = `${this.path}${this.file}`;
    const zarr = this.fmt === 'zarr';
    this.headT = setTimeout(async () => {
      const h = await headObject(objectUrl(loc, zarr ? `${key}/zarr.json` : key)).catch(() => null);
      if (n !== this.headSeq) return;
      if (h) this.hit = { size: zarr ? null : h.size, modified: h.modified };
      else if (zarr && this.folders.includes(this.file)) this.hit = { size: null, modified: '' };
    }, 250);
  }

  newStart() {
    this.newOn = true;
    this.newName = '';
    this.newErr = '';
  }

  newCancel() {
    this.newOn = false;
    this.newName = '';
    this.newErr = '';
  }

  /** Create: the folder is entered (it exists in S3 once something is saved in it). */
  newCommit() {
    const n = this.newName.trim();
    if (!n) return;
    if (n.includes('/')) {
      this.newErr = 'No slashes in a name';
      return;
    }
    if (this.folders.includes(n)) {
      this.newErr = 'Already exists';
      return;
    }
    const k = `${this.bucket}|${this.path}`;
    made.set(k, [...(made.get(k) ?? []), n]);
    this.go(`${this.path}${n}/`);
  }

  dispose() {
    clearTimeout(this.headT);
    this.listSeq++;
    this.headSeq++;
    this.sv?.dispose();
  }
}

/** The Bucket select's value for "Connect with credentials…". */
export const CONNECT = '__connect';

// ---------------------------------------------------------------- the dialog and the job

class S3Save {
  /** the open Export dialog's form */
  form = $state<ExportForm | null>(null);
  /** a failed save the job card shows (error mode) */
  failed = $state<SaveFailure | null>(null);
  /** the upload part has begun (Cancel then aborts it; before, Python is interrupted) */
  private uploading = false;
  /** a Jupyter kernel's upload runs: this tab signs its parts (the job card says to keep it open; leaving asks first).
   *  The function lets the tab go. */
  keepOpen = $state<(() => void) | null>(null);
  private exportId = 0;
  private seq = 0;

  /** Export…: the dialog for a dataset (the current one by default). */
  open(id: string | null = datasets.currentId) {
    const d = id ? datasets.rec(id) : undefined;
    if (!d) return;
    this.form?.dispose();
    this.form = new ExportForm(d.id, d.name);
  }

  close() {
    this.form?.dispose();
    this.form = null;
  }

  /** The dataset is the open one (else its browser copy is what gets written). */
  isCurrent(id: string): boolean {
    return id === datasets.currentId;
  }

  /** Why the dataset can't be exported now ('' = it can). */
  block(id: string): string {
    if (this.isCurrent(id)) return steps.exportH5adBlock;
    if (!datasets.copyOf(id)) return 'Load into memory first';
    return datasets.block || steps.exportCopyBlock;
  }

  /** Download: what Export did before (the .h5ad file). */
  download(id: string) {
    this.close();
    if (this.isCurrent(id)) void steps.exportH5ad();
    else void datasets.exportRow(id);
  }

  /** Save (or Replace, confirmed) from the dialog. */
  saveForm(f: ExportForm) {
    if (f.dest === 'server') {
      const sv = f.sv;
      if (!sv?.ready || f.nameError || this.block(f.id) || !this.isCurrent(f.id)) return;
      if (sv.hit && !f.confirm) {
        f.confirm = true;
        return;
      }
      const spec = { dsId: f.id, folder: sv.folder, file: f.file, fmt: f.fmt, replace: !!sv.hit };
      this.close();
      void serverSave.save(spec);
      return;
    }
    const c = f.conn;
    if (!c || !f.writable || f.nameError || this.block(f.id)) return;
    if (f.hit && !f.confirm) {
      f.confirm = true;
      return;
    }
    const spec: SaveSpec = { dsId: f.id, conn: { endpoint: c.endpoint, bucket: c.bucket, style: c.style }, folder: f.path, file: f.file, fmt: f.fmt, replace: !!f.hit };
    this.close();
    void this.save(spec);
  }

  /** Start a save (a failed one left on the card is given up first). */
  async save(spec: SaveSpec) {
    if (this.failed) await this.dismiss();
    await this.run(spec, `s3-${Date.now().toString(36)}-${++this.seq}`, false);
  }

  private async run(spec: SaveSpec, job: string, resume: boolean) {
    const copy = this.isCurrent(spec.dsId) ? null : datasets.copyOf(spec.dsId);
    if (!this.isCurrent(spec.dsId) && !copy) return;
    const id = steps.beginS3Save(spec.file, !!copy);
    if (!id) return;
    this.exportId = id;
    this.uploading = false;
    const path = s3Path(spec);
    const started = Date.now();
    // a Jupyter kernel writes and uploads; this tab signs the parts, so it has to stay open meanwhile
    const kernel = runtime.backend.kind === 'kernel';
    log.event(`S3 save · ${path} · ${resume ? 'resumed' : 'started'}`);
    const onEvent = (e: BackendEvent) => {
      if (e.type !== 'progress' || !steps.s3SaveIs(id)) return;
      // Python writes the file first (seconds; longer for a big dataset): say so, the card had no line then
      if (e.label === 'Writing' && !this.uploading) {
        steps.job.progress = null;
        steps.job.lastLine = kernel ? 'Writing on the kernel' : `Writing ${spec.file}`;
      }
      if (e.label === 'Uploading' && e.total) {
        if (!this.uploading && kernel && !this.keepOpen) this.keepOpen = holdTab();
        this.uploading = true;
        steps.job.progress = e.total ? (e.done ?? 0) / e.total : null;
        steps.job.lastLine = kernel ? `Uploading from the kernel · ${sizePair(e.done ?? 0, e.total)}` : `Uploading ${mbPair(e.done ?? 0, e.total)}\u00a0MB`;
      }
    };
    const target = { ...spec.conn, key: `${spec.folder}${spec.file}` };
    try {
      const res = resume
        ? await runtime.backend.call('s3.resume', { job }, { onEvent })
        : await runtime.backend.call(
            's3.save',
            { job, target, fmt: spec.fmt, replace: spec.replace, ...(copy ? { copy: { id: copy.id, dir: copy.dir, ...(copy.place ? { place: copy.place } : {}) } } : {}) },
            { onEvent },
          );
      if (!steps.s3SaveIs(id)) return;
      steps.endS3Save(id);
      if (copy) copy.done();
      else for (const h of steps.exportedHooks) h(spec.file);
      // a dataset without a source (a merge): the saved .h5ad is its source now
      if (spec.fmt === 'h5ad') {
        const dir = { ...spec.conn, prefix: spec.folder };
        datasets.savedAs(spec.dsId, { kind: 'url', url: objectUrl(dir, `${spec.folder}${spec.file}`), name: spec.file, s3: dir });
      }
      s3conn.touch(spec.conn);
      log.event(`S3 save · ${path} · done · ${((Date.now() - started) / 1000).toFixed(1)}\u00a0s · ${fmtSize(res.bytes)}${res.files > 1 ? ` · ${res.files} files` : ''}`);
      toasts.push('success', `Saved to ${path}`, { label: 'Open in S3', run: () => this.openInS3(spec) });
    } catch (e) {
      const err = toErrorInfo(e);
      if (err.type === 'Stopped' || !steps.s3SaveIs(id)) return; // Stop restores the data; the upload went with Python
      steps.endS3Save(id);
      if (err.type === 'Cancelled' || err.type === 'KeyboardInterrupt') {
        log.event('S3 save · canceled');
        toasts.push('info', 'Upload canceled · nothing written');
        return;
      }
      const up = e instanceof BackendError ? e.upload : undefined;
      if (!up) {
        // Python could not write the file
        const why = err.message.split('\n')[0] || err.type;
        log.event(`S3 save · failed · ${err.type}: ${why}`);
        toasts.push('error', `Can't save to S3 · ${why}`, { label: 'Open log', run: () => ui.openLog('errors') });
        return;
      }
      const f = failureOf(up);
      log.event(`S3 save · ${path} · failed · ${up.kind}${up.code ? ` ${up.code}` : ''} at ${mbPair(up.done, up.total)}\u00a0MB`);
      this.failed = { ...f, job, spec, resumable: up.resumable };
      toasts.push('error', f.text, f.action ? { label: f.action, run: () => this.act() } : null);
    } finally {
      this.keepOpen?.();
      this.keepOpen = null;
    }
  }

  /** Cancel on the job card: the upload is aborted (nothing written); while Python still writes, it is interrupted and
   *  the upload never starts. */
  cancel() {
    if (!steps.s3SaveIs(this.exportId) || steps.job.phase !== 'running') return;
    steps.job.phase = 'cancelling';
    log.event('S3 save · cancel requested');
    runtime.backend.cancelUpload();
    if (!this.uploading) runtime.backend.cancel();
  }

  /** The card's (or the toast's) action: Resume, or Reconnect and then resume. */
  act() {
    const f = this.failed;
    if (!f) return;
    if (f.action === 'Resume' || f.action === 'Retry') {
      this.resume();
      return;
    }
    if (f.action === 'Reconnect') {
      const c = s3conn.find(f.spec.conn);
      if (!c) return;
      s3connect.reconnect(c, () => this.resume());
    }
  }

  /** Continue a failed upload where it stopped (or, when the worker kept nothing, save again). */
  resume() {
    const f = this.failed;
    if (!f || steps.busy) return;
    this.failed = null;
    if (f.resumable) void this.run(f.spec, f.job, true);
    else void this.run(f.spec, `s3-${Date.now().toString(36)}-${++this.seq}`, false);
  }

  /** Dismiss: give the upload up (its parts are aborted, a folder's files deleted). */
  async dismiss() {
    const f = this.failed;
    this.failed = null;
    if (f?.resumable) await runtime.backend.call('s3.discard', { job: f.job }).catch(() => {});
  }

  /** "Open in S3": the picker's S3 tab at the folder saved into. */
  openInS3(spec: SaveSpec) {
    if (datasets.block) return;
    datasets.add();
    picker.tab = 's3';
    void s3.open({ ...spec.conn, prefix: spec.folder });
  }
}

export const s3save = new S3Save();
