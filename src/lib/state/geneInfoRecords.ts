// Attach gene info's runs as History records them (docs/contracts/gene-info.md; specs gene-aliases.md §3, §7): sclab
// 0.5.0.dev114 runs the step once per genome (`genome`: only the genes in that genome's tables, tagged in the var
// column gene_genome; dev113 and before: `genes`, a boolean var column, null for all genes) and records, with an alias
// table or a genome, `provenance` = {genome, alignment_release, gene_info: {source, release, n, sha}, aliases: {source,
// release, n, sha} (null: none), status_counts: {same, renamed, ambiguous, unknown} (with aliases), n_tagged,
// n_conflict (with a genome; over a split's or a file's gene_genome instead n_selected, selected_by "tag")}. The panel's Gene IDs block, the History rows,
// Info › Alignment's Gene info row, About and the tooltips' release all read these records: the dataset stores History
// only. Pure (node tests).
import type { HistoryEntry } from '../backend';
import { fileSegments, FILES_TEXT, libRef, type HistoryFile, type Segment } from '../files';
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
  /** params.genome (sclab dev114): the run handled only this genome's genes, var["gene_genome"] == it (null: none) */
  only: string | null;
  /** provenance.n_tagged (or n_selected) / n_conflict (with params.genome): the genes tagged with the genome, those
   *  skipped as another genome's (null: not recorded) */
  tagged: number | null;
  conflicts: number | null;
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
  /** the gene info file's fingerprint as the run recorded it (`path_sha256`; null none) */
  pathSha?: string | null;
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
  // a second copy's " (2)" before the extension is not part of the stem (sclab 0.5.0.dev114 alike)
  const name = baseName(src).replace(/ ?\(\d+\)(?=(?:\.[A-Za-z0-9]+)+$)/, '').replace(STEM_ENDINGS, '');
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
  return runFromParams(e.params ?? {}, index, e.time ?? null);
}

