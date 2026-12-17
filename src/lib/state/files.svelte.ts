// The Files library's state (src/lib/files.ts): Settings → Files (FilesSection.svelte), the Add file dialog
// (AddFileDialog.svelte), the file field of steps (FileField.svelte, TableField.svelte), and the History hooks: a run's
// use of a file (Used by), a replay's check of the files its entries name, a backend move's carrying them along.
import type { Backend, HistoryEntry } from '../backend';
import { cleanName } from '../storage/library';
import { saveBytes } from '../download';
import {
  detectKind,
  FILE_KINDS,
  FILES_TEXT as T,
  fileSegments,
  freeName,
  HistoryFile,
  HistoryResource,
  KIND_LABEL,
  kindFor,
  libRef,
  mapRefs,
  refsIn,
  segmentsText,
  setDatasetSuffixes,
  setTableSuffixes,
  textPreview,
  type FileKind,
  type FilePreview,
  type LibraryFile,
  type ResolveStatus,
} from '../files';
import { resources, type ResourceState } from './resources.svelte';
import { runtime, toErrorInfo } from './runtime.svelte';
import { toasts } from './toasts.svelte';
import { ui } from './ui.svelte';

export { freeName };

const firstLine = (e: unknown) => toErrorInfo(e).message.split('\n')[0];
/** bytes the Add file dialog reads for its preview and kind */
const HEAD_BYTES = 64 * 1024;

/** The Add file dialog (Upload… in Settings or in a step's field; Add server file… in Settings): Name (prefilled),
 *  Kind (detected; preset and locked from a field), a short preview of the file's first bytes (a file from this
 *  browser), Add. Another file of the same name is never replaced silently: the name is prefilled free
 *  ("markers (2).csv", the muted "A different markers.csv exists"); typing the taken name back says "Replaces …" (and
 *  how many History steps will show it changed) and Add becomes a danger "Replace". */
export class AddFile {
  name = $state('');
  kind = $state<FileKind>('table');
  preview = $state.raw<FilePreview | null>(null);
  busy = $state(false);
  error = $state('');
  /** a phase under way ("Uploading", "Downloading") with its bytes */
  progress = $state<{ label: string; done?: number; total?: number } | null>(null);
  /** the file's own name, when another file already has it (the "A different … exists" note) */
  readonly taken: string;

  constructor(
    readonly file: (Blob & { name?: string }) | { server: string; name: string },
    readonly locked: FileKind | null,
    private readonly done: (f: LibraryFile) => void,
    readonly close: () => void,
  ) {
    const own = cleanName(file.name ?? 'file') || 'file';
    this.taken = files.list.some((f) => f.name === own) ? own : '';
    this.name = this.taken ? freeName(own, files.list) : own;
    this.kind = locked ?? detectKind(own);
  }

  /** Read the file's first bytes: its kind (unless locked) and preview. A server file: its kind by name. */
  async init() {
    if (!(this.file instanceof Blob)) {
      this.preview = { kind: 'none' };
      return;
    }
    try {
      const head = this.file.slice(0, HEAD_BYTES);
      const text = /\.gz$/i.test(this.name) ? '' : await head.text();
      if (!this.locked) this.kind = detectKind(this.name, text);
      this.preview = text ? textPreview(this.name, text, this.file.size <= HEAD_BYTES) : { kind: 'none' };
    } catch {
      this.preview = { kind: 'none' };
    }
  }

  /** the library's file the name typed names (Add then replaces it), or null */
  get replacing(): LibraryFile | null {
    const n = cleanName(this.name);
    return (n && files.list.find((f) => f.name === n)) || null;
  }
  /** amber: "Replaces markers.csv · 2 steps will show it changed" */
  get replaces(): string {
    const r = this.replacing;
    return r ? T.replaces(r.name, r.used_by.length) : '';
  }
  /** muted: "A different markers.csv exists" (while the name is a free one) */
  get differs(): string {
    return this.taken && !this.replacing ? T.differs(this.taken) : '';
  }

