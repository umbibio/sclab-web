// Data picker (Picker.dc.html): the Local file, URL and S3 sources, URL checks, and the selected dataset.
// URL checks run in the page (no Python needed): scheme, suffix, then one HEAD request for Reachable and CORS (a .zarr:
// a GET of its consolidated metadata, zarr.json; a folder URL: its zarr.json, a Zarr store whatever its name, else
// each 10x mtx file probed by name). A local Zarr store (a .zarr, or a folder with zarr.json) or 10x mtx folder is
// chosen with a folder input or dropped. The S3 listing itself lives in s3.svelte.ts; what it selects
// (an object, or a 10x mtx folder with its roles) is kept here, next to the other sources' selections.
import type { DatasetSource, EnvInfo, LocalSourceRef, MtxSourceFile, ServerSource } from '../backend';
import {
  MTX_ROLES,
  STD_SHOWN,
  detectLocalMtx,
  probeMtxUrl,
  probeModel,
  selectModel,
  stagePlan,
  type MtxDetection,
  type MtxFile,
  type MtxProbe,
  type MtxRole,
  type MtxRoles,
  type MtxRolesModel,
  pickLocalGroup,
  ROLE_LABEL,
} from '../storage/mtx';
import type { S3Location } from '../storage/s3';
import { HEAD_BYTES, shortOf, shortText } from '../storage/hdf5Header';
import { fmtSize } from './clock.svelte';
import { runtime } from './runtime.svelte';
import { LinkRedirectError, PUBLIC_GET, URL_ARGS_TEXT, answersRedirect, followedResponse, linkGet, mayRedirect } from '../urlArgs';
import { directoryPicker } from '../storage/localFolders';

/** 'folders': This computer (folders added on this computer, state/localFolders.svelte.ts); 'local': Single dataset
 *  (one file or folder by dialog or drop; on a kernel one file, uploaded); 'server': Server files (a Jupyter kernel) */
export type SourceTab = 's3' | 'url' | 'local' | 'server' | 'folders';

/** The tab last used, per backend (localStorage). */
const TAB_KEY = 'sclab-picker-tab';
type TabBackend = 'pyodide' | 'kernel';
function savedTabs(): Partial<Record<TabBackend, SourceTab>> {
  try {
    const v = JSON.parse(globalThis.localStorage?.getItem(TAB_KEY) ?? 'null') as Record<string, unknown> | null;
    const ok = (t: unknown): t is SourceTab => t === 's3' || t === 'url' || t === 'local' || t === 'server' || t === 'folders';
    return { ...(ok(v?.pyodide) ? { pyodide: v.pyodide } : {}), ...(ok(v?.kernel) ? { kernel: v.kernel } : {}) };
  } catch {
    return {};
  }
}

/** The browser's tab when none was used on it: This computer where folders can be browsed (Chrome, Edge on a
 *  computer; designer's call 3), else Single dataset; the last one used, when that one still works here. */
export function browserTab(): SourceTab {
  const t = savedTabs().pyodide;
  const folders = !!directoryPicker();
  if (t && t !== 'server' && (t !== 'folders' || folders)) return t;
  return folders ? 'folders' : 'local';
}

/** What the This computer tab selected besides a 10x mtx set: a file (read now), or a Zarr store (read on Open). */
export type FolderPick =
  | { kind: 'file'; name: string; where: string; file: File; fmt: Format; local: LocalSourceRef }
  | { kind: 'zarr'; name: string; where: string; handle: FileSystemDirectoryHandle; local: LocalSourceRef };
export type CheckStatus = 'ok' | 'failed' | 'todo' | 'running';
/** 'plugin': a file type a plugin reads (sclab dev77 `sclab.io.register_reader`; datasetReaders) */
export type Format = 'h5ad' | 'h5' | 'zarr' | 'mtx' | 'plugin';

export interface Check {
  name: string;
  st: CheckStatus;
  msg: string;
  /** a 10x mtx file check: a failed one doesn't fail the URL, it names what the aside still needs */
  role?: boolean;
}

export const FMT_LONG: Record<Exclude<Format, 'plugin'>, string> = { h5ad: 'AnnData .h5ad', h5: '10x .h5', zarr: 'Zarr store (v3)', mtx: '10x mtx · matrix, features, barcodes' };

/** A plugin's dataset type: its suffix and its name ("Loom .loom · sclab_loom", env.info `readers.labels`). */
export interface PluginFormat {
  suffix: string;
  label: string;
}

/** The dataset file types plugins registered (sclab dev77 `sclab.io.register_reader`: env.info `readers.adata` past
 *  sclab's own), set by each backend's boot. A file of one opens through sclab's read_adata, read in full: a reader
 *  declares no view-only read, and no folder type (folders stay .zarr and 10x mtx). */
