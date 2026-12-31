// Attach gene info's panel and History (docs/contracts/gene-info.md §1): its strings, the match line, the gene names it
// picks up after a run, the History row's params. Pure; the panel is ui/workspace/GeneInfoFields.svelte.
import { fileSegments, type HistoryFile, type Segment } from '../files';
import { DESC_COLS, NAME_COLS, type LabelChoice, type LabelCols } from './geneLabels';

export const GENE_INFO_STEP = 'attach_gene_info';
/** the description this app's earlier step recorded (dev.50 and before); sclab's is "Attach Gene Info" */
export const GENE_INFO_LEGACY = 'Attach gene info';

const n = (x: number) => x.toLocaleString('en-US');
const plural = (k: number, one: string) => `${n(k)} ${one}${k === 1 ? '' : 's'}`;

/** The panel's strings (spec verbatim; `// invented` where the spec has none). */
export const GI_TEXT = {
  fromGff: 'From GFF/GTF…',
  idColumn: 'ID column',
  matchOn: 'Match on',
  geneIds: 'Gene IDs',
  columns: 'Columns',
  exists: 'exists',
  ifExists: 'If a column exists',
  ifExistsOptions: [
    ['Replace', 'replace'],
    ['Keep both', 'keep_both'],
    ['Skip', 'skip'],
  ] as [string, string][],
  preview: 'Preview',
  /** the picker's sections: the Files group "Gene info" first, then other tables */
  groupGeneInfo: 'Gene info',
  matched: (matched: number, total: number) => `${n(matched)} of ${n(total)} genes matched`,
  checkId: ' · check the ID column',
  noMatch: 'No genes matched · check the ID column',
  noRows: 'No matched rows', // invented
  // ---- gene aliases (specs gene-aliases.md §10)
  genomes: 'Genomes',
  fromRef: (name: string) => `from ${name}`,
  guessed: 'guessed from gene IDs',
  alignedTo: 'Aligned to',
  notSet: 'Not set',
  setInInfo: 'Set in Info',
  allGenes: 'All genes',
  noGenome: (k: number) => `${n(k)} ${k === 1 ? 'gene' : 'genes'} in no genome · skipped`,
  /** a genome block's heading: its genes (by table membership), "· within <column>" with a `genes` mask */
  byTable: 'by gene table',
  within: (col: string) => `within ${col}`,
  /** a hosted release's tables being fetched to count (heading) */
  counting: 'Counting…',
  /** not counted before Run: the host can't be reached, or the tables are big */
  countedAtRun: 'Counted at Run',
  toDownload: (size: string) => `${size} to download`,
  cantReachHost: (host: string) => `can't reach ${host}`,
  /** genes two genomes' tables have: the first block keeps them, later ones count a conflict */
  multi: (k: number) => `${n(k)} ${k === 1 ? 'gene' : 'genes'} in 2 genomes · first match kept`,
  /** the IDs tooltip: at most 10, then "+ 6 more" */
  more: (k: number) => `+ ${n(k)} more`,
  noGenes: (short: string) => `No genes match ${short}`,
  checkFile: 'check the file',
  geneInfo: 'Gene info',
  hosted: 'Hosted',
  /** the Workflows editor's value text of a hosted table */
  hostedLatest: 'Hosted · latest',
  inFiles: 'In Files',
  latest: ' · latest',
  asAligned: ' · as aligned',
  inFilesTag: ' · in Files',
  file: 'File…',
  none: 'None',
  notHosted: (short: string) => `No hosted gene info for ${short}`,
  noAliases: 'No alias table · renamed IDs count as unknown',
  attached: (release: string) => `${release} attached · Run replaces it`,
  alsoAdds: 'Also adds gene_id_current, gene_id_status',
  moreOptions: 'More options',
  release: 'Release',
  downloadFrom: (site: string) => `Download from ${site} · needs a ${site} login`,
  siteDownloads: (site: string) => `${site} downloads ↗`,
  opens: (host: string) => `opens ${host}`,
  dropHere: 'Drop a file here',
  chooseFile: 'Choose file…',
  serverFiles: 'Server files…',
  hint: 'Files: _GeneAliases.txt, .gff, gene table',
  hintCustom: 'Files: genes table, aliases table', // the hosted two-table format, for custom genomes
  roleGene: (k: number) => `Gene info · ${n(k)} ${k === 1 ? 'gene' : 'genes'}`,
  roleAliases: (k: number) => `Aliases · ${n(k)} old ${k === 1 ? 'ID' : 'IDs'}`,
  remove: (name: string) => `Remove ${name}`,
  reading: (done: string) => `Reading ${done}`,
  checkGenome: ' · check the genome and release',
  cantRead: (file: string, detail: string) => `Can't read ${file} · ${detail}`,
  notGeneInfo: 'Not gene info · use a _GeneAliases.txt, a .gff or a gene table',
  wrongGenome: (file: string, short: string) => `Wrong genome · ${file} matches ${short}`,
  useFor: (short: string) => `Use for ${short}`,
  noMatchGenome: 'No genes matched · check the genome and release',
  offline: "Offline · hosted releases aren't listed",
  retry: 'Retry',
  downloads: (size: string) => `Downloads ${size}`,
  under5: 'Under 5 s',
  chooseSource: 'Choose gene info for a genome',
  addFile: (short: string) => `Add a file for ${short}`,
  needsGeneInfo: (short: string) => `Needs gene info for ${short} · add a .gff or a gene table`,
  chooseColumns: 'Choose columns to attach',
  attaching: (short: string) => `Attaching ${short}`,
  idsHeading: 'Gene IDs',
  statusHeads: ['Same', 'Renamed', 'Ambiguous', 'Unknown'] as const,
  lowMatch: (short: string, matched: number, total: number) => `${short} · ${n(matched)} of ${n(total)} genes matched · check the genome and release`,
  countLink: (k: number, status: string, short: string) => `Show ${n(k)} ${status} IDs${short ? ` of ${short}` : ''} in the Genes table`,
  attachedToast: (cols: number, genes: number) => `Attached ${plural(cols, 'column')} to ${plural(genes, 'gene')}`,
  showGenes: 'Show genes',
} as const;

