// Hosted gene info (specs gene-aliases.md §1, §6, §9): per genome-release stem ("PlasmoDB-72_Pfalciparum3D7",
// "Ensembl-116_Homo_sapiens.GRCh38") the files `<base>/<Stem>/<Stem>.genes.tsv.gz` (gene_id, name, description,
// biotype), `<Stem>.aliases.tsv.gz` (alias, gene_id, kind, source) and `<Stem>.meta.json`, and `<base>/index.json`
// listing them. The base comes from the deploy (VITE_SCLAB_GENE_INFO_URL; none: no index, nothing is fetched).
//
// index.json: `{"genomes": [{"source": "CryptoDB", "genome": "CparvumIowaII", "latest": 72, "releases": [{"release":
// 72, "stem": "CryptoDB-72_CparvumIowaII"}]}, …]}`. `<Stem>.meta.json`: {stem, source, release, genome, assembly (null |
// {name, accession}), sources [{url, bytes, sha256}], counts {genes, aliases {total, symbol, old_id, synonym},
// ambiguous_aliases, aliases_dropped_unknown_gene}, licence, files {"<Stem>.genes.tsv.gz": sha256, …}, built}. The
// index names no site, organism code or registry genome: a VEuPathDB source is the site, the genome its organism code,
// matched to the registry by geneInfoGenomes.genomeForCode. The meta gives the counts, the licence and the checksums;
// the files' sizes come from a HEAD request (Content-Length; unknown when it fails). Pure but for fetch (node-testable).
import { genomeForCode, VEUPATH_APP } from './geneInfoGenomes';
import type { Registry } from './genomes';
import { stemParts } from './state/geneInfoRecords';

export interface HostedFile {
  url: string;
  /** bytes (HEAD's Content-Length), null: not known */
  size: number | null;
  sha256: string | null;
  /** rows: genes, or aliases (all kinds) */
  n: number | null;
}

export interface HostedRelease {
  stem: string;
  source: string;
  release: string;
  /** the stem's genome code */
  genome: string;
  /** "Ensembl 116" */
  label: string;
  genes: HostedFile;
  /** null: the release's alias table is empty (the meta's counts.aliases.total 0) */
  aliases: HostedFile | null;
  /** the alias table has old IDs (false: symbols only or empty, renamed IDs count as unknown; null: meta not read) */
  oldIds: boolean | null;
  license: string;
  citation: string;
  /** the meta was read (counts, checksums, sizes) */
  meta: boolean;
}

export interface HostedGenome {
  code: string;
  /** the index's source ("PlasmoDB", "Ensembl") */
  source: string;
  /** VEuPathDB's site ("PlasmoDB"; '' for another source) */
  site: string;
  /** newest first */
  releases: HostedRelease[];
  /** the latest release's stem ('' none) */
  latest: string;
}

export interface HostedIndex {
  base: string;
  genomes: HostedGenome[];
}

// ---------------------------------------------------------------- config

let baseUrl: string = String(import.meta.env?.VITE_SCLAB_GENE_INFO_URL ?? '')
  .trim()
  .replace(/\/+$/, '');

/** The hosted tables' base URL ('' : none in this deploy). */
export const geneInfoUrl = () => baseUrl;

/** Tests only. */
export function setGeneInfoUrl(url: string) {
  baseUrl = url.trim().replace(/\/+$/, '');
}

/** The host the index is read from ("ref.example.org"), for "Can't reach <host>". */
export function geneInfoHost(): string {
  try {
    return new URL(baseUrl, typeof location !== 'undefined' ? location.href : undefined).host;
  } catch {
    return baseUrl;
  }
}

// ---------------------------------------------------------------- parse

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' && Number.isFinite(v) ? String(v) : '');
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const sha = (v: unknown): string | null => {
  const s = str(v).toLowerCase().replace(/^sha256:/, '');
  return /^[0-9a-f]{64}$/.test(s) ? s : null;
};

/** "PlasmoDB-72_Pfalciparum3D7" → the URL of its `kind` file. */
export const hostedUrl = (base: string, stem: string, kind: 'genes.tsv.gz' | 'aliases.tsv.gz' | 'meta.json') => `${base}/${encodeURIComponent(stem)}/${encodeURIComponent(stem)}.${kind}`;

const noFile = (url: string): HostedFile => ({ url, size: null, sha256: null, n: null });

/** Newest first: by release number where both are numbers, else as text (descending). */
export function compareReleases(a: string, b: string): number {
  const x = Number.parseFloat(a);
  const y = Number.parseFloat(b);
  if (Number.isFinite(x) && Number.isFinite(y) && x !== y) return y - x;
  return b.localeCompare(a, undefined, { numeric: true });
}

/** The index's genomes and their releases (malformed entries dropped). */
export function parseIndex(json: unknown, base: string): HostedIndex {
  const list = obj(json)?.genomes;
  const byCode = new Map<string, HostedGenome>();
  for (const raw of Array.isArray(list) ? list : []) {
    const g = obj(raw);
    if (!g) continue;
    const source = str(g.source);
    const code = str(g.genome);
    for (const rr of Array.isArray(g.releases) ? g.releases : []) {
      const r = obj(rr);
      const stem = str(r?.stem);
      if (!stem) continue;
      const parts = stemParts(stem);
      const src = source || parts?.source || '';
      const release = str(r?.release) || parts?.release || '';
      const genome = code || parts?.genome || '';
      if (!src || !release || !genome) continue;
      let h = byCode.get(genome);
      if (!h) byCode.set(genome, (h = { code: genome, source: src, site: VEUPATH_APP[src] ? src : '', releases: [], latest: str(g.latest) }));
      if (h.releases.some((x) => x.stem === stem)) continue;
      h.releases.push({
        stem,
        source: src,
        release,
        genome,
        label: `${src} ${release}`,
        genes: noFile(hostedUrl(base, stem, 'genes.tsv.gz')),
        aliases: noFile(hostedUrl(base, stem, 'aliases.tsv.gz')),
        oldIds: null,
        license: '',
        citation: '',
        meta: false,
      });
    }
  }
  const out: HostedGenome[] = [];
  for (const g of byCode.values()) {
    if (!g.releases.length) continue;
    g.releases.sort((a, b) => compareReleases(a.release, b.release));
    g.latest = (g.releases.find((r) => r.release === g.latest || r.stem === g.latest) ?? g.releases[0]).stem;
    out.push(g);
  }
  return { base, genomes: out };
}

