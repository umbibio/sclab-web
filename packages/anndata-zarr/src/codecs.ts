// The codecs the reader decodes, and nothing else (the allowlist is CODECS_V3 / COMPRESSORS_V2 in zarr.ts):
//   zstd     fzstd (MIT, pure JS); a frame must declare its content size, which must match what the metadata says
//            the chunk holds (or stay under the string chunk's cap): the output is allocated at that size only, and
//            for strings only once that size is counted against the view (`reserve`)
//   gzip     zlib, the platform's DecompressionStream, read with the same cap; strings: the output grows as it
//            arrives, each piece counted against the view before it is kept (`reserve`)
//   blosc    Blosc 1 frames with lz4, zstd or zlib inside, byte shuffle (Zarr v2 stores written by anndata)
//   crc32c   checked, then stripped
//   bytes    little or big endian
//   vlen-utf8
import { decompress as zstdDecompress } from 'fzstd';
import { malformed, refused } from './errors';

const ZSTD_MAGIC = 0xfd2fb528;

/** A zstd frame's declared content size; null when the frame has none. Throws on a frame that isn't one. */
export function zstdContentSize(b: Uint8Array): number | null {
  if (b.length < 6) throw malformed('zstd frame too short');
  const magic = (b[0] | (b[1] << 8) | (b[2] << 16) | (b[3] << 24)) >>> 0;
  if (magic !== ZSTD_MAGIC) throw malformed('not a zstd frame');
  const fhd = b[4];
  const fcsFlag = fhd >> 6;
  const single = (fhd >> 5) & 1;
  const dictFlag = fhd & 3;
  let p = 5 + (single ? 0 : 1) + [0, 1, 2, 4][dictFlag];
  const fcsBytes = fcsFlag === 0 ? (single ? 1 : 0) : 1 << fcsFlag;
  if (!fcsBytes) return null;
  if (b.length < p + fcsBytes) throw malformed('zstd frame header cut');
  let v = 0;
  for (let i = fcsBytes - 1; i >= 0; i--) v = v * 256 + b[p + i];
  if (fcsBytes === 2) v += 256;
  p += fcsBytes;
  return v;
}

/** Counts decoded bytes against the view before they are allocated (throws past its cap). */
export type Reserve = (n: number) => void;

/** zstd: one frame, its declared size `expect` (exact) or at most `cap` (expect null: strings). */
export function zstd(b: Uint8Array, expect: number | null, cap: number, reserve?: Reserve): Uint8Array {
  const size = zstdContentSize(b);
  if (size === null) throw refused('decoded-bytes', 'zstd frame without a content size');
  if (expect !== null && size !== expect) throw size > expect ? refused('decoded-bytes', `zstd frame of ${size} bytes, chunk holds ${expect}`) : malformed(`zstd frame of ${size} bytes, chunk holds ${expect}`);
  if (size > cap) throw refused('decoded-bytes', `zstd frame of ${size} bytes over the cap of ${cap}`);
  reserve?.(size);
  const out = new Uint8Array(size);
  // the output buffer bounds what the decoder writes, whatever the frame does
  zstdDecompress(b, out);
  return out;
}

/** Compressed bytes handed to DecompressionStream per write. A browser inflates each write whole before the reader
 *  sees any of it (1 MB of gzip became 1 GB in Chromium and Firefox), so the input goes in slices: deflate expands at
 *  most about 1032:1, so a slice decodes to at most ~8.5 MB, and the next slice is taken only once the reader has
 *  drained that output (the stream's backpressure) and counted it against the cap. */
export const INFLATE_SLICE = 8 * 1024;

/** gzip or zlib through DecompressionStream, fed in slices and cut off past `cap` (or past `expect`). With `expect`
 *  (counted before the request) the output is allocated at that size; without, it is kept as it arrives (nothing
 *  allocated up front), each piece counted with `reserve` first. */