class DatasetReaders {
  formats = $state.raw<PluginFormat[]>([]);

  set(readers: EnvInfo['readers']) {
    const own = new Set(['.h5', '.h5ad', '.zarr']);
    const labels = readers?.labels ?? {};
    this.formats = (readers?.adata ?? [])
      .map((x) => x.toLowerCase())
      .filter((x) => x.startsWith('.') && !own.has(x))
      .map((suffix) => ({ suffix, label: labels[suffix] ?? suffix }));
  }

  /** The plugin type of a file name, URL path or key (the longest suffix that matches, any case); null for sclab's own
   *  types (read_adata matches its own first) and for a name no plugin reads. */
  of(name: string): PluginFormat | null {
    const n = name.replace(/\/+$/, '').toLowerCase();
    if (/\.(h5ad|h5|zarr)$/.test(n)) return null;
    let best: PluginFormat | null = null;
    for (const f of this.formats) if (n.endsWith(f.suffix) && (!best || f.suffix.length > best.suffix.length)) best = f;
    return best;
  }

  /** ".loom,.foo" for a file input's accept (a browser matches the last suffix: ".foo.gz" offered as ".gz" too) */
  get accept(): string {
    return [...new Set(this.formats.flatMap((f) => (f.suffix.split('.').length > 2 ? [f.suffix, `.${f.suffix.split('.').pop()}`] : [f.suffix])))].join(',');
  }
}
export const datasetReaders = new DatasetReaders();
runtime.onReady((env) => datasetReaders.set(env.readers));

/** Format from a file name or URL path. '' = not supported (yet). A folder (10x mtx) is told apart from a path by
 *  `parseUrl`, a picked folder by its files. */
export function formatOf(path: string): Format | '' {
  if (/\.h5ad$/i.test(path)) return 'h5ad';
  if (/\.h5$/i.test(path)) return 'h5';
  if (/\.zarr\/?$/i.test(path)) return 'zarr';
  if (datasetReaders.of(path)) return 'plugin';
  return '';
}

/** The Format row's text: FMT_LONG, a plugin type's name for `name`. */
export function fmtLong(fmt: Format, name: string): string {
  return fmt === 'plugin' ? (datasetReaders.of(name)?.label ?? '') : FMT_LONG[fmt];
}

function suffixMsg(path: string): string {
  if (/\.gz$/i.test(path)) return 'Gzip files not supported · use .h5ad, .h5, .zarr or a 10x mtx folder';
  return 'Unsupported file type · use .h5ad, .h5, .zarr or a 10x mtx folder';
}

/** A local folder: its files by path inside it (a .zarr store, or a 10x mtx folder and what is around it). */
export interface PickedDir {
  name: string;
  files: { path: string; file: File }[];
  bytes: number;
}

/** A picked folder is a Zarr store: named .zarr, or holding a store's root metadata (zarr.json; .zgroup or .zmetadata
 *  for v2) whatever its name (read with sclab's format="zarr"). */
export const isZarrDir = (d: PickedDir) =>
  formatOf(d.name) === 'zarr' || d.files.some((f) => f.path === 'zarr.json' || f.path === '.zgroup' || f.path === '.zmetadata');

/** A folder input's files (webkitRelativePath "pbmc.zarr/X/zarr.json"): the top folder and the paths inside it. */
export function dirFromInput(list: FileList | null | undefined): PickedDir | null {
  const all = [...(list ?? [])];
  if (!all.length) return null;
  const name = (all[0].webkitRelativePath || all[0].name).split('/')[0];
  const files = all.map((f) => ({ path: (f.webkitRelativePath || f.name).split('/').slice(1).join('/'), file: f })).filter((f) => f.path);
  return { name, files, bytes: files.reduce((s, f) => s + f.file.size, 0) };
}

/** A dropped folder (DataTransferItem.webkitGetAsEntry), read recursively. */
export async function dirFromEntry(root: FileSystemDirectoryEntry): Promise<PickedDir> {
  const files: { path: string; file: File }[] = [];
  const walk = async (dir: FileSystemDirectoryEntry, prefix: string) => {
    const reader = dir.createReader();
    for (;;) {
      // readEntries returns at most 100 at a time; an empty batch ends the folder
      const batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej));
      if (!batch.length) break;
      for (const e of batch) {
        if (e.isDirectory) await walk(e as FileSystemDirectoryEntry, `${prefix}${e.name}/`);
        else files.push({ path: `${prefix}${e.name}`, file: await new Promise<File>((res, rej) => (e as FileSystemFileEntry).file(res, rej)) });
      }
    }
  };
  await walk(root, '');
  return { name: root.name, files, bytes: files.reduce((s, f) => s + f.file.size, 0) };
}