  async add() {
    const name = this.name.trim();
    if (!name) {
      this.error = T.nameRequired;
      return;
    }
    if (this.busy) return;
    this.busy = true;
    this.error = '';
    const replace = !!this.replacing;
    try {
      const src = this.file instanceof Blob ? { file: this.file, name } : { server: this.file.server, name };
      const r = await runtime.backend.call('files.add', { ...src, kind: this.kind, replace }, {
        onEvent: (e) => {
          if (e.type === 'progress') this.progress = { label: e.label, done: e.done, total: e.total };
        },
      });
      await files.load();
      if (r.existing) toasts.push('info', T.already(r.file.name));
      files.selected = r.file.sha256;
      this.close();
      this.done(r.file);
    } catch (e) {
      this.error = firstLine(e);
    } finally {
      this.busy = false;
      this.progress = null;
    }
  }
}

class Files {
  list = $state.raw<LibraryFile[]>([]);
  /** where they are kept: "browser", or the folder on the server */
  dir = $state('browser');
  bytes = $state(0);
  loaded = $state(false);
  error = $state('');
  /** the toolbar's search and kind */
  query = $state('');
  kind = $state<FileKind | ''>('');
  /** the row in rename, its text and error */
  renaming = $state<string | null>(null);
  renameText = $state('');
  renameError = $state('');
  /** Delete of a used file: the confirm */
  confirm = $state.raw<LibraryFile | null>(null);
  /** the Add file dialog */
  adding = $state.raw<AddFile | null>(null);
  /** the row to show selected (the file just added, or found already there) */
  selected = $state<string | null>(null);
  private seq = 0;

  get bySha(): Map<string, LibraryFile> {
    return new Map(this.list.map((f) => [f.sha256, f]));
  }

  get intro(): string {
    return this.dir === 'browser' ? T.introBrowser : T.introKernel(this.dir);
  }

  get usage(): string {
    return T.usage(this.list.length, this.bytes);
  }

  /** the kinds of the select: "other" only when a file has it */
  get kinds(): FileKind[] {
    return FILE_KINDS.filter((k) => k !== 'other' || this.list.some((f) => f.kind === 'other'));
  }

  get shown(): LibraryFile[] {
    const q = this.query.trim().toLowerCase();
    return this.list.filter((f) => (!this.kind || f.kind === this.kind) && (!q || f.name.toLowerCase().includes(q) || KIND_LABEL[f.kind].toLowerCase().includes(q)));
  }

  /** The files of a kind, the newest first (a field's popover). */
  ofKind(kind: FileKind): LibraryFile[] {
    return this.list.filter((f) => f.kind === kind);
  }

  async load(b: Backend = runtime.backend) {
    const k = ++this.seq;
    try {
      const r = await b.call('files.list', {});
      if (k !== this.seq) return;
      this.list = r.files;
      this.dir = r.dir;
      this.bytes = r.bytes;
      this.error = '';
    } catch (e) {
      if (k !== this.seq) return;
      this.list = [];
      this.bytes = 0;
      this.error = firstLine(e);
    } finally {
      if (k === this.seq) this.loaded = true;
    }
  }

  /** Upload… : the Add file dialog for `file`; `kind` presets and locks the kind (a field's). */
  openAdd(file: (Blob & { name?: string }) | { server: string; name: string }, kind: FileKind | null = null, done: (f: LibraryFile) => void = () => {}) {
    const a = new AddFile(file, kind, done, () => {
      if (this.adding === a) this.adding = null;
    });
    this.adding = a;
    void a.init();
    return a;
  }

  /** A server file (kernel) chosen from a step's field: copied in by the kernel as the field's kind (a name taken by
   *  other contents: a free name, never a silent replace). Settings → Add server file… opens Add file instead. */
  async addServer(path: string, name: string, kind: FileKind | null = null): Promise<LibraryFile | null> {
    try {
      const r = await runtime.backend.call('files.add', { server: path, name, kind: kind ?? detectKind(name) });
      await this.load();
      if (r.existing) toasts.push('info', T.already(r.file.name));
      this.selected = r.file.sha256;
      return r.file;
    } catch (e) {
      toasts.push('error', T.cantAdd(name, firstLine(e)));
      return null;
    }
  }

  startRename(f: LibraryFile) {
    this.renaming = f.sha256;
    this.renameText = f.name;
    this.renameError = '';
  }

  cancelRename() {
    this.renaming = null;
    this.renameError = '';
  }

