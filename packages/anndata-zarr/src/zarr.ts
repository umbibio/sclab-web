// A read-only Zarr reader for what AnnData writes: v3 with consolidated metadata in the root zarr.json, or v2 with a
// consolidated .zmetadata. Arrays of one or two dimensions, regular chunk grids, the codecs of codecs.ts. Every array
// is checked when the metadata is read (its data type, its codecs against the allowlist, its declared size, its chunk
// size); an array that fails is kept as a refused node with the reason, and is never requested.
import { blosc, inflate, stripCrc32c, vlenUtf8, zstd } from './codecs';
import { malformed, refused, ZarrError } from './errors';
import { Gate, get, getTail, type Budget, type HttpContext } from './http';
import type { Limits } from './limits';
import { ByteLru } from './lru';

export type DType = 'bool' | 'int8' | 'uint8' | 'int16' | 'uint16' | 'int32' | 'uint32' | 'int64' | 'uint64' | 'float32' | 'float64' | 'string';

const ITEMSIZE: Record<DType, number> = { bool: 1, int8: 1, uint8: 1, int16: 2, uint16: 2, int32: 4, uint32: 4, int64: 8, uint64: 8, float32: 4, float64: 8, string: 0 };

/** bytes → bytes codecs, in the order they were applied when writing */
type BytesCodec = { kind: 'zstd' } | { kind: 'gzip' } | { kind: 'zlib' } | { kind: 'blosc' } | { kind: 'crc32c' };

/** How a chunk's bytes become its values. */
interface ChunkCodecs {
  /** array → bytes: plain values (with endianness) or vlen-utf8 strings */
  values: { kind: 'bytes'; little: boolean } | { kind: 'vlen-utf8' };
  bytes: BytesCodec[];
}

interface Sharding {
  inner: number[];
  codecs: ChunkCodecs;
  /** the index: little-endian u64 pairs, then (maybe) a crc32c */
  indexCrc: boolean;
  indexAtEnd: boolean;
}

export interface ArrayNode {
  kind: 'array';
  path: string;
  attrs: Record<string, unknown>;
  shape: number[];
  dtype: DType;
  /** the outer chunk (a shard when sharded) */
  chunks: number[];
  fill: number | boolean | string | null;
  /** chunk key: `prefix + coords.join(sep)` */
  key: { prefix: string; sep: string };
  codecs: ChunkCodecs | null;
  sharding: Sharding | null;
}

export interface GroupNode {
  kind: 'group';
  path: string;
  attrs: Record<string, unknown>;
}

/** An array the reader won't read, and why. */
export interface RefusedNode {
  kind: 'refused';
  path: string;
  attrs: Record<string, unknown>;
  reason: 'codec' | 'dtype' | 'shape' | 'chunk';
  detail: string;
}

export type Node = ArrayNode | GroupNode | RefusedNode;

export interface Store {
  base: string;
  format: 2 | 3;
  nodes: Map<string, Node>;
  limits: Limits;
  /** shard indexes read so far (by shard URL; the most recently used, SHARD_INDEX_CACHE_BYTES at most), and the ones
   *  being read */
  shardIndex: ByteLru<string, Float64Array | null>;
  shardPending: Map<string, { p: Promise<Float64Array | null>; budget: object }>;
  /** chunks being decoded at once (a decode holds its output; the rest wait) */
  decodeGate: Gate;
}

/** Bytes of shard indexes kept per store (the oldest dropped first). */
export const SHARD_INDEX_CACHE_BYTES = 16_000_000;
const shardIndexCache = () => new ByteLru<string, Float64Array | null>(SHARD_INDEX_CACHE_BYTES, (v) => (v ? v.byteLength : 8));

/** Chunks decoded at once, per store. */
export const DECODE_CONCURRENCY = 2;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const intList = (v: unknown): v is number[] => Array.isArray(v) && v.every((x) => Number.isSafeInteger(x) && x >= 0);

// ---------------------------------------------------------------- the allowlists

/** Zarr v3 codecs: anything else refuses the array. */
export const CODECS_V3 = ['bytes', 'vlen-utf8', 'zstd', 'gzip', 'crc32c', 'blosc', 'sharding_indexed'] as const;
/** Zarr v2 compressors and filters. */
export const COMPRESSORS_V2 = ['zstd', 'gzip', 'zlib', 'blosc'] as const;
export const FILTERS_V2 = ['vlen-utf8'] as const;

const V3_TYPES: Record<string, DType> = { bool: 'bool', int8: 'int8', uint8: 'uint8', int16: 'int16', uint16: 'uint16', int32: 'int32', uint32: 'uint32', int64: 'int64', uint64: 'uint64', float32: 'float32', float64: 'float64', string: 'string' };