/** A run as its params record it (History's row: the params alone). */
export function runFromParams(p: Record<string, unknown>, index = 0, time: string | null = null): GeneInfoRun {
  const prov = obj(p.provenance);
  const path = str(p.path) || null;
  return {
    index,
    time,
    genome: prov ? str(prov.genome) || 'default' : '',
    genes: str(p.genes) || null,
    only: str(p.genome) || null,
    // a run over an existing gene_genome (a split, sclab-reads) tags nothing: n_selected, the genome's genes
    tagged: num(prov?.n_tagged) ?? num(prov?.n_selected),
    conflicts: num(prov?.n_conflict),
    aligned: str(prov?.alignment_release) || str(p.alignment_release),
    geneInfo: sourceRecord(obj(prov?.gene_info), path, str(p.path_file)),
    aliases: prov && obj(prov.aliases) ? sourceRecord(obj(prov.aliases), str(p.aliases) || null) : null,
    counts: counts(prov?.status_counts),
    added: Array.isArray(p.added) ? p.added.map(String) : [],
    matched: num(p.matched),
    total: num(p.total),
    pathSha: str(p.path_sha256) || null,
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

/** A genome code for comparison: Ensembl's "Homo_sapiens.GRCh38" and the compact "HsapiensGRCh38" (runs
 *  of earlier versions) are one genome. */
const sameCode = (code: string) => {
  const m = /^([A-Za-z])[a-z]+_([a-z]+)\.(.+)$/.exec(code);
  return (m ? m[1] + m[2] + m[3] : code).replace(/[^A-Za-z0-9]/g, '').toLowerCase();
};

/** The latest run per genome (by provenance genome; a run on all genes, with neither `genes` nor `genome`, replaces
 *  every earlier one; runs without provenance (a plain table: no alias table, no genome) are left out; a genome run
 *  without aliases is kept, its counts null), in the order the genomes were first attached. */
export function latestByGenome(history: readonly HistoryEntry[] | null | undefined): GeneInfoRun[] {
  const at = new Map<string, GeneInfoRun>();
  for (const r of geneInfoRuns(history)) {
    if (!r.genome) continue;
    if (!r.genes && !r.only) at.clear(); // all genes: replaces what earlier runs wrote
    at.set(sameCode(r.genome), r);
  }
  return [...at.values()];
}

/** The release a run's genes show in tooltips ("gene info from PlasmoDB 72"): its gene info release, else the file name. */
export const runRelease = (r: GeneInfoRun): string => r.geneInfo.release || r.geneInfo.file;

// ---------------------------------------------------------------- History, Info, About (specs gene-aliases.md §7, §10)

const fmtN = (x: number) => x.toLocaleString('en-US');

/** The strings of the run's History line, the Info row and About (spec verbatim; `// invented` where it has none). */
export const GI_RECORD_TEXT = {
  allGenes: 'All genes',
  aligned: (release: string) => ` (aligned to ${release})`,
  columns: (k: number) => `${fmtN(k)} ${k === 1 ? 'column' : 'columns'}`,
  aliases: ' · aliases ',
  noAliases: ' · no aliases',
  allSame: (k: number) => ` · all ${fmtN(k)} IDs same`,
  renamed: (k: number) => `${fmtN(k)} renamed`,
  ambiguous: (k: number) => `${fmtN(k)} ambiguous`,
  unknown: (k: number) => `${fmtN(k)} unknown`,
  /** a genome run's genes ("Genes per genome": "5,720 tagged · 4 conflicts"; "1 conflict" invented) */
  tagged: (k: number) => `${fmtN(k)} tagged`,
  conflicts: (k: number) => `${fmtN(k)} ${k === 1 ? 'conflict' : 'conflicts'}`,
  /** History's group label of one job's runs: "Attach gene info · GRCh38, 3D7" */
  group: (label: string, genomes: string[]) => `${label} · ${genomes.join(', ')}`,
  // Info › Alignment
  row: 'Gene info',
  head: { genome: 'Genome', aligned: 'Aligned to', geneInfo: 'Gene info', aliases: 'Aliases', renamed: 'Renamed', ambiguous: 'Ambiguous', unknown: 'Unknown' },
  attached: (date: string) => `Attached ${date}`,
  notAttached: 'Not attached',
  attach: 'Attach gene info',
  none: '—',
  // About this dataset (the viewer)
  about: (releases: string[]) => `Gene info · ${releases.join(' · ')}`,
} as const;

/** The var columns the step writes beside the chosen ones (spec §1: "Also adds gene_id_current, gene_id_status"; sclab
 *  dev114 also gene_id_targets and, with a genome, gene_genome). */
const STATUS_COLUMN = /^(?:gene_id_(?:current|status|targets)|gene_genome)(?:_\d+)?$/;

/** The chosen columns a run wrote (`added` without the id status columns and gene_genome). */
export const chosenColumns = (r: GeneInfoRun): string[] => r.added.filter((c) => !STATUS_COLUMN.test(c));

/** The release the data was aligned to, as shown ("PlasmoDB 68"): a bare number takes the gene info's source; '' none. */
export function alignedLabel(r: GeneInfoRun): string {
  const a = r.aligned.trim();
  if (!a || !/^\d/.test(a)) return a;
  const src = stemParts(r.geneInfo.source)?.source ?? stemParts(r.aliases?.source)?.source ?? '';
  return src ? `${src} ${a}` : a;
}

/** A genome's label in History, Info and the group label: the short label ("GRCh38"), "All genes" for none. */
export function runGenome(r: GeneInfoRun, short: (code: string) => string): string {
  return (r.genome && r.genome !== 'default' ? short(r.genome) || r.genome : '') || GI_RECORD_TEXT.allGenes;
}

/** The status counts as text, zero parts left out ("201 renamed · 4 ambiguous · 41 unknown"); '' when all are Same. */
export function countsText(c: StatusCounts, keepZeros = false): string {
  return [
    [c.renamed, GI_RECORD_TEXT.renamed],
    [c.ambiguous, GI_RECORD_TEXT.ambiguous],
    [c.unknown, GI_RECORD_TEXT.unknown],
  ]
    .filter(([k]) => keepZeros || (k as number) > 0)
    .map(([k, f]) => (f as (k: number) => string)(k as number))
    .join(' · ');
}

/** A genome run's genes ("Genes per genome"): "5,720 tagged · 4 conflicts", the conflicts only when there are any; ''
 *  when not recorded (runs without a genome, before sclab dev114). */
export function taggedText(r: Pick<GeneInfoRun, 'tagged' | 'conflicts'>): string {
  if (r.tagged == null) return '';
  return r.conflicts ? `${GI_RECORD_TEXT.tagged(r.tagged)} · ${GI_RECORD_TEXT.conflicts(r.conflicts)}` : GI_RECORD_TEXT.tagged(r.tagged);
}

const sha8 = (sha: string): Segment => ({ text: sha.slice(0, 8), mono: true, muted: true, title: FILES_TEXT.historyShaTip(sha) });

/** History's line of a run with provenance (spec §7): "GRCh38 · Ensembl 116 3f2a9c1d (aligned to Ensembl 110) · 3 columns
 *  · 201 renamed · 4 ambiguous · 41 unknown". `genome`: the short label ('' for All genes: left out); `file`: the gene
 *  info file as History names it (its name and fingerprint); `hosted`: it is a hosted table (its release, then its
 *  fingerprint) rather than a file of the user's (its name and fingerprint, then " · PlasmoDB 72" when a release is
 *  recorded). Aliases show only when their release differs from the gene info's: " · aliases <file>"; none: " · no
 *  aliases". A genome run then " · 5,720 tagged · 4 conflicts" (taggedText). Zero counts are left out; all Same: " ·
 *  all 5,720 IDs same". */
export function geneInfoRunSegments(r: GeneInfoRun, o: { genome: string; file: HistoryFile | null; hosted: boolean }): Segment[] {
  const out: Segment[] = [];
  if (o.genome) out.push({ text: `${o.genome} · ` });
  const sha = o.file?.sha256 ?? r.pathSha ?? null;
  const release = r.geneInfo.release;
  if (o.hosted && release) {
    out.push({ text: release });
    if (sha) out.push({ text: ' ' }, sha8(sha));
  } else {
    if (o.file) out.push(...fileSegments(o.file));
    else {
      out.push({ text: r.geneInfo.file || r.geneInfo.source || '', mono: true });
      if (sha) out.push({ text: ' · ' }, sha8(sha));
    }
    if (release) out.push({ text: ` · ${release}` });
  }
  const aligned = alignedLabel(r);
  if (aligned) out.push({ text: GI_RECORD_TEXT.aligned(aligned) });
  out.push({ text: ` · ${GI_RECORD_TEXT.columns(chosenColumns(r).length)}` });
  if (!r.aliases) out.push({ text: GI_RECORD_TEXT.noAliases });
  else if (!(r.aliases.release && r.aliases.release === release)) {
    const name = r.aliases.file || r.aliases.source || '';
    if (name) out.push({ text: GI_RECORD_TEXT.aliases }, { text: name, mono: true });
  }
  const tagged = taggedText(r);
  if (tagged) out.push({ text: ` · ${tagged}` });
  if (r.counts) {
    const c = countsText(r.counts);
    out.push({ text: c ? ` · ${c}` : GI_RECORD_TEXT.allSame(r.counts.same) });
  }
  return out;
}

// ---------------------------------------------------------------- History: the runs of one job (spec §5, §7)

type Entry = Pick<HistoryEntry, 'step' | 'params' | 'status'> | null | undefined;
const isRun = (e: Entry) => !!e && isGeneInfo(String(e.step ?? '')) && (e.status ?? 'success') === 'success';

/** History entry `i` is a later run of a job of several genomes: it and the entry before are successful Attach gene info
 *  runs, and the app made `i` as a job's later run (`marked`: steps.pairs). */
export function isGeneInfoPair(h: readonly Entry[], i: number, marked: (i: number) => boolean): boolean {
  return i > 0 && marked(i) && isRun(h[i]) && isRun(h[i - 1]);
}

/** The runs of the job entry `i` belongs to, in order (the group label's genomes); [] when it is no part of a group. */
export function geneInfoGroup(h: readonly Entry[], i: number, marked: (i: number) => boolean): GeneInfoRun[] {
  if (!isRun(h[i])) return [];
  let first = i;
  while (isGeneInfoPair(h, first, marked)) first--;
  let last = first;
  while (isGeneInfoPair(h, last + 1, marked)) last++;
  if (last === first) return [];
  const out: GeneInfoRun[] = [];
  for (let j = first; j <= last; j++) out.push(runFromParams(h[j]?.params ?? {}, j));
  return out;
}

/** History's group label of entry `i`'s job: "Attach gene info · GRCh38, 3D7" (a run without provenance, no alias
 *  table: its release or file name); '' for an entry of no group. */
export function geneInfoGroupLabel(h: readonly Entry[], i: number, marked: (i: number) => boolean, label: string, short: (code: string) => string): string {
  const g = geneInfoGroup(h, i, marked);
  return g.length ? GI_RECORD_TEXT.group(label, g.map((r) => (r.genome ? runGenome(r, short) : runRelease(r) || r.genes || GI_RECORD_TEXT.allGenes))) : '';
}

// ---------------------------------------------------------------- Info › Alignment › Gene info (spec §7)

/** A cell of the Info table: a release, else the file name (mono; the name and fingerprint in the tooltip). */
export interface InfoCell {
  text: string;
  mono: boolean;
  title: string;
}

export interface GeneInfoInfoRow {
  genome: string;
  aligned: string;
  geneInfo: InfoCell;
  /** null: no aliases ("—") */
  aliases: InfoCell | null;
  counts: StatusCounts | null;
  /** the folded counts under 760 px: "201 renamed · 4 ambiguous · 41 unknown" */
  fold: string;
}

function infoCell(s: SourceRecord, sha: string | null): InfoCell {
  if (s.release) return { text: s.release, mono: false, title: s.file || s.release };
  const name = s.file || s.source || '';
  return { text: name, mono: true, title: sha ? `${name} · ${sha.slice(0, 8)}` : name };
}

/** The Info row's table: one row per genome (latestByGenome's runs, or a record's copy of them). */
export function geneInfoInfoRows(runs: readonly GeneInfoRun[], short: (code: string) => string): GeneInfoInfoRow[] {
  return runs.map((r) => ({
    genome: runGenome(r, short),
    aligned: alignedLabel(r),
    geneInfo: infoCell(r.geneInfo, r.pathSha ?? libRef(r.geneInfo.source)?.sha256 ?? null),
    aliases: r.aliases ? infoCell(r.aliases, libRef(r.aliases.source)?.sha256 ?? null) : null,
    counts: r.counts,
    fold: r.counts ? countsText(r.counts, true) : '',
  }));
}

/** "Dec 30" (the year too when it isn't this year: invented) */
export function attachedDate(iso: string | null | undefined, now = new Date()): string {
  const t = iso ? Date.parse(iso) : NaN;
  if (Number.isNaN(t)) return '';
  const d = new Date(t);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) });
}