  /** Inline rename: "Name required", "Name already used" stay on the row until fixed or canceled. */
  async commitRename(): Promise<boolean> {
    const sha = this.renaming;
    if (!sha) return false;
    const f = this.bySha.get(sha);
    const name = this.renameText.trim();
    if (!name) {
      this.renameError = T.nameRequired;
      return false;
    }
    if (f && name === f.name) {
      this.cancelRename();
      return true;
    }
    if (this.list.some((x) => x.sha256 !== sha && x.name === name)) {
      this.renameError = T.nameUsed;
      return false;
    }
    try {
      await runtime.backend.call('files.rename', { sha256: sha, name });
      this.cancelRename();
      await this.load();
      return true;
    } catch (e) {
      this.renameError = firstLine(e);
      return false;
    }
  }

  /** Delete: an unused file at once (toast with Undo); a used one asks first (confirm). */
  async remove(f: LibraryFile) {
    if (f.used_by.length) {
      this.confirm = f;
      return;
    }
    await this.doRemove(f, false);
  }

  async doRemove(f: LibraryFile, force: boolean) {
    this.confirm = null;
    try {
      await runtime.backend.call('files.remove', { sha256: f.sha256, force });
      await this.load();
      toasts.push('success', T.deleted(f.name), { label: T.undo, run: () => void this.undo(f) });
    } catch (e) {
      toasts.push('error', T.cantDo(`delete ${f.name}`, firstLine(e)));
    }
  }

  async undo(f: LibraryFile) {
    try {
      await runtime.backend.call('files.restore', { sha256: f.sha256 });
      await this.load();
      this.selected = f.sha256;
    } catch (e) {
      toasts.push('error', T.cantDo(`restore ${f.name}`, firstLine(e)));
    }
  }

  async download(f: LibraryFile) {
    try {
      const r = await runtime.backend.call('files.read', { sha256: f.sha256 });
      saveBytes(r.file.name, r.bytes);
    } catch (e) {
      toasts.push('error', T.cantDo(`download ${f.name}`, firstLine(e)));
    }
  }

  /** Settings → Files (the field's "Manage files"). */
  manage() {
    ui.openSettings('files');
  }

  /** After a step's run: the files its params name record it (Used by). */
  async noteUse(params: unknown, use: { dataset: string; step: string; slot?: string | null; label: string }, b: Backend = runtime.backend) {
    const refs = refsIn(params);
    if (!refs.length) return;
    for (const r of refs) {
      const got = await b.call('files.resolve', { name: r.name, sha256: r.sha256 }).catch(() => null);
      if (got?.status === 'ok' && got.file) await b.call('files.use', { sha256: got.file.sha256, use }).catch(() => {});
    }
    await this.load(b);
  }
}

export const files = new Files();

/** History params of a file: "markers.csv" and its fingerprint. A library path: the file's current name (from the library
 *  when it has the fingerprint) and its fingerprint; else the run's record of it (`rec`: sclab dev74 schema.File's
 *  `<prefix>_file` and `<prefix>_sha256`); else null. */
export function historyFile(path: unknown, names: Map<string, LibraryFile> = files.bySha, rec?: { file: unknown; sha256: unknown } | null): HistoryFile | null {
  const r = libRef(path);
  if (r) return new HistoryFile(names.get(r.sha256)?.name ?? r.name, r.sha256);
  if (rec && typeof rec.file === 'string' && rec.file && typeof rec.sha256 === 'string' && rec.sha256) return new HistoryFile(rec.file, rec.sha256);
  return null;
}

/** historyFile as plain text: "markers.csv · 3f2a9c1d". */
export function historyFileText(path: unknown, names: Map<string, LibraryFile> = files.bySha, rec?: { file: unknown; sha256: unknown } | null): string | null {
  const f = historyFile(path, names, rec);
  return f && segmentsText(fileSegments(f));
}

/** The file records of a run (sclab dev74 schema.File: `<prefix>_file`, `<prefix>_sha256`, `<prefix>_size`), by
 *  prefix, with the param that named the file: `<prefix>_path`, else `<prefix>`, else the one whose path ends in the
 *  recorded name (a `record_as` prefix, e.g. scBAMqc's bam_qc for `path`), else none. */
