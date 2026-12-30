// Hosted gene info (specs gene-aliases.md §1, §6, §9): per genome-release stem ("PlasmoDB-72_Pfalciparum3D7",
// "Ensembl-116_Homo_sapiens.GRCh38") the files `<base>/<Stem>/<Stem>.genes.tsv.gz` (gene_id, name, description,
// biotype), `<Stem>.aliases.tsv.gz` (alias, gene_id, kind, source) and `<Stem>.meta.json`, and `<base>/index.json`
// listing them. The base comes from the deploy (VITE_SCLAB_GENE_INFO_URL; none: no index, nothing is fetched).
//
// index.json's exact keys are not settled yet (a dict with `genomes`, `releases`, `latest`): this parser reads the
// likely shapes and keeps what it can. A release is an object (or a bare stem) under `releases` (a list, or a dict by
// stem) or under its genome's `releases`; its fields, each optional: stem / id / name, source, release, genome,
// genes / aliases (an object {url, size | bytes | size_bytes, sha256, n | rows | n_genes} or, for aliases, true / false),
// n_genes / gene_count, size / bytes, sha256, license / licence, citation, ids / id_sample / bloom (the overlap of
// "All genes", as geneCatalog.ts). A genome: code (its key), registry / registry_genome / genome_id (the registry
// genome it matches), organism, site / veupathdb_site, code / organism_code, latest. `latest`: {genome: stem or
// release}. Missing sizes or checksums are left out of the rows; a download without a checksum is not verified.
// Pure but for fetch (node-testable).
import { bloomTest, stripVersion, type CatalogBloom } from './geneCatalog';
import { genomeForCode } from './geneInfoGenomes';
import type { Registry } from './genomes';
import { stemParts } from './state/geneInfoRecords';

export interface HostedFile {
  url: string;
  size: number | null;
  sha256: string | null;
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
  /** null: the release has no alias table */
  aliases: HostedFile | null;
  license: string;
  citation: string;
  ids?: string[];
  id_sample?: string[];
  bloom?: CatalogBloom;
}

