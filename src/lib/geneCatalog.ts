// Hosted gene tables (docs/contracts/gene-info.md §3): the catalog, how well a table matches the dataset's gene ids, the
// rows Add gene info lists, and the download (on "Use" only, sha256 checked). Pure: no stores (node-testable).
//
// The catalog: a JSON list of entries (or {"entries": [...]}) at the deploy's VITE_SCLAB_GENE_CATALOG (empty by
// default: no catalog, nothing is fetched). An entry:
//   { "id": "toxodb-68-me49", "source": "ToxoDB", "release": "68", "genome": "ME49", "organism": "Toxoplasma gondii",
//     "n_genes": 8322, "size": 1234567, "license": "CC BY 4.0", "citation": "…", "url": "tables/me49.tsv.gz",
//     "sha256": "<64 hex>",
//     and one of
//     "ids": ["TGME49_200010", …]           every gene id (exact overlap)
//     "id_sample": ["TGME49_200010", …]     a random sample of the ids (the overlap is estimated, scaled by n_genes)
//     "bloom": {"m": 65536, "k": 7, "bits": "<base64>"}   a Bloom filter of the ids:
//         h1 = FNV-1a 32-bit of the id's UTF-8 bytes (offset basis 0x811c9dc5, prime 0x01000193),
//         h2 = the same with offset basis 0x5bd1e995, then | 1;
//         bit i (0 ≤ i < k) = (h1 + i·h2) mod m; bit b is byte b >> 3, mask 1 << (b & 7). (bloomBuild makes one.)
//   }
// `url` may be relative to the catalog's URL. Malformed entries are dropped. The research inventory's shape
// (docs/research/gene-table-inventory.md §5) is read too: gene_count, source_release, licence (text or {text, url,
// attribution}), organism / genome as objects, files[] {format, url, size_bytes, sha256} (the tsv.gz or tsv file is
// used; parquet is not read).
//
// The match: the share of the dataset's genes the table has, comparing the ids as given and with a trailing version
// (".12") stripped, the better of the two. Tables under 50% are not listed.
import { resourceSize } from './files';

export interface CatalogBloom {
  m: number;
  k: number;
  bits: string;
}

export interface CatalogEntry {
  id: string;
  source: string;
  release: string;
  genome: string;
  organism: string;
  n_genes: number;
  /** bytes */
  size: number;
  license: string;
  citation: string;
  /** absolute (resolved against the catalog's URL) */
  url: string;
  sha256: string;
  /** the name it is saved under in Files */
  file: string;
  ids?: string[];
  id_sample?: string[];
  bloom?: CatalogBloom;
}

export interface CatalogMatch {
  entry: CatalogEntry;
  /** 0..1: the dataset's genes the table has */
  share: number;
}

/** Hosted rows under this share are not listed. */
export const MIN_SHARE = 0.5;

export const GENE_OFFER_TEXT = {
  note: 'Genes are IDs without names',
  add: 'Add gene info…',
  footer: 'Showing IDs',
  hide: "Don't show for this dataset",
  title: 'Add gene info',
  use: 'Use',
  own: 'Use my own table…',
  make: 'From a GFF/GTF…',
  none: 'No hosted gene info matches these IDs',
  // invented (not in the spec)
  loading: 'Looking for hosted gene info',
  cantLoad: (detail: string) => `Can't load hosted gene info · ${detail}`,
  mismatch: 'checksum mismatch',
  noStep: 'Saved to Files · Attach gene info needs a newer sclab',
  close: 'Close',
};

// ---------------------------------------------------------------- config

let catalogUrl: string = String(import.meta.env?.VITE_SCLAB_GENE_CATALOG ?? '').trim();

/** The catalog's URL ('' : none configured). */
export function geneCatalogUrl(): string {
  return catalogUrl;
}

/** Tests only: point at a fixture catalog ('' : none). */
export function setGeneCatalogUrl(url: string) {
  catalogUrl = url.trim();
}

// ---------------------------------------------------------------- parse

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' && Number.isFinite(v) ? String(v) : '');
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
const strList = (v: unknown): string[] | null => (Array.isArray(v) && v.length && v.every((x) => typeof x === 'string') ? (v as string[]) : null);
/** a name out of a string or an object ({scientific_name}, {name}, {text}, {accession}) */
const named = (v: unknown, ...keys: string[]): string => {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    for (const k of keys) {
      const s = str((v as Record<string, unknown>)[k]);
      if (s) return s;
    }
    return '';
  }
  return str(v);
};

function bloomOf(v: unknown): CatalogBloom | null {
  if (!v || typeof v !== 'object') return null;
  const b = v as Record<string, unknown>;
  const m = b.m;
  const k = b.k;
  if (typeof m !== 'number' || !Number.isInteger(m) || m < 8) return null;
  if (typeof k !== 'number' || !Number.isInteger(k) || k < 1 || k > 32) return null;
  if (typeof b.bits !== 'string') return null;
  let bytes: Uint8Array;
  try {
    bytes = fromBase64(b.bits);
  } catch {
    return null;
  }
  if (bytes.length * 8 < m) return null;
  return { m, k, bits: b.bits };
}