export function fileRecords(p: Record<string, unknown> | null | undefined): { prefix: string; param: string | null; file: string; sha256: string }[] {
  if (!p) return [];
  const out: { prefix: string; param: string | null; file: string; sha256: string }[] = [];
  for (const [k, file] of Object.entries(p)) {
    const prefix = k.endsWith('_file') ? k.slice(0, -5) : '';
    const sha256 = p[`${prefix}_sha256`];
    if (!prefix || typeof file !== 'string' || typeof sha256 !== 'string') continue;
    const base = (v: unknown) => (typeof v === 'string' ? v.split('/').pop() : undefined);
    const named = [`${prefix}_path`, prefix].find((n) => n in p && n !== k);
    const param = named ?? Object.keys(p).find((n) => n !== k && base(p[n]) === file) ?? null;
    out.push({ prefix, param, file, sha256 });
  }
  return out;
}

/** History's params with every file as a HistoryFile: a run's file record under the param that named the file, its
 *  `_file`, `_sha256` and `_size` dropped; a library path elsewhere by its current name. A file a plugin offers (sclab
 *  dev76 `<prefix>_resource`) as a HistoryResource ("markers = ScTypeDB full (built-in)"), its `_resource` dropped. */
export function historyFiles(p: Record<string, unknown> | null | undefined, names: Map<string, LibraryFile> = files.bySha): Record<string, unknown> | null | undefined {
  const recs = fileRecords(p);
  if (!p || (!recs.length && !Object.values(p).some((v) => libRef(v)))) return p;
  const out: Record<string, unknown> = {};
  const resource = (prefix: string) => (typeof p[`${prefix}_resource`] === 'string' && p[`${prefix}_resource`] ? (p[`${prefix}_resource`] as string) : null);
  const drop = new Set(recs.flatMap((r) => [`${r.prefix}_sha256`, `${r.prefix}_size`, ...(r.param ? [`${r.prefix}_file`] : []), ...(resource(r.prefix) ? [`${r.prefix}_resource`] : [])]));
  for (const [k, v] of Object.entries(p)) {
    if (drop.has(k)) continue;
    const r = recs.find((x) => x.param === k || (!x.param && `${x.prefix}_file` === k));
    const res = r && resource(r.prefix);
    out[k] = res ? new HistoryResource(res, r.prefix) : r ? (historyFile(r.param ? v : null, names, r) ?? v) : (historyFile(v, names) ?? v);
  }
  return out;
}

/** A replay's check of an entry's files on backend `b`: the entry with each library path as `b`'s copy (by fingerprint),
 *  or the first file that is "changed" or "missing" there. */
export async function checkEntryFiles(b: Backend, e: HistoryEntry): Promise<{ entry: HistoryEntry; problem: { name: string; status: 'changed' | 'missing' } | null }> {
  // the files plugins offer that it used (sclab dev76 `<prefix>_resource`): fetched on `b` first (the browser can't
  // fetch them from Python), the replay reads `b`'s copy (rpc resource_local)
  for (const name of resourcesIn(e.params)) {
    try {
      await b.call('resources.get', { name });
    } catch {
      return { entry: e, problem: { name, status: 'missing' } };
    }
  }
  const refs = refsIn(e.params);
  if (!refs.length) return { entry: e, problem: null };
  const paths = new Map<string, string>();
  for (const r of refs) {
    let got: { status: ResolveStatus; path: string | null; file: LibraryFile | null };
    try {
      got = await b.call('files.resolve', { name: r.name, sha256: r.sha256 });
    } catch {
      return { entry: e, problem: { name: r.name, status: 'missing' } };
    }
    if (got.status !== 'ok' || !got.path) return { entry: e, problem: { name: got.file?.name ?? r.name, status: got.status === 'changed' ? 'changed' : 'missing' } };
    paths.set(r.sha256, got.path);
  }
  return { entry: { ...e, params: mapRefs(e.params, (r) => paths.get(r.sha256)) as HistoryEntry['params'] }, problem: null };
}

/** The resources a run's params name (sclab dev76 `<prefix>_resource`). */
export function resourcesIn(p: Record<string, unknown> | null | undefined): string[] {
  return Object.entries(p ?? {}).flatMap(([k, v]) => (k.endsWith('_resource') && typeof v === 'string' && v ? [v] : []));
}