export async function inflate(b: Uint8Array, format: 'gzip' | 'deflate', expect: number | null, cap: number, reserve?: Reserve): Promise<Uint8Array> {
  const limit = Math.min(expect ?? cap, cap);
  const ds = new DecompressionStream(format);
  const writer = ds.writable.getWriter();
  const reader = ds.readable.getReader();
  let stop = false;
  // the feed: a slice at a time, each when the stream asks for more (writer.ready: the last one was taken)
  const feed = (async () => {
    for (let o = 0; o < b.length && !stop; o += INFLATE_SLICE) {
      await writer.ready;
      if (stop) return;
      writer.write(b.subarray(o, o + INFLATE_SLICE) as Uint8Array<ArrayBuffer>).catch(() => {});
    }
    if (!stop) await writer.close();
  })().catch(() => {});
  const out = expect !== null ? new Uint8Array(limit) : null;
  const parts: Uint8Array[] = [];
  let n = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (n + value.length > limit) throw refused('decoded-bytes', `${format} data over ${limit} bytes`);
      if (out) out.set(value, n);
      else {
        reserve?.(value.length);
        parts.push(value);
      }
      n += value.length;
    }
  } catch (e) {
    stop = true;
    await reader.cancel().catch(() => {});
    await writer.abort().catch(() => {});
    if (e instanceof Error && e.name === 'ZarrError') throw e;
    throw malformed(`bad ${format} data`);
  }
  await feed;
  if (expect !== null && n !== expect) throw malformed(`${format} data of ${n} bytes, chunk holds ${expect}`);
  if (out) return out.subarray(0, n);
  if (parts.length === 1) return parts[0];
  const all = new Uint8Array(n);
  let p = 0;
  for (const x of parts) {
    all.set(x, p);
    p += x.length;
  }
  return all;
}

// ---------------------------------------------------------------- crc32c

let CRC_TABLE: Uint32Array | null = null;

