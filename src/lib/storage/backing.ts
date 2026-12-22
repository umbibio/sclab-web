// What a listed dataset loads from, and whether it is still there (docs/contracts/browser-storage.md): its browser copy
// (OPFS), or a local file the user picked. Pure: the states, their words, the error mapping, the source probe.
import type { DatasetSource } from '../backend';

/** 'copy-lost': its browser copy is gone (site data cleared, another tab); 'source-missing': a picked local file or
 *  folder can't be read any more (moved, deleted, rewritten). */
export type Backing = 'ok' | 'copy-lost' | 'source-missing';

/** The designer's words (verbatim). */
export const BACKING_TEXT = {
  copyTag: 'Browser copy lost',
  sourceTag: 'Source file not found',
  copyStatus: 'Browser copy lost · open the source again',
  sourceStatus: 'Source file not found · locate it',
  openSource: 'Open source again',
  open: 'Open…',
  locate: 'Locate file…',
  linked: (file: string) => `Linked ${file}`,
  differs: 'This file differs from the original · use it anyway?',
  useIt: 'Use it',
  loadCopy: (name: string) => `Can't load ${name} · its browser copy is gone`,
  loadSource: (name: string) => `Can't load ${name} · source file not found`,
  mergeCopy: (name: string) => `Can't merge · ${name}'s browser copy is gone`,
  mergeSource: (name: string) => `Can't merge · ${name}'s source file isn't found`,
};

/** A state's tag in a row and its status line ('' ok). */
export const backingTag = (b: Backing | undefined) => (b === 'copy-lost' ? BACKING_TEXT.copyTag : b === 'source-missing' ? BACKING_TEXT.sourceTag : '');
export const backingStatus = (b: Backing | undefined) => (b === 'copy-lost' ? BACKING_TEXT.copyStatus : b === 'source-missing' ? BACKING_TEXT.sourceStatus : '');

/** A read that failed because what it reads is gone or unreadable: the worker's typed errors, a DOMException by name,
 *  or its text alone (one that lost its name on the way). */
export const isMissing = (e: { type: string; message: string }) =>
  /^(CopyLost|SourceMissing|NotFoundError|NotReadableError)$/.test(e.type) || /requested file or directory could not be found|requested file could not be read/i.test(e.message);

/** A failed load or merge input as the typed error naming the dataset (BACKING_TEXT). `from`: what was being read. null:
 *  another kind of failure. */
export function backingError(
  e: { type: string; message: string },
  o: { name: string; from: 'copy' | 'source'; action: 'load' | 'merge' },
): { type: 'CopyLost' | 'SourceMissing'; backing: Exclude<Backing, 'ok'>; message: string } | null {
  if (!isMissing(e)) return null;
  const copy = o.from === 'copy';
  const text = o.action === 'load' ? (copy ? BACKING_TEXT.loadCopy : BACKING_TEXT.loadSource) : copy ? BACKING_TEXT.mergeCopy : BACKING_TEXT.mergeSource;
  return { type: copy ? 'CopyLost' : 'SourceMissing', backing: copy ? 'copy-lost' : 'source-missing', message: text(o.name) };
}

/** The files a source holds on this computer (the probe's: a folder's first one; a remote source: none). */
function localFiles(s: DatasetSource): File[] {
  if (s.kind === 'file') return [s.file];
  if (s.kind === 'dir') return s.files.slice(0, 1).map((f) => f.file);
  if (s.kind === 'mtx') return s.files.flatMap((f) => (f.file ? [f.file] : []));
  return [];
}

export const isLocalSource = (s: DatasetSource | null) => !!s && localFiles(s).length > 0;

/** Its local files can still be read (a browser refuses a picked File that was moved, deleted or rewritten since). A
 *  URL or a server file: true, the load itself tries it. */
export async function sourceReadable(s: DatasetSource): Promise<boolean> {
  try {
    for (const f of localFiles(s)) await f.slice(0, 1).arrayBuffer();
    return true;
  } catch {
    return false;
  }
}

/** A file up to this size is fingerprinted whole. */
const WHOLE = 16 * 2 ** 20;
const PARTS = 16;

/** A short code of a file's contents, to know a re-picked file as the same one: its size and the SHA-256 of the file, or
 *  of 16 evenly spaced 1 MB parts of a larger one (the first and last among them). null: it can't be read or hashed. */
export async function fingerprint(file: Blob): Promise<string | null> {
  if (typeof crypto === 'undefined' || !crypto.subtle) return null;
  try {
    const part = 2 ** 20;
    const data =
      file.size <= WHOLE ? file : new Blob(Array.from({ length: PARTS }, (_, i) => file.slice(Math.floor((i * (file.size - part)) / (PARTS - 1)), Math.floor((i * (file.size - part)) / (PARTS - 1)) + part)));
    const d = await crypto.subtle.digest('SHA-256', await data.arrayBuffer());
    return `${file.size}:${[...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join('')}`;
  } catch {
    return null;
  }
}

/** The browser's file dialog; null: closed without a file. Call from a click (it needs the user's gesture). */
export function pickFile(accept = ''): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.name = 'dataset-locate';
    input.accept = accept;
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}
