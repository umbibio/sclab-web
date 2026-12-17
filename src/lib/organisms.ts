// Organism tags (designer's spec 2026-12-17, "Files in the left panel and organism tags"): the rules that guess a file's
// or a dataset's organisms, cheaply and locally (a file's first bytes, a dataset's first genes; nothing fetched), the
// tag text, the active-organisms filter and the mismatch line. Pure: no Svelte, no backend (scripts/test-organisms.mjs).
//
// Guessing, strongest first:
//   1. gene ID prefixes (ENSG human, ENSMUSG mouse, ENSRNOG rat, ENSDARG zebrafish, FBgn fly, WBGene worm, yeast
//      systematic names such as YAL001C, ...), also behind a genome prefix ("GRCh38_ENSG…", "mm10___Actb": the
//      genome names the organism on its own);
//   2. a GTF/GFF header (#!genome-build GRCh38.p14, ##species …?id=10090, ##sequence-region with an assembly name);
//   3. symbol case, a weak hint only: mostly ALL CAPS suggests human, mostly Capitalized suggests mouse.
// A guess is shown as a suggested tag (dashed) until the user confirms or edits it; `weak` marks rule 3.
//
// Two levels: the organism ("human", the tag today) and, where the evidence names one, the genome assembly or strain
// ("GRCh38", "ME49"): `genome` of a guess. Tags are plain strings; this module holds the presets, the guess rules and
// every string of the feature (button, menu, dialog, mismatch line), so tagging genomes instead of organisms is a change
// here (the user is weighing it: strains make organism tags coarse).

/** The presets of the Organisms… dialog and the active-organisms menu, in this order. */
export const ORG_PRESETS = ['human', 'mouse', 'rat', 'zebrafish', 'fly', 'worm', 'yeast'] as const;

export interface OrgGuess {
  /** most evidence first */
  organisms: string[];
  /** what it came from, for the tooltip "Suggested · from <from>": "ENSMUSG gene IDs", "the GTF header" */
  from: string;
  /** symbol case only */
  weak?: boolean;
  /** the genome assembly or strain when the evidence names one ("GRCh38", "GRCm39", "ME49") */
  genome?: string;
}

/** Gene ID prefixes: [pattern, organism, the prefix as the tooltip names it, the genome or strain if the prefix names
 *  one]. Versions (".12") are fine. */
const ID_RULES: [RegExp, string, string, string?][] = [
  [/^ENSG\d{6,}/, 'human', 'ENSG'],
  [/^ENSMUSG\d{6,}/, 'mouse', 'ENSMUSG'],
  [/^ENSRNOG\d{6,}/, 'rat', 'ENSRNOG'],
  [/^ENSDARG\d{6,}/, 'zebrafish', 'ENSDARG'],
  [/^ENSGALG\d{6,}/, 'chicken', 'ENSGALG'],
  [/^ENSSSCG\d{6,}/, 'pig', 'ENSSSCG'],
  [/^ENSBTAG\d{6,}/, 'cow', 'ENSBTAG'],
  [/^ENSMMUG\d{6,}/, 'macaque', 'ENSMMUG'],
  [/^ENSCAFG\d{6,}/, 'dog', 'ENSCAFG'],
  [/^ENSXETG\d{6,}/, 'frog', 'ENSXETG'],
  [/^FBgn\d{5,}/, 'fly', 'FBgn'],
  [/^WBGene\d{5,}/, 'worm', 'WBGene'],
  [/^Y[A-P][LR]\d{3}[WC](-[A-Z])?$/, 'yeast', 'yeast ORF'],
  [/^AT[1-5CM]G\d{5}/, 'arabidopsis', 'AGI'],
  // Toxoplasma gondii (VEuPathDB ToxoDB): the strain is in the prefix
  [/^TGME49_\d+/, 'toxoplasma', 'TGME49', 'ME49'],
  [/^TGGT1_\d+/, 'toxoplasma', 'TGGT1', 'GT1'],
  [/^TGVEG_\d+/, 'toxoplasma', 'TGVEG', 'VEG'],
  [/^PF3D7_\d+/, 'plasmodium', 'PF3D7', '3D7'],
];

/** Genome assembly names (a barnyard prefix "GRCh38_", "mm10___"; a GTF header's genome-build): [pattern, organism]. */
const GENOMES: [RegExp, string][] = [
  [/^(GRCh3[78]|hg1[89]|hg38|hs)$/i, 'human'],
  [/^(GRCm3[89]|mm(9|10|39))$/i, 'mouse'],
  [/^(mRatBN7|Rnor_?[56]|rn[4-7])$/i, 'rat'],
  [/^(GRCz1[01]|danRer1[01])$/i, 'zebrafish'],
  [/^(BDGP6|dm6)$/i, 'fly'],
  [/^(WBcel235|ce11)$/i, 'worm'],
  [/^(R64|sacCer3)$/i, 'yeast'],
];
const GENOME_PREFIX = /^(GRCh3[78]|hg19|hg38|GRCm3[89]|mm10|mm39|mRatBN7(?:\.2)?|GRCz11|BDGP6|WBcel235|R64)[_.-]+(.+)$/i;

