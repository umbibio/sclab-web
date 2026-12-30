// Attach gene info's runs as History records them (docs/contracts/gene-info.md; specs gene-aliases.md §3, §7): sclab
// 0.5.0.dev113 runs the step once per genome (`genes`: a boolean var column, null for all genes) and records, with an
// alias table, `provenance` = {genome, alignment_release, gene_info: {source, release, n, sha}, aliases: {source,
// release, n, sha}, status_counts: {same, renamed, ambiguous, unknown}}. The panel's Gene IDs block, the History rows,
// Info › Alignment's Gene info row, About and the tooltips' release all read these records: the dataset stores History
// only. Pure (node tests).
import type { HistoryEntry } from '../backend';
import { isGeneInfo } from './geneInfoStep';

export type IdStatus = 'same' | 'renamed' | 'ambiguous' | 'unknown';
export const ID_STATUSES: IdStatus[] = ['same', 'renamed', 'ambiguous', 'unknown'];
/** the statuses that are not Same (marks, the Genes filter, the count links) */
export const ID_CHANGED: Exclude<IdStatus, 'same'>[] = ['renamed', 'ambiguous', 'unknown'];

export type StatusCounts = Record<IdStatus, number>;

/** One source a run read (sclab's provenance `gene_info` / `aliases`). */
export interface SourceRecord {
  /** the path, URL or stem it was read from (null: a table passed in) */
  source: string | null;
  /** its file name ('' none) */
  file: string;
  /** "Ensembl 116" (the stem's source and release, else the recorded release with the stem's source); '' unknown */
  release: string;
  n: number | null;
  sha: string | null;
}

/** One successful Attach gene info run. */
export interface GeneInfoRun {
  /** its History index */
  index: number;
  time: string | null;
  /** provenance.genome: the stem's genome ("Pfalciparum3D7", "Homo_sapiens.GRCh38"); "default" when none is known;
   *  '' for a run without provenance (a plain table, dev112 and before) */
  genome: string;
  /** the boolean var column the run was limited to (null: all genes) */
  genes: string | null;
  /** the release the data was aligned to, as recorded ('' none) */
  aligned: string;
  geneInfo: SourceRecord;
  /** null: no alias table (no provenance) */
  aliases: SourceRecord | null;
  /** null without provenance */
  counts: StatusCounts | null;
  /** the var columns written (`added`) */
  added: string[];
  matched: number | null;
  total: number | null;
}

// ---------------------------------------------------------------- stems (as sclab.genomes._stem_parts)

const STEM = /^([A-Za-z][A-Za-z0-9]*)-([0-9][^_/\\]*)_([^/\\]+)$/;
const STEM_ENDINGS = /(?:_GeneAliases\.txt|\.(?:genes|aliases)\.tsv|\.meta\.json|\.gff3?|\.gtf)(?:\.gz)?$/i;

/** A path's, URL's or name's file name ('' none). */
export function baseName(src: string | null | undefined): string {
  if (!src) return '';
  let p = String(src);
  if (/^https?:\/\//.test(p)) {
    try {
      p = new URL(p).pathname;
    } catch {
      // as is
    }
  }
  return p.slice(Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\')) + 1);
}

/** {source, release, genome} of a stem ("PlasmoDB-72_Pfalciparum3D7") or of a file named as one plus a known ending
 *  ("PlasmoDB-72_Pfalciparum3D7_GeneAliases.txt", "Ensembl-116_Homo_sapiens.GRCh38.genes.tsv.gz"); null if not one. */
export function stemParts(src: string | null | undefined): { source: string; release: string; genome: string } | null {
  const name = baseName(src).replace(STEM_ENDINGS, '');
  const m = STEM.exec(name);
  return m ? { source: m[1], release: m[2], genome: m[3] } : null;
}

/** "Ensembl 116" from a stem-named source, else `<source> <release>` with a recorded release; '' unknown. */
export function releaseLabel(source: string | null | undefined, release?: string | null): string {
  const s = stemParts(source);
  if (s) return `${s.source} ${release || s.release}`;
  return '';
}

// ---------------------------------------------------------------- History → runs

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

function sourceRecord(r: Record<string, unknown> | null, fallback: string | null, fallbackFile = ''): SourceRecord {
  const source = r && typeof r.source === 'string' ? r.source : fallback;
  return {
    source,
    file: baseName(source) || fallbackFile,
    release: releaseLabel(source, str(r?.release) || null),
    n: num(r?.n),
    sha: r && typeof r.sha === 'string' ? r.sha : null,
  };
}

function counts(v: unknown): StatusCounts | null {
  const o = obj(v);
  if (!o) return null;
  const out = {} as StatusCounts;
  for (const s of ID_STATUSES) out[s] = num(o[s]) ?? 0;
  return out;
}

/** A History entry's run, or null when it isn't a successful Attach gene info run. */
export function runOf(e: HistoryEntry, index: number): GeneInfoRun | null {
  if (!e || !isGeneInfo(String(e.step ?? '')) || (e.status ?? 'success') !== 'success') return null;
  const p = e.params ?? {};
  const prov = obj(p.provenance);
  const path = str(p.path) || null;
  return {
    index,
    time: e.time ?? null,
    genome: prov ? str(prov.genome) || 'default' : '',
    genes: str(p.genes) || null,
    aligned: str(prov?.alignment_release) || str(p.alignment_release),
    geneInfo: sourceRecord(obj(prov?.gene_info), path, str(p.path_file)),
    aliases: prov && obj(prov.aliases) ? sourceRecord(obj(prov.aliases), str(p.aliases) || null) : null,
    counts: counts(prov?.status_counts),
    added: Array.isArray(p.added) ? p.added.map(String) : [],
    matched: num(p.matched),
    total: num(p.total),
  };
}

/** Every successful run, in History order. */
export function geneInfoRuns(history: readonly HistoryEntry[] | null | undefined): GeneInfoRun[] {
  const out: GeneInfoRun[] = [];
  (history ?? []).forEach((e, i) => {
    const r = runOf(e, i);
    if (r) out.push(r);
  });
  return out;
}

/** The latest run per genome (by provenance genome; a run on all genes replaces every earlier one; runs without
 *  provenance are left out), in the order the genomes were first attached. */
export function latestByGenome(history: readonly HistoryEntry[] | null | undefined): GeneInfoRun[] {
  const at = new Map<string, GeneInfoRun>();
  for (const r of geneInfoRuns(history)) {
    if (!r.counts) continue;
    if (!r.genes) at.clear(); // all genes: replaces what earlier runs wrote
    at.set(r.genome, r);
  }
  return [...at.values()];
}

/** The release a run's genes show in tooltips ("gene info from PlasmoDB 72"): its gene info release, else the file name. */
export const runRelease = (r: GeneInfoRun): string => r.geneInfo.release || r.geneInfo.file;