// ---------- 10x mtx folder choice (S3 folder, local folder) ----------

/** A folder with 10x mtx files, from a listing or a picked folder: the files it holds (to pick the roles from)
 *  and the roles chosen so far (detection fills them in). */
export interface MtxChoice {
  origin: 's3' | 'local';
  /** a set in a folder added on This computer: where it is (its roles are added from `picks`) */
  local?: LocalSourceRef;
  /** the folder's name, no slash */
  name: string;
  /** "s3.example.org/bucket/dir/" for the size check's Source line, '' for a local folder */
  where: string;
  files: (MtxFile & { file?: File; url?: string })[];
  /** the S3 folder it was listed in (the table browser starts there), none for a local folder */
  s3?: S3Location;
  det: MtxDetection;
  picks: MtxRoles;
  /** the role selects are open (always for "Maybe 10x mtx"; "Change" opens them for a detected folder) */
  expanded: boolean;
}

/** What the aside shows for a 10x mtx folder: the roles (a select each, or what probing found), why Open is off. */
export interface MtxView {
  /** `select`: a listing or local folder, roles picked from its files; `probe`: a plain https folder */
  mode: 'select' | 'probe';
  name: string;
  where: string;
  /** every role found (the "10x mtx · 3 files · Change" line) and the selects closed */
  short: boolean;
  model: MtxRolesModel;
  /** probe mode: the name each role was looked for under, shown as "Missing <name>" */
  tried: Record<MtxRole, string>;
  /** select mode: the folder's file names to pick from */
  options: string[];
}

/** What the S3 tab selected besides a folder: one object (a file, or a .zarr folder read in place). */
export interface S3Object {
  name: string;
  /** https URL the app opens it from */
  url: string;
  /** "s3.example.org/bucket/dir/" */
  where: string;
  fmt: Format;
  /** bytes from the listing, null for a folder (no size without a request per folder) */
  size: number | null;
  /** the S3 folder it sits in (the table browser starts there) */
  dir: S3Location;
}

// ---------- URL ----------

interface UrlParts {
  ok: boolean;
  path: string;
  host: string;
  name: string;
  fmt: Format | '';
  checks: Check[];
}

/** A folder URL: a path with a trailing `/` or a last segment without a file suffix. */
function isFolderPath(path: string): boolean {
  if (path.indexOf('/') <= 0) return false;
  const last = path.replace(/\/+$/, '').split('/').pop() ?? '';
  return /\/$/.test(path) || !/\.[a-z0-9]+$/i.test(last);
}

/** Scheme and suffix, from the text alone; `zarr`: the check found a Zarr store at this URL, whatever its name. */
function parseUrl(text: string, zarr = false, file: string | null = null): UrlParts {
  const u = text.trim();
  const https = /^https:\/\//i.test(u);
  const http = /^http:\/\//i.test(u);
  // http:// works only when this page is itself served over http (local development)
  const httpOk = http && location.protocol === 'http:';
  const path = u.replace(/^[a-z]+:\/\//i, '').split(/[?#]/)[0];
  // `file`: the name a link's address without a file type is read under (`?open`, no Zarr store there): an .h5ad
  const fmt: Format | '' = zarr ? 'zarr' : file ? formatOf(file) || 'h5ad' : formatOf(path) || (isFolderPath(path) ? 'mtx' : '');
  const checks: Check[] = [
    {
      name: 'Scheme',
      st: https || httpOk ? 'ok' : 'failed',
      msg: https
        ? 'Uses https://'
        : httpOk
          ? 'Uses http://'
          : http
            ? 'http:// blocked on an https page · use https://'
            : 'Not a URL · must start with https://',
    },
    { name: 'Suffix', st: fmt ? 'ok' : 'failed', msg: fmt === 'mtx' ? 'Folder · checked for 10x mtx files by name' : fmt ? fmtLong(fmt, path) : suffixMsg(path) },
  ];
  const segs = path.split('/').filter(Boolean);
  return {
    ok: (https || httpOk) && !!fmt,
    path,
    host: fmt === 'mtx' ? path.replace(/\/+$/, '').split('/').slice(0, -1).join('/') : path.split('/')[0],
    name: file ?? decodeURIComponent(segs.pop() ?? path),
    fmt,
    checks,
  };
}

/** A URL check's request, without cookies or a referrer (PUBLIC_GET; a link's address linkGet: no redirect either,
 *  but a listed host's, its final address checked; a redirect refused: LinkRedirectError):
 *  HEAD; when HEAD fails (not 2xx) or throws (some hosts refuse it, or leave it out of their CORS rules), a GET of the
 *  first byte (`Range: bytes=0-0`, its size from Content-Range), its body dropped unread (a server ignoring the range
 *  would send the whole file). Each request has `ms` to answer (as checkZarr's). Throws when both throw. */
export async function headOrFirstByte(url: string, o: { link?: boolean; ms?: number } = {}): Promise<Response> {
  const init = o.link ? linkGet(url) : PUBLIC_GET;
  const ms = o.ms ?? HEAD_CHECK_MS;
  const timed = async (extra: RequestInit, keep = false): Promise<Response> => {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), ms);
    try {
      let res = await fetch(url, { ...init, ...extra, signal: ctl.signal });
      if (o.link) res = followedResponse(res, url);
      if (!keep) ctl.abort(); // the headers are all we need
      return res;
    } finally {
      clearTimeout(t);
    }
  };
  let head: Response | null = null;
  try {
    head = await timed({ method: 'HEAD' }, true);
    if (head.ok) return head;
  } catch (e) {
    if (e instanceof LinkRedirectError) throw e;
    head = null;
  }
  const first: RequestInit = { headers: { Range: 'bytes=0-0' } };
  try {
    const res = await timed(first);
    return res.ok || !head ? res : head;
  } catch (e) {
    if (e instanceof LinkRedirectError) throw e;
    // no answer in time (our abort): not asked again
    if (o.link && !mayRedirect(url) && (e as Error).name !== 'AbortError' && (await answersRedirect(() => timed({ ...first, redirect: 'manual' })))) throw new LinkRedirectError(URL_ARGS_TEXT.redirects);
    if (head) return head;
    throw e;
  }
}

