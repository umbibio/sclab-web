// Genome tags (designer's spec 2026-12-17, "Files in the left panel", with the user's decision of the same day: the tag is
// the GENOME; the organism is only a label to group by). This module holds all of it, pure (no Svelte, no backend;
// scripts/test-organisms.mjs): the presets and their organisms, the guess rules (a file's first bytes, a dataset's first
// genes; nothing fetched), the tag text, the active-genomes filter, the gene-overlap check of a step's file, and every
// string of the feature (button, menu, dialog, dataset line, overlap line).
//
// Guessing, strongest first; each guess is {organism, genome, evidence, confidence} (sclab's upcoming guess_genomes):
//   1. a genome named outright: a barnyard prefix ("GRCh38_CD3E", "mm10___Actb"), a GTF/GFF `#!genome-build`, a 10x var
//      'genome' value (taken as it is), a strain-specific gene ID prefix (TGME49_ → ME49, TGGT1_ → GT1, PF3D7_ → 3D7);
//   2. the organism only (ENSG → human, ENSMUSG → mouse, a GFF ##species taxon): the organism's most recent preset genome
//      is suggested, `assumed` ("Suggested · from ENSG gene IDs · check the assembly");
//   3. symbol case, a weak hint: mostly ALL CAPS human, mostly Capitalized mouse (confidence low, assumed genome).
// A guess shows as a suggested tag (dashed) until the user confirms or edits it.
//
// Where Python runs, sclab's guess_genomes does the guessing with the user's registry (genomes.guess; its records read
// here by fromSclab); these rules are the fallback (the mock backend, an older server) and add what sclab doesn't guess
// (symbol case, genome-prefixed symbols). With a registry (`reg`), the user's genomes' gene ID patterns come first (a
// user copy with a built-in's prefix wins, the built-in isn't reported as well), build names match genomes through their
// build_regex only (sclab's rule), and every guess carries its genome's id (`genome_id`). Without one, the guesses are
// the built-in rules' alone, unchanged.
import { buildMatches, ORIGIN, userRules, type Registry } from './genomes.ts';

/** The presets of the Genomes… dialog and the filter menu, in this order, each with its organism. Per organism, the first
 *  is the most recent (the one an organism-only guess suggests). */
export const GENOME_PRESETS: readonly { genome: string; organism: string }[] = [
  { genome: 'GRCh38', organism: 'human' },
  { genome: 'GRCh37', organism: 'human' },
  { genome: 'GRCm39', organism: 'mouse' },
  { genome: 'GRCm38', organism: 'mouse' },
  { genome: 'mRatBN7.2', organism: 'rat' },
  { genome: 'GRCz11', organism: 'zebrafish' },
  { genome: 'BDGP6', organism: 'fly' },
  { genome: 'WBcel235', organism: 'worm' },
  { genome: 'R64', organism: 'yeast' },
];
export const PRESET_GENOMES: readonly string[] = GENOME_PRESETS.map((p) => p.genome);
/** The organisms of the presets, in order (the menu's sub-headers; the dialog's organism choices). */
export const ORGANISMS: readonly string[] = [...new Set(GENOME_PRESETS.map((p) => p.organism))];

/** An organism's most recent preset genome (an organism-only guess suggests it); null without a preset. */
export const latestGenome = (organism: string): string | null => GENOME_PRESETS.find((p) => p.organism === organism)?.genome ?? null;

/** Other names of genomes the rules know (aliases, strains): [pattern, organism]. */
const KNOWN: [RegExp, string][] = [
  [/^(GRCh3[78]|hg1[89]|hg38|hs)$/i, 'human'],
  [/^(GRCm3[89]|mm(9|10|39))$/i, 'mouse'],
  [/^(mRatBN7(\.2)?|Rnor_?[56](\.0)?|rn[4-7])$/i, 'rat'],
  [/^(GRCz1[01]|danRer1[01])$/i, 'zebrafish'],
  [/^(BDGP6(\.\d+)?|dm6)$/i, 'fly'],
  [/^(WBcel235|ce11)$/i, 'worm'],
  [/^(R64(-\d+-\d+)?|sacCer3)$/i, 'yeast'],
  [/^(ME49|GT1|VEG)$/, 'toxoplasma'],
  [/^3D7$/, 'plasmodium'],
];