class Refusal extends Error {
  constructor(
    readonly reason: RefusedNode['reason'],
    msg: string,
  ) {
    super(msg);
  }
}

function bytesCodecV3(c: Obj): BytesCodec {
  const name = c.name;
  if (name === 'zstd') return { kind: 'zstd' };
  if (name === 'gzip') return { kind: 'gzip' };
  if (name === 'crc32c') return { kind: 'crc32c' };
  if (name === 'blosc') return { kind: 'blosc' };
  throw new Refusal('codec', `codec ${String(name).slice(0, 60)}`);
}

/** A v3 codec list (no sharding): one array→bytes codec, then bytes→bytes codecs. */
function chunkCodecsV3(list: unknown, dtype: DType): ChunkCodecs {
  if (!Array.isArray(list) || !list.length) throw new Refusal('codec', 'no codecs');
  let values: ChunkCodecs['values'] | null = null;
  const bytes: BytesCodec[] = [];
  for (const raw of list) {
    const c: Obj = typeof raw === 'string' ? { name: raw } : isObj(raw) ? raw : {};
    const conf = isObj(c.configuration) ? c.configuration : {};
    if (!values) {
      if (c.name === 'bytes') {
        if (dtype === 'string') throw new Refusal('codec', 'bytes codec on strings');
        values = { kind: 'bytes', little: conf.endian !== 'big' };
      } else if (c.name === 'vlen-utf8') {
        if (dtype !== 'string') throw new Refusal('codec', 'vlen-utf8 on numbers');
        values = { kind: 'vlen-utf8' };
      } else throw new Refusal('codec', `codec ${String(c.name).slice(0, 60)}`);
    } else bytes.push(bytesCodecV3(c));
  }
  if (!values) throw new Refusal('codec', 'no array codec');
  // one compressor at most (a stage further out would decode to the chunk cap, uncounted), one crc32c at most
  if (bytes.filter((b) => b.kind !== 'crc32c').length > 1) throw new Refusal('codec', 'more than one compressor');
  if (bytes.filter((b) => b.kind === 'crc32c').length > 1) throw new Refusal('codec', 'more than one crc32c');
  return { values, bytes };
}

const prod = (a: number[]) => a.reduce((x, y) => x * y, 1);

function checkSizes(path: string, shape: number[], chunk: number[], dtype: DType, limits: Limits) {
  if (shape.length < 1 || shape.length > 2) throw new Refusal('shape', `${shape.length} dimensions`);
  if (prod(shape) > limits.maxArrayElements) throw new Refusal('shape', `${prod(shape)} elements`);
  if (chunk.length !== shape.length || chunk.some((c) => c < 1)) throw new Refusal('chunk', `chunk ${chunk.join('×')}`);
  const items = prod(chunk);
  // strings: 8 bytes each at least (a reference; a fill chunk of '' costs that much too)
  const bytes = items * (ITEMSIZE[dtype] || 8);
  if (bytes > limits.maxChunkBytes) throw new Refusal('chunk', `chunk of ${bytes} bytes in ${path}`);
}

function fillOf(v: unknown, dtype: DType): ArrayNode['fill'] {
  if (dtype === 'string') return typeof v === 'string' ? v : '';
  if (dtype === 'bool') return v === true;
  if (typeof v === 'number') return v;
  if (v === 'NaN') return NaN;
  if (v === 'Infinity') return Infinity;
  if (v === '-Infinity') return -Infinity;
  return 0;
}