/** headOrFirstByte's time for each request (checkZarr's, ZARR_CHECK_MS). */
export const HEAD_CHECK_MS = 8000;

interface Probe {
  url: string;
  reach: Check;
  cors: Check;
  size: string;
  /** Content-Length in bytes, 0 when not reported */
  bytes: number;
}

/** The check of a Zarr address whose consolidated metadata was found (its zarr.json here; `?open`'s check also takes
 *  a v2 store's .zmetadata, state/urlArgs.svelte.ts). */
export const zarrFound = (url: string): Probe => ({
  url,
  reach: { name: 'Reachable', st: 'ok', msg: 'Zarr consolidated metadata found' },
  cors: { name: 'CORS', st: 'ok', msg: 'Origin allowed' },
  size: 'Not reported · many files',
  bytes: 0,
});

/** A folder URL's zarr.json (query and fragment dropped): a Zarr v3 store there, and whether its metadata is
 *  consolidated; null when none answered (missing, not Zarr JSON, or no answer: the 10x mtx check says why). */
async function zarrMeta(url: string): Promise<{ consolidated: boolean } | null> {
  try {
    const res = await fetch(`${url.split(/[?#]/)[0].replace(/\/+$/, '')}/zarr.json`, { cache: 'no-store' });
    if (!res.ok) return null;
    const json = (await res.json().catch(() => null)) as { zarr_format?: unknown; consolidated_metadata?: unknown } | null;
    return json?.zarr_format === 3 ? { consolidated: !!json.consolidated_metadata } : null;
  } catch {
    return null;
  }
}

/** Delay before the automatic URL check, after the last keystroke. */
const AUTO_CHECK_MS = 600;
const NO_NAMES = (): Record<MtxRole, string> => ({ matrix: '', features: '', barcodes: '' });

