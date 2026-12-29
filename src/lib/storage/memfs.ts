// What Save to S3 uploads, read straight from Pyodide's MEMFS a slice at a time (the worker, and the node smoke that
// mirrors it): the file never crosses Python -> JS as one buffer (Pyodide copies those wrongly above 2 GB of heap).
import type { ByteSource, TreeFile } from './s3upload';

/** The part of Emscripten's FS used here. */
export interface MemFS {
  stat(path: string): { size: number; mode: number };
  open(path: string, flags: string): unknown;
  read(stream: unknown, buf: Uint8Array, offset: number, length: number, position: number): number;
  write(stream: unknown, buf: Uint8Array, offset: number, length: number, position: number): number;
  close(stream: unknown): void;
  readdir(path: string): string[];
  isDir(mode: number): boolean;
}

/** A MEMFS file read a slice at a time. */
export function memfsSource(FS: MemFS, path: string): ByteSource {
  return {
    size: FS.stat(path).size,
    read(at: number, n: number) {
      const buf = new Uint8Array(n);
      const st = FS.open(path, 'r');
      try {
        let got = 0;
        while (got < n) {
          const k = FS.read(st, buf, got, n - got, at + got);
          if (!k) break;
          got += k;
        }
      } finally {
        FS.close(st);
      }
      return buf;
    },
  };
}

/** Every file under a MEMFS folder, by path inside it, sorted (zarr.json files first, so metadata lands before chunks). */
export function walkFiles(FS: MemFS, root: string): TreeFile[] {
  const out: TreeFile[] = [];
  const walk = (dir: string, rel: string) => {
    for (const f of FS.readdir(dir)) {
      if (f === '.' || f === '..') continue;
      const p = `${dir}/${f}`;
      if (FS.isDir(FS.stat(p).mode)) walk(p, `${rel}${f}/`);
      else out.push({ rel: `${rel}${f}`, src: memfsSource(FS, p) });
    }
  };
  walk(root, '');
  return out.sort((a, b) => Number(!a.rel.endsWith('zarr.json')) - Number(!b.rel.endsWith('zarr.json')) || (a.rel < b.rel ? -1 : 1));
}

/** A Blob (a folder's file) written into a MEMFS file a slice at a time (storage in a folder, storage/place.ts): never
 *  the whole file as one buffer. */
export async function blobToMemfs(FS: MemFS, blob: Blob, path: string, slice = 16 * 2 ** 20): Promise<void> {
  const st = FS.open(path, 'w');
  try {
    for (let at = 0; at < blob.size; ) {
      const buf = new Uint8Array(await blob.slice(at, at + slice).arrayBuffer());
      if (!buf.byteLength) throw Object.assign(new Error(`Read ${at} of ${blob.size} bytes`), { name: 'NotReadableError' });
      FS.write(st, buf, 0, buf.byteLength, at);
      at += buf.byteLength;
    }
  } finally {
    FS.close(st);
  }
}