/** NCBI taxonomy ids (a GFF ##species line). */
const TAXA: Record<string, string> = { '9606': 'human', '10090': 'mouse', '10116': 'rat', '7955': 'zebrafish', '7227': 'fly', '6239': 'worm', '4932': 'yeast', '559292': 'yeast' };

const genomeOrg = (build: string): string | null => {
  const b = build.split(/[.\s]/)[0];
  for (const [re, org] of GENOMES) if (re.test(b)) return org;
  return null;
};

/** Each organism's count over `values` (gene IDs or names; a genome prefix counts for its organism), and the prefixes
 *  seen per organism. */
function tally(values: readonly string[]): { n: Map<string, number>; via: Map<string, Set<string>>; genomes: Map<string, Map<string, number>>; total: number } {
  const n = new Map<string, number>();
  const via = new Map<string, Set<string>>();
  const genomes = new Map<string, Map<string, number>>();
  let total = 0;
  const hit = (org: string, how: string, genome?: string) => {
    n.set(org, (n.get(org) ?? 0) + 1);
    if (!via.has(org)) via.set(org, new Set());
    via.get(org)!.add(how);
    if (genome) {
      if (!genomes.has(org)) genomes.set(org, new Map());
      const g = genomes.get(org)!;
      g.set(genome, (g.get(genome) ?? 0) + 1);
    }
  };
  for (const raw of values) {
    const v = String(raw ?? '').trim().replace(/^"|"$/g, '');
    if (!v) continue;
    total++;
    const g = GENOME_PREFIX.exec(v);
    if (g) {
      const org = genomeOrg(g[1]);
      if (org) {
        hit(org, `${g[1]} genes`, g[1]);
        continue;
      }
    }
    for (const [re, org, label, genome] of ID_RULES)
      if (re.test(v)) {
        hit(org, `${label} gene IDs`, genome);
        break;
      }
  }
  return { n, via, genomes, total };
}

/** "ENSMUSG gene IDs"; two kinds: "ENSG and ENSMUSG gene IDs" (invented composition); genome prefixes as they are. */
function fromText(parts: string[]): string {
  const ids = parts.filter((p) => p.endsWith(' gene IDs')).map((p) => p.slice(0, -' gene IDs'.length));
  const rest = parts.filter((p) => !p.endsWith(' gene IDs'));
  const out = [...(ids.length ? [`${ids.join(' and ')} gene IDs`] : []), ...rest];
  return out.join(' and ');
}

/** The organisms gene IDs (or names with a genome prefix) say: each that has at least 10% of the matches and 3 values,
 *  when matches are at least 20% of the values (a table with a few IDs in a notes column says nothing). */
export function guessFromIds(values: readonly string[]): OrgGuess | null {
  const { n, via, genomes, total } = tally(values);
  const matched = [...n.values()].reduce((s, x) => s + x, 0);
  if (!total || matched < Math.min(3, total) || matched / total < 0.2) return null;
  const orgs = [...n.entries()].filter(([, c]) => c >= Math.min(3, matched) && c / matched >= 0.1).sort((a, b) => b[1] - a[1]);
  if (!orgs.length) return null;
  const out: OrgGuess = { organisms: orgs.map(([o]) => o), from: fromText(orgs.flatMap(([o]) => [...(via.get(o) ?? [])])) };
  // the genome of the leading organism, when its matches name one
  const gs = genomes.get(orgs[0][0]);
  if (gs?.size) out.genome = [...gs.entries()].sort((a, b) => b[1] - a[1])[0][0];
  return out;
}

/** The weak hint from symbol case: of the alphabetic symbols, 80% ALL CAPS ("CD3E", "MT-CO1") suggests human; 80%
 *  Capitalized ("Cd3e", "mt-Co1" counts too) suggests mouse. Needs 20 symbols. */