/** A release with its `<Stem>.meta.json` read (counts, licence, checksums) and its files' sizes (null: unknown). */
export function withMeta(r: HostedRelease, json: unknown, sizes: { genes?: number | null; aliases?: number | null } = {}): HostedRelease {
  const m = obj(json) ?? {};
  const counts = obj(m.counts);
  const ac = obj(counts?.aliases);
  const files = obj(m.files);
  const total = num(ac?.total);
  const fileSha = (kind: string) => sha(files?.[`${r.stem}.${kind}`]);
  return {
    ...r,
    genes: { ...r.genes, n: num(counts?.genes), sha256: fileSha('genes.tsv.gz'), size: sizes.genes ?? null },
    aliases: total === 0 ? null : { ...(r.aliases ?? noFile(r.genes.url.replace(/\.genes\.tsv\.gz$/, '.aliases.tsv.gz'))), n: total, sha256: fileSha('aliases.tsv.gz'), size: sizes.aliases ?? null },
    oldIds: ac ? (num(ac.old_id) ?? 0) > 0 : null,
    license: str(m.licence) || str(m.license),
    meta: true,
  };
}

/** The hosted genome for a registry genome, by its codes. */
export function hostedFor(index: HostedIndex | null, reg: Registry, genomeId: string): HostedGenome | null {
  if (!index) return null;
  return index.genomes.find((g) => genomeForCode(reg, g.code)?.id === genomeId) ?? null;
}

// ---------------------------------------------------------------- fetch

/** Read the index (null: none in this deploy). Throws with the fetch's failure ("HTTP 404", a TypeError: no answer). */
export async function fetchIndex(signal?: AbortSignal): Promise<HostedIndex | null> {
  const base = baseUrl;
  if (!base) return null;
  const abs = new URL(base, typeof location !== 'undefined' ? location.href : undefined).href.replace(/\/+$/, '');
  const r = await fetch(`${abs}/index.json`, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!r.ok) throw new HttpError(r.status, r.statusText);
  return parseIndex(await r.json(), abs);
}

/** A release with its meta.json and its files' sizes (HEAD; a size unknown when HEAD fails). Throws when the meta
 *  can't be read. */
export async function fetchMeta(r: HostedRelease, signal?: AbortSignal): Promise<HostedRelease> {
  const opts = { signal, credentials: 'omit', referrerPolicy: 'no-referrer' } as const;
  const res = await fetch(r.genes.url.replace(/\.genes\.tsv\.gz$/, '.meta.json'), opts);
  if (!res.ok) throw new HttpError(res.status, res.statusText);
  const meta = await res.json();
  const head = async (url: string) => {
    try {
      const h = await fetch(url, { ...opts, method: 'HEAD' });
      return h.ok ? Number(h.headers.get('content-length')) || null : null;
    } catch {
      return null;
    }
  };
  const base = withMeta(r, meta);
  const [genes, aliases] = await Promise.all([head(base.genes.url), base.aliases ? head(base.aliases.url) : null]);
  return withMeta(r, meta, { genes, aliases });
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly statusText: string,
  ) {
    super(`${status} ${statusText}`.trim());
  }
}

/** Why the index can't be read, in the `?open` words: "404 Not Found", "No answer", or the CORS line. */
export function indexWhy(e: unknown, blocked: string): string {
  if (e instanceof HttpError) return e.message || `HTTP ${e.status}`;
  if (e instanceof TypeError) return blocked;
  return 'No answer';
}

async function sha256Hex(data: Uint8Array<ArrayBuffer>): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return Array.from(d, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Download a hosted file: progress as bytes arrive, then its sha256 checked when the index gives one (a mismatch
 *  throws `mismatch`). */
export async function downloadHosted(f: HostedFile, mismatch: string, onProgress?: (done: number, total: number | null) => void, signal?: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
  const r = await fetch(f.url, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!r.ok) throw new HttpError(r.status, r.statusText);
  const total = Number(r.headers.get('content-length')) || f.size || null;
  const parts: Uint8Array[] = [];
  let done = 0;
  onProgress?.(0, total);
  if (r.body) {
    const reader = r.body.getReader();
    for (;;) {
      const c = await reader.read();
      if (c.done) break;
      parts.push(c.value);
      done += c.value.length;
      onProgress?.(done, total);
    }
  } else {
    const b = new Uint8Array(await r.arrayBuffer());
    parts.push(b);
    done = b.length;
    onProgress?.(done, total);
  }
  const bytes = new Uint8Array(done);
  let at = 0;
  for (const p of parts) {
    bytes.set(p, at);
    at += p.length;
  }
  if (f.sha256 && (await sha256Hex(bytes)) !== f.sha256) throw new Error(mismatch);
  return bytes;
}