function arrayV3(path: string, m: Obj, limits: Limits): ArrayNode {
  const dtype = typeof m.data_type === 'string' ? V3_TYPES[m.data_type] : undefined;
  if (!dtype) throw new Refusal('dtype', `data type ${String(m.data_type).slice(0, 40)}`);
  if (!intList(m.shape)) throw new Refusal('shape', 'bad shape');
  const shape = m.shape;
  const grid = isObj(m.chunk_grid) ? m.chunk_grid : {};
  const gconf = isObj(grid.configuration) ? grid.configuration : {};
  if (grid.name !== 'regular' || !intList(gconf.chunk_shape)) throw new Refusal('chunk', 'not a regular chunk grid');
  const chunks = gconf.chunk_shape;
  const kenc = isObj(m.chunk_key_encoding) ? m.chunk_key_encoding : { name: 'default' };
  const kconf = isObj(kenc.configuration) ? kenc.configuration : {};
  let key: ArrayNode['key'];
  if (kenc.name === 'default') key = { prefix: 'c' + (kconf.separator === '.' ? '.' : '/'), sep: kconf.separator === '.' ? '.' : '/' };
  else if (kenc.name === 'v2') key = { prefix: '', sep: kconf.separator === '/' ? '/' : '.' };
  else throw new Refusal('codec', 'chunk key encoding');
  const list = Array.isArray(m.codecs) ? m.codecs : [];
  const first = isObj(list[0]) ? list[0] : {};
  let codecs: ChunkCodecs | null = null;
  let sharding: Sharding | null = null;
  if (first.name === 'sharding_indexed') {
    if (list.length !== 1) throw new Refusal('codec', 'codecs after sharding');
    const conf = isObj(first.configuration) ? first.configuration : {};
    if (!intList(conf.chunk_shape) || conf.chunk_shape.length !== shape.length) throw new Refusal('chunk', 'bad inner chunk');
    const inner = conf.chunk_shape;
    if (inner.some((c, i) => c < 1 || chunks[i] % c !== 0)) throw new Refusal('chunk', 'inner chunk does not divide the shard');
    const ic = chunkCodecsV3(conf.codecs, dtype);
    const idx = Array.isArray(conf.index_codecs) ? conf.index_codecs : [];
    const names = idx.map((c) => (isObj(c) ? c.name : c));
    let indexCrc = false;
    if (names[0] !== 'bytes' || (isObj(idx[0]) && isObj(idx[0].configuration) && idx[0].configuration.endian === 'big')) throw new Refusal('codec', 'shard index codecs');
    if (names.length === 2 && names[1] === 'crc32c') indexCrc = true;
    else if (names.length !== 1) throw new Refusal('codec', 'shard index codecs');
    sharding = { inner, codecs: ic, indexCrc, indexAtEnd: conf.index_location !== 'start' };
    checkSizes(path, shape, inner, dtype, limits);
    const nInner = prod(chunks.map((c, i) => c / inner[i]));
    if (nInner * 16 + 4 > limits.maxRequestBytes) throw new Refusal('chunk', `shard index of ${nInner} chunks`);
  } else {
    codecs = chunkCodecsV3(list, dtype);
    checkSizes(path, shape, chunks, dtype, limits);
  }
  return { kind: 'array', path, attrs: isObj(m.attributes) ? m.attributes : {}, shape, dtype, chunks, fill: fillOf(m.fill_value, dtype), key, codecs, sharding };
}

const V2_TYPES: Record<string, DType> = { '|b1': 'bool', '|i1': 'int8', '|u1': 'uint8', '<i2': 'int16', '<u2': 'uint16', '<i4': 'int32', '<u4': 'uint32', '<i8': 'int64', '<u8': 'uint64', '<f4': 'float32', '<f8': 'float64' };
const V2_BIG: Record<string, DType> = { '>i2': 'int16', '>u2': 'uint16', '>i4': 'int32', '>u4': 'uint32', '>i8': 'int64', '>u8': 'uint64', '>f4': 'float32', '>f8': 'float64' };

function arrayV2(path: string, m: Obj, attrs: Obj, limits: Limits): ArrayNode {
  const dt = String(m.dtype);
  const filters = Array.isArray(m.filters) ? m.filters : [];
  let dtype: DType;
  let little = true;
  if (dt === '|O') {
    const ids = filters.map((f) => (isObj(f) ? f.id : null));
    if (ids.length !== 1 || ids[0] !== 'vlen-utf8') throw new Refusal('codec', `object filters ${ids.map(String).join(',').slice(0, 60) || 'none'}`);
    dtype = 'string';
  } else {
    if (filters.length) throw new Refusal('codec', 'filters on numbers');
    if (V2_TYPES[dt]) dtype = V2_TYPES[dt];
    else if (V2_BIG[dt]) {
      dtype = V2_BIG[dt];
      little = false;
    } else throw new Refusal('dtype', `dtype ${dt.slice(0, 20)}`);
  }
  if (m.order !== undefined && m.order !== 'C') throw new Refusal('codec', 'order F');
  if (!intList(m.shape) || !intList(m.chunks)) throw new Refusal('shape', 'bad shape');
  checkSizes(path, m.shape, m.chunks, dtype, limits);
  const bytes: BytesCodec[] = [];
  const comp = m.compressor;
  if (comp !== null && comp !== undefined) {
    const id = isObj(comp) ? comp.id : null;
    if (id === 'zstd') bytes.push({ kind: 'zstd' });
    else if (id === 'gzip') bytes.push({ kind: 'gzip' });
    else if (id === 'zlib') bytes.push({ kind: 'zlib' });
    else if (id === 'blosc') bytes.push({ kind: 'blosc' });
    else throw new Refusal('codec', `compressor ${String(id).slice(0, 40)}`);
  }
  const sep = m.dimension_separator === '/' ? '/' : '.';
  return {
    kind: 'array',
    path,
    attrs,
    shape: m.shape,
    dtype,
    chunks: m.chunks,
    fill: fillOf(m.fill_value, dtype),
    key: { prefix: '', sep },
    codecs: { values: dtype === 'string' ? { kind: 'vlen-utf8' } : { kind: 'bytes', little }, bytes },
    sharding: null,
  };
}