class Picker {
  /** the source tab in view: the browser's last one (This computer or Single dataset when none: browserTab); with a
   *  kernel Server files (Picker.svelte swaps it) */
  tab = $state<SourceTab>(browserTab());
  urlText = $state('');
  /** the URL a link brought (`?open`, confirmed): its source is `linked` while the URL tab holds that text */
  linkedUrl = '';
  /** the address a link asked to check (`?open`, before its dialog): checked with linkGet */
  linkProbe = '';
  checking = $state(false);
  /** URL (and typed mtx file names) waiting for the automatic check */
  queued = $state('');
  private timer: ReturnType<typeof setTimeout> | undefined;
  probe = $state<Probe | null>(null);
  /** a folder URL: what probing found, for the URL (and names) it was run for */
  mtxProbe = $state.raw<{ key: string; result: MtxProbe } | null>(null);
  /** "Other file names": a file name per role for a folder URL (empty = the standard name) */
  urlNames = $state<Record<MtxRole, string>>(NO_NAMES());
  urlNamesOpen = $state(false);
  file = $state.raw<File | null>(null);
  /** a local .h5ad / .h5 shorter than its own header says (checkFile) */
  private shortFile = $state.raw<{ file: File; text: string } | null>(null);
  /** a local folder that is not a 10x mtx one: a .zarr (the folder is the store), or one to say no to */
  dir = $state.raw<PickedDir | null>(null);
  /** a local 10x mtx folder */
  localMtx = $state<MtxChoice | null>(null);
  /** the S3 tab's selection: an object, or a 10x mtx folder (never both) */
  s3Object = $state.raw<S3Object | null>(null);
  s3Mtx = $state<MtxChoice | null>(null);
  /** Server files (Jupyter kernel): a file or .zarr folder on the server */
  server = $state.raw<ServerSource | null>(null);
  /** This computer: a file or a Zarr store in an added folder, or a 10x mtx set there (never both) */
  folderSel = $state.raw<FolderPick | null>(null);
  folderMtx = $state<MtxChoice | null>(null);
  /** the URL a check found a Zarr store at, whatever its name (a folder URL's zarr.json; `?open`'s check): while the
   *  URL tab holds it, a Zarr store, opened with sclab's format="zarr" */
  zarrAt = $state('');
  /** a link's address without a file type where no Zarr store was found (`?open`): while the URL tab holds it, a file
   *  named `name` (an .h5ad) */
  fileAt = $state.raw<{ url: string; name: string } | null>(null);

  readonly parts = $derived(
    parseUrl(this.urlText, !!this.zarrAt && this.zarrAt === this.urlText.trim(), this.fileAt && this.fileAt.url === this.urlText.trim() ? this.fileAt.name : null),
  );

  /** The URL and the typed file names a check belongs to. */
  private get key(): string {
    const url = this.urlText.trim();
    return this.parts.fmt === 'mtx' ? `${url}\n${MTX_ROLES.map((r) => this.urlNames[r].trim()).join('\n')}` : url;
  }

  /** Probe for a folder URL, if it is the current one. */
  get urlMtx(): MtxProbe | null {
    return this.mtxProbe && this.mtxProbe.key === this.key ? this.mtxProbe.result : null;
  }

  /** Checks shown under the URL field. Reachable and CORS wait for Check URL. */
  get checks(): Check[] {
    const p = this.parts;
    if (p.fmt === 'mtx') return this.mtxChecks();
    const probe = this.probe?.url === this.urlText.trim() ? this.probe : null;
    if (!p.ok) {
      const why = 'Fix the URL first';
      return [...p.checks, { name: 'Reachable', st: 'todo', msg: why }, { name: 'CORS', st: 'todo', msg: why }];
    }
    if (!probe) {
      const st: CheckStatus = this.busy ? 'running' : 'todo';
      const why = this.busy ? 'Checking' : 'Not checked';
      return [...p.checks, { name: 'Reachable', st, msg: why }, { name: 'CORS', st, msg: why }];
    }
    return [...p.checks, probe.reach, probe.cors];
  }

  /** Folder URL: Scheme, Suffix, CORS, then a check per file. A missing file doesn't fail the URL; the aside names it. */
  private mtxChecks(): Check[] {
    const p = this.parts;
    const res = this.urlMtx;
    const waiting = !p.ok ? 'Fix the URL first' : this.busy ? 'Checking' : 'Not checked';
    const st: CheckStatus = p.ok && this.busy ? 'running' : 'todo';
    const out: Check[] = [...p.checks];
    if (!p.ok || !res) {
      out.push({ name: 'CORS', st, msg: waiting });
      for (const r of MTX_ROLES) out.push({ name: ROLE_LABEL[r], st, msg: waiting, role: true });
      return out;
    }
    if (res.error) {
      out.push({ name: 'CORS', st: 'failed', msg: 'Blocked or no answer · server must allow this site (CORS)' });
      for (const r of MTX_ROLES) out.push({ name: ROLE_LABEL[r], st: 'todo', msg: 'Not checked · no answer', role: true });
      return out;
    }
    out.push({ name: 'CORS', st: 'ok', msg: 'Origin allowed' });
    for (const r of MTX_ROLES) {
      const found = res.roles[r];
      const typed = this.urlNames[r].trim();
      out.push({ name: ROLE_LABEL[r], st: found ? 'ok' : 'failed', msg: found ? `${found} · found` : `${typed || STD_SHOWN[r]} · not found`, role: true });
    }
    return out;
  }

  /** A check is running or queued for the current URL. */
  get busy(): boolean {
    const url = this.urlText.trim();
    return this.checking || (!!url && this.queued === this.key);
  }

  private get checked(): boolean {
    return this.parts.fmt === 'mtx' ? !!this.urlMtx : this.probe?.url === this.urlText.trim();
  }