/** The library files a History names that backend `from` has, for a backend move. */
export async function usedFiles(from: Backend, history: HistoryEntry[]): Promise<LibraryFile[]> {
  const out: LibraryFile[] = [];
  for (const r of refsIn(history.map((h) => h.params))) {
    const got = await from.call('files.resolve', { name: r.name, sha256: r.sha256 }).catch(() => null);
    if (got?.status === 'ok' && got.file && !out.some((f) => f.sha256 === got.file!.sha256)) out.push(got.file);
  }
  return out;
}

/** A backend move: copy `list` from `from` into `to` (same names, kinds and fingerprints; one already there is kept).
 *  `line` gets "Moving 3 files · 12 MB". */
export async function carryFiles(from: Backend, to: Backend, list: LibraryFile[], line: (text: string) => void): Promise<void> {
  if (!list.length) return;
  line(T.moving(list.length, list.reduce((s, f) => s + f.size, 0)));
  for (const f of list) {
    const there = await to.call('files.resolve', { name: f.name, sha256: f.sha256 }).catch(() => null);
    if (there?.status === 'ok') continue;
    const { bytes } = await from.call('files.read', { sha256: f.sha256 });
    // a file of that name with other contents there keeps its name; this one comes in under a free one
    const name = there?.status === 'changed' ? freeName(f.name, (await to.call('files.list', {})).files) : f.name;
    const r = await to.call('files.add', { file: new File([bytes as Uint8Array<ArrayBuffer>], name), name, kind: f.kind });
    for (const u of f.used_by) await to.call('files.use', { sha256: r.file.sha256, use: u }).catch(() => {});
  }
}


/** The file field of a step (FileField.svelte; TableField uses it for Attach Metadata's table): a select-style button
 *  with the file's name and size, its popover (the library's files of the field's kind, the newest first, a search above
 *  8; Upload…, Server file… with a kernel; Manage files), the "missing" and "changed" states of a path History recorded,
 *  and a preview disclosure (closed by default). */
export class FileFieldState {
  open = $state(false);
  query = $state('');
  status = $state<'empty' | 'ok' | 'missing' | 'changed' | 'plain'>('empty');
  /** ok: the file; changed: the current file of that name */
  file = $state.raw<LibraryFile | null>(null);
  /** the name History recorded */
  recorded = $state('');
  previewOpen = $state(false);
  preview = $state.raw<FilePreview | null>(null);
  previewError = $state('');
  /** sclab dev76: the built-in resource chosen here last (its download's progress and error, Retry); null once a
   *  library file is chosen */
  resource = $state<string | null>(null);
  /** the value it names (a library path, a resource's cached file, any path) */
  value = $state('');
  /** a built-in resource fetched: its file becomes the value (FileField: the param; TableField: previewed, then set) */
  onResource: ((path: string, name: string) => void) | null = null;
  private seq = 0;
  private path = '';

  /** the kinds it lists (scType's Markers: Marker table and Gene sets); `kind`: the first */
  readonly kinds: FileKind[];
  readonly kind: FileKind;

  constructor(
    kind: FileKind | FileKind[],
    /** a library file chosen (from the list, Upload…, Server file…, Use current) */
    private readonly pick: (f: LibraryFile) => void,
    /** the files it takes (a File param's `accept`: fileParamField); default: any of its kinds */
    private readonly takes: (name: string) => boolean = () => true,
  ) {
    this.kinds = Array.isArray(kind) ? kind : [kind];
    this.kind = this.kinds[0];
  }

  private ofKinds(): LibraryFile[] {
    return (this.kinds.length === 1 ? files.ofKind(this.kind) : files.list.filter((f) => this.kinds.includes(f.kind))).filter((f) => this.takes(f.name));
  }

