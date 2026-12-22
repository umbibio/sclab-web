// What a listed dataset loads from, and whether it is still there (docs/contracts/browser-storage.md): its browser copy
// (OPFS), or a local file the user picked. Pure: the states, their words, the error mapping, the source probe.
import type { DatasetSource } from '../backend';

/** 'copy-lost': its browser copy is gone (site data cleared, another tab); 'source-missing': a picked local file or
 *  folder can't be read any more (moved, deleted, rewritten). */
export type Backing = 'ok' | 'copy-lost' | 'source-missing';

export const BACKING_TEXT = {
  copyLost: 'Browser copy lost · open the source again',
  /** a dataset without a source (a merge): nothing to open again */
  copyLostNoSource: 'Browser copy lost',
  sourceMissing: 'Source file not found · locate it',
  locate: 'Locate file…',
  open: 'Open…',
  different: (what: string) => `Different file · ${what}`,
};

/** The row's text for a state ('' ok). */
export function backingText(backing: Backing | undefined, hasSource = true): string {
  if (backing === 'copy-lost') return hasSource ? BACKING_TEXT.copyLost : BACKING_TEXT.copyLostNoSource;
  if (backing === 'source-missing') return BACKING_TEXT.sourceMissing;
  return '';
}

const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** A read that failed because what it reads is gone or unreadable: the worker's typed errors, a DOMException by name,
 *  or its text alone (one that lost its name on the way). */
export const isMissing = (e: { type: string; message: string }) =>
  /^(CopyLost|SourceMissing|NotFoundError|NotReadableError)$/.test(e.type) || /requested file or directory could not be found|requested file could not be read/i.test(e.message);

/** A failed load or merge input as the typed error naming the dataset, "Can't load pbmc · browser copy lost · open the
 *  source again" · "Can't merge · pbmc · source file not found · locate it". `from`: what was being read. null: another
 *  kind of failure. */
export function backingError(
  e: { type: string; message: string },
  o: { name: string; from: 'copy' | 'source'; action: 'load' | 'merge'; hasSource?: boolean },
): { type: 'CopyLost' | 'SourceMissing'; backing: Backing; message: string } | null {
  if (!isMissing(e)) return null;
  const backing: Backing = o.from === 'copy' ? 'copy-lost' : 'source-missing';
  const head = o.action === 'merge' ? `Can't merge · ${o.name}` : `Can't load ${o.name}`;
  return { type: o.from === 'copy' ? 'CopyLost' : 'SourceMissing', backing, message: `${head} · ${lower(backingText(backing, o.hasSource ?? true))}` };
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

/** "name differs" · "size differs" · "name and size differ"; null: the same name and size. */
export function fileDiff(was: { name: string; size: number }, now: { name: string; size: number }): string | null {
  const name = was.name !== now.name;
  const size = was.size !== now.size;
  if (name && size) return 'name and size differ';
  return name ? 'name differs' : size ? 'size differs' : null;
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