  /** The URL parses but has not been checked, and no check is coming. */
  get unchecked(): boolean {
    return this.parts.ok && !this.busy && !this.checked;
  }

  /** Called on every URL (or file name) edit: check a well-formed URL shortly after typing stops. */
  autoCheck() {
    clearTimeout(this.timer);
    const key = this.key;
    if (!this.parts.ok || this.checked) {
      this.queued = '';
      return;
    }
    this.queued = key;
    this.timer = setTimeout(() => {
      if (this.key === key) this.checkUrl();
    }, AUTO_CHECK_MS);
  }

  /** The URL is usable: every check but the folder's per-file ones passed. */
  get urlOk(): boolean {
    return this.checks.every((c) => c.st === 'ok' || (c.role && this.parts.fmt === 'mtx'));
  }

  get urlSize(): string {
    return this.probe?.url === this.urlText.trim() ? this.probe.size : '';
  }

  /** The URL check's Content-Length in bytes, 0 when unknown. */
  get urlBytes(): number {
    return this.probe?.url === this.urlText.trim() ? this.probe.bytes : 0;
  }

  /** One request: HEAD (GET of the first byte when HEAD fails or throws, headOrFirstByte). A .zarr: GET of its zarr.json (consolidated
   *  metadata, what opening it reads first); its size is not reported (many files). A folder: its zarr.json (a Zarr
   *  store whatever its name: from then on a Zarr, `zarrAt`), else each 10x mtx file by name. */
  async checkUrl() {
    const url = this.urlText.trim();
    clearTimeout(this.timer);
    this.queued = '';
    if (!this.parts.ok || this.checking) return;
    this.checking = true;
    this.probe = null;
    const key = this.key;
    const link = url === this.linkProbe || url === this.linkedUrl;
    try {
      if (this.parts.fmt === 'mtx') {
        const meta = await zarrMeta(url);
        if (meta) {
          this.zarrAt = url;
          this.probe = meta.consolidated
            ? zarrFound(url)
            : { ...zarrFound(url), reach: { name: 'Reachable', st: 'failed', msg: 'No consolidated metadata · write with sclab.io.write_web_zarr' } };
          return;
        }
        const names: MtxRoles = {};
        for (const r of MTX_ROLES) names[r] = this.urlNames[r];
        this.mtxProbe = { key, result: await probeMtxUrl(url, { names }) };
        return;
      }
      if (this.parts.fmt === 'zarr') {
        const meta = `${url.split(/[?#]/)[0].replace(/\/+$/, '')}/zarr.json`;
        let res = await fetch(meta, link ? linkGet(meta) : { cache: 'no-store' });
        if (link) res = followedResponse(res, meta);
        const consolidated = res.ok && !!((await res.json().catch(() => null)) as { consolidated_metadata?: unknown } | null)?.consolidated_metadata;
        if (res.ok && consolidated) {
          this.probe = zarrFound(url);
          return;
        }
        this.probe = {
          url,
          reach: res.ok
            ? { name: 'Reachable', st: 'failed', msg: 'No consolidated metadata · write with sclab.io.write_web_zarr' }
            : { name: 'Reachable', st: 'failed', msg: `${res.status} ${res.statusText || 'Error'} · zarr.json` },
          cors: res.ok ? { name: 'CORS', st: 'ok', msg: 'Origin allowed' } : { name: 'CORS', st: 'todo', msg: 'Not checked · no file returned' },
          size: res.ok ? 'Not reported · many files' : '',
          bytes: 0,
        };
        return;
      }
      const res = await headOrFirstByte(url, { link });
      const len = Number(res.headers.get('Content-Range')?.split('/')[1] ?? res.headers.get('Content-Length'));
      if (res.ok) {
        this.probe = {
          url,
          reach: { name: 'Reachable', st: 'ok', msg: `${res.status} ${res.statusText || 'OK'}` },
          cors: { name: 'CORS', st: 'ok', msg: 'Origin allowed' },
          size: len > 0 ? `${fmtSize(len)} (Content-Length)` : 'Not reported',
          bytes: len > 0 ? len : 0,
        };
      } else {
        this.probe = {
          url,
          reach: { name: 'Reachable', st: 'failed', msg: `${res.status} ${res.statusText || 'Error'}` },
          cors: { name: 'CORS', st: 'todo', msg: 'Not checked · no file returned' },
          size: '',
          bytes: 0,
        };
      }
    } catch (e) {
      if (e instanceof LinkRedirectError) {
        this.probe = {
          url,
          reach: { name: 'Reachable', st: 'failed', msg: e.message },
          cors: { name: 'CORS', st: 'todo', msg: 'Not checked · no file returned' },
          size: '',
          bytes: 0,
        };
        return;
      }
      // fetch hides why: a CORS block and an unreachable host look the same
      this.probe = {
        url,
        reach: { name: 'Reachable', st: 'todo', msg: 'Unknown · browser hides the reason' },
        cors: {
          name: 'CORS',
          st: 'failed',
          msg: 'Blocked or no answer · server must allow this site (CORS)',
        },
        size: '',
        bytes: 0,
      };
    } finally {
      this.checking = false;
      // the URL (or a name) changed while this ran
      if (this.key !== key) this.autoCheck();
    }
  }

