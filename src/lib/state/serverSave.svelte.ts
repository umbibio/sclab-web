// Export · Server files (kernel only): the Export dialog's destination that saves the open dataset into the Jupyter
// server's files. The folder browser is the Server files listing (serverFiles.svelte.ts' ServerListing; folders only,
// breadcrumb from "Server", New folder made through the contents API), the File name and Format are the dialog's (as for
// S3). It starts in the folder the dataset came from (Server files), else at the root. The kernel writes the file in
// place (dataset.save_server: .h5ad gzip or a web .zarr folder, inside the server root, the old file kept until the new
// one is complete). The save is an export job like the S3 save ("Saving to the server", "Writing on the kernel", Cancel
// interrupts the write); done: "Saved to data/pbmc/pbmc-12k.h5ad", the dataset marked Saved (steps.exportedHooks).
import type { DatasetSource } from '../backend/protocol';
import { fmtSize } from './clock.svelte';
import { datasets } from './datasets.svelte';
import { log } from './log.svelte';
import { runtime, toErrorInfo } from './runtime.svelte';
import { kernelFiles, ServerListing } from './serverFiles.svelte';
import { steps } from './steps.svelte';
import { toasts } from './toasts.svelte';
import { ui } from './ui.svelte';

type Format = 'h5ad' | 'zarr';

/** The written .h5ad is gzip-compressed: about a third of the dataset's size in memory (as the backend switch's
 *  TRANSFER_RATIO), the preview's "about N". */
const H5AD_RATIO = 1 / 3;

/** The folders' panel when the server refused or lost the folder (as the Choose a table dialog's). */
const DENIED = "Can't open this folder · permission denied on the server";
const MISSING = 'Folder not found · it may have moved';

/** "data/pbmc" + "x.h5ad" -> "data/pbmc/x.h5ad" (contents paths; '' is the root). */
export const serverTarget = (folder: string, file: string): string => (folder ? `${folder}/${file}` : file);

/** The folder a server source lives in ('' the root), null for any other source. */
export function serverHome(src: DatasetSource | null | undefined): string | null {
  return src?.kind === 'server' ? src.path.split('/').slice(0, -1).join('/') : null;
}

/** What a server save writes. */
export interface ServerSpec {
  dsId: string;
  /** contents path of the folder, '' the root */
  folder: string;
  file: string;
  fmt: Format;
  /** the name exists (Replace was confirmed) */
  replace: boolean;
}

/** The Server files destination of one open Export dialog. `form`: the dialog's file name (with the format's
 *  extension) and format. */
export class ServerDest {
  readonly ls = new ServerListing();
  newOn = $state(false);
  newName = $state('');
  newErr = $state('');
  /** about how large the .h5ad gets (null: not known) */
  est = $state<number | null>(null);

  constructor(
    private readonly form: { readonly file: string; readonly fmt: Format },
    private readonly home: string,
  ) {}

  /** List the start folder (the dataset's own, else the root when that one is gone); `current`: the dataset is open,
   *  so its size can be asked. */
  async start(current: boolean) {
    await this.ls.list(this.home);
    if (this.ls.status === 'error' && this.home) await this.ls.list('');
    if (!current) return;
    const b = await runtime.backend.call('dataset.bytes', {}).catch(() => null);
    if (b && b.bytes > 0) this.est = b.bytes * H5AD_RATIO;
  }

  /** The folder shown ('' the root). */
  get folder(): string {
    return this.ls.path;
  }

  /** Breadcrumb: "Server", then the folders down to the one shown. */
  get crumbs(): { label: string; path: string }[] {
    const segs = this.ls.path.split('/').filter(Boolean);
    return [{ label: 'Server', path: '' }, ...segs.map((s, i) => ({ label: s, path: segs.slice(0, i + 1).join('/') }))];
  }

  get folders(): string[] {
    return this.ls.dirs.map((d) => d.name);
  }

  get listing(): boolean {
    return this.ls.status === 'listing' || this.ls.status === 'idle';
  }

  /** The folder listed: Save can go. */
  get ready(): boolean {
    return this.ls.status === 'listed';
  }

  /** Why the folder didn't list ('' it did). */
  get listErr(): string {
    if (this.ls.status !== 'error') return '';
    return this.ls.errorKind === 'denied' ? DENIED : this.ls.errorKind === 'notfound' ? MISSING : this.ls.error || "Can't list";
  }

  /** "No folders here", with the files it does not list ("· 3 files"). */
  get emptyText(): string {
    const n = this.ls.files.length;
    return n ? `No folders here · ${n} ${n === 1 ? 'file' : 'files'}` : 'No folders here';
  }