/** The match line under the ID column: "18,204 of 20,113 genes matched", amber below half with "· check the ID column".
 *  None for no match (Run is blocked with "No genes matched · check the ID column") or before a table is read. */
export function matchLine(matched: number | null | undefined, total: number | null | undefined): { text: string; warn: boolean } | null {
  if (typeof matched !== 'number' || typeof total !== 'number' || !matched || !total) return null;
  const warn = matched / total < 0.5;
  return { text: GI_TEXT.matched(matched, total) + (warn ? GI_TEXT.checkId : ''), warn };
}

/** names columns the gene names setting picks up after a run: sclab's auto-detected ones and a table's usual names */
const NAME_SET = new Set([...NAME_COLS, 'name', 'gene'].map((c) => c.toLowerCase()));
const DESC_SET = new Set(DESC_COLS.map((c) => c.toLowerCase()));

/** After a run (its recorded `added`; the table columns they came from: the recorded `columns`, a Keep both "_2" name
 *  mapped back to its column; an earlier entry's `added_from`): the gene names setting to save when it was on "None (use
 *  IDs)" (`saved.names` null) or auto (`saved` null) and the run added a names or descriptions column; null when nothing
 *  changes (a column chosen by hand, nothing added, or auto already finds the added columns). */
export function namesPickup(p: Record<string, unknown> | null | undefined, saved: LabelChoice | null, cols: LabelCols): { names: string | null; descs: string | null } | null {
  if (saved && typeof saved.names === 'string') return null;
  const added = Array.isArray(p?.added) ? (p.added as unknown[]).map(String) : [];
  const table = Array.isArray(p?.columns) ? (p.columns as unknown[]).map(String) : [];
  const origin = (a: string) => table.find((c) => c === a) ?? table.find((c) => a.startsWith(`${c}_`) && /^\d+$/.test(a.slice(c.length + 1))) ?? a;
  const from = Array.isArray(p?.added_from) ? (p.added_from as unknown[]).map(String) : added.map(origin);
  const find = (set: Set<string>) => {
    const i = added.findIndex((_, j) => set.has((from[j] ?? added[j]).toLowerCase()));
    return i >= 0 ? added[i] : null;
  };
  const names = find(NAME_SET);
  const descs = find(DESC_SET);
  if (!names && !descs) return null;
  // auto: sclab's own names finds these as they are
  if (!saved && (!names || NAME_COLS.includes(names)) && (!descs || DESC_COLS.includes(descs))) return null;
  return { names: names ?? (saved?.names === null ? null : cols.names), descs: descs ?? cols.descs };
}

/** History's params: "TGME49_genes.tsv · 3f2a9c1d · 3 columns · 18,204 of 20,113 matched" (the table as its name and
 *  fingerprint; the columns it added; its match). */
export function geneInfoSegments(p: Record<string, unknown>, file: HistoryFile | null): Segment[] {
  const name = typeof p.path_file === 'string' ? p.path_file : String(p.path ?? '').split('/').pop() ?? '';
  const k = Array.isArray(p.added) ? p.added.length : Array.isArray(p.columns) ? p.columns.length : null;
  const rest = [k == null ? '' : plural(k, 'column'), typeof p.matched === 'number' && typeof p.total === 'number' ? `${n(p.matched)} of ${n(p.total)} matched` : ''].filter(Boolean);
  return [...(file ? fileSegments(file) : [{ text: name, mono: true }]), ...(rest.length ? [{ text: ` · ${rest.join(' · ')}` }] : [])];
}

/** A History entry's step is Attach gene info (sclab records the description, "Attach gene info") */
export const isGeneInfo = (step: string) => step.trim().toLowerCase().replace(/[\s-]+/g, '_') === GENE_INFO_STEP;

/** The History's gene info runs as a key ("<count>:<last index>"): changes with each run, though a re-run leaves the
 *  name, genes and var columns as they were (the gene labels and the panel's counts read again on it). */
export function geneInfoMark(history: readonly { step?: string | null; status?: string | null }[] | null | undefined): string {
  let n = 0;
  let last = -1;
  (history ?? []).forEach((e, i) => {
    if (isGeneInfo(String(e?.step ?? ''))) {
      n++;
      last = i;
    }
  });
  return `${n}:${last}`;
}