  /** A tab chosen by the user: in view, and remembered as the last one used on this backend. */
  useTab(t: SourceTab) {
    // This computer without a folder picker (Firefox, Safari, phones) is listed, off: never the tab in view
    if (t === 'folders' && !directoryPicker()) return;
    this.tab = t;
    try {
      const k: TabBackend = runtime.backend.kind === 'kernel' ? 'kernel' : 'pyodide';
      globalThis.localStorage?.setItem(TAB_KEY, JSON.stringify({ ...savedTabs(), [k]: t }));
    } catch {
      /* not kept */
    }
  }

  /** This computer picked a file or a Zarr store (null: none); a file's header is checked as a picked file's. */
  setFolderPick(p: FolderPick | null) {
    this.folderSel = p;
    this.folderMtx = null;
    if (p?.kind === 'file') void this.checkFile(p.file);
  }

  /** This computer picked a 10x mtx set. */
  setFolderMtx(c: MtxChoice | null) {
    this.folderMtx = c;
    this.folderSel = null;
  }

  /** Open an object URL (the S3 tab's "Paste an object URL"): the URL tab, with it checked. */
  useUrl(url: string) {
    this.urlText = url;
    this.urlNames = NO_NAMES();
    this.urlNamesOpen = false;
    this.tab = 'url';
  }

  setFile(f: File | null) {
    this.file = f;
    this.dir = null;
    this.localMtx = null;
    if (f) void this.checkFile(f);
  }

  /** Why the chosen local file can't open, '' when it can (or isn't checked). */
  get fileProblem(): string {
    const f = this.tab === 'folders' ? (this.folderSel?.kind === 'file' ? this.folderSel.file : null) : this.file;
    return this.shortFile && f && this.shortFile.file === f ? this.shortFile.text : '';
  }

  /** An .h5ad / 10x .h5 says in its first bytes how long it is: a shorter file is refused before Open. */
  private async checkFile(f: File) {
    if (!/\.(h5ad|h5)$/i.test(f.name)) return;
    let head: Uint8Array;
    try {
      head = new Uint8Array(await f.slice(0, HEAD_BYTES).arrayBuffer());
    } catch {
      return; // unreadable: Open says why
    }
    const need = shortOf(head, f.size);
    if (need !== null) this.shortFile = { file: f, text: shortText(f.size, need, 'copy') };
  }

  /** A picked or dropped folder: a .zarr store, or a folder of 10x mtx files (the picked folder itself if it holds
   *  them, else the first mtx folder inside it). Anything else is kept so the card can say no. */
  setDir(d: PickedDir | null) {
    this.file = null;
    this.dir = null;
    this.localMtx = null;
    if (!d) return;
    if (!isZarrDir(d)) {
      const groups = detectLocalMtx(d.files.map((f) => ({ name: f.path.split('/').pop()!, webkitRelativePath: `${d.name}/${f.path}`, file: f.file })));
      const g = pickLocalGroup(groups);
      if (g) {
        this.localMtx = {
          origin: 'local',
          name: g.folder.split('/').pop() || d.name,
          where: '',
          files: g.files.map((f) => ({ name: f.name, size: f.file.size, file: f.file })),
          det: { status: g.status, roles: g.roles, missing: g.missing, prefix: g.prefix, candidates: g.candidates },
          picks: { ...g.roles },
          expanded: false,
        };
        return;
      }
    }
    this.dir = d;
  }

  /** The S3 tab picked one object (null: none). */
  setS3Object(o: S3Object | null) {
    this.s3Object = o;
    this.s3Mtx = null;
  }

  /** The S3 tab picked the folder it is in as one 10x mtx dataset, from the files its listing holds. */
  setS3Mtx(c: MtxChoice | null) {
    this.s3Mtx = c;
    this.s3Object = null;
  }

  /** The 10x mtx folder of the current tab, if it is one (S3 or local; a folder URL has its own `mtxView`). */
  private get choice(): MtxChoice | null {
    if (this.tab === 's3') return this.s3Mtx;
    if (runtime.backend.kind === 'kernel') return null;
    return this.tab === 'local' ? this.localMtx : this.tab === 'folders' ? this.folderMtx : null;
  }

