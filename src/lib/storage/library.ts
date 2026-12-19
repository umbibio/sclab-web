// The browser's Files library (src/lib/files.ts): OPFS folder sclab-files/ with one folder per file, named by its
// sha256 and holding the file under the name it was added with, plus index.json:
//   { version: 1, files: [{name, kind, size, sha256, added, used_by, stored}], trash: [...] }
// `name` is the current name (a rename only changes the index); `stored` the name inside the folder. The last removed
// file waits in `trash` (its folder kept) for Undo (restore) until the next remove or add. Used by the Pyodide worker
// and, over an in-memory folder, by the mock backend; tests run it over a fake OPFS (scripts/test-files.mjs).
import { freeName, type FileKind, type FileMeta, type FileUse, type LibraryFile } from '../files';

/** The folder operations the library needs (an OPFS directory: opfsDir; tests: a fake). */
export interface LibDir {
  dir(name: string, create?: boolean): Promise<LibDir>;
  /** a file's contents; throws when missing */
  file(name: string): Promise<Blob>;
  write(name: string, data: Blob | Uint8Array): Promise<void>;
  /** a file or a folder (with what it holds); nothing when missing */
  remove(name: string): Promise<void>;
  names(): Promise<string[]>;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
/** An OPFS directory (FileSystemDirectoryHandle) as a LibDir. Writes use createWritable, else a sync access handle (a
 *  worker without createWritable: Safari). */
export function opfsDir(h: FileSystemDirectoryHandle): LibDir {
  return {
    dir: async (name, create = false) => opfsDir(await h.getDirectoryHandle(name, { create })),
    file: async (name) => (await h.getFileHandle(name)).getFile(),
    async write(name, data) {
      const fh = await h.getFileHandle(name, { create: true });
      const bytes = data instanceof Uint8Array ? data : new Uint8Array(await data.arrayBuffer());
      if (typeof (fh as any).createWritable === 'function') {
        const w = await (fh as any).createWritable();
        await w.write(bytes);
        await w.close();
        return;
      }
      const s = await (fh as any).createSyncAccessHandle();
      try {
        s.truncate(0);
        s.write(bytes, { at: 0 });
        s.flush();
      } finally {
        s.close();
      }
    },
    async remove(name) {
      await h.removeEntry(name, { recursive: true }).catch(() => {});
    },
    async names() {
      const out: string[] = [];
      for await (const k of (h as any).keys()) out.push(k as string);
      return out;
    },
  };
}

/** A LibDir in memory (the mock backend). */
export function memoryDir(): LibDir {
  const files = new Map<string, Blob>();
  const dirs = new Map<string, LibDir>();
  return {
    async dir(name, create = false) {
      let d = dirs.get(name);
      if (!d) {
        if (!create) throw Object.assign(new Error(`No folder ${name}`), { name: 'NotFoundError' });
        dirs.set(name, (d = memoryDir()));
      }
      return d;
    },
    async file(name) {
      const f = files.get(name);
      if (!f) throw Object.assign(new Error(`No file ${name}`), { name: 'NotFoundError' });
      return f;
    },
    async write(name, data) {
      files.set(name, data instanceof Blob ? data : new Blob([data as Uint8Array<ArrayBuffer>]));
    },
    async remove(name) {
      files.delete(name);
      dirs.delete(name);
    },
    async names() {
      return [...dirs.keys(), ...files.keys()];
    },
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

interface Entry {
  name: string;
  kind: FileKind;
  size: number;
  sha256: string;
  added: string;
  used_by: FileUse[];
  stored: string;
  /** organism tags (absent: never set) */
  organisms?: string[] | null;
  /** what it was made from or where it came from (files.ts FileMeta) */
  meta?: FileMeta;
}

interface Index {
  version: 1;
  files: Entry[];
  trash: Entry[];
}

/** An error the app shows as it is ({type, message}, as a backend's). */
export class LibraryError extends Error {
  constructor(
    readonly type: string,
    message: string,
  ) {
    super(message);
  }
}

const INDEX = 'index.json';
/** the most `head` reads */
export const HEAD_BYTES = 64 * 1024;
/** tags as kept: trimmed, lower case, unique, non-empty */
/** Genome tags as kept: trimmed, inner spaces single, case kept ("GRCh38"), unique, non-empty (as files.py clean_tags). */
export const cleanTags = (tags: readonly string[]): string[] => [...new Set(tags.map((t) => String(t ?? '').trim().replace(/\s+/g, ' ')).filter(Boolean))];
const KINDS: FileKind[] = ['table', 'markers', 'gene_sets', 'model', 'reference', 'gene_table', 'other'];

export async function sha256Hex(data: Uint8Array): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', data as Uint8Array<ArrayBuffer>);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** A file name as the library keeps it: no folders, trimmed. */
export function cleanName(name: string): string {
  return String(name ?? '').replace(/[/\\]/g, '_').trim();
}

export class FileLibrary {
  private lock: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly root: LibDir,
    /** where Python reads a file (the step's param) */
    private readonly pathOf: (sha256: string, name: string) => string,
    private readonly now: () => string = () => new Date().toISOString(),
  ) {}

  /** One change at a time (the index is read, changed and written whole). */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.lock.then(fn, fn);
    this.lock = run.catch(() => {});
    return run;
  }

  private async read(): Promise<Index> {
    try {
      const v = JSON.parse(await (await this.root.file(INDEX)).text()) as Partial<Index>;
      return { version: 1, files: Array.isArray(v.files) ? v.files : [], trash: Array.isArray(v.trash) ? v.trash : [] };
    } catch {
      return { version: 1, files: [], trash: [] };
    }
  }

  private write(ix: Index): Promise<void> {
    return this.root.write(INDEX, new TextEncoder().encode(JSON.stringify(ix)));
  }

  private out(e: Entry): LibraryFile {
    const out: LibraryFile = { name: e.name, kind: e.kind, size: e.size, sha256: e.sha256, added: e.added, used_by: e.used_by.map((u) => ({ ...u })), path: this.pathOf(e.sha256, e.name) };
    if (Array.isArray(e.organisms)) out.organisms = [...e.organisms];
    if (e.meta && typeof e.meta === 'object') out.meta = JSON.parse(JSON.stringify(e.meta)) as FileMeta;
    return out;
  }

  /** Free the trash's folders (unless a file of the library has the same fingerprint). */
  private async purge(ix: Index) {
    for (const t of ix.trash) if (!ix.files.some((f) => f.sha256 === t.sha256)) await this.root.remove(t.sha256);
    ix.trash = [];
  }

  /** Every file, the newest first. */
  async list(): Promise<LibraryFile[]> {
    const ix = await this.read();
    return [...ix.files].sort((a, b) => b.added.localeCompare(a.added)).map((e) => this.out(e));
  }

  async get(sha256: string): Promise<LibraryFile | null> {
    const e = (await this.read()).files.find((f) => f.sha256 === sha256);
    return e ? this.out(e) : null;
  }

  /** A file's contents. */
  async blob(sha256: string): Promise<{ file: LibraryFile; blob: Blob }> {
    const e = (await this.read()).files.find((f) => f.sha256 === sha256);
    if (!e) throw new LibraryError('FileNotFoundError', 'Not in Files');
    return { file: this.out(e), blob: await (await this.root.dir(e.sha256)).file(e.stored) };
  }

  /** Add a file. The same fingerprint already there: nothing added (`existing`). A file of the same name with other
   *  contents is never replaced silently: the new one gets a free name ("markers (2).csv"), unless `replace` (Add file's
   *  "Replace"; `replaced`: History that used the old one then finds it "changed"). */
  add(p: { data: Blob; name: string; kind: FileKind; replace?: boolean; organisms?: string[] | null }): Promise<{ file: LibraryFile; existing: boolean; replaced: boolean }> {
    return this.serial(async () => {
      let name = cleanName(p.name);
      if (!name) throw new LibraryError('ValueError', 'Name required');
      const kind = KINDS.includes(p.kind) ? p.kind : 'other';
      const bytes = new Uint8Array(await p.data.arrayBuffer());
      const sha = await sha256Hex(bytes);
      const ix = await this.read();
      const same = ix.files.find((f) => f.sha256 === sha);
      if (same) return { file: this.out(same), existing: true, replaced: false };
      await this.purge(ix);
      if (!p.replace) name = freeName(name, ix.files);
      const old = ix.files.find((f) => f.name === name);
      if (old) {
        ix.files = ix.files.filter((f) => f !== old);
        await this.root.remove(old.sha256);
      }
      await (await this.root.dir(sha, true)).write(name, bytes);
      const e: Entry = { name, kind, size: bytes.byteLength, sha256: sha, added: this.now(), used_by: [], stored: name };
      if (Array.isArray(p.organisms)) e.organisms = cleanTags(p.organisms);
      ix.files.push(e);
      await this.write(ix);
      return { file: this.out(e), existing: false, replaced: !!old };
    });
  }

  /** Remove a file: refused while History uses it (type FileInUse) unless `force`. It waits in the trash for Undo. */
  remove(sha256: string, force = false): Promise<{ file: LibraryFile }> {
    return this.serial(async () => {
      const ix = await this.read();
      const e = ix.files.find((f) => f.sha256 === sha256);
      if (!e) throw new LibraryError('FileNotFoundError', 'Not in Files');
      if (e.used_by.length && !force) throw new LibraryError('FileInUse', `Used by ${e.used_by.length} step${e.used_by.length === 1 ? '' : 's'} in History`);
      await this.purge(ix);
      ix.files = ix.files.filter((f) => f !== e);
      ix.trash = [e];
      await this.write(ix);
      return { file: this.out(e) };
    });
  }

  /** Undo the last remove. */
  restore(sha256: string): Promise<{ file: LibraryFile }> {
    return this.serial(async () => {
      const ix = await this.read();
      const e = ix.trash.find((f) => f.sha256 === sha256);
      if (!e) throw new LibraryError('FileNotFoundError', 'Not in Files');
      if (ix.files.some((f) => f.name === e.name)) throw new LibraryError('ValueError', 'Name already used');
      ix.trash = ix.trash.filter((f) => f !== e);
      ix.files.push(e);
      await this.write(ix);
      return { file: this.out(e) };
    });
  }

  rename(sha256: string, name: string): Promise<{ file: LibraryFile }> {
    return this.serial(async () => {
      const n = cleanName(name);
      if (!n) throw new LibraryError('ValueError', 'Name required');
      const ix = await this.read();
      const e = ix.files.find((f) => f.sha256 === sha256);
      if (!e) throw new LibraryError('FileNotFoundError', 'Not in Files');
      if (ix.files.some((f) => f !== e && f.name === n)) throw new LibraryError('ValueError', 'Name already used');
      e.name = n;
      await this.write(ix);
      return { file: this.out(e) };
    });
  }

  /** A History entry's file: by fingerprint first (any name: "ok"), then by name ("changed"), else "missing". */
  async resolve(name: string, sha256: string): Promise<{ status: 'ok' | 'missing' | 'changed'; path: string | null; file: LibraryFile | null }> {
    const ix = await this.read();
    const bySha = ix.files.find((f) => f.sha256 === sha256);
    if (bySha) return { status: 'ok', path: this.pathOf(bySha.sha256, bySha.name), file: this.out(bySha) };
    const byName = ix.files.find((f) => f.name === name);
    if (byName) return { status: 'changed', path: this.pathOf(byName.sha256, byName.name), file: this.out(byName) };
    return { status: 'missing', path: null, file: null };
  }

  /** Record a step that used the file (once per dataset, step and slot). */
  use(sha256: string, use: FileUse): Promise<Record<string, never>> {
    return this.serial(async () => {
      const ix = await this.read();
      const e = ix.files.find((f) => f.sha256 === sha256);
      if (!e) return {};
      const same = (u: FileUse) => u.dataset === use.dataset && u.step === use.step && (u.slot ?? null) === (use.slot ?? null);
      if (e.used_by.some(same)) return {};
      e.used_by.push({ dataset: use.dataset, step: use.step, slot: use.slot ?? null, label: use.label });
      await this.write(ix);
      return {};
    });
  }

  /** Set a file's organism tags (null: back to never set, the guess shows again). */
  setOrganisms(sha256: string, organisms: string[] | null): Promise<{ file: LibraryFile }> {
    return this.serial(async () => {
      const ix = await this.read();
      const e = ix.files.find((f) => f.sha256 === sha256);
      if (!e) throw new LibraryError('FileNotFoundError', 'Not in Files');
      if (organisms == null) delete e.organisms;
      else e.organisms = cleanTags(organisms);
      await this.write(ix);
      return { file: this.out(e) };
    });
  }

  /** Set a file's meta (FileMeta; null or empty: removed). */
  setMeta(sha256: string, meta: FileMeta | null): Promise<{ file: LibraryFile }> {
    return this.serial(async () => {
      const ix = await this.read();
      const e = ix.files.find((f) => f.sha256 === sha256);
      if (!e) throw new LibraryError('FileNotFoundError', 'Not in Files');
      if (meta && Object.keys(meta).length) e.meta = JSON.parse(JSON.stringify(meta)) as FileMeta;
      else delete e.meta;
      await this.write(ix);
      return { file: this.out(e) };
    });
  }

  /** A file's first `n` bytes as text (the organism guess reads a table's or a GTF's first lines). */
  async head(sha256: string, n = HEAD_BYTES): Promise<{ text: string }> {
    const { blob } = await this.blob(sha256);
    return { text: await blob.slice(0, Math.max(0, Math.min(n, HEAD_BYTES))).text() };
  }

  /** Remove every file and the trash (Settings › Storage, "Clear browser files"). */
  clear(): Promise<{ removed: number }> {
    return this.serial(async () => {
      const ix = await this.read();
      for (const name of await this.root.names()) if (name !== INDEX) await this.root.remove(name);
      await this.write({ version: 1, files: [], trash: [] });
      return { removed: ix.files.length };
    });
  }

  async bytes(): Promise<number> {
    return (await this.read()).files.reduce((s, f) => s + f.size, 0);
  }
}