export function crc32c(b: Uint8Array): number {
  if (!CRC_TABLE) {
    CRC_TABLE = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0x82f63b78 ^ (c >>> 1) : c >>> 1;
      CRC_TABLE[i] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Check and strip a trailing crc32c. */
export function stripCrc32c(b: Uint8Array): Uint8Array {
  if (b.length < 4) throw malformed('crc32c: too short');
  const body = b.subarray(0, b.length - 4);
  const want = (b[b.length - 4] | (b[b.length - 3] << 8) | (b[b.length - 2] << 16) | (b[b.length - 1] << 24)) >>> 0;
  if (crc32c(body) !== want) throw malformed('crc32c mismatch');
  return body;
}

// ---------------------------------------------------------------- vlen-utf8

const utf8 = new TextDecoder('utf-8');

/** vlen-utf8: a u32 count (must be `n`), then per item a u32 length and its bytes. */
export function vlenUtf8(b: Uint8Array, n: number, maxStringBytes: number): string[] {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length < 4) throw malformed('vlen-utf8: too short');
  const count = dv.getUint32(0, true);
  if (count !== n) throw malformed(`vlen-utf8: ${count} items, chunk holds ${n}`);
  const out = new Array<string>(n);
  let p = 4;
  for (let i = 0; i < n; i++) {
    if (p + 4 > b.length) throw malformed('vlen-utf8: cut');
    const len = dv.getUint32(p, true);
    p += 4;
    if (len > maxStringBytes) throw refused('string-bytes', `a string of ${len} bytes`);
    if (p + len > b.length) throw malformed('vlen-utf8: cut');
    out[i] = utf8.decode(b.subarray(p, p + len));
    p += len;
  }
  return out;
}

// ---------------------------------------------------------------- blosc (v1 frames)

/** LZ4 block decompression of `src` into `dst` (exactly dst.length bytes). */
function lz4Block(src: Uint8Array, dst: Uint8Array): void {
  let s = 0;
  let d = 0;
  const n = src.length;
  while (s < n) {
    const token = src[s++];
    let lit = token >> 4;
    if (lit === 15) {
      let b;
      do {
        if (s >= n) throw malformed('lz4: cut');
        b = src[s++];
        lit += b;
      } while (b === 255);
    }
    if (s + lit > n || d + lit > dst.length) throw malformed('lz4: literal past the end');
    dst.set(src.subarray(s, s + lit), d);
    s += lit;
    d += lit;
    if (s >= n) break; // the last sequence has literals only
    if (s + 2 > n) throw malformed('lz4: cut');
    const off = src[s] | (src[s + 1] << 8);
    s += 2;
    if (off === 0 || off > d) throw malformed('lz4: bad offset');
    let m = (token & 15) + 4;
    if ((token & 15) === 15) {
      let b;
      do {
        if (s >= n) throw malformed('lz4: cut');
        b = src[s++];
        m += b;
      } while (b === 255);
    }
    if (d + m > dst.length) throw malformed('lz4: match past the end');
    for (let k = 0; k < m; k++, d++) dst[d] = dst[d - off];
  }
  if (d !== dst.length) throw malformed('lz4: short block');
}

const BLOSC_LZ4 = 1;
const BLOSC_ZLIB = 3;
const BLOSC_ZSTD = 4;

/** A Blosc 1 frame: header nbytes must be `expect` (or under `cap`); lz4, zstd or zlib; byte shuffle. A frame that
 *  doesn't hold together (sizes, block starts) is malformed, whatever the decoder trips on. */
export async function blosc(b: Uint8Array, expect: number | null, cap: number, reserve?: Reserve): Promise<Uint8Array> {
  try {
    return await bloscFrame(b, expect, cap, reserve);
  } catch (e) {
    if (e instanceof Error && e.name === 'ZarrError') throw e;
    throw malformed('blosc: bad frame');
  }
}

async function bloscFrame(b: Uint8Array, expect: number | null, cap: number, reserve?: Reserve): Promise<Uint8Array> {
  if (b.length < 16) throw malformed('blosc: too short');
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const flags = b[2];
  const typesize = b[3] || 1;
  const nbytes = dv.getUint32(4, true);
  const blocksize = dv.getUint32(8, true);
  const cbytes = dv.getUint32(12, true);
  if (expect !== null && nbytes !== expect) throw nbytes > expect ? refused('decoded-bytes', `blosc frame of ${nbytes} bytes, chunk holds ${expect}`) : malformed('blosc: size differs from the chunk');
  if (nbytes > cap) throw refused('decoded-bytes', `blosc frame of ${nbytes} bytes over the cap`);
  if (cbytes > b.length) throw malformed('blosc: cut');
  if (nbytes === 0) return new Uint8Array(0);
  // Blosc never writes a block larger than the data (it shrinks the block to nbytes)
  if (blocksize === 0 || blocksize > nbytes) throw malformed(`blosc: block size ${blocksize} for ${nbytes} bytes`);
  const shuffle = flags & 0x1;
  const memcpyed = flags & 0x2;
  const bitshuffle = flags & 0x4;
  const dontSplit = flags & 0x10;
  const compressor = flags >> 5;
  if (bitshuffle) throw refused('codec', 'blosc bit shuffle');
  reserve?.(nbytes);
  const out = new Uint8Array(nbytes);
  if (memcpyed) {
    if (16 + nbytes > b.length) throw malformed('blosc: cut');
    out.set(b.subarray(16, 16 + nbytes));
  } else {
    if (compressor !== BLOSC_LZ4 && compressor !== BLOSC_ZSTD && compressor !== BLOSC_ZLIB) throw refused('codec', `blosc compressor ${compressor}`);
    const nblocks = Math.ceil(nbytes / blocksize);
    const first = 16 + nblocks * 4;
    if (first > b.length) throw malformed('blosc: cut');
    for (let k = 0; k < nblocks; k++) {
      const start = dv.getInt32(16 + k * 4, true);
      if (start < first || start >= b.length) throw malformed('blosc: block start outside the frame');
      const bsize = Math.min(blocksize, nbytes - k * blocksize);
      const leftover = bsize < blocksize; // the last block is never split
      const nsplit = !dontSplit && !leftover && typesize <= 16 && bsize / typesize >= 128 ? typesize : 1;
      if (bsize % nsplit) throw malformed('blosc: block does not split');
      const neblock = bsize / nsplit;
      let p = start;
      const block = out.subarray(k * blocksize, k * blocksize + bsize);
      for (let j = 0; j < nsplit; j++) {
        if (p + 4 > b.length) throw malformed('blosc: cut');
        const csize = dv.getInt32(p, true);
        p += 4;
        if (csize < 0 || p + csize > b.length) throw malformed('blosc: cut');
        const part = b.subarray(p, p + csize);
        const dst = block.subarray(j * neblock, (j + 1) * neblock);
        if (csize === neblock) dst.set(part);
        else if (compressor === BLOSC_LZ4) lz4Block(part, dst);
        else if (compressor === BLOSC_ZSTD) dst.set(zstd(part, neblock, neblock));
        else dst.set(await inflate(part, 'deflate', neblock, neblock));
        p += csize;
      }
    }
  }
  if (shuffle && typesize > 1) unshuffle(out, typesize, blocksize);
  return out;
}

/** Undo Blosc's byte shuffle, block by block (the trailing bytes of a block that don't fill an item stay). */
function unshuffle(buf: Uint8Array, typesize: number, blocksize: number) {
  const tmp = new Uint8Array(Math.min(blocksize, buf.length));
  for (let o = 0; o < buf.length; o += blocksize) {
    const bsize = Math.min(blocksize, buf.length - o);
    const nitems = Math.floor(bsize / typesize);
    const block = buf.subarray(o, o + bsize);
    for (let j = 0; j < typesize; j++) for (let i = 0; i < nitems; i++) tmp[i * typesize + j] = block[j * nitems + i];
    block.set(tmp.subarray(0, nitems * typesize));
  }
}