  /** The aside's 10x mtx block for the current tab, null when the selection is not a 10x mtx folder. */
  get mtxView(): MtxView | null {
    const none = { matrix: '', features: '', barcodes: '' };
    const c = this.choice;
    if (c) {
      return {
        mode: 'select',
        name: c.name,
        where: c.where,
        short: c.det.status === 'mtx' && !c.expanded,
        model: selectModel(c.files, c.picks),
        tried: none,
        options: c.files.map((f) => f.name),
      };
    }
    const res = this.tab === 'url' && this.parts.fmt === 'mtx' && this.urlOk ? this.urlMtx : null;
    if (!res) return null;
    return {
      mode: 'probe',
      name: this.parts.name,
      where: `${this.parts.host}/${this.parts.name}/`,
      short: false,
      model: probeModel(res),
      tried: res.tried,
      options: [],
    };
  }

  /** Role select changed (S3 or local folder). */
  setRole(role: MtxRole, name: string) {
    const c = this.choice;
    if (!c) return;
    c.picks = { ...c.picks, ...(name ? { [role]: name } : { [role]: undefined }) };
  }

  /** "Change" on a detected folder: open the role selects. */
  expandMtx() {
    const c = this.choice;
    if (c) c.expanded = true;
  }

  private mtxSource(c: MtxChoice): DatasetSource | null {
    if (selectModel(c.files, c.picks).blocked) return null;
    const files: MtxSourceFile[] = stagePlan(c.picks).map(({ from, to }) => {
      const f = c.files.find((x) => x.name === from)!;
      return { name: to, ...(f.file ? { file: f.file } : { url: f.url }), ...(f.size ? { bytes: f.size } : {}) };
    });
    const { matrix, features, barcodes } = c.picks;
    const local = c.local && matrix && features && barcodes ? { local: { ...c.local, roles: { matrix, features, barcodes } } } : {};
    return { kind: 'mtx', name: c.name, ...(c.where ? { where: c.where } : {}), ...(c.s3 ? { s3: c.s3 } : {}), files, ...local };
  }

  /** The dataset that Open opens, from the current tab. A file named .zarr is not a store (a folder is). */
  get source(): DatasetSource | null {
    if (this.tab === 'url') {
      if (!this.urlOk) return null;
      const url = this.urlText.trim();
      if (this.parts.fmt !== 'mtx')
        return { kind: 'url', url, name: this.parts.name, ...(url === this.linkedUrl ? { linked: true } : {}), ...(this.parts.fmt === 'zarr' ? { format: 'zarr' } : {}) };
      const res = this.urlMtx;
      if (!res || probeModel(res).blocked) return null;
      const files: MtxSourceFile[] = stagePlan(res.roles).map(({ from, to }) => ({
        name: to,
        url: res.base + encodeURIComponent(from),
        ...(res.sizes[from] ? { bytes: res.sizes[from] } : {}),
      }));
      return { kind: 'mtx', name: this.parts.name, where: `${this.parts.host}/${this.parts.name}/`, files };
    }
    if (this.tab === 'server') return this.server;
    if (this.tab === 'folders') {
      // a Jupyter kernel: a file goes up to it; a Zarr store or a 10x mtx set doesn't (their rows are off)
      if (this.folderMtx) return runtime.backend.kind === 'kernel' ? null : this.mtxSource(this.folderMtx);
      const p = this.folderSel;
      // a Zarr store is read on Open (state/localFolders.svelte.ts: openSelected)
      return p?.kind === 'file' ? { kind: 'file', file: p.file, local: p.local } : null;
    }
    if (this.tab === 's3') {
      if (this.s3Mtx) return this.mtxSource(this.s3Mtx);
      const o = this.s3Object;
      return o ? { kind: 'url', url: o.url, name: o.name, s3: o.dir } : null;
    }
    // a Jupyter kernel: a file from this computer is uploaded; a folder isn't (LocalSource says so)
    if ((this.localMtx || this.dir) && runtime.backend.kind === 'kernel') return null;
    if (this.localMtx) return this.mtxSource(this.localMtx);
    if (this.dir) return isZarrDir(this.dir) && this.dir.files.length ? { kind: 'dir', name: this.dir.name, files: this.dir.files } : null;
    const fmt = this.file ? formatOf(this.file.name) : '';
    return this.file && fmt && fmt !== 'zarr' && fmt !== 'mtx' ? { kind: 'file', file: this.file } : null;
  }
}

export const picker = new Picker();
