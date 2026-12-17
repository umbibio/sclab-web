// Server files (Picker.dc.html, Jupyter kernel): the Local file tab's place while the app runs on a Jupyter kernel. One
// folder of the server at a time through the contents API (backend/kernel/contents.ts): breadcrumb from the server's
// root (labelled "localhost:8888"), the filter text, rows as the S3 listing's (folders, format badges, sizes). A .h5ad
// or 10x .h5 file, or a .zarr folder (Browse enters it), is selected as a server source: the kernel reads it in place
// (`dataset.stage` copies nothing), the size check runs against kernel memory. The backend switch's temp folder is not
// listed. 10x mtx folders are not offered here yet.
import type { ServerSource } from '../backend';
import { KernelBackend } from '../backend/kernel/client';
import { TEMP_DIR, type JupyterFiles } from '../backend/kernel/contents';
import { datasetReaders, formatOf, picker, type Format } from './picker.svelte';
import { runtime } from './runtime.svelte';

export type ServerStatus = 'idle' | 'listing' | 'listed' | 'error';

export interface ServerRow {
  kind: 'dir' | 'file';
  name: string;
  /** contents path ("data/pbmc.h5ad") */
  path: string;
  /** '.h5ad', '10x h5', 'Zarr · view only' (the S3 listing's badges); a plugin's type: its suffix */
  badge: string;
  fmt: Format | '';
  /** a file the app opens, or a .zarr folder */
  openable: boolean;
  zarr: boolean;
  size: number | null;
  /** "2026-12-08" */
  modified: string;
}

const BADGE: Record<string, string> = { h5ad: '.h5ad', h5: '10x h5', zarr: 'Zarr · view only' };
/** A path inside a .zarr folder (its chunks and metadata): not datasets. */
const inZarr = (path: string) => /(^|\/)[^/]+\.zarr(\/|$)/i.test(path);

/** The connected kernel's files, or null (Pyodide, or the kernel not ready). */
export function kernelFiles(): { files: JupyterFiles; host: string } | null {
  const b = runtime.backend;
  if (!(b instanceof KernelBackend) || runtime.status !== 'ready') return null;
  return { files: b.files(), host: b.host };
}

/** Why a folder didn't list, for the table dialog's wording: 'notfound' (it moved or was removed), 'denied' (the server
 *  refused a folder under the root, which listed before: its own permission), else 'other' (`error` says). */
export type ServerErrorKind = 'denied' | 'notfound' | 'other';

/** One folder of the connected kernel's server at a time (contents API, backend/kernel/contents.ts): the listing, the
 *  breadcrumb and the counts, with no opinion on which files are offered. The Server files tab (ServerFiles below) and
 *  the Attach Metadata table dialog (state/tablebrowser.svelte.ts) build on it. */
export class ServerListing {
  /** the folder shown ('' the root) */
  path = $state('');
  status = $state<ServerStatus>('idle');
  error = $state('');
  errorKind = $state<ServerErrorKind>('other');
  dirs = $state.raw<{ name: string; path: string }[]>([]);
  files = $state.raw<{ name: string; path: string; size: number | null; modified: string }[]>([]);
  /** the Filter field: narrows this folder's rows */
  q = $state('');
  private seq = 0;

  /** A kernel is connected (else the panel "Not connected"). */
  get connected(): boolean {
    return !!kernelFiles();
  }

  /** "localhost:8888": the root's breadcrumb label and the Source line */
  get host(): string {
    const b = runtime.backend;
    return b instanceof KernelBackend ? b.host : '';
  }

  /** List `path` (default: the folder shown), replacing the rows; a newer listing wins. */
  async list(path = this.path): Promise<void> {
    const k = kernelFiles();
    if (!k) return;
    const n = ++this.seq;
    this.path = path;
    this.status = 'listing';
    this.error = '';
    this.q = '';
    try {
      const res = await k.files.list(path);
      if (n !== this.seq) return;
      const hide = (p: string) => !path && p === TEMP_DIR; // the backend switch's temp folder
      this.dirs = res.dirs.filter((d) => !hide(d.path)).map((d) => ({ name: d.name, path: d.path }));
      this.files = res.files.map((f) => ({ name: f.name, path: f.path, size: f.size, modified: f.last_modified.slice(0, 10) }));
      this.status = 'listed';
    } catch (e) {
      if (n !== this.seq) return;
      this.dirs = [];
      this.files = [];
      this.error = (e as Error)?.message ?? String(e);
      const type = (e as { type?: string })?.type;
      this.errorKind = type === 'NotFound' ? 'notfound' : path && type === 'KernelAuth' ? 'denied' : 'other';
      this.status = 'error';
    }
  }

  /** Into a folder, or up to a breadcrumb. */
  go(path: string) {
    void this.list(path);
  }

  /** Breadcrumb: the server (root) and the folders down to the one shown. */
  get crumbs(): { label: string; path: string }[] {
    const segs = this.path.split('/').filter(Boolean);
    return [{ label: this.host, path: '' }, ...segs.map((s, i) => ({ label: s, path: segs.slice(0, i + 1).join('/') }))];
  }

  /** Items in the folder (before the filter). */
  get loaded(): number {
    return this.dirs.length + this.files.length;
  }

  /** Forget the listing (the backend changed). */
  reset() {
    this.seq++;
    this.path = '';
    this.status = 'idle';
    this.error = '';
    this.errorKind = 'other';
    this.dirs = [];
    this.files = [];
    this.q = '';
  }
}

/** The Server files tab: datasets (.h5ad, 10x .h5, .zarr folders, a plugin's file types), selected into the picker. */
class ServerFiles extends ServerListing {
  /** Rows (folders first), after the filter. */
  get rows(): ServerRow[] {
    const q = this.q.trim().toLowerCase();
    const here = inZarr(this.path);
    const out: ServerRow[] = [];
    for (const d of this.dirs) {
      if (q && !d.name.toLowerCase().includes(q)) continue;
      const zarr = !here && formatOf(d.name) === 'zarr';
      out.push({ kind: 'dir', name: d.name, path: d.path, badge: zarr ? BADGE.zarr : '', fmt: zarr ? 'zarr' : '', openable: zarr, zarr, size: null, modified: '' });
    }
    for (const f of this.files) {
      if (q && !f.name.toLowerCase().includes(q)) continue;
      const fmt = here ? '' : formatOf(f.name);
      const ok = fmt === 'h5ad' || fmt === 'h5' || fmt === 'plugin';
      // a plugin's type (sclab dev77): its suffix as the badge
      const badge = !ok ? '' : fmt === 'plugin' ? (datasetReaders.of(f.name)?.suffix ?? '') : BADGE[fmt];
      out.push({ kind: 'file', name: f.name, path: f.path, badge, fmt: ok ? fmt : '', openable: ok, zarr: false, size: f.size, modified: f.modified });
    }
    return out;
  }

  /** The source a row opens as. */
  sourceOf(r: ServerRow): ServerSource {
    const dir = r.path.split('/').slice(0, -1).join('/');
    return { kind: 'server', path: r.path, name: r.name, where: `${this.host}/${dir ? `${dir}/` : ''}`, bytes: r.kind === 'file' ? r.size : null };
  }

  select(r: ServerRow) {
    if (r.openable) picker.server = this.sourceOf(r);
  }

  isSelected(r: ServerRow): boolean {
    return picker.server?.path === r.path;
  }

  /** Forget the listing and the selection (the backend changed). */
  override reset() {
    super.reset();
    picker.server = null;
  }
}

export const serverFiles = new ServerFiles();