/** The registry ids of the organisms these rules name (sclab's presets). */
export const ORGANISM_IDS: Readonly<Record<string, string>> = {
  human: 'builtin:homo-sapiens',
  mouse: 'builtin:mus-musculus',
  rat: 'builtin:rattus-norvegicus',
  zebrafish: 'builtin:danio-rerio',
  chicken: 'builtin:gallus-gallus',
  pig: 'builtin:sus-scrofa',
  cow: 'builtin:bos-taurus',
  macaque: 'builtin:macaca-mulatta',
  dog: 'builtin:canis-lupus-familiaris',
  frog: 'builtin:xenopus-tropicalis',
  fly: 'builtin:drosophila-melanogaster',
  worm: 'builtin:caenorhabditis-elegans',
  yeast: 'builtin:saccharomyces-cerevisiae-s288c',
  arabidopsis: 'builtin:arabidopsis-thaliana',
  toxoplasma: 'builtin:toxoplasma-gondii',
  plasmodium: 'builtin:plasmodium-falciparum',
};

/** A genome's organism: the user's choice for a free-text genome (`custom`), a preset's, a known alias's; else null. */
export function organismOf(genome: string, custom: Readonly<Record<string, string>> = {}): string | null {
  if (custom[genome]) return custom[genome];
  const p = GENOME_PRESETS.find((x) => x.genome === genome);
  if (p) return p.organism;
  const b = genome.split(/[\s]/)[0].replace(/\.p\d+$/, '');
  for (const [re, org] of KNOWN) if (re.test(b)) return org;
  return null;
}

export interface GenomeGuess {
  organism: string | null;
  /** the genome assembly or strain; an organism-only guess: its most recent preset (`assumed`), or null without one */
  genome: string | null;
  /** what it came from, for the tooltip "Suggested · from <evidence>": "ENSG gene IDs", "the GTF header" */
  evidence: string;
  confidence: 'high' | 'medium' | 'low';
  /** the genome is the organism's most recent preset, not named by the evidence ("· check the assembly") */
  assumed?: boolean;
  /** with a registry: the genome's entry id (sclab's guess records may gain it too) */
  genome_id?: string;
}

/** A guess: one entry per genome (a barnyard: two), most evidence first; null: nothing found. */
export type Guess = GenomeGuess[] | null;

/** Gene ID prefixes: [pattern, organism, the prefix as the tooltip names it, the strain if the prefix names one]. */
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
  // Toxoplasma gondii (VEuPathDB ToxoDB) and Plasmodium falciparum (PlasmoDB): the strain is in the prefix
  [/^TGME49_\d+/, 'toxoplasma', 'TGME49', 'ME49'],
  [/^TGGT1_\d+/, 'toxoplasma', 'TGGT1', 'GT1'],
  [/^TGVEG_\d+/, 'toxoplasma', 'TGVEG', 'VEG'],
  [/^PF3D7_\d+/, 'plasmodium', 'PF3D7', '3D7'],
];
const GENOME_PREFIX = /^(GRCh3[78]|hg19|hg38|GRCm3[89]|mm10|mm39|mRatBN7(?:\.2)?|GRCz11|BDGP6|WBcel235|R64)[_.-]+(.+)$/i;

/** NCBI taxonomy ids (a GFF ##species line). */
const TAXA: Record<string, string> = { '9606': 'human', '10090': 'mouse', '10116': 'rat', '7955': 'zebrafish', '7227': 'fly', '6239': 'worm', '4932': 'yeast', '559292': 'yeast' };