function nodeV3(path: string, m: unknown, limits: Limits): Node {
  const md: Obj = isObj(m) ? m : {};
  const attrs = isObj(md.attributes) ? md.attributes : {};
  if (md.node_type === 'group') return { kind: 'group', path, attrs };
  try {
    return arrayV3(path, md, limits);
  } catch (e) {
    if (e instanceof Refusal) return { kind: 'refused', path, attrs, reason: e.reason, detail: e.message };
    throw e;
  }
}

// ---------------------------------------------------------------- opening

const decodeJson = (b: Uint8Array): unknown => {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(b));
  } catch {
    return undefined;
  }
};

export type OpenResult =
  | { ok: true; store: Store; rootAttrs: Obj }
  | { ok: false; why: 'not-zarr' | 'not-consolidated' };

/**
 * Read the store's metadata: `zarr.json` (v3), else on 404/410 `.zmetadata`, then `.zgroup` (v2). Network failures
 * and HTTP errors of the first request throw (ZarrError); a store that is not Zarr, or Zarr without consolidated
 * metadata, answers `ok: false`.
 */
export async function openStore(base: string, ctx: HttpContext, limits: Limits): Promise<OpenResult> {
  const cap = limits.maxMetadataBytes;
  const v3 = await get(ctx, `${base}/zarr.json`, undefined, cap);
  if (v3) {
    const doc = decodeJson(v3);
    if (!isObj(doc) || doc.zarr_format !== 3) return { ok: false, why: 'not-zarr' };
    const rootAttrs = isObj(doc.attributes) ? doc.attributes : {};
    const cm = isObj(doc.consolidated_metadata) ? doc.consolidated_metadata : null;
    const meta = cm && isObj(cm.metadata) ? cm.metadata : null;
    if (doc.node_type !== 'group' || !meta) return { ok: false, why: 'not-consolidated' };
    const nodes = new Map<string, Node>();
    nodes.set('', { kind: 'group', path: '', attrs: rootAttrs });
    for (const [k, m] of Object.entries(meta)) nodes.set(k.replace(/^\/+|\/+$/g, ''), nodeV3(k, m, limits));
    return { ok: true, store: { base, format: 3, nodes, limits, shardIndex: shardIndexCache(), shardPending: new Map(), decodeGate: new Gate(DECODE_CONCURRENCY) }, rootAttrs };
  }
  const zm = await get(ctx, `${base}/.zmetadata`, undefined, cap);
  if (!zm) {
    const zg = await get(ctx, `${base}/.zgroup`, undefined, cap);
    const g = zg ? decodeJson(zg) : undefined;
    return { ok: false, why: isObj(g) && g.zarr_format === 2 ? 'not-consolidated' : 'not-zarr' };
  }
  const doc = decodeJson(zm);
  if (!isObj(doc) || !isObj(doc.metadata)) return { ok: false, why: 'not-zarr' };
  const meta = doc.metadata;
  const nodes = new Map<string, Node>();
  const attrsOf = (p: string): Obj => {
    const a = meta[p ? `${p}/.zattrs` : '.zattrs'];
    return isObj(a) ? a : {};
  };
  for (const k of Object.keys(meta)) {
    const m = /^(?:(.*)\/)?\.(zarray|zgroup)$/.exec(k);
    if (!m) continue;
    const path = m[1] ?? '';
    const attrs = attrsOf(path);
    if (m[2] === 'zgroup') nodes.set(path, { kind: 'group', path, attrs });
    else {
      try {
        nodes.set(path, arrayV2(path, isObj(meta[k]) ? (meta[k] as Obj) : {}, attrs, limits));
      } catch (e) {
        if (e instanceof Refusal) nodes.set(path, { kind: 'refused', path, attrs, reason: e.reason, detail: e.message });
        else throw e;
      }
    }
  }
  if (!nodes.has('')) return { ok: false, why: 'not-zarr' };
  return { ok: true, store: { base, format: 2, nodes, limits, shardIndex: shardIndexCache(), shardPending: new Map(), decodeGate: new Gate(DECODE_CONCURRENCY) }, rootAttrs: attrsOf('') };
}

// ---------------------------------------------------------------- reading

