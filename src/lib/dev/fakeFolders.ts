// In-memory stand-ins for File System Access directory and file handles (synthetic names and bytes only): the node
// tests of the This computer tab and the dev server's `?folders=demo` (dev/demoFolders.ts). Only what the app uses:
// entries(), getFileHandle, getDirectoryHandle, isSameEntry, resolve, queryPermission / requestPermission (read), and a
// file's getFile(). Read only: nothing here writes.

/* eslint-disable @typescript-eslint/no-explicit-any */
const err = (name: string, message = name) => Object.assign(new Error(message), { name });

export type Perm = 'granted' | 'prompt' | 'denied';

/** A tree's shared state: its permission now, the answer a request gives, every request made. */
export interface FakeRoot {
  perm: Perm;
  answer: Perm;
  requests: number;
}

export class FakeFile {
  readonly kind = 'file';
  gone = false;
  constructor(
    public name: string,
    public parent: FakeDir,
    public bytes: Uint8Array | number,
    public mtime = Date.UTC(2026, 11, 1),
  ) {}
  async getFile(): Promise<File> {
    this.parent.check();
    if (this.gone) throw err('NotFoundError');
    const body = typeof this.bytes === 'number' ? new Uint8Array(this.bytes) : this.bytes;
    return new File([body as BlobPart], this.name, { lastModified: this.mtime });
  }
  async isSameEntry(o: unknown) {
    return o === this;
  }
  async queryPermission() {
    return this.parent.root.perm;
  }
}

export class FakeDir {
  readonly kind = 'directory';
  kids = new Map<string, FakeDir | FakeFile>();
  gone = false;
  root: FakeRoot;
  constructor(
    public name: string,
    public parent: FakeDir | null = null,
    root?: FakeRoot,
  ) {
    this.root = root ?? parent?.root ?? { perm: 'granted', answer: 'granted', requests: 0 };
  }
  /** a read: not allowed or gone throws as a browser does */
  check() {
    for (let d: FakeDir | null = this; d; d = d.parent) if (d.gone) throw err('NotFoundError', 'A requested file or directory could not be found');
    if (this.root.perm !== 'granted') throw err('NotAllowedError');
  }
  dir(name: string): FakeDir {
    const d = new FakeDir(name, this);
    this.kids.set(name, d);
    return d;
  }
  file(name: string, bytes: Uint8Array | number = 16, mtime?: number): FakeFile {
    const f = new FakeFile(name, this, bytes, mtime);
    this.kids.set(name, f);
    return f;
  }
  async *entries(): AsyncGenerator<[string, FakeDir | FakeFile]> {
    this.check();
    for (const [k, v] of [...this.kids]) yield [k, v];
  }
  async *values() {
    for await (const [, v] of this.entries()) yield v;
  }
  async getFileHandle(name: string, o: { create?: boolean } = {}) {
    if (o.create) throw err('NotAllowedError', 'read only');
    this.check();
    const k = this.kids.get(name);
    if (!k) throw err('NotFoundError');
    if (k.kind !== 'file') throw err('TypeMismatchError');
    return k;
  }
  async getDirectoryHandle(name: string, o: { create?: boolean } = {}) {
    if (o.create) throw err('NotAllowedError', 'read only');
    this.check();
    const k = this.kids.get(name);
    if (!k) throw err('NotFoundError');
    if (k.kind !== 'directory') throw err('TypeMismatchError');
    return k;
  }
  async isSameEntry(o: unknown) {
    return o === this;
  }
  async resolve(h: any): Promise<string[] | null> {
    const path: string[] = [];
    for (let x = h; x; x = x.parent) {
      if (x === this) return path.reverse();
      path.push(x.name);
    }
    return null;
  }
  async queryPermission() {
    return this.root.perm;
  }
  async requestPermission() {
    this.root.requests++;
    this.root.perm = this.root.answer;
    return this.root.perm;
  }
  async removeEntry() {
    throw err('NotAllowedError', 'read only');
  }
}

/** A tree from a plain object: a string or number is a file (its bytes or its size), an object a folder. */
export function fakeTree(name: string, spec: Record<string, unknown>, root?: FakeRoot): FakeDir {
  const d = new FakeDir(name, null, root);
  const fill = (dir: FakeDir, s: Record<string, unknown>) => {
    for (const [k, v] of Object.entries(s)) {
      if (typeof v === 'string') dir.file(k, new TextEncoder().encode(v));
      else if (typeof v === 'number') dir.file(k, v);
      else if (v instanceof Uint8Array) dir.file(k, v);
      else fill(dir.dir(k), v as Record<string, unknown>);
    }
  };
  fill(d, spec);
  return d;
}
/* eslint-enable @typescript-eslint/no-explicit-any */