/** An organism-only guess: its most recent preset genome, assumed. */
const byOrganism = (organism: string, evidence: string, confidence: GenomeGuess['confidence']): GenomeGuess => {
  const g = latestGenome(organism);
  return { organism, genome: g, evidence, confidence, ...(g ? { assumed: true } : {}) };
};

const clean = (raw: unknown) =>
  String(raw ?? '')
    .trim()
    .replace(/^"|"$/g, '');

/** The genomes gene IDs (or names with a genome prefix) say: each with at least 10% of the matches and 3 values, when
 *  matches are at least 20% of the values (a table with a few IDs in a notes column says nothing). */
export function guessFromIds(values: readonly string[], reg?: Registry): Guess {
  // by genome key: a named genome ("GRCh38", "ME49"), else "org:<organism>"; a user genome: "id:<its id>"
  const hits = new Map<string, { n: number; organism: string; genome: string | null; via: Set<string>; id?: string }>();
  let total = 0;
  const hit = (key: string, organism: string, genome: string | null, how: string, id?: string) => {
    const h = hits.get(key) ?? { n: 0, organism, genome, via: new Set<string>(), ...(id ? { id } : {}) };
    h.n++;
    h.via.add(how);
    hits.set(key, h);
  };
  const mine = reg ? userRules(reg) : [];
  for (const raw of values) {
    const v = clean(raw);
    if (!v) continue;
    total++;
    const u = mine.find((r) => r.re.test(v));
    if (u) {
      hit(`id:${u.genome.id}`, u.genome.organism_name, u.genome.name, `${u.label} gene IDs`, u.genome.id);
      continue;
    }
    const g = GENOME_PREFIX.exec(v);
    const gOrg = g && organismOf(g[1]);
    if (g && gOrg) {
      hit(g[1], gOrg, g[1], `${g[1]} genes`);
      continue;
    }
    for (const [re, org, label, strain] of ID_RULES)
      if (re.test(v)) {
        hit(strain ?? `org:${org}`, org, strain ?? null, `${label} gene IDs`);
        break;
      }
  }
  const matched = [...hits.values()].reduce((s, x) => s + x.n, 0);
  if (!total || matched < Math.min(3, total) || matched / total < 0.2) return null;
  const kept = [...hits.values()].filter((h) => h.n >= Math.min(3, matched) && h.n / matched >= 0.1).sort((a, b) => b.n - a.n);
  if (!kept.length) return null;
  return withIds(
    kept.map((h) => {
      const evidence = [...h.via].join(' and ');
      if (h.id) return { organism: h.organism, genome: h.genome, evidence, confidence: 'high' as const, genome_id: h.id };
      return h.genome ? { organism: h.organism, genome: h.genome, evidence, confidence: 'high' as const } : byOrganism(h.organism, evidence, 'medium');
    }),
    reg,
  );
}

/** With a registry: each guess's genome id (a genome of that name, else the first whose build_regex matches, sclab's
 *  rule). */
function withIds(g: GenomeGuess[], reg?: Registry): GenomeGuess[] {
  if (!reg) return g;
  return g.map((x) => {
    if (x.genome_id || !x.genome) return x;
    // a built-in strain the ID rules name ("ME49"): that genome; a build name: build_regex
    const e = reg.genomes.find((r) => r[ORIGIN] === 'preset' && !r.organism_level && r.name === x.genome) ?? reg.genomes.find((r) => buildMatches(r, x.genome!));
    return e ? { ...x, genome_id: e.id } : x;
  });
}

/** guess_genomes' records (genomes.guess) as the app's guesses: an organism-level match (genome null) suggests the
 *  organism's first named genome in the registry (`assumed`); the evidence said as the app says it ("ENSG prefix" →
 *  "ENSG gene IDs", "var['genome']" → "the genome column", a header item → "the GTF header"). `low` records (under 5%
 *  of the ids) left out when `dropLow`. null: none. */