function resolveUrl(url: string, base: string): string {
  try {
    return new URL(url, base || undefined).href;
  } catch {
    return '';
  }
}

function baseName(url: string): string {
  try {
    const p = new URL(url).pathname;
    return decodeURIComponent(p.slice(p.lastIndexOf('/') + 1));
  } catch {
    return '';
  }
}

/** One entry, or null when malformed. */
export function parseEntry(raw: unknown, base = ''): CatalogEntry | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const e = raw as Record<string, unknown>;
  // the file: flat url/size/sha256, else files[] (tsv.gz, else tsv)
  let url = str(e.url);
  let size = num(e.size);
  let sha = str(e.sha256);
  let format = '';
  if (!url && Array.isArray(e.files)) {
    const fs = e.files.filter((f): f is Record<string, unknown> => !!f && typeof f === 'object');
    const f = fs.find((x) => str(x.format) === 'tsv.gz') ?? fs.find((x) => str(x.format) === 'tsv');
    if (f) {
      url = str(f.url);
      size = num(f.size_bytes) ?? num(f.size);
      sha = str(f.sha256);
      format = str(f.format);
    }
  }
  url = url ? resolveUrl(url, base) : '';
  sha = sha.toLowerCase();
  if (!url || !/^[0-9a-f]{64}$/.test(sha)) return null;
  const release = str(e.release) || str(e.source_release);
  const source = str(e.source);
  const genome = named(e.genome, 'name', 'accession');
  const lic = e.license ?? e.licence;
  const license = named(lic, 'text', 'name');
  const citation = str(e.citation) || named(lic, 'attribution');
  const n_genes = num(e.n_genes) ?? num(e.gene_count);
  const organism = named(e.organism, 'scientific_name', 'name', 'common_name');
  const id = str(e.id) || (source && release && genome ? `${source}-${release}-${genome}` : '');
  if (!id || !source || !release || !genome || n_genes === null || size === null) return null;
  const ids = strList(e.ids);
  const id_sample = strList(e.id_sample);
  const bloom = bloomOf(e.bloom);
  if (!ids && !id_sample && !bloom) return null;
  let file = baseName(url) || `${id}.tsv`;
  if (format === 'tsv.gz' && !/\.tsv\.gz$/i.test(file)) file = `${file.replace(/\.(tsv|gz)$/i, '')}.tsv.gz`;
  const out: CatalogEntry = { id, source, release, genome, organism, n_genes, size, license, citation, url, sha256: sha, file };
  if (ids) out.ids = ids;
  else if (id_sample) out.id_sample = id_sample;
  else if (bloom) out.bloom = bloom;
  return out;
}

/** The catalog's entries (a list or {entries}), malformed ones and repeated ids dropped; `base`: the catalog's URL. */
export function parseCatalog(json: unknown, base = ''): CatalogEntry[] {
  const list = Array.isArray(json) ? json : json && typeof json === 'object' && Array.isArray((json as { entries?: unknown }).entries) ? (json as { entries: unknown[] }).entries : [];
  const seen = new Set<string>();
  const out: CatalogEntry[] = [];
  for (const raw of list) {
    const e = parseEntry(raw, base);
    if (!e || seen.has(e.id)) continue;
    seen.add(e.id);
    out.push(e);
  }
  return out;
}

// ---------------------------------------------------------------- Bloom filter

