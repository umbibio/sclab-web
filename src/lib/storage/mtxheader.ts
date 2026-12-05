// The size line of a remote Matrix Market file, read before the folder is downloaded: the first bytes only (HTTP
// Range, else a streamed GET cancelled once the line is parsed), gunzipped as far as they go. Pure (fetch and
// DecompressionStream only), so it runs in node tests and in the page.
//
// 10x mtx: rows = features (genes), columns = barcodes (cells), so the dataset is columns x rows.
import type { DatasetInfo, DatasetSource } from '../backend/protocol';

export interface MtxHeader {
  /** features (genes) */
  rows: number;
  /** barcodes (cells) */
  cols: number;
  nnz: number;
}

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/** Bytes asked for with Range: a size line sits after a few comment lines, far inside this. */
export const HEADER_RANGE_BYTES = 65536;
/** Text read without finding the size line before giving up (a file with a huge comment block, or not a matrix). */
const MAX_HEADER_TEXT = 1 << 20;

/** The size line of `text` (the start of a Matrix Market file): null while it is incomplete. `final`: the text is all
 *  there is, so an unterminated last line counts. Throws for text that is not a coordinate Matrix Market file. */
export function parseMtxHeader(text: string, final = false): MtxHeader | null {
  const lines = text.split(/\r?\n/);
  if (!final) lines.pop(); // the last piece has no line end yet
  let first = true;
  for (const line of lines) {
    if (first) {
      first = false;
      if (!/^%%MatrixMarket\s+matrix\s+coordinate\b/i.test(line)) throw new Error('Not a Matrix Market coordinate file');
      continue;
    }
    if (line.startsWith('%') || !line.trim()) continue;
    const [r, c, n] = line.trim().split(/\s+/).map(Number);
    if (![r, c, n].every((x) => Number.isInteger(x) && x >= 0)) throw new Error('Bad Matrix Market size line');
    return { rows: r, cols: c, nnz: n };
  }
  return null;
}

/** Read the size line from the start of the file at `url`. `Range: bytes=0-65535` first; a browser or server that
 *  refuses the header (CORS preflight) gets a plain GET, and a server that answers 200 to a Range request streams the
 *  whole body, so reading stops (the request is aborted) as soon as the line is parsed. Gzip is detected by its magic
 *  bytes, not the name, and a truncated stream is fine: output is read as it comes. Throws when there is no usable line. */
export async function readMtxHeader(url: string, opts: { fetch?: FetchLike; signal?: AbortSignal } = {}): Promise<MtxHeader> {
  const f: FetchLike = opts.fetch ?? ((u, i) => fetch(u, i));
  const ctl = new AbortController();
  opts.signal?.addEventListener('abort', () => ctl.abort(), { once: true });
  const get = (headers?: Record<string, string>) => f(url, { credentials: 'omit', cache: 'no-store', signal: ctl.signal, ...(headers ? { headers } : {}) });
  let res: Response;
  try {
    res = await get({ Range: `bytes=0-${HEADER_RANGE_BYTES - 1}` });
  } catch (e) {
    if (ctl.signal.aborted) throw e;
    res = await get(); // the Range header can fail a CORS preflight that a plain GET passes
  }
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
  const net = res.body.getReader();
  const dec = new TextDecoder();
  try {
    // the first chunk says whether it is gzip
    let first = await net.read();
    while (!first.done && first.value.byteLength < 2) {
      const more = await net.read(); // a one-byte chunk: join with the next to see both magic bytes
      if (more.done) break;
      const joined = new Uint8Array(first.value.byteLength + more.value.byteLength);
      joined.set(first.value);
      joined.set(more.value, first.value.byteLength);
      first = { done: false, value: joined };
    }
    if (first.done) throw new Error('Empty file');
    const gz = first.value[0] === 0x1f && first.value[1] === 0x8b;
    if (!gz) {
      let text = '';
      let chunk: ReadableStreamReadResult<Uint8Array> = first;
      for (;;) {
        if (chunk.done) {
          text += dec.decode();
          const h = parseMtxHeader(text, true);
          if (h) return h;
          throw new Error('No size line');
        }
        text += dec.decode(chunk.value, { stream: true });
        const h = parseMtxHeader(text);
        if (h) return h;
        if (text.length > MAX_HEADER_TEXT) throw new Error('No size line');
        chunk = await net.read();
      }
    }
    // gzip: feed the compressed chunks to a decompressor while a reader parses what comes out
    const ds = new DecompressionStream('gzip');
    const writer = ds.writable.getWriter();
    const out = ds.readable.getReader();
    let found: MtxHeader | null = null;
    let failure: unknown = null;
    const pump = (async () => {
      let text = '';
      try {
        for (;;) {
          const { done, value } = await out.read();
          if (done) break;
          text += dec.decode(value, { stream: true });
          found = parseMtxHeader(text);
          if (found) return;
          if (text.length > MAX_HEADER_TEXT) throw new Error('No size line');
        }
        found = parseMtxHeader(text + dec.decode(), true);
      } catch (e) {
        // a truncated stream errors at its end, after everything it held was parsed: no line in it
        failure = e;
      }
    })();
    let chunk: ReadableStreamReadResult<Uint8Array> = first;
    let ended = false;
    while (!found && !failure) {
      if (chunk.done) {
        ended = true;
        break;
      }
      await Promise.race([writer.write(chunk.value as Uint8Array<ArrayBuffer>).catch(() => {}), pump]);
      if (found || failure) break;
      // wait for the next piece of the body, or for the reader to have found the line
      const next = await Promise.race([net.read(), pump.then(() => null)]);
      if (!next) break;
      chunk = next;
    }
    if (ended && !found && !failure) {
      // the body is over: close the decompressor and let the reader finish what is left
      await Promise.race([writer.close().catch(() => {}), pump]);
      await pump;
    } else if (!found && !failure) await pump;
    out.cancel().catch(() => {});
    writer.abort().catch(() => {});
    if (found) return found;
    throw failure instanceof Error ? failure : new Error('No size line');
  } finally {
    net.cancel().catch(() => {});
    ctl.abort();
  }
}

/** What the size check shows for a remote 10x mtx folder before anything is downloaded: `dataset.inspect`'s answer for
 *  an mtx folder (rpc.py `_mtx_inspect`), from the matrix size line and the file sizes the listing or probe gave. */
export function mtxInfoFromHeader(h: MtxHeader, bytes: number): DatasetInfo {
  return {
    format: 'mtx',
    format_label: '10x mtx folder',
    bytes,
    n_obs: h.cols,
    n_vars: h.rows,
    matrices: [{ name: 'X', nnz: h.nnz, dtype: 'float32', sparse: true }],
    obsm: [],
    can_cap_barcodes: false,
    missing: [],
  };
}

/** The matrix file of a remote 10x mtx source (every file a URL, no local copy): null for anything else. */
export function remoteMtxMatrix(src: DatasetSource): { url: string; bytes: number } | null {
  if (src.kind !== 'mtx' || !src.files.length || !src.files.every((f) => f.url && !f.file)) return null;
  const m = src.files.find((f) => /^matrix\.mtx(\.gz)?$/i.test(f.name));
  return m ? { url: m.url!, bytes: src.files.reduce((s, f) => s + (f.bytes ?? 0), 0) } : null;
}