/** What a read gives: numbers in their own typed array (64-bit integers as Float64Array, bool as Uint8Array), or strings. */
export type Values = Int8Array | Uint8Array | Int16Array | Uint16Array | Int32Array | Uint32Array | Float32Array | Float64Array | string[];

function alloc(dtype: DType, n: number): Values {
  switch (dtype) {
    case 'bool':
    case 'uint8':
      return new Uint8Array(n);
    case 'int8':
      return new Int8Array(n);
    case 'int16':
      return new Int16Array(n);
    case 'uint16':
      return new Uint16Array(n);
    case 'int32':
      return new Int32Array(n);
    case 'uint32':
      return new Uint32Array(n);
    case 'float32':
      return new Float32Array(n);
    case 'string':
      return new Array<string>(n).fill('');
    default:
      return new Float64Array(n);
  }
}

/** A chunk's values from its decoded bytes. */
function fromBytes(b: Uint8Array, dtype: DType, n: number, little: boolean): Values {
  const size = ITEMSIZE[dtype];
  if (b.length !== n * size) throw malformed(`chunk of ${b.length} bytes, ${n * size} expected`);
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const out = alloc(dtype, n) as Exclude<Values, string[]>;
  const aligned = little && b.byteOffset % size === 0;
  switch (dtype) {
    case 'bool':
    case 'uint8':
    case 'int8':
      (out as Uint8Array).set(dtype === 'int8' ? new Int8Array(b.buffer, b.byteOffset, n) : b);
      return out;
    case 'int64':
    case 'uint64': {
      const f = out as Float64Array;
      for (let i = 0; i < n; i++) f[i] = Number(dtype === 'int64' ? dv.getBigInt64(i * 8, little) : dv.getBigUint64(i * 8, little));
      return out;
    }
  }
  if (aligned) {
    const C = out.constructor as unknown as { new (buf: ArrayBufferLike, off: number, n: number): Exclude<Values, string[]> };
    (out as Float32Array).set(new C(b.buffer, b.byteOffset, n) as Float32Array);
    return out;
  }
  const read: Record<string, (o: number) => number> = {
    int16: (o) => dv.getInt16(o, little),
    uint16: (o) => dv.getUint16(o, little),
    int32: (o) => dv.getInt32(o, little),
    uint32: (o) => dv.getUint32(o, little),
    float32: (o) => dv.getFloat32(o, little),
    float64: (o) => dv.getFloat64(o, little),
  };
  const r = read[dtype];
  for (let i = 0; i < n; i++) (out as Float32Array)[i] = r(i * size);
  return out;
}

/** Undo the bytes → bytes codecs (last applied first), then the array codec. Whatever a decoder trips on in bytes
 *  that don't hold together is malformed (not a network failure). Strings (their decoded size isn't known before the
 *  request; 8 bytes each were counted then): a compressed chunk decodes to at most min(the chunk cap, 4 + n · (4 +
 *  the string cap), what is left of the view's decoded bytes), and its output is counted against the view before it
 *  is allocated (zstd, blosc: the size they declare; gzip, zlib: piece by piece); an uncompressed one counts its
 *  UTF-8 bytes. */
async function decodeChunk(raw: Uint8Array, c: ChunkCodecs, dtype: DType, n: number, limits: Limits, budget: Budget): Promise<Values> {
  try {
    return await decodeChunkBytes(raw, c, dtype, n, limits, budget);
  } catch (e) {
    if (e instanceof ZarrError) throw e;
    throw malformed(`bad chunk: ${e instanceof Error ? e.name : 'error'}`);
  }
}

async function decodeChunkBytes(raw: Uint8Array, c: ChunkCodecs, dtype: DType, n: number, limits: Limits, budget: Budget): Promise<Values> {
  const isStr = c.values.kind === 'vlen-utf8';
  const expect = isStr ? null : n * ITEMSIZE[dtype];
  const cap = isStr ? Math.min(limits.maxChunkBytes, 4 + n * (4 + limits.maxStringBytes), budget.maxDecoded - budget.decoded) : limits.maxChunkBytes;
  let counted = false;
  const reserve = (k: number) => {
    counted = true;
    budget.addDecoded(k);
  };
  let b = raw;
  for (let k = c.bytes.length - 1; k >= 0; k--) {
    const codec = c.bytes[k];
    // only the codec nearest the values knows the decoded size (plus 4 bytes per crc32c applied before it); a stage
    // further out is a crc32c (open() allows one compressor at most), which only strips
    const before = c.bytes.slice(0, k);
    const last = before.every((x) => x.kind === 'crc32c');
    const want = last ? (expect === null ? null : expect + 4 * before.length) : null;
    // a stage whose size isn't known (strings; a stage further out, should open() ever let one through): counted
    // against the view before it is allocated, and at most what is left of it
    const r = want === null ? reserve : undefined;
    const stageCap = want === null ? Math.min(cap, budget.maxDecoded - budget.decoded) : cap;
    if (codec.kind === 'crc32c') b = stripCrc32c(b);
    else if (codec.kind === 'zstd') b = zstd(b, want, stageCap, r);
    else if (codec.kind === 'gzip') b = await inflate(b, 'gzip', want, stageCap, r);
    else if (codec.kind === 'zlib') b = await inflate(b, 'deflate', want, stageCap, r);
    else b = await blosc(b, want, stageCap, r);
  }
  if (c.values.kind === 'vlen-utf8') {
    if (!counted) budget.addDecoded(Math.max(0, b.length - 4 - 4 * n));
    return vlenUtf8(b, n, limits.maxStringBytes);
  }
  return fromBytes(b, dtype, n, c.values.little);
}