export function fromSclab(records: readonly { organism: string | null; genome: string | null; evidence: string; confidence: GenomeGuess['confidence']; genome_id?: string | null }[], reg: Registry, opts: { dropLow?: boolean; kind?: string } = {}): Guess {
  const out: GenomeGuess[] = [];
  for (const r of records) {
    if (opts.dropLow && r.confidence === 'low') continue;
    const ev = r.evidence;
    const evidence = / prefix$/.test(ev) ? ev.replace(/ prefix$/, ' gene IDs') : ev === "var['genome']" ? 'the genome column' : ev.startsWith('#') ? `the ${opts.kind ?? 'GFF'} header` : ev;
    const entry = r.genome_id ? reg.genomes.find((g) => g.id === r.genome_id) : null;
    if (r.genome) {
      out.push({ organism: r.organism, genome: entry && !entry.organism_level ? entry.name : r.genome, evidence, confidence: r.confidence, ...(entry && !entry.organism_level ? { genome_id: entry.id } : {}) });
      continue;
    }
    const orgId = entry?.organism ?? reg.organisms.find((o) => o.name === r.organism)?.id;
    const latest = orgId ? reg.genomes.find((g) => g.organism === orgId && !g.organism_level) : null;
    out.push(latest ? { organism: r.organism, genome: latest.name, evidence, confidence: r.confidence, assumed: true, genome_id: latest.id } : { organism: r.organism, genome: null, evidence, confidence: r.confidence });
  }
  return out.length ? out : null;
}

/** What sclab's guess_genomes reads of a file (genomes.guess): its gene ids (a GTF/GFF's first records' gene_id / ID, a
 *  .gmt's genes, a table's cells) and a GTF/GFF's header items. null: nothing to read (another format, compressed). */