  /** "data/pbmc/pbmc-12k.h5ad" ('' until a name) */
  get preview(): string {
    return this.form.file ? serverTarget(this.folder, this.form.file) : '';
  }

  /** The preview's right side: "about 160 MB" for an .h5ad of the open dataset. */
  get sizeText(): string {
    return this.form.fmt === 'h5ad' && this.est ? `about ${fmtSize(this.est)}` : '';
  }

  /** The name in this folder exists (as a file or a folder): its size (null for a folder) and date. */
  get hit(): { size: number | null; modified: string } | null {
    if (!this.ready || !this.form.file) return null;
    const f = this.ls.files.find((x) => x.name === this.form.file);
    if (f) return { size: f.size, modified: f.modified };
    return this.ls.dirs.some((d) => d.name === this.form.file) ? { size: null, modified: '' } : null;
  }

  /** "pbmc.h5ad exists · 412 MB · 2026-11-28" */
  get hitText(): string {
    const h = this.hit;
    if (!h) return '';
    return [`${this.form.file} exists`, h.size != null ? fmtSize(h.size) : '', h.modified.slice(0, 10)].filter(Boolean).join(' · ');
  }

  /** The Replace confirm's line: "Overwrites data/pbmc/pbmc.h5ad · 412 MB · 2026-11-28". */
  get overwriteText(): string {
    const h = this.hit;
    return [`Overwrites ${this.preview}`, h?.size != null ? fmtSize(h.size) : '', h?.modified.slice(0, 10) ?? ''].filter(Boolean).join(' · ');
  }

  go(path: string) {
    this.newCancel();
    void this.ls.list(path.replace(/\/+$/, ''));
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

  /** Create: the folder is made on the server (contents API), then entered. */
  async newCommit() {
    const n = this.newName.trim();
    if (!n) return;
    if (n.includes('/')) {
      this.newErr = 'No slashes in a name';
      return;
    }
    if (this.folders.includes(n) || this.ls.files.some((f) => f.name === n)) {
      this.newErr = 'Already exists';
      return;
    }
    const k = kernelFiles();
    if (!k) return;
    const path = serverTarget(this.folder, n);
    try {
      await k.files.mkdir(path);
    } catch (e) {
      this.newErr = (e as Error)?.message?.split('\n')[0] || "Can't create the folder";
      return;
    }
    this.go(path);
  }

  dispose() {
    this.ls.reset();
  }
}

class ServerSave {
  /** Save the open dataset to the server (an export job). */
  async save(spec: ServerSpec) {
    const id = steps.beginServerSave(spec.file);
    if (!id) return;
    const path = serverTarget(spec.folder, spec.file);
    const started = Date.now();
    steps.job.lastLine = 'Writing on the kernel';
    log.event(`Server save · ${path} · started`);
    try {
      const res = await runtime.backend.call('dataset.save_server', { path, fmt: spec.fmt, replace: spec.replace });
      if (!steps.serverSaveIs(id)) return;
      steps.endServerSave(id);
      for (const h of steps.exportedHooks) h(path.split('/').pop());
      // a dataset without a source (a merge, one adopted from the kernel): the saved .h5ad is its source now
      if (spec.fmt === 'h5ad') {
        const dir = res.path.split('/').slice(0, -1).join('/');
        const host = kernelFiles()?.host ?? '';
        datasets.savedAs(spec.dsId, { kind: 'server', path: res.path, name: res.path.split('/').pop() || spec.file, where: `${host}/${dir ? `${dir}/` : ''}`, bytes: res.bytes });
      }
      log.event(`Server save · ${res.path} · done · ${((Date.now() - started) / 1000).toFixed(1)} s · ${fmtSize(res.bytes)}`);
      toasts.push('success', `Saved to ${res.path}`);
    } catch (e) {
      const err = toErrorInfo(e);
      if (err.type === 'Stopped' || !steps.serverSaveIs(id)) return; // Stop restores the data; nothing was written
      steps.endServerSave(id);
      if (err.type === 'Cancelled' || err.type === 'KeyboardInterrupt') {
        log.event('Server save · canceled');
        toasts.push('info', 'Save canceled · nothing written');
        return;
      }
      const why = err.message.split('\n')[0] || err.type;
      log.event(`Server save · ${path} · failed · ${err.type}: ${why}`);
      if (err.type === 'PermissionError') toasts.push('error', `No write permission · ${spec.folder || 'the server root'} is read only`);
      else if (err.type === 'DiskFull') toasts.push('error', 'Disk full on the server · nothing written');
      else if (err.type === 'FileExistsError') toasts.push('error', `${spec.file} exists · nothing written`);
      else toasts.push('error', `Can't save to the server · ${why}`, { label: 'Open log', run: () => ui.openLog('errors') });
    }
  }
}

export const serverSave = new ServerSave();