const chunkUrl = (s: Store, a: ArrayNode, coords: number[]) => `${s.base}/${a.path ? a.path + '/' : ''}${a.key.prefix}${coords.join(a.key.sep)}`;

/** A shard's index: [offset, nbytes] per inner chunk (C order), as numbers; null: the shard is missing. Indexes read
 *  are kept; one being read is shared by the reads of the same view (a failure in one view, e.g. its byte budget, is
 *  not handed to the next). */
async function shardIndex(s: Store, ctx: HttpContext, a: ArrayNode, url: string): Promise<Float64Array | null> {
  if (s.shardIndex.has(url)) return s.shardIndex.get(url) as Float64Array | null;
  const pending = s.shardPending.get(url);
  if (pending && pending.budget === ctx.budget) return pending.p;
  const sh = a.sharding!;
  const nInner = prod(a.chunks.map((c, i) => c / sh.inner[i]));
  const len = nInner * 16 + (sh.indexCrc ? 4 : 0);
  const p = (async () => {
    const raw = sh.indexAtEnd ? await getTail(ctx, url, len) : await get(ctx, url, { start: 0, end: len - 1 });
    if (!raw) return null;
    if (raw.length !== len) throw malformed('shard index cut');
    const body = sh.indexCrc ? stripCrc32c(raw) : raw;
    const dv = new DataView(body.buffer, body.byteOffset, body.byteLength);
    const out = new Float64Array(nInner * 2);
    for (let i = 0; i < nInner * 2; i++) {
      const v = dv.getBigUint64(i * 8, true);
      out[i] = v === 0xffffffffffffffffn ? -1 : Number(v);
    }
    return out;
  })();
  s.shardPending.set(url, { p, budget: ctx.budget });
  try {
    const v = await p;
    s.shardIndex.set(url, v);
    return v;
  } finally {
    if (s.shardPending.get(url)?.p === p) s.shardPending.delete(url);
  }
}

/** The fill value into the part of `out` (C order over `sel`) that chunk `cc` (shape `cs`) covers: nothing is
 *  allocated for the chunk, however large it says it is. */
function fillPart(out: Values, a: ArrayNode, cc: number[], cs: number[], sel: [number, number][]) {
  const f = a.fill;
  if (f === '' || f === 0 || f === false) return; // what alloc() starts with
  const v = typeof f === 'string' ? f : typeof f === 'number' ? f : 1;
  const o0 = cc.map((c, d) => c * cs[d]);
  const dst = out as unknown as (string | number)[];
  if (cs.length === 1) {
    const x0 = Math.max(sel[0][0], o0[0]);
    const x1 = Math.min(sel[0][1], o0[0] + cs[0]);
    for (let i = x0; i < x1; i++) dst[i - sel[0][0]] = v;
    return;
  }
  const w = sel[1][1] - sel[1][0];
  const r0 = Math.max(sel[0][0], o0[0]);
  const r1 = Math.min(sel[0][1], o0[0] + cs[0]);
  const c0 = Math.max(sel[1][0], o0[1]);
  const c1 = Math.min(sel[1][1], o0[1] + cs[1]);
  for (let r = r0; r < r1; r++) for (let c = c0; c < c1; c++) dst[(r - sel[0][0]) * w + c - sel[1][0]] = v;
}

/** One unit to fetch and decode: a chunk (in a shard or alone), its grid coordinates and element count. */
interface ChunkJob {
  coords: number[];
  shape: number[];
}

/** How many (inner) chunks of shape `cs` `sel` touches. */
function chunkCount(cs: number[], sel: [number, number][]): number {
  return prod(sel.map(([a, b], d) => (b > a ? Math.ceil(b / cs[d]) - Math.floor(a / cs[d]) : 0)));
}