export function guessFromSymbols(values: readonly string[]): OrgGuess | null {
  let caps = 0;
  let cap1 = 0;
  let n = 0;
  for (const raw of values) {
    const v = String(raw ?? '').trim().replace(/^"|"$/g, '');
    if (!/^[A-Za-z][A-Za-z0-9.-]{1,}$/.test(v) || !/[A-Za-z].*[A-Za-z]/.test(v)) continue;
    n++;
    const s = v.replace(/^mt-/i, '');
    const letters = s.replace(/[^A-Za-z]/g, '');
    const rest = s.slice(1).replace(/[^A-Za-z]/g, '');
    if (letters === letters.toUpperCase()) caps++;
    else if (/^[A-Z]/.test(s) && rest === rest.toLowerCase()) cap1++;
  }
  if (n < 20) return null;
  if (caps / n >= 0.8) return { organisms: ['human'], from: 'gene symbol case', weak: true };
  if (cap1 / n >= 0.8) return { organisms: ['mouse'], from: 'gene symbol case', weak: true };
  return null;
}

/** A gene list (a dataset's first genes; a table's gene column): IDs first, then symbol case. */
export function guessGenes(values: readonly string[]): OrgGuess | null {
  return guessFromIds(values) ?? guessFromSymbols(values);
}

/** A GTF/GFF file's header lines (`#!genome-build`, `#!genome-version`, `##species`, `##genome-build`): its
 *  organism, "from the GTF header" (or GFF); else the gene_id / ID values of its first records. */