/** "Attached Dec 30" (the latest of the runs); '' when no run has a time. */
export function attachedLine(runs: readonly GeneInfoRun[], now = new Date()): string {
  const t = runs.map((r) => r.time).filter((x): x is string => !!x && !Number.isNaN(Date.parse(x)));
  if (!t.length) return '';
  const last = t.reduce((a, b) => (Date.parse(b) > Date.parse(a) ? b : a));
  return GI_RECORD_TEXT.attached(attachedDate(last, now));
}

// ---------------------------------------------------------------- About this dataset (the viewer)

/** About's line: "Gene info · Ensembl 116 · PlasmoDB 72" (each genome's release once); '' when nothing is attached. */
export function aboutGeneInfo(runs: readonly GeneInfoRun[]): string {
  const rel = [...new Set(runs.map(runRelease).filter(Boolean))];
  return rel.length ? GI_RECORD_TEXT.about(rel) : '';
}

// ---------------------------------------------------------------- replay (spec §6)

/** The release of the file a run read with fingerprint `sha256` (its gene info or alias table) — "Ensembl 116" — for
 *  "Replay stopped at Attach gene info · Ensembl 116 isn't in Files"; '' when the file isn't one of the run's or has no
 *  release. */
export function missingRelease(p: Record<string, unknown> | null | undefined, sha256: string | null | undefined, name?: string | null): string {
  if (!p) return '';
  const r = runFromParams(p);
  const shaOf = (s: SourceRecord | null) => (s ? libRef(s.source)?.sha256 ?? null : null);
  const hit = (s: SourceRecord | null, extra: string | null = null) =>
    !!s && ((!!sha256 && (shaOf(s) === sha256 || extra === sha256)) || (!sha256 && !!name && s.file === name));
  if (hit(r.geneInfo, r.pathSha ?? null)) return r.geneInfo.release;
  const aliasPath = typeof p.aliases === 'string' ? p.aliases : null;
  if (r.aliases && hit(r.aliases, libRef(aliasPath)?.sha256 ?? null)) return r.aliases.release;
  return '';
}