/** Coordinates of the (inner) chunks of shape `cs` that `sel` ([start, end) per dimension) touches. */
function chunksFor(cs: number[], sel: [number, number][]): number[][] {
  const ranges = sel.map(([a, b], d) => {
    const out: number[] = [];
    for (let c = Math.floor(a / cs[d]); c * cs[d] < b; c++) out.push(c);
    return out;
  });
  let acc: number[][] = [[]];
  for (const r of ranges) acc = acc.flatMap((p) => r.map((c) => [...p, c]));
  return acc;
}

/** Copy the part of chunk `vals` (at chunk coords `cc`, chunk shape `cs`) inside `sel` into `out` (C order over sel). */
function place(out: Values, vals: Values, cc: number[], cs: number[], sel: [number, number][]) {
  const nd = cs.length;
  const o0 = cc.map((c, d) => c * cs[d]);
  if (nd === 1) {
    const a = Math.max(sel[0][0], o0[0]);
    const b = Math.min(sel[0][1], o0[0] + cs[0]);
    const dst = out as unknown as unknown[];
    const src = vals as unknown as unknown[];
    for (let i = a; i < b; i++) dst[i - sel[0][0]] = src[i - o0[0]];
    return;
  }
  const w = sel[1][1] - sel[1][0];
  const r0 = Math.max(sel[0][0], o0[0]);
  const r1 = Math.min(sel[0][1], o0[0] + cs[0]);
  const c0 = Math.max(sel[1][0], o0[1]);
  const c1 = Math.min(sel[1][1], o0[1] + cs[1]);
  for (let r = r0; r < r1; r++) {
    const src = (r - o0[0]) * cs[1];
    const dst = (r - sel[0][0]) * w;
    for (let c = c0; c < c1; c++) (out as Float64Array)[dst + c - sel[1][0]] = (vals as Float64Array)[src + c - o0[1]] as number;
  }
}

/**
 * Read `sel` (per dimension [start, end)) of array `path`. Chunks of a shard that lie next to each other are fetched
 * in one range request (up to the request cap). Strings: 1D only.
 */
export async function readArray(s: Store, ctx: HttpContext, path: string, sel?: [number, number][]): Promise<Values> {
  const a = s.nodes.get(path);
  if (!a) throw new ZarrError('missing', `no array ${path}`);
  if (a.kind === 'refused') throw refused(a.reason === 'codec' ? 'codec' : a.reason === 'dtype' ? 'dtype' : a.reason === 'shape' ? 'shape' : 'chunk', `${path}: ${a.detail}`);
  if (a.kind !== 'array') throw new ZarrError('missing', `${path} is a group`);
  const box: [number, number][] = sel ?? a.shape.map((n) => [0, n] as [number, number]);
  if (box.length !== a.shape.length || box.some(([x, y], d) => x < 0 || y > a.shape[d] || x > y)) throw new ZarrError('malformed', `bad selection of ${path}`);
  const n = prod(box.map(([x, y]) => y - x));
  const item = ITEMSIZE[a.dtype] || 8;
  if (n * item > s.limits.maxReadBytes) throw refused('decoded-bytes', `${n} elements of ${path}`);
  if (!n) return alloc(a.dtype, 0);
  if (a.dtype === 'string' && a.shape.length !== 1) throw refused('shape', 'strings in 2D');
  const unit = a.sharding ? a.sharding.inner : a.chunks;
  const nUnit = prod(unit);
  // before any request: each chunk the read touches is fetched and decoded whole
  const touched = chunkCount(unit, box);
  if (touched > s.limits.maxChunksPerRead) throw refused('chunks', `${touched} chunks of ${path} for one read`);
  const decoded = touched * nUnit * item;
  if (decoded > s.limits.maxReadBytes) throw refused('decoded-bytes', `${touched} chunks of ${nUnit} elements of ${path} for one read`);
  if (!ctx.budget.fits(a.sharding ? 1 : touched)) throw refused('requests', `${touched} chunks of ${path}: over the view's requests`);
  ctx.budget.addDecoded(decoded);
  // the read's own signal: the view's, and aborted at the first chunk that fails, so the others are neither fetched
  // nor decoded after the read has failed
  const ac = new AbortController();
  const outer = ctx.signal;
  const onOuter = () => ac.abort();
  if (outer?.aborted) ac.abort();
  else outer?.addEventListener('abort', onOuter, { once: true });
  try {
    return await readChunks(s, { ...ctx, signal: ac.signal }, a, path, box, unit, nUnit, ac);
  } finally {
    outer?.removeEventListener('abort', onOuter);
  }
}