  /** The value changed (or the library did): what it names here. */
  async resolve(path: string, b: Backend = runtime.backend) {
    const k = ++this.seq;
    if (path !== this.path) {
      this.preview = null;
      this.previewError = '';
    }
    this.path = path;
    this.value = path;
    const r = libRef(path);
    if (!path) {
      [this.status, this.file, this.recorded] = ['empty', null, ''];
      return;
    }
    if (!r) {
      [this.status, this.file, this.recorded] = ['plain', null, path.split('/').pop() ?? path];
      return;
    }
    this.recorded = r.name;
    try {
      const got = await b.call('files.resolve', { name: r.name, sha256: r.sha256 });
      if (k !== this.seq) return;
      this.status = got.status;
      this.file = got.file;
    } catch {
      if (k !== this.seq) return;
      [this.status, this.file] = ['missing', null];
    }
  }

  /** The built-in resource the value is (its cached file, fetched by this page), else null: the field shows its name
   *  with the "Built-in" tag. */
  get builtIn(): string | null {
    const v = this.value;
    if (!v) return null;
    for (const [name, s] of Object.entries(resources.states)) if (s.path === v) return name;
    return null;
  }

  /** The chosen resource's download while it runs or after it failed (the field's progress line, or its error with
   *  Retry); null otherwise. */
  get download(): (ResourceState & { name: string; line: string }) | null {
    const name = this.resource;
    const s = name ? resources.states[name] : undefined;
    const line = name ? resources.line(name) : null;
    return name && s && line && (s.status === 'downloading' || s.status === 'error') ? { ...s, name, line } : null;
  }

  /** A built-in resource chosen in the picker: fetched into the backend's cache (once; progress in `download`), then
   *  its file is the value (`onResource`). False when the download failed (Retry: `retryResource`) or another choice
   *  came meanwhile. */
  async useResource(name: string): Promise<boolean> {
    this.open = false;
    this.resource = name;
    const path = await resources.get(name);
    if (!path || this.resource !== name) return false;
    this.onResource?.(path, name);
    return true;
  }

  /** "Retry" after a failed download. */
  retryResource(): Promise<boolean> {
    return this.resource ? this.useResource(this.resource) : Promise.resolve(false);
  }

  /** the button's text: "markers.csv · 24 KB", "Choose a file", "markers.csv · missing", a built-in resource's name, ... */
  get label(): string {
    const b = this.builtIn;
    if (b) return b;
    if (this.status === 'ok' && this.file) return T.fieldValue(this.file.name, this.file.size);
    if (this.status === 'missing') return T.missing(this.recorded);
    if (this.status === 'changed') return T.changed(this.recorded);
    if (this.status === 'plain') return this.recorded;
    return T.choose;
  }

  get searchable(): boolean {
    return this.ofKinds().length > 8;
  }

  get options(): LibraryFile[] {
    const q = this.searchable ? this.query.trim().toLowerCase() : '';
    return this.ofKinds().filter((f) => !q || f.name.toLowerCase().includes(q));
  }

  toggle() {
    this.open = !this.open;
    if (this.open) {
      this.query = '';
      void files.load();
    }
  }

  choose(f: LibraryFile) {
    this.open = false;
    this.resource = null;
    this.pick(f);
  }

  /** "Use current": the file of that name now (status changed). */
  useCurrent() {
    this.resource = null;
    if (this.file) this.pick(this.file);
  }

  /** Upload… from the field: the Add file flow, its kind locked to the field's (of several: the one its name says,
   *  kindFor); the new file is chosen. */
  upload(file: Blob & { name?: string }) {
    this.open = false;
    files.openAdd(file, kindFor(this.kinds, file.name ?? ''), (f) => {
      this.resource = null;
      this.pick(f);
    });
  }

  async togglePreview(b: Backend = runtime.backend) {
    this.previewOpen = !this.previewOpen;
    if (!this.previewOpen || this.preview || !this.file || this.status !== 'ok') return;
    const k = this.seq;
    try {
      const pv = await b.call('files.read_preview', { sha256: this.file.sha256 });
      if (k === this.seq) this.preview = pv;
    } catch (e) {
      if (k === this.seq) this.previewError = firstLine(e);
    }
  }
}

// sclab dev76: the table suffixes sclab and the plugins read (env.info `readers`): a library file of a plugin's table
// type is a table too; sclab dev77: a plugin's dataset type is a Reference dataset
runtime.onReady((env) => {
  setTableSuffixes(env.readers?.table);
  setDatasetSuffixes(env.readers?.adata);
});
