// An HDF5 file (.h5ad, 10x .h5) records in its superblock how long it is. Fewer bytes than that and h5py refuses it
// ("truncated file"), so the app says so itself: in the picker (from the first bytes and File.size, before Open) and in
// the worker (from the bytes actually read or downloaded). src/py/sclab_web/hdf5_header.py is the kernel's copy.
import { sizePair } from '../nb';

const SIGNATURE = [0x89, 0x48, 0x44, 0x46, 0x0d, 0x0a, 0x1a, 0x0a]; // \x89HDF\r\n\x1a\n

/** How much of a file's start hdf5Header needs (the superblock at 0, or after a user block of 512, 1024 or 2048). */
export const HEAD_BYTES = 4096;

/** The little-endian address of `size` bytes at `at`; null past the bytes, undefined (all 0xFF) or beyond 2^53. */
function address(b: Uint8Array, at: number, size: number): number | null {
  if (at + size > b.length) return null;
  let v = 0;
  let unset = true;
  for (let i = size - 1; i >= 0; i--) {
    v = v * 256 + b[at + i];
    if (b[at + i] !== 0xff) unset = false;
  }
  return unset || !Number.isSafeInteger(v) ? null : v;
}

/** `storedEof`: the bytes the file must have, from its first bytes. null: not HDF5, or a header this can't read (never
 *  a reason to refuse a file). */
export function hdf5Header(head: Uint8Array): { storedEof: number } | null {
  // the superblock is at 0, or after a user block at 512, 1024, 2048 …
  for (let at = 0; at + SIGNATURE.length <= head.length; at = at ? at * 2 : 512) {
    if (!SIGNATURE.every((c, i) => head[at + i] === c)) continue;
    const version = head[at + 8];
    // versions 0 and 1: base address at 24 (1: at 28), end of file two addresses on; 2 and 3: at 12
    const layout =
      version === 0 || version === 1
        ? { offsetSize: head[at + 13], base: version === 0 ? 24 : 28 }
        : version === 2 || version === 3
          ? { offsetSize: head[at + 9], base: 12 }
          : null;
    if (!layout || ![2, 4, 8].includes(layout.offsetSize)) return null;
    const base = address(head, at + layout.base, layout.offsetSize);
    const eof = address(head, at + layout.base + 2 * layout.offsetSize, layout.offsetSize);
    if (base === null || eof === null) return null;
    // the stored end counts from the recorded base address; a superblock found elsewhere (a user block added after
    // writing) moves it along, as the HDF5 library does
    const storedEof = eof - base + at;
    return storedEof > 0 ? { storedEof } : null;
  }
  return null;
}

/** The size the header asks for when `have` bytes are fewer, else null. */
export function shortOf(head: Uint8Array, have: number): number | null {
  const need = hdf5Header(head)?.storedEof;
  return need !== undefined && have < need ? need : null;
}

/** "6.8 of 8.4 MB"; exact bytes when rounding would show the two as equal. */
function measure(have: number, need: number): string {
  const pair = sizePair(have, need);
  const [a, b] = pair.split(' of ');
  return b.startsWith(`${a}\u00a0`) ? `${have.toLocaleString('en-US')} of ${need.toLocaleString('en-US')}\u00a0B` : pair;
}

/** `copy`: the file itself is short; `read`: fewer bytes arrived than it holds or should hold; `browser`: the browser
 *  reported the whole file and then read less of it (docs/contracts/wording.md). */
export function shortText(have: number, need: number, why: 'copy' | 'read' | 'browser'): string {
  const m = measure(have, need);
  if (why === 'browser') return `Browser read ${m} · try again or another browser`;
  return why === 'read' ? `File incomplete · ${m} read` : `File incomplete · ${m} · copy it again from its source`;
}

/** What is wrong with `have` received bytes starting with `head`, '' when nothing. `fileSize`: a local file's size as
 *  the browser reported it (none for a download). */
export function receivedProblem(head: Uint8Array, have: number, fileSize?: number): string {
  const need = shortOf(head, have);
  if (need === null) return '';
  return shortText(have, need, fileSize === undefined ? 'read' : fileSize >= need ? 'browser' : 'copy');
}