/** Every chunk of `box`, each job aborting the read (`ac`) when it fails. A job (a chunk, or a run of a shard's
 *  chunks) holds one of the read's slots from its request to the end of its decode, so fetching never runs more than
 *  a few chunks ahead of decoding; decodes also wait for the store's decode gate. */
async function readChunks(s: Store, ctx: HttpContext, a: ArrayNode, path: string, box: [number, number][], unit: number[], nUnit: number, ac: AbortController): Promise<Values> {
  const stopped = () => {
    if (ac.signal.aborted) throw new ZarrError('aborted', 'aborted');
  };
  const failFast = <T>(p: Promise<T>) =>
    p.catch((e) => {
      ac.abort();
      throw e;
    });
  const slots = new Gate(s.limits.maxConcurrentRequests);
  const slot = async <T>(f: () => Promise<T>): Promise<T> => {
    await slots.enter(ac.signal);
    try {
      stopped();
      return await f();
    } finally {
      slots.leave();
    }
  };
  const decode = async (raw: Uint8Array, codecs: ChunkCodecs): Promise<Values> => {
    stopped();
    await s.decodeGate.enter(ac.signal);
    try {
      stopped();
      return await decodeChunk(raw, codecs, a.dtype, nUnit, s.limits, ctx.budget);
    } finally {
      s.decodeGate.leave();
    }
  };
  const out = alloc(a.dtype, prod(box.map(([x, y]) => y - x)));
  const jobs: ChunkJob[] = chunksFor(unit, box).map((coords) => ({ coords, shape: unit }));
  if (!a.sharding) {
    await Promise.all(
      jobs.map((j) =>
        failFast(
          slot(async () => {
            const raw = await get(ctx, chunkUrl(s, a, j.coords));
            stopped();
            if (!raw) return fillPart(out, a, j.coords, unit, box);
            place(out, await decode(raw, a.codecs!), j.coords, unit, box);
          }),
        ),
      ),
    );
    return out;
  }
  // sharded: group the inner chunks by shard, read each shard's index, fetch runs of neighbouring chunks
  const sh = a.sharding;
  const per = a.chunks.map((c, i) => c / sh.inner[i]);
  const byShard = new Map<string, { shard: number[]; jobs: ChunkJob[] }>();
  for (const j of jobs) {
    const shard = j.coords.map((c, d) => Math.floor(c / per[d]));
    const k = shard.join(',');
    const g = byShard.get(k) ?? { shard, jobs: [] };
    g.jobs.push(j);
    byShard.set(k, g);
  }
  await Promise.all([...byShard.values()].map(({ shard, jobs: js }) => failFast(shardJob(shard, js))));
  return out;

  /** One shard's chunks: its index, then runs of neighbouring chunks. */
  async function shardJob(shard: number[], js: ChunkJob[]) {
    const url = chunkUrl(s, a, shard);
    const index = await shardIndex(s, ctx, a, url);
    stopped();
    const located = js.map((j) => {
      const local = j.coords.map((c, d) => c - shard[d] * per[d]);
      let lin = 0;
      for (let d = 0; d < local.length; d++) lin = lin * per[d] + local[d];
      const off = index ? index[lin * 2] : -1;
      const len = index ? index[lin * 2 + 1] : -1;
      return { j, off, len };
    });
    const present = located.filter((x) => x.off >= 0).sort((p, q) => p.off - q.off);
    for (const x of located) if (x.off < 0) fillPart(out, a, x.j.coords, unit, box);
    // runs of chunks stored back to back (small gaps read through), each at most the request cap
    const runs: (typeof present)[] = [];
    for (const x of present) {
      if (x.len > s.limits.maxRequestBytes) throw refused('request-bytes', `chunk of ${x.len} bytes in ${path}`);
      const run = runs[runs.length - 1];
      const end = run ? run[run.length - 1].off + run[run.length - 1].len : -1;
      if (run && x.off >= end && x.off - end <= 4096 && x.off + x.len - run[0].off <= s.limits.maxRequestBytes) run.push(x);
      else runs.push([x]);
    }
    await Promise.all(
      runs.map((run) =>
        failFast(
          slot(async () => {
            const start = run[0].off;
            const last = run[run.length - 1];
            const bytes = await get(ctx, url, { start, end: last.off + last.len - 1 });
            if (!bytes) throw malformed(`shard gone: ${url}`);
            for (const x of run) {
              const vals = await decode(bytes.subarray(x.off - start, x.off - start + x.len), sh.codecs);
              place(out, vals, x.j.coords, unit, box);
            }
          }),
        ),
      ),
    );
  }
}