export function guessInput(name: string, head: string): { ids: string[]; header: Record<string, string>; kind: string } | null {
  const n = name.toLowerCase();
  if (!head || /\.(gz|bz2|zip|xz|zst)$/.test(n)) return null;
  if (/\.(gtf|gff3?)$/.test(n)) {
    const header: Record<string, string> = {};
    for (const l of head.split(/\r?\n/)) {
      if (!l.startsWith('#')) continue;
      const m = /^#[#!]\s*(genome-build|genome-version|species)\s+(.+)$/i.exec(l);
      if (m && !(m[1].toLowerCase() in header)) header[m[1].toLowerCase()] = m[2].trim();
    }
    const ids = [...head.matchAll(/(?:gene_id\s+"|\bID=(?:gene:)?|gene_id=)([A-Za-z0-9_.:-]+)/g)].map((m) => m[1]);
    return { ids, header, kind: /\.gtf$/.test(n) ? 'GTF' : 'GFF' };
  }
  if (isGmt(n)) return { ids: gmtGenes(head), header: {}, kind: '' };
  if (isTable(n)) {
    const lines = head.split(/\r?\n/);
    if (head.length >= 4096) lines.pop(); // the last line may be cut
    const { header, cols } = columnsOf(lines.join('\n'), n.endsWith('.csv') ? ',' : '\t');
    const all = cols.flat().filter(Boolean);
    return { ids: all.length ? all : header, header: {}, kind: '' };
  }
  return null;
}

/** The weak hint from symbol case: of the alphabetic symbols, 80% ALL CAPS ("CD3E", "MT-CO1") suggests human; 80%
 *  Capitalized ("Cd3e", "mt-Co1" counts too) suggests mouse. Needs 20 symbols. */
export function guessFromSymbols(values: readonly string[]): Guess {
  let caps = 0;
  let cap1 = 0;
  let n = 0;
  for (const raw of values) {
    const v = clean(raw);
    if (!/^[A-Za-z][A-Za-z0-9.-]{1,}$/.test(v) || !/[A-Za-z].*[A-Za-z]/.test(v)) continue;
    n++;
    const s = v.replace(/^mt-/i, '');
    const letters = s.replace(/[^A-Za-z]/g, '');
    const rest = s.slice(1).replace(/[^A-Za-z]/g, '');
    if (letters === letters.toUpperCase()) caps++;
    else if (/^[A-Z]/.test(s) && rest === rest.toLowerCase()) cap1++;
  }
  if (n < 20) return null;
  if (caps / n >= 0.8) return [byOrganism('human', 'gene symbol case', 'low')];
  if (cap1 / n >= 0.8) return [byOrganism('mouse', 'gene symbol case', 'low')];
  return null;
}

/** A gene list (a dataset's first genes; a table's gene column): IDs first, then symbol case. */
export function guessGenes(values: readonly string[], reg?: Registry): Guess {
  const g = guessFromIds(values, reg) ?? guessFromSymbols(values);
  return g && reg ? withIds(g, reg) : g;
}

/** A GTF/GFF file's header lines (`#!genome-build`, `#!genome-version`, `##species`, `#!organism`): its genome, "from the
 *  GTF header" (or GFF); else the gene_id / ID values of its first records. */
export function guessAnnotation(name: string, head: string, reg?: Registry): Guess {
  const kind = /\.gtf(\.gz)?$/i.test(name) ? 'GTF' : 'GFF';
  const evidence = `the ${kind} header`;
  for (const l of head.split(/\r?\n/)) {
    if (!l.startsWith('#')) break;
    const build = /^#[#!]\s*genome-(?:build|version)\s+(\S+)/i.exec(l);
    if (build) {
      const genome = build[1].replace(/\.p\d+$/, '');
      const mine = reg ? reg.genomes.find((g) => g[ORIGIN] === 'user' && buildMatches(g, build[1])) : null;
      if (mine) return [{ organism: mine.organism_name, genome: mine.name, evidence, confidence: 'high', genome_id: mine.id }];
      return withIds([{ organism: organismOf(genome), genome, evidence, confidence: 'high' }], reg);
    }
    const sp = /^##species\s+\S*?[?&]id=(\d+)/i.exec(l) ?? /^##species\s+.*?\b(\d{4,7})\b/.exec(l);
    if (sp && TAXA[sp[1]]) return withIds([byOrganism(TAXA[sp[1]], evidence, 'medium')], reg);
    const org = /^#[#!]\s*organism\s+(.+)$/i.exec(l)?.[1]?.toLowerCase() ?? '';
    if (/homo sapiens/.test(org)) return withIds([byOrganism('human', evidence, 'medium')], reg);
    if (/mus musculus/.test(org)) return withIds([byOrganism('mouse', evidence, 'medium')], reg);
  }
  const ids = [...head.matchAll(/(?:gene_id\s+"|\bID=(?:gene:)?|gene_id=)([A-Za-z0-9_.:-]+)/g)].map((m) => m[1]);
  return guessFromIds(ids, reg);
}

/** The cells of a delimited text's lines (the header first), by column. */
function columnsOf(text: string, sep: string, limit = 1000): { header: string[]; cols: string[][] } {
  const rows = text.split(/\r?\n/).filter((l) => l.trim());
  const cells = (l: string) => l.split(sep).map((c) => c.trim().replace(/^"|"$/g, ''));
  const header = rows.length ? cells(rows[0]) : [];
  const cols: string[][] = header.map(() => []);
  for (const r of rows.slice(1, limit + 1)) {
    const c = cells(r);
    for (let i = 0; i < c.length; i++) (cols[i] ??= []).push(c[i]);
  }
  return { header, cols };
}

const GENE_COL = /^(gene|genes|gene_?ids?|gene_?names?|gene_?symbols?|symbols?|features?|feature_?ids?|ensembl(_?ids?)?|ensembl_gene_id|markers?|var_names|names?)$/i;
const isTable = (n: string) => /\.(csv|tsv|txt)$/i.test(n);
const isGmt = (n: string) => /\.(gmt|gmx)$/i.test(n);

/** A file's genomes from its name and first bytes (`head`, text; a compressed file: nothing to read, null):
 *  - GTF/GFF: the header, else its gene ids;
 *  - a table (.csv, .tsv, .txt): gene ids in any column (all cells), else symbol case in a gene-named column;
 *  - a .gmt: the genes of its sets.
 *  Anything else: null. */
export function guessFile(name: string, head: string, reg?: Registry): Guess {
  const n = name.toLowerCase();
  if (!head || /\.(gz|bz2|zip|xz|zst)$/.test(n)) return null;
  if (/\.(gtf|gff3?)$/.test(n)) return guessAnnotation(name, head, reg);
  if (isGmt(n)) return guessGenes(gmtGenes(head), reg);
  if (isTable(n)) {
    const lines = head.split(/\r?\n/);
    if (head.length >= 4096) lines.pop(); // the last line may be cut
    const { header, cols } = columnsOf(lines.join('\n'), n.endsWith('.csv') ? ',' : '\t');
    const all = cols.flat();
    const ids = guessFromIds(all.length ? all : header, reg);
    if (ids) return ids;
    // a gene-named column, or the unnamed first column of a table with gene names as its index
    const gi = header.findIndex((h) => GENE_COL.test(h));
    const genes = gi >= 0 ? cols[gi] : header[0] === '' ? cols[0] : null;
    const sym = genes ? guessFromSymbols(genes) : null;
    return sym && reg ? withIds(sym, reg) : sym;
  }
  return null;
}

/** A 10x dataset's var 'genome' column (barnyard references: "GRCh38", "mm10"): its genomes as they are, the most
 *  genes first, with their organisms when known. */
export function guessGenomeColumn(values: readonly string[], reg?: Registry): Guess {
  const counts = new Map<string, number>();
  for (const v of values) if (v) counts.set(v, (counts.get(v) ?? 0) + 1);
  if (!counts.size) return null;
  return withIds(
    [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([g]) => ({ organism: organismOf(g), genome: g, evidence: 'the genome column', confidence: 'high' as const })),
    reg,
  );
}

/** A guess's tags: its genomes (with a registry, their ids). */
export const guessTags = (g: Guess | undefined): string[] => [...new Set((g ?? []).map((x) => x.genome_id ?? x.genome).filter((x): x is string => !!x))];

// ---------------------------------------------------------------- tags, filter

/** A tag on a row: at most about 10 characters ("Toxoplasma…"), the full name in the tooltip. */
export const shortTag = (t: string) => (t.length > 10 ? `${t.slice(0, 9)}…` : t);

/** A row's tag text: "GRCh38", "GRCh38 + GRCm39", with more than 2 "GRCh38 + GRCm39 +1" (names shortened; the full list
 *  in the tooltip, tagTip). */
export function tagText(tags: readonly string[]): string {
  if (!tags.length) return '';
  const two = tags.slice(0, 2).map(shortTag).join(' + ');
  return tags.length > 2 ? `${two} +${tags.length - 2}` : two;
}

/** The tag's tooltip: the full list when the text shortens it; a suggested tag "Suggested · from ENSG gene IDs · check
 *  the assembly". */
export function tagTip(tags: readonly string[], guess: Guess = null): string {
  const shortened = tags.length > 2 || tags.some((t) => shortTag(t) !== t);
  const list = shortened ? tags.join(', ') : '';
  if (guess?.length) {
    const ev = [...new Set(guess.map((g) => g.evidence))].join(' and ');
    return [ORG_TEXT.suggested, `from ${ev}`, ...(guess.some((g) => g.assumed) ? [ORG_TEXT.checkAssembly] : []), ...(list ? [list] : [])].join(' · ');
  }
  return list;
}

/** The tags a file has for the filter, grouping and the overlap line: the confirmed ones (an empty list the user saved
 *  means none, no guess), else the guess's genomes. */
export function effectiveTags(confirmed: readonly string[] | null | undefined, guess: Guess | undefined): string[] {
  if (confirmed) return [...confirmed];
  return guessTags(guess);
}

/** The active-genomes filter: a file shows when nothing is active, it is untagged, or it has any active genome. */
export function orgVisible(tags: readonly string[], active: readonly string[]): boolean {
  return !active.length || !tags.length || tags.some((t) => active.includes(t));
}

/** The header button: "All genomes", "GRCh38", "GRCh38, GRCm39". */
export function activeLabel(active: readonly string[]): string {
  return active.length ? active.join(', ') : ORG_TEXT.all;
}

/** The filter menu: genomes under organism sub-headers. The presets' organisms in order, each with its presets and the
 *  genomes in use of that organism; then other organisms (alphabetical); genomes of no known organism last under
 *  "Other". */
export function menuGroups(inUse: Iterable<string>, custom: Readonly<Record<string, string>> = {}): { organism: string; genomes: string[] }[] {
  const groups = new Map<string, string[]>(ORGANISMS.map((o) => [o, GENOME_PRESETS.filter((p) => p.organism === o).map((p) => p.genome)]));
  const other: string[] = [];
  for (const g of [...new Set(inUse)].filter((t) => t && !PRESET_GENOMES.includes(t)).sort()) {
    const o = organismOf(g, custom);
    if (!o) other.push(g);
    else groups.set(o, [...(groups.get(o) ?? []), g]);
  }
  const known = [...groups.entries()].map(([organism, genomes]) => ({ organism, genomes }));
  const ordered = [...known.filter((g) => ORGANISMS.includes(g.organism)), ...known.filter((g) => !ORGANISMS.includes(g.organism)).sort((a, b) => a.organism.localeCompare(b.organism))];
  return other.length ? [...ordered, { organism: ORG_TEXT.otherOrganism, genomes: other }] : ordered;
}

/** A genome typed in the dialog: trimmed, inner spaces single, its case kept ("GRCh38"). Empty: null. */
export function cleanTag(text: string): string | null {
  const t = text.trim().replace(/\s+/g, ' ');
  return t ? t.slice(0, 40) : null;
}

// ---------------------------------------------------------------- gene overlap (a step's gene-keyed file)

const BARCODE = /^([ACGTN]{6,}([-_.]\d+)?|[A-Za-z0-9]+[_:#-][ACGTN]{6,}([-_.]\d+)?)$/;
const looksCells = (vals: readonly string[]) => vals.length > 0 && vals.filter((v) => BARCODE.test(v)).length / vals.length >= 0.5;

/** The genes of a gene-keyed file a step uses (a gene table, gene sets, markers): a .gmt's set members; a table's gene
 *  column (a gene-named header), else its first column. null: nothing to check (another format, a cell-level table:
 *  barcodes, not genes). Unique, in file order. */
export function fileGenes(name: string, text: string): string[] | null {
  const n = name.toLowerCase();
  let genes: string[] | null = null;
  if (isGmt(n)) genes = gmtGenes(text);
  else if (isTable(n)) {
    const { header, cols } = columnsOf(text, n.endsWith('.csv') ? ',' : '\t', Number.MAX_SAFE_INTEGER);
    if (!header.length) return null;
    const gi = header.findIndex((h) => GENE_COL.test(h));
    const col = cols[gi >= 0 ? gi : 0] ?? [];
    // no header row (a plain gene list): the first line is a gene too
    genes = gi < 0 && header.length === 1 && !/^(index|id|)$/i.test(header[0]) ? [header[0], ...col] : col;
  }
  if (!genes) return null;
  const out = [...new Set(genes.map((g) => g.trim()).filter(Boolean))];
  return out.length && !looksCells(out) ? out : null;
}

function gmtGenes(text: string): string[] {
  return text
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .flatMap((l) => l.split('\t').slice(2));
}

/** An Ensembl-style ID without its version ("ENSG00000141510.17" → "ENSG00000141510"). */
const unversioned = (g: string) => g.replace(/^(ENS[A-Z]*G\d+)\.\d+$/, '$1');

/** Of a file's genes, those in the dataset (its names and gene IDs, versions ignored). */
export function geneOverlap(fileGenes: readonly string[], dataset: ReadonlySet<string>): { matched: number; total: number } {
  let matched = 0;
  for (const g of fileGenes) if (dataset.has(g) || dataset.has(unversioned(g))) matched++;
  return { matched, total: fileGenes.length };
}

/** The dataset's genes as a set for geneOverlap: names and IDs, versions dropped too. */
export function datasetGeneSet(...lists: readonly (readonly string[])[]): Set<string> {
  const s = new Set<string>();
  for (const l of lists)
    for (const g of l) {
      if (!g) continue;
      s.add(g);
      s.add(unversioned(g));
    }
  return s;
}

/** Below this share of the file's genes in the dataset, the step panel's amber line. */
export const OVERLAP_MIN = 0.2;

/** The step panel's amber line for a gene-keyed file: '' when the overlap is fine (at least 20% of the file's genes in
 *  the dataset) or there is nothing to compare; "Only 312 of 2,400 table genes are in this dataset"; none at all "None of
 *  the table's genes are in this dataset · check IDs vs symbols". With tags on both sides, " · table is GT1, dataset
 *  looks ME49" ("dataset is" when its genome is confirmed). Run stays enabled. */
export function overlapLine(o: { matched: number; total: number }, fileTags: readonly string[] = [], datasetTags: readonly string[] = [], datasetGuessed = true): string {
  if (!o.total || o.matched / o.total >= OVERLAP_MIN) return '';
  const head = o.matched === 0 ? ORG_TEXT.overlapNone : ORG_TEXT.overlapLow(o.matched, o.total);
  const tags = fileTags.length && datasetTags.length ? ORG_TEXT.overlapTags(fileTags, datasetTags, datasetGuessed) : '';
  return head + tags;
}

const fmtN = (n: number) => n.toLocaleString('en-US');

/** The strings (spec 2026-12-17 with the genome decision; "invented" where it gave none). */
export const ORG_TEXT = {
  all: 'All genomes',
  showAll: 'Show all',
  suggested: 'Suggested',
  checkAssembly: 'check the assembly',
  /** the tag's click: confirm (invented: the aria-label of a suggested tag) */
  confirm: (t: string) => `Confirm ${t}`,
  dialogTitle: 'Genomes',
  menuItem: 'Genomes…',
  addPlaceholder: 'Add genome', // invented
  remove: (t: string) => `Remove ${t}`, // invented (a chip's ×)
  /** a free-text genome's organism select in the dialog (invented) */
  organismOf: (g: string) => `Organism of ${g}`,
  noOrganism: 'Organism…',
  save: 'Save', // invented
  cancel: 'Cancel',
  filterLabel: 'Active genomes', // invented (the header button's accessible name)
  /** Group by: the genome's organism label, the genome itself */
  groupBy: 'Organism',
  groupByGenome: 'Genome',
  untagged: 'No genome', // invented (files with no genome tag)
  otherOrganism: 'Other', // invented (genomes of no known organism)
  /** the dataset's guessed genomes: "Genome: GRCh38 (guessed)", "Genomes: hg19, mm10" */
  datasetLine: (genomes: readonly string[]) => (genomes.length > 1 ? `Genomes: ${genomes.join(', ')}` : `Genome: ${genomes[0]} (guessed)`),
  overlapLow: (matched: number, total: number) => `Only ${fmtN(matched)} of ${fmtN(total)} table genes are in this dataset`,
  overlapNone: "None of the table's genes are in this dataset · check IDs vs symbols",
  overlapTags: (file: readonly string[], ds: readonly string[], guessed: boolean) => ` · table is ${file.join(', ')}, dataset ${guessed ? 'looks' : 'is'} ${ds.join(', ')}`,
};