export function guessAnnotation(name: string, head: string): OrgGuess | null {
  const kind = /\.gtf(\.gz)?$/i.test(name) ? 'GTF' : 'GFF';
  const from = `the ${kind} header`;
  const lines = head.split(/\r?\n/);
  for (const l of lines) {
    if (!l.startsWith('#')) break;
    const build = /^#[#!]\s*genome-(?:build|version)\s+(\S+)/i.exec(l);
    if (build) {
      const org = genomeOrg(build[1]);
      if (org) return { organisms: [org], from, genome: build[1].split(/\.p\d+$/)[0] };
    }
    const sp = /^##species\s+\S*?[?&]id=(\d+)/i.exec(l) ?? /^##species\s+.*?\b(\d{4,7})\b/.exec(l);
    if (sp && TAXA[sp[1]]) return { organisms: [TAXA[sp[1]]], from };
    const org = /^#[#!]\s*organism\s+(.+)$/i.exec(l)?.[1]?.toLowerCase() ?? '';
    if (/homo sapiens/.test(org)) return { organisms: ['human'], from };
    if (/mus musculus/.test(org)) return { organisms: ['mouse'], from };
  }
  const ids = [...head.matchAll(/(?:gene_id\s+"|\bID=(?:gene:)?|gene_id=)([A-Za-z0-9_.:-]+)/g)].map((m) => m[1]);
  return guessFromIds(ids);
}

/** The cells of a delimited text's first lines (the header dropped), by column. */
function columnsOf(text: string, sep: string): { header: string[]; cols: string[][] } {
  const rows = text.split(/\r?\n/).filter((l) => l.trim());
  const cells = (l: string) => l.split(sep).map((c) => c.trim().replace(/^"|"$/g, ''));
  const header = rows.length ? cells(rows[0]) : [];
  const cols: string[][] = header.map(() => []);
  for (const r of rows.slice(1, 1001)) {
    const c = cells(r);
    for (let i = 0; i < c.length; i++) (cols[i] ??= []).push(c[i]);
  }
  return { header, cols };
}

const GENE_COL = /^(gene|genes|gene_?ids?|gene_?names?|gene_?symbols?|symbols?|features?|feature_?ids?|ensembl(_?ids?)?|ensembl_gene_id|markers?|var_names|index|names?)$/i;

/** A file's organisms from its name and first bytes (`head`, text; a compressed file: nothing to read, null):
 *  - GTF/GFF: the header, else its gene ids;
 *  - a table (.csv, .tsv, .txt): gene ids in any column (all cells), else symbol case in a gene-named column;
 *  - a .gmt: the genes of its sets.
 *  Anything else: null. */
export function guessFile(name: string, head: string): OrgGuess | null {
  const n = name.toLowerCase();
  if (!head || /\.(gz|bz2|zip|xz|zst)$/.test(n)) return null;
  if (/\.(gtf|gff3?)$/.test(n)) return guessAnnotation(name, head);
  if (/\.(gmt|gmx)$/.test(n)) {
    const genes = head
      .split(/\r?\n/)
      .slice(0, 200)
      .flatMap((l) => l.split('\t').slice(2));
    return guessGenes(genes);
  }
  if (/\.(csv|tsv|txt)$/.test(n)) {
    const sep = n.endsWith('.csv') ? ',' : '\t';
    const lines = head.split(/\r?\n/);
    if (head.length >= 4096) lines.pop(); // the last line may be cut
    const { header, cols } = columnsOf(lines.join('\n'), sep);
    const all = cols.flat();
    const ids = guessFromIds(all.length ? all : header);
    if (ids) return ids;
    // the first column of a table with gene names as its index ("", "gene")
    const gi = header.findIndex((h) => GENE_COL.test(h));
    const genes = gi >= 0 ? cols[gi] : header[0] === '' ? cols[0] : null;
    return genes ? guessFromSymbols(genes) : null;
  }
  return null;
}

/** A 10x dataset's var `genome` column (barnyard references: "GRCh38", "mm10"): its genomes, with their organisms. */
export function guessGenomeColumn(values: readonly string[]): OrgGuess | null {
  const counts = new Map<string, number>();
  for (const v of values) if (v) counts.set(v, (counts.get(v) ?? 0) + 1);
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([g]) => g);
  const orgs = [...new Set(ranked.map((g) => genomeOrg(g)).filter((o): o is string => !!o))];
  if (!orgs.length) return null;
  return { organisms: orgs, from: 'the genome column', genome: ranked[0] };
}

// ---------------------------------------------------------------- tags, filter, mismatch

/** A row's tag text: "human", "human + mouse", with more than 2 "human +2" (the full list in the tooltip, tagTip). */
export function tagText(orgs: readonly string[]): string {
  if (!orgs.length) return '';
  if (orgs.length <= 2) return orgs.join(' + ');
  return `${orgs[0]} +${orgs.length - 1}`;
}

/** The tag's tooltip: the full list when it is shortened; a suggested tag "Suggested · from ENSMUSG gene IDs". */
export function tagTip(orgs: readonly string[], guess: OrgGuess | null = null): string {
  if (guess) return `${ORG_TEXT.suggested} · from ${guess.from}${orgs.length > 2 ? ` · ${orgs.join(', ')}` : ''}`;
  return orgs.length > 2 ? orgs.join(', ') : '';
}

/** The tags a file has for the filter and the mismatch line: the confirmed ones (an empty list the user saved means
 *  none, no guess), else the guess. */
export function effectiveTags(confirmed: readonly string[] | null | undefined, guess: OrgGuess | null | undefined): string[] {
  if (confirmed) return [...confirmed];
  return guess ? [...guess.organisms] : [];
}

/** The active-organisms filter: a file shows when nothing is active, it is untagged, or it has any active organism. */
export function orgVisible(tags: readonly string[], active: readonly string[]): boolean {
  return !active.length || !tags.length || tags.some((t) => active.includes(t));
}

/** The header button: "All organisms", "human", "human, mouse". */
export function activeLabel(active: readonly string[]): string {
  return active.length ? active.join(', ') : ORG_TEXT.all;
}

/** The menu's checkboxes: the presets, then any other tag in use (sorted). */
export function menuOrganisms(inUse: Iterable<string>): string[] {
  const extra = [...new Set(inUse)].filter((t) => t && !(ORG_PRESETS as readonly string[]).includes(t)).sort();
  return [...ORG_PRESETS, ...extra];
}

/** A tag typed in the dialog: trimmed, lower case, inner spaces single. Empty: null. */
export function cleanTag(text: string): string | null {
  const t = text.trim().replace(/\s+/g, ' ').toLowerCase();
  return t ? t.slice(0, 40) : null;
}

/** The step panel's amber line when a table's tags share no organism with the dataset's guess: "Table is tagged mouse
 *  · this dataset looks human"; '' when either side is unknown or they share one. */
export function mismatchLine(fileTags: readonly string[], datasetOrgs: readonly string[]): string {
  if (!fileTags.length || !datasetOrgs.length) return '';
  if (fileTags.some((t) => datasetOrgs.includes(t))) return '';
  return ORG_TEXT.mismatch(tagText(fileTags), datasetOrgs.join(' + '));
}

/** The strings (spec 2026-12-17; "invented" where it gave none). */
export const ORG_TEXT = {
  all: 'All organisms',
  showAll: 'Show all',
  suggested: 'Suggested',
  /** the tag's click: confirm (invented: the aria-label of a suggested tag) */
  confirm: (t: string) => `Confirm ${t}`,
  dialogTitle: 'Organisms',
  menuItem: 'Organisms…',
  addPlaceholder: 'Add organism', // invented
  remove: (t: string) => `Remove ${t}`, // invented (a chip's ×)
  save: 'Save', // invented
  cancel: 'Cancel',
  filterLabel: 'Active organisms', // invented (the header button's accessible name)
  /** the Organism grouping: its "Group by" item, the group of untagged files (invented) */
  groupBy: 'Organism',
  untagged: 'No organism',
  mismatch: (file: string, ds: string) => `Table is tagged ${file} · this dataset looks ${ds}`,
  datasetLine: (orgs: readonly string[]) => `Organism: ${orgs.join(' + ')} (guessed)`,
};