function fnv1a(s: string, basis: number): number {
  let h = basis >>> 0;
  for (const b of new TextEncoder().encode(s)) {
    h ^= b;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function bloomBits(id: string, m: number, k: number): number[] {
  const h1 = fnv1a(id, 0x811c9dc5);
  const h2 = (fnv1a(id, 0x5bd1e995) | 1) >>> 0;
  return Array.from({ length: k }, (_, i) => (h1 + i * h2) % m);
}

function fromBase64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function toBase64(b: Uint8Array): string {
  let s = '';
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s);
}

/** A Bloom filter of `ids` (catalog makers, tests). */
export function bloomBuild(ids: string[], m: number, k: number): CatalogBloom {
  const bytes = new Uint8Array(Math.ceil(m / 8));
  for (const id of ids) for (const b of bloomBits(id, m, k)) bytes[b >> 3] |= 1 << (b & 7);
  return { m, k, bits: toBase64(bytes) };
}

/** A tester for a Bloom filter. */
export function bloomTest(bloom: CatalogBloom): (id: string) => boolean {
  const bytes = fromBase64(bloom.bits);
  return (id) => bloomBits(id, bloom.m, bloom.k).every((b) => (bytes[b >> 3] & (1 << (b & 7))) !== 0);
}

// ---------------------------------------------------------------- overlap

/** "PF3D7_0102200.1" → "PF3D7_0102200" (a trailing version) */
export const stripVersion = (id: string) => id.replace(/\.\d+$/, '');

/** The share of the dataset's gene ids (`ids`) the table has (0..1): as given and versions stripped, the better. */
export function overlap(e: CatalogEntry, ids: string[]): number {
  const n = ids.length;
  if (!n) return 0;
  const bare = ids.map(stripVersion);
  const count = (list: string[], has: (id: string) => boolean) => list.reduce((c, id) => c + (has(id) ? 1 : 0), 0);
  if (e.ids || e.bloom) {
    let has: (id: string) => boolean;
    if (e.ids) {
      const set = new Set(e.ids);
      has = (id) => set.has(id);
    } else has = bloomTest(e.bloom!);
    return Math.max(count(ids, has), count(bare, has)) / n;
  }
  // a sample of the table's ids: the share found in the dataset, scaled to the table's genes, over the dataset's
  const sample = e.id_sample ?? [];
  if (!sample.length) return 0;
  const a = new Set(ids);
  const b = new Set(bare);
  const f = Math.max(count(sample, (id) => a.has(id)), count(sample, (id) => b.has(id))) / sample.length;
  return Math.min(1, (f * e.n_genes) / n);
}

/** The listed rows: share ≥ 50%, the best first (then more genes, then by name). */
export function rankCatalog(entries: CatalogEntry[], ids: string[]): CatalogMatch[] {
  return entries
    .map((entry) => ({ entry, share: overlap(entry, ids) }))
    .filter((m) => m.share >= MIN_SHARE)
    .sort((x, y) => y.share - x.share || y.entry.n_genes - x.entry.n_genes || rowTitle(x.entry).localeCompare(rowTitle(y.entry)));
}

// ---------------------------------------------------------------- row text

/** "ToxoDB 68 · ME49" */
export const rowTitle = (e: CatalogEntry) => `${e.source} ${e.release} · ${e.genome}`;

/** "97%" (floored: 100% only when every gene matched) */
export const sharePct = (share: number) => `${Math.floor(Math.min(1, Math.max(0, share)) * 100 + 1e-9)}%`;

/** "8,322 genes · 97% match · 1.2 MB · CC BY 4.0" */
export function rowLine(m: CatalogMatch): string {
  const e = m.entry;
  const parts = [`${e.n_genes.toLocaleString('en-US')} ${e.n_genes === 1 ? 'gene' : 'genes'}`, `${sharePct(m.share)} match`, resourceSize(e.size)];
  if (e.license) parts.push(e.license);
  return parts.join(' · ');
}

/** A hosted table's file meta (files.ts FileMeta.hosted). */
export function hostedMeta(e: CatalogEntry) {
  return { id: e.id, name: rowTitle(e), source: e.source, release: e.release, genome: e.genome, organism: e.organism, license: e.license, citation: e.citation, url: e.url };
}

/** The hosted tables' sources by file fingerprint, for Citations (`citations.list` `hosted`): the Files library's
 *  tables with a hosted meta that has a citation. The run's `path_sha256` tells which one Attach gene info read. */
export function hostedSources(list: Iterable<{ sha256: string; meta?: { hosted?: ReturnType<typeof hostedMeta> } | null }>): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  for (const f of list) {
    const h = f.meta?.hosted;
    if (h?.citation) out[f.sha256] = { id: h.id, name: h.name, source: h.source, release: h.release, genome: h.genome, license: h.license, citation: h.citation, url: h.url };
  }
  return out;
}

// ---------------------------------------------------------------- fetch

/** The configured catalog's entries ([] when none is configured: nothing is fetched). */
export async function fetchCatalog(signal?: AbortSignal): Promise<CatalogEntry[]> {
  const url = catalogUrl;
  if (!url) return [];
  const base = resolveUrl(url, typeof location !== 'undefined' ? location.href : '');
  const r = await fetch(base || url, { signal });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return parseCatalog(await r.json(), base);
}

export async function sha256Hex(data: Uint8Array<ArrayBuffer>): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return Array.from(d, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Download a hosted table (on "Use" only): progress as bytes arrive (`total`: the response's length, else the
 *  catalog's size), then its sha256 checked; a mismatch throws (GENE_OFFER_TEXT.mismatch) and nothing is returned. */
export async function downloadTable(e: CatalogEntry, onProgress?: (done: number, total: number | null) => void, signal?: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
  const r = await fetch(e.url, { signal });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const total = Number(r.headers.get('content-length')) || e.size || null;
  let bytes: Uint8Array<ArrayBuffer>;
  if (r.body) {
    const reader = r.body.getReader();
    const parts: Uint8Array[] = [];
    let done = 0;
    onProgress?.(0, total);
    for (;;) {
      const c = await reader.read();
      if (c.done) break;
      parts.push(c.value);
      done += c.value.length;
      onProgress?.(done, total);
    }
    bytes = new Uint8Array(done);
    let at = 0;
    for (const p of parts) {
      bytes.set(p, at);
      at += p.length;
    }
  } else {
    bytes = new Uint8Array(await r.arrayBuffer());
    onProgress?.(bytes.length, total);
  }
  if ((await sha256Hex(bytes)) !== e.sha256) throw new Error(GENE_OFFER_TEXT.mismatch);
  return bytes;
}