export interface HostedGenome {
  code: string;
  /** the registry genome id the index names, else null (matched by code) */
  registry: string | null;
  organism: string;
  /** VEuPathDB's site ("PlasmoDB") and organism code, when the index gives them */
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
const first = (o: Record<string, unknown> | null, keys: string[], f: (v: unknown) => unknown) => {
  for (const k of keys) {
    const v = f(o?.[k]);
    if (v !== '' && v !== null && v !== undefined) return v;
  }
  return f(undefined);
};
const strList = (v: unknown): string[] | undefined => (Array.isArray(v) && v.length && v.every((x) => typeof x === 'string') ? (v as string[]) : undefined);
const sha = (v: unknown): string | null => {
  const s = str(v).toLowerCase().replace(/^sha256:/, '');
  return /^[0-9a-f]{64}$/.test(s) ? s : null;
};

/** "PlasmoDB-72_Pfalciparum3D7" → the URL of its `kind` file. */
export const hostedUrl = (base: string, stem: string, kind: 'genes.tsv.gz' | 'aliases.tsv.gz' | 'meta.json') => `${base}/${encodeURIComponent(stem)}/${encodeURIComponent(stem)}.${kind}`;

function fileOf(v: unknown, url: string, flat?: Record<string, unknown>): HostedFile {
  const o = obj(v);
  return {
    url: str(o?.url) ? new URL(str(o?.url), `${url}`).href : url,
    size: (first(o, ['size', 'bytes', 'size_bytes'], num) as number | null) ?? (flat ? (first(flat, ['size', 'bytes', 'size_bytes'], num) as number | null) : null),
    sha256: (first(o, ['sha256', 'sha'], sha) as string | null) ?? (flat ? (first(flat, ['sha256'], sha) as string | null) : null),
    n: (first(o, ['n', 'rows', 'n_genes', 'n_rows', 'count'], num) as number | null) ?? (flat ? (first(flat, ['n_genes', 'gene_count', 'genes_n'], num) as number | null) : null),
  };
}

function releaseOf(raw: unknown, base: string, key = ''): HostedRelease | null {
  const o = obj(raw) ?? (typeof raw === 'string' ? {} : null);
  if (!o) return null;
  const stem = str(o.stem) || str(o.id) || str(o.name) || key || (typeof raw === 'string' ? raw : '');
  const parts = stemParts(stem);
  const source = str(o.source) || parts?.source || '';
  const release = str(o.release) || str(o.source_release) || parts?.release || '';
  const genome = str(o.genome) || parts?.genome || '';
  if (!stem || !source || !release) return null;
  const files = obj(o.files);
  const genes = fileOf(files?.genes ?? o.genes, hostedUrl(base, stem, 'genes.tsv.gz'), o);
  const ali = files?.aliases ?? o.aliases;
  const aliases = ali === false || ali === null || (ali === undefined && o.has_aliases === false) ? null : fileOf(ali, hostedUrl(base, stem, 'aliases.tsv.gz'));
  const lic = o.license ?? o.licence;
  const out: HostedRelease = {
    stem,
    source,
    release,
    genome,
    label: `${source} ${release}`,
    genes,
    aliases,
    license: str(lic) || str(obj(lic)?.text) || str(obj(lic)?.name),
    citation: str(o.citation) || str(obj(lic)?.attribution),
  };
  const ids = strList(o.ids);
  const sample = strList(o.id_sample);
  const bloom = obj(o.bloom);
  if (ids) out.ids = ids;
  else if (sample) out.id_sample = sample;
  else if (bloom && typeof bloom.m === 'number' && typeof bloom.k === 'number' && typeof bloom.bits === 'string') out.bloom = { m: bloom.m, k: bloom.k, bits: bloom.bits };
  return out;
}

/** Newest first: by release number where both are numbers, else as text (descending). */
export function compareReleases(a: string, b: string): number {
  const x = Number.parseFloat(a);
  const y = Number.parseFloat(b);
  if (Number.isFinite(x) && Number.isFinite(y) && x !== y) return y - x;
  return b.localeCompare(a, undefined, { numeric: true });
}

/** The index's genomes and their releases (malformed entries dropped). */
export function parseIndex(json: unknown, base: string): HostedIndex {
  const root = obj(json) ?? {};
  const rels: HostedRelease[] = [];
  const addRels = (v: unknown) => {
    if (Array.isArray(v)) for (const r of v) rels.push(...[releaseOf(r, base)].filter((x): x is HostedRelease => !!x));
    else if (obj(v)) for (const [k, r] of Object.entries(v as object)) rels.push(...[releaseOf(r, base, k)].filter((x): x is HostedRelease => !!x));
  };
  addRels(root.releases);
  const gRaw = root.genomes;
  const gList: [string, Record<string, unknown>][] = Array.isArray(gRaw)
    ? gRaw.map((g) => obj(g)).filter((g): g is Record<string, unknown> => !!g).map((g) => [str(g.code) || str(g.genome) || str(g.id) || str(g.name), g])
    : obj(gRaw)
      ? Object.entries(gRaw as object).map(([k, g]) => [k, obj(g) ?? {}])
      : [];
  for (const [, g] of gList) addRels(g.releases);
  const latestMap = obj(root.latest) ?? {};
  const byCode = new Map<string, HostedGenome>();
  const genomeOf = (code: string): HostedGenome => {
    let g = byCode.get(code);
    if (!g) byCode.set(code, (g = { code, registry: null, organism: '', site: '', releases: [], latest: '' }));
    return g;
  };
  for (const [code, g] of gList) {
    if (!code) continue;
    const h = genomeOf(code);
    h.registry = str(g.registry) || str(g.registry_genome) || str(g.genome_id) || null;
    h.organism = str(g.organism) || str(obj(g.organism)?.name) || str(obj(g.organism)?.scientific_name);
    h.site = str(g.site) || str(g.veupathdb_site);
    if (str(g.latest)) latestMap[code] ??= str(g.latest);
  }
  const seen = new Set<string>();
  for (const r of rels) {
    if (seen.has(r.stem)) continue;
    seen.add(r.stem);
    if (r.genome) genomeOf(r.genome).releases.push(r);
  }
  const out: HostedGenome[] = [];
  for (const g of byCode.values()) {
    if (!g.releases.length) continue;
    g.releases.sort((a, b) => compareReleases(a.release, b.release));
    const want = str(latestMap[g.code]);
    const hit = g.releases.find((r) => r.stem === want || r.release === want);
    g.latest = (hit ?? g.releases[0]).stem;
    out.push(g);
  }
  return { base, genomes: out };
}

/** The hosted genome for a registry genome: the one the index names, else by its codes. */
export function hostedFor(index: HostedIndex | null, reg: Registry, genomeId: string): HostedGenome | null {
  if (!index) return null;
  return index.genomes.find((g) => g.registry === genomeId) ?? index.genomes.find((g) => !g.registry && genomeForCode(reg, g.code)?.id === genomeId) ?? null;
}

/** "All genes": every hosted release by the share of `ids` it has (50% and up; the best first). */
export function rankReleases(index: HostedIndex | null, ids: string[]): { release: HostedRelease; share: number }[] {
  if (!index || !ids.length) return [];
  const out: { release: HostedRelease; share: number }[] = [];
  const bare = ids.map(stripVersion);
  const count = (list: string[], has: (id: string) => boolean) => list.reduce((c, id) => c + (has(id) ? 1 : 0), 0);
  for (const g of index.genomes) {
    for (const r of g.releases) {
      let share = 0;
      if (r.ids || r.bloom) {
        const set = r.ids ? new Set(r.ids) : null;
        const has = set ? (id: string) => set.has(id) : bloomTest(r.bloom!);
        share = Math.max(count(ids, has), count(bare, has)) / ids.length;
      } else if (r.id_sample?.length && r.genes.n) {
        const a = new Set(ids);
        const b = new Set(bare);
        const f = Math.max(count(r.id_sample, (id) => a.has(id)), count(r.id_sample, (id) => b.has(id))) / r.id_sample.length;
        share = Math.min(1, (f * r.genes.n) / ids.length);
      }
      if (share >= 0.5) out.push({ release: r, share });
    }
  }
  return out.sort((x, y) => y.share - x.share || compareReleases(x.release.release, y.release.release));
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
