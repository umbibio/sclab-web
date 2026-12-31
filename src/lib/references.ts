// The Genomes page's reference library (docs/contracts/genomes.md, "Reference library"): references (one or more
// genomes, each an assembly of the registry with an annotation release, plus extra sequences such as markers), gene
// sets (QC, enrichment), their summaries, checks, the registry's migration into references, Export / Import, and the
// page's strings. Pure: no Svelte, no backend (scripts/test-references.mjs).
//
// sclab owns the rules (sclab 0.5.0.dev92; the state layer asks it through the backend): references are the registry's
// `references` section (src/lib/genomes.ts: ReferenceEntry; sclab's load() checks them, assign_summary splits a
// dataset's genes over their components, gtf_gene_ids reads an extra's GTF); gene sets are `sclab.gene_sets`' JSON (a set
// has all six keys {"id","name","kind","component","genes","source"}, component null when none; a collection
// {"id","name","component"?,"source","sets"}), kept by the app as is and checked by `validate`; gene lists go through
// `parse_gene_list` and `match`; GO collections (ids "go:BP:<gaf>", set ids GO ids) come from `read_obo` + `read_gaf` +
// `go_collections`. The mock backend's mirrors: src/lib/backend/mockGeneSets.ts.
import { forSclab, genomeById, annotationById, organismById, planImport, applyImport, type GenomesDoc, type ReferenceComponent, type ReferenceEntry, type ReferenceExtra, type Registry, type ResolvedGenome } from './genomes.ts';
import { pickColumn, stripIdPrefix, TABLE_DESCRIPTION_COLUMNS, TABLE_ID_COLUMNS, TABLE_NAME_COLUMNS } from './geneIds.ts';
import { fmtCount } from './nb.ts';

// ---------------------------------------------------------------- the shapes (sclab's, unchanged)

/** A genome of a reference: a registry genome (assembly) and its annotation release (null: none chosen yet, e.g. a
 *  migrated genome without a release). */
export type Component = ReferenceComponent;
/** Extra sequences (a FASTA, optionally a GTF): their gene ids; `flag` "marker" / "construct". */
export type Extra = ReferenceExtra;
/** A reference: the registry's `references` entry (`modified` the app's stamp). */
export type Reference = ReferenceEntry;

/** A GO set's source (a collection's has no `term`): the GAF's file name, the OBO's data-version, BP / MF / CC. */
export type GafSource = { kind: 'gaf'; gaf: string | null; go_release: string | null; namespace: 'BP' | 'MF' | 'CC'; term?: string };
export type GeneSetSource = { kind: 'custom' } | GafSource;

export interface GeneSet {
  id: string;
  name: string;
  kind: 'qc' | 'enrichment';
  /** the component's genome (or extra) id; null: none */
  component: string | null;
  /** gene ids or names, matched against a dataset's var_names (versions stripped); never a prefix rule */
  genes: string[];
  source: GeneSetSource;
}

export interface GeneSetCollection {
  id: string;
  name: string;
  component?: string | null;
  source: GeneSetSource;
  sets: GeneSet[];
}

export type GeneSetItem = GeneSet | GeneSetCollection;
export const isCollection = (x: GeneSetItem): x is GeneSetCollection => Array.isArray((x as GeneSetCollection).sets);

// ---------------------------------------------------------------- the app's document

/** A gene table's row count and an example ID, by its Files path: a component's genes without an open dataset (with
 *  one, sclab's `assign_summary` of its genes), and its Gene IDs column. */
export interface TableInfo {
  genes: number;
  example: string;
}

/** The files extra sequences were read from (shown in the Assembly column). */
export interface ExtraFile {
  fasta: string;
  gtf?: string | null;
}

/** What the app keeps (localStorage): the gene sets in sclab's JSON (GO collections apart, in IndexedDB:
 *  state/references.svelte.ts); `tables`, `extra_files` and `set_rules` are the app's own (never sent to sclab):
 *  `set_rules` keeps a custom set's list as typed (with its "MT-*" prefix rules, for the rule column and Edit), while the
 *  set's `genes` hold what the rules matched. `references`: the app-side references of 0.1.0-dev.60, moved into the
 *  registry's `references` section once (`moved`) and kept as they were for earlier versions on this origin.
 *  `migrated`: the registry's user entries were turned into references once. */
export interface LibraryDoc {
  version: 1;
  references: Reference[];
  gene_sets: GeneSetItem[];
  tables: Record<string, TableInfo>;
  extra_files: Record<string, ExtraFile>;
  set_rules: Record<string, string[]>;
  migrated?: boolean;
  moved?: boolean;
}

export const emptyLibrary = (): LibraryDoc => ({ version: 1, references: [], gene_sets: [], tables: {}, extra_files: {}, set_rules: {} });

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/** A reference read back (null: not one): an extra's missing name, flag, genes become null, null, []. sclab's load()
 *  checks the rest (the registry: genomes.load, genomes.check). */
export function readReference(v: unknown): Reference | null {
  if (!isObj(v) || typeof v.id !== 'string' || !v.id || !Array.isArray(v.components)) return null;
  const components = (v.components as unknown[]).filter(isObj).map((c) => ({
    genome: String(c.genome ?? ''),
    annotation: typeof c.annotation === 'string' && c.annotation ? c.annotation : null,
  }));
  const extras = (Array.isArray(v.extras) ? v.extras : []).filter(isObj).map((x) => ({
    id: String(x.id ?? ''),
    name: typeof x.name === 'string' ? x.name : null,
    flag: (x.flag === 'marker' || x.flag === 'construct' ? x.flag : null) as Extra['flag'],
    genes: strs(x.genes),
  }));
  return { id: v.id, name: typeof v.name === 'string' ? v.name : v.id, components, extras };
}

/** A gene set or collection read back (null: not an object with an id and a name); sclab's `validate` checks it before
 *  it is stored (gene_sets.validate). */
export function readGeneSetItem(v: unknown): GeneSetItem | null {
  return isObj(v) && typeof v.id === 'string' && !!v.id && typeof v.name === 'string' ? (structuredClone(v) as unknown as GeneSetItem) : null;
}

/** A stored document read back (anything malformed dropped). */
export function readLibrary(v: unknown): LibraryDoc {
  const out = emptyLibrary();
  if (!isObj(v)) return out;
  out.references = (Array.isArray(v.references) ? v.references : []).map(readReference).filter((r): r is Reference => !!r);
  out.gene_sets = (Array.isArray(v.gene_sets) ? v.gene_sets : []).map(readGeneSetItem).filter((s): s is GeneSetItem => !!s);
  if (isObj(v.tables)) for (const [k, t] of Object.entries(v.tables)) if (isObj(t) && typeof t.genes === 'number') out.tables[k] = { genes: t.genes, example: String(t.example ?? '') };
  if (isObj(v.extra_files)) for (const [k, f] of Object.entries(v.extra_files)) if (isObj(f) && typeof f.fasta === 'string') out.extra_files[k] = { fasta: f.fasta, gtf: typeof f.gtf === 'string' ? f.gtf : null };
  if (isObj(v.set_rules)) for (const [k, r] of Object.entries(v.set_rules)) if (Array.isArray(r)) out.set_rules[k] = strs(r);
  if (v.migrated) out.migrated = true;
  if (v.moved) out.moved = true;
  return out;
}

// ---------------------------------------------------------------- ids

/** A new id: `<prefix>:<slug of name>`, unique among `taken` ("-2", "-3", …). */
export function newRefId(prefix: 'reference' | 'gene_set' | 'extra', name: string, taken: Iterable<string>): string {
  const slug =
    name
      .trim()
      .replace(/[^A-Za-z0-9._]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || prefix;
  const used = new Set(taken);
  const base = `${prefix}:${slug}`;
  if (!used.has(base)) return base;
  for (let i = 2; ; i++) if (!used.has(`${base}-${i}`)) return `${base}-${i}`;
}

/** A file name from a reference's name: "Human + T. gondii" → "human-t-gondii". */
export const fileSlug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'genome';

// ---------------------------------------------------------------- accessions

/** GenBank accession (the assistant's Other… form): required, GCA_ + 9 digits + . + version (sclab accepts GC[AF]_). */
export const GCA = /^GCA_\d{9}\.\d+$/;
/** RefSeq accession (optional) */
export const GCF = /^GCF_\d{9}\.\d+$/;

// ---------------------------------------------------------------- labels

const fmt = (n: number) => n.toLocaleString('en-US');
export const plural = (n: number, one: string, many = `${one}s`) => `${fmt(n)} ${n === 1 ? one : many}`;

/** "Toxoplasma gondii" → "T. gondii" (one word as it is). */
export function shortName(name: string): string {
  const p = String(name || '')
    .trim()
    .split(/\s+/);
  return p.length > 1 ? `${p[0].charAt(0).toUpperCase()}. ${p.slice(1).join(' ')}` : (p[0] ?? '');
}

/** Common names shown muted in the assistant's species list (the registry has none). */
export const COMMON_NAMES: Record<string, string> = {
  'builtin:homo-sapiens': 'human',
  'builtin:mus-musculus': 'mouse',
  'builtin:danio-rerio': 'zebrafish',
  'builtin:rattus-norvegicus': 'rat',
  'builtin:drosophila-melanogaster': 'fruit fly',
};

/** The assistant's species list without a search: the spec's five, in its order (the user's own species first). */
export const SHORT_LIST = ['builtin:homo-sapiens', 'builtin:mus-musculus', 'builtin:toxoplasma-gondii', 'builtin:plasmodium-falciparum', 'builtin:danio-rerio'];

/** A stored species the library lacks, readable: a registry id's prefix dropped, hyphens as spaces
 *  ("organism:Cryptosporidium-parvum" → "Cryptosporidium parvum", "builtin:homo-sapiens" → "Homo sapiens"); a name as it is. The raw id goes only in a tooltip. */
export function speciesLabel(stored: string): string {
  const s = String(stored ?? '').trim();
  const m = /^(organism|builtin):(.+)$/.exec(s);
  if (!m) return s;
  const t = m[2].replace(/-\d+$/, '').replace(/[-_]+/g, ' ').trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : s;
}

/** A species of the library as the species searches list it (the common name '' when the app has none). */
export interface SpeciesMatch {
  id: string;
  name: string;
  common: string;
  /** NCBI taxon ID (digits; '' none) */
  taxon: string;
}

/** The species search of the Add genome assistant and Info › Species in sample (one matcher): up to 5 library species.
 *  With text: the ones whose name or common name holds it (case ignored), in the library's order. Without: `first`
 *  (ids, in that order), then the user's species, then `SHORT_LIST`, then the other built-ins. `exclude`: ids left out. */
export function matchSpecies(reg: Pick<Registry, 'organisms'>, text: string, opts: { exclude?: Iterable<string>; first?: readonly string[] } = {}): SpeciesMatch[] {
  const q = text.trim().toLowerCase();
  const out = new Set(opts.exclude ?? []);
  const first = opts.first ?? [];
  const rank = (o: { id: string; source_kind?: string }) =>
    first.includes(o.id) ? first.indexOf(o.id) - first.length - 1 : o.source_kind !== 'preset' ? -1 : SHORT_LIST.includes(o.id) ? SHORT_LIST.indexOf(o.id) : SHORT_LIST.length;
  const all = reg.organisms
    .filter((o) => !out.has(o.id))
    .map((o) => ({ id: o.id, name: o.name, common: COMMON_NAMES[o.id] ?? '', taxon: o.taxon_id ? String(o.taxon_id) : '', rank: rank(o) }));
  const hits = q ? all.filter((o) => o.name.toLowerCase().includes(q) || o.common.includes(q)) : [...all].sort((a, b) => a.rank - b.rank);
  return hits.slice(0, 5).map(({ id, name, common, taxon }) => ({ id, name, common, taxon }));
}

/** Assembly names the built-ins lack: sclab's presets name VEuPathDB genomes by their strain ("ME49"); the spec shows the
 *  assembly ("TGA4"). Display only; the registry entry is unchanged. */
const ASSEMBLY_NAMES: Record<string, string> = { 'builtin:ME49': 'TGA4', 'builtin:GT1': 'TGGT1' };
export const assemblyName = (g: { id: string; name: string }) => ASSEMBLY_NAMES[g.id] ?? g.name;

/** VEuPathDB's current release (the assistant's preset for a VEuPathDB species: "ToxoDB 68"). */
export const VEUPATH_RELEASE = 68;
const VEUPATH_DB: Record<string, string> = {
  'builtin:toxoplasma-gondii': 'ToxoDB',
  'builtin:plasmodium-falciparum': 'PlasmoDB',
  'builtin:plasmodium-berghei': 'PlasmoDB',
  'builtin:plasmodium-yoelii': 'PlasmoDB',
  'builtin:plasmodium-vivax': 'PlasmoDB',
  'builtin:plasmodium-knowlesi': 'PlasmoDB',
  'builtin:leishmania-major': 'TriTrypDB',
  'builtin:trypanosoma-brucei': 'TriTrypDB',
};
/** A built-in species' VEuPathDB site ("PlasmoDB"; '' none known). */
export const veupathSite = (organism: string): string => VEUPATH_DB[organism] ?? '';
/** A built-in species' release presets ([] none: Ensembl species get the field with an "Ensembl 113" placeholder). */
export const releasePresets = (organism: string): string[] => (VEUPATH_DB[organism] ? [`${VEUPATH_DB[organism]} ${VEUPATH_RELEASE}`] : []);

/** A built-in species' standard QC gene sets, offered (ticked) on the assistant's last step; made by prefix rules over
 *  the new gene table. T. gondii: none until sclab ships an apicoplast list. */
export const QC_PRESETS: Record<string, { name: string; rules: string[] }[]> = {
  'builtin:homo-sapiens': [
    { name: 'Mitochondrial', rules: ['MT-*'] },
    { name: 'Ribosomal', rules: ['RPS*', 'RPL*'] },
  ],
  'builtin:mus-musculus': [
    { name: 'Mitochondrial', rules: ['mt-*'] },
    { name: 'Ribosomal', rules: ['Rps*', 'Rpl*'] },
  ],
};

/** Where a species' annotation downloads from: VEuPathDB (its genomes come from there), Ensembl (it has Ensembl's
 *  species-wide IDs), else ''. */
export function speciesSource(reg: Registry, organism: string): '' | 'VEuPathDB' | 'Ensembl' {
  const gs = reg.genomes.filter((g) => g.organism === organism);
  if (gs.some((g) => !g.organism_level && g.source === 'VEuPathDB')) return 'VEuPathDB';
  if (gs.some((g) => g.organism_level && g.source === 'Ensembl')) return 'Ensembl';
  return '';
}

/** A component's short label: VEuPathDB-style genomes by their strain ("ME49"), Ensembl's by the assembly ("GRCm39",
 *  not "C57BL/6J"); no strain: the assembly. */
export function compTag(strain: string | null | undefined, assembly: string, source: string): string {
  return strain && source !== 'Ensembl' ? strain : assembly;
}

/** "T. gondii ME49 · ToxoDB 68" (the assistant's prefilled Name; migrated references) */
export function autoName(species: string, tag: string, release: string): string {
  const head = [shortName(species), tag].filter(Boolean).join(' ');
  return release ? `${head} · ${release}` : head;
}

/** A component as the page shows it, from the registry. */
export interface ComponentView {
  genome: string;
  annotation: string | null;
  species: string;
  strain: string;
  assembly: string;
  release: string;
  tag: string;
  /** the gene table's Files path ('' none) */
  table: string;
  found: boolean;
}

export function componentView(reg: Registry, c: Component): ComponentView {
  const g: ResolvedGenome | null = genomeById(reg, c.genome);
  const a = c.annotation ? annotationById(reg, c.annotation) : null;
  const species = g ? g.organism_name : '';
  const strain = g?.strain_name ?? '';
  const assembly = g ? assemblyName(g) : c.genome;
  const source = g ? speciesSource(reg, g.organism) : '';
  return { genome: c.genome, annotation: c.annotation, species, strain, assembly, release: a?.release ?? '', tag: compTag(strain, assembly, source), table: a?.table ?? '', found: !!g };
}

/** "Homo sapiens · GRCh38" (gene set groups) */
export const groupTitle = (v: ComponentView) => [v.species, v.tag].filter(Boolean).join(' · ');
/** "Toxoplasma gondii · ME49 · TGA4" (the gene set dialog's Component select) */
export const componentLabel = (v: ComponentView) => [v.species, v.strain, v.assembly].filter(Boolean).join(' · ');

/** "GRCh38 · Ensembl 110 + ME49 · ToxoDB 68 + 2 markers" */
export function refSummary(reg: Registry, r: Reference): string {
  const parts = r.components.map((c) => {
    const v = componentView(reg, c);
    return v.release ? `${v.tag} · ${v.release}` : v.tag;
  });
  // per sequence, as the Components rows
  const nm = r.extras.reduce((a, x) => a + (x.flag ? x.genes.length : 0), 0);
  const nx = r.extras.reduce((a, x) => a + (x.flag ? 0 : x.genes.length), 0);
  if (nm) parts.push(plural(nm, 'marker'));
  if (nx) parts.push(plural(nx, 'extra sequence'));
  return parts.join(' + ');
}

/** A component's gene count without an open dataset: its gene table's row count (null unknown). With one, the page
 *  shows sclab's `assign_summary` of the dataset's genes (SummaryRow). */
export function componentGenes(reg: Registry, c: Component, tables: Record<string, TableInfo>): number | null {
  const t = componentView(reg, c).table;
  return t && tables[t] ? tables[t].genes : null;
}

/** A reference's genes: its components' (known ones) and its extras'; null when none is known. */
export function refGenes(reg: Registry, r: Reference, tables: Record<string, TableInfo>): number | null {
  let n = 0;
  let known = false;
  for (const c of r.components) {
    const k = componentGenes(reg, c, tables);
    if (k != null) {
      n += k;
      known = true;
    }
  }
  for (const x of r.extras) {
    n += x.genes.length;
    known = true;
  }
  return known ? n : null;
}

/** sclab's `assign_summary` row: a component's genes in the open dataset (`component` null: the genes of none). */
export interface SummaryRow {
  component: string | null;
  kind: 'genome' | 'extra' | null;
  n_genes: number;
  fraction: number;
  /** how the genes were assigned: by the component's gene table, by its ID patterns (no table given), an extra's list;
   *  null for the genes of none */
  method?: 'table' | 'pattern' | 'list' | null;
  /** the gene table's size (rows), else null */
  n_table?: number | null;
  /** of the component's genes, those another component's table also has */
  ambiguous?: number;
}

/** The registry document Gene Set Scores sends (`registry`): its annotations without their gene table (`table`: a TSV in
 *  Files, as the browser names it; sclab dev98 would read it as the table's source at every run, unlocalized on a
 *  kernel, and record it, with a warning, without a source when it doesn't hold the table). The tables go as
 *  `gene_tables`, their files as `gene_table_sources` (checked by the backend first: genomes.table_sources). */
export function withoutTables<D extends { annotations: Record<string, unknown>[] }>(doc: D): D {
  return { ...doc, annotations: doc.annotations.map(({ table: _t, ...a }) => (void _t, a)) };
}

/** A component's gene table as sclab's assign_summary / gene_set_scores take it (`gene_tables`): `{gene_id, gene_name}`
 *  columns (gene_name left out when the table has no names; '' names sent as null). */
export function geneTableWire(ix: GeneIndex): Record<string, (string | null)[]> {
  const named = ix.names.some(Boolean);
  return named ? { gene_id: [...ix.ids], gene_name: ix.names.map((n) => n || null) } : { gene_id: [...ix.ids] };
}

/** Under this share of the dataset's genes found, the line turns amber with the count (the spec has no threshold). */
export const FOUND_NOTABLE = 0.9;

/** The line under Components with an open dataset (sclab's assign_summary): "synthetic_3k · 98% of genes found in this
 *  reference" (muted), "synthetic_3k · 312 of 18,210 genes not in this reference" (amber) under 90% found, or "synthetic_3k
 *  · none of 8,799 genes found in this reference · check the gene IDs or the reference" (amber). Whole percents,
 *  rounded down; the dataset's name without its extension. */
export function datasetLine(dataset: string, rows: readonly SummaryRow[]): { text: string; warn: boolean } {
  const name = dataset.replace(/\.(h5ad|h5|zarr|loom|h5mu)$/i, '');
  const total = rows.reduce((a, r) => a + r.n_genes, 0);
  const missing = rows.find((r) => r.component == null)?.n_genes ?? 0;
  const found = total ? (total - missing) / total : 1;
  if (total && missing === total) return { text: REF_TEXT.noneFound(name, total), warn: true };
  if (found < FOUND_NOTABLE) return { text: REF_TEXT.notInDataset(name, missing, total), warn: true };
  return { text: REF_TEXT.foundIn(name, Math.floor(found * 100 + 1e-9)), warn: false };
}

// ---------------------------------------------------------------- files

/** A FASTA's sequence names (each header's first word). */
export function fastaNames(text: string): string[] {
  const out: string[] = [];
  for (const l of text.split(/\r?\n/)) if (l.startsWith('>')) out.push(l.slice(1).trim().split(/\s+/)[0] ?? '');
  return out.filter(Boolean);
}

// ---------------------------------------------------------------- gene sets

/** A component's gene table read for the checks: each row's ID and name (names '' when the table has none). */
export interface GeneIndex {
  ids: string[];
  names: string[];
  /** each row's description ('' none), when the table has a column of them (Find genes searches it) */
  descs?: string[];
}

/** A gene table (TSV with a header), its columns picked as sclab dev99's read_gene_table picks them (pickColumn): the ID
 *  column the first of gene_id, id, ID, Gene stable ID (as written, else ignoring case, spaces and underscores), else
 *  the first column (Make gene table's "ID from", e.g. locus_tag: sclab doesn't read it as one, so such a table is
 *  recorded without a source); its ids without an id prefix such as gene: or rna- (sclab dev98). The name column the
 *  first of gene_name, name, symbol, Name, gene_symbol, Gene name; none when that is the first column taken as the ID.
 *  The description column (description, desc, product, Gene description) the same way. */
export function geneIndexOf(text: string): GeneIndex {
  const lines = text.split(/\r?\n/).filter(Boolean);
  const head = (lines.shift() ?? '').split('\t');
  const idCol = pickColumn(head, TABLE_ID_COLUMNS);
  const ii = idCol === null ? 0 : head.indexOf(idCol);
  const nameCol = pickColumn(head, TABLE_NAME_COLUMNS);
  const ni = nameCol === null ? -1 : head.indexOf(nameCol);
  const descCol = pickColumn(head, TABLE_DESCRIPTION_COLUMNS);
  const di = descCol === null ? -1 : head.indexOf(descCol);
  const ids: string[] = [];
  const names: string[] = [];
  const descs: string[] = [];
  for (const l of lines) {
    const c = l.split('\t');
    ids.push(stripIdPrefix(c[ii] ?? ''));
    names.push(ni >= 0 && ni !== ii ? (c[ni] ?? '') : '');
    descs.push(di >= 0 && di !== ii ? (c[di] ?? '') : '');
  }
  return di >= 0 && di !== ii ? { ids, names, descs } : { ids, names };
}

export interface GeneCheck {
  /** genes the set gets: genes.length */
  n: number;
  /** what Save stores in the set's `genes`: the found entries as typed, then each prefix rule's genes (a gene's name
   *  when the rule matched its name, else its ID); each once */
  genes: string[];
  /** entries kept in the rule (`set_rules`): found ones and prefix rules that matched */
  kept: string[];
  /** entries not in the gene table (unmatched, or a rule matching nothing) */
  missing: string[];
  prefixes: string[];
}

export const isRule = (t: string) => t.endsWith('*') && t.length > 1;

/** A set's entries (sclab's `parse_gene_list` of the text) checked against its component's gene table: `unmatched`,
 *  sclab's `match` of the plain entries against the table's IDs and names; "X*" (the app's, sclab has no prefix rules)
 *  expands to the genes whose name, or ID, starts with X. No table: plain entries are kept unchecked, prefix rules can't
 *  expand. */
export function checkGenes(entries: readonly string[], index: GeneIndex | null, unmatchedPlain: readonly string[] = []): GeneCheck {
  const prefixes = entries.filter(isRule).map((t) => t.slice(0, -1));
  const plain = entries.filter((t) => !isRule(t));
  const out = new Set<string>();
  const missing: string[] = [];
  const kept: string[] = [];
  if (!index) {
    for (const t of plain) out.add(t);
    return { n: out.size, genes: [...out], kept: [...plain], missing: entries.filter(isRule), prefixes };
  }
  const unmatched = new Set(unmatchedPlain);
  for (const t of entries) {
    if (isRule(t)) {
      const p = t.slice(0, -1);
      let k = 0;
      for (let i = 0; i < index.ids.length; i++) {
        const nm = index.names[i];
        if (nm && nm.startsWith(p)) out.add(nm), k++;
        else if (index.ids[i].startsWith(p)) out.add(index.ids[i]), k++;
      }
      (k ? kept : missing).push(t);
    } else if (unmatched.has(t)) missing.push(t);
    else kept.push(t), out.add(t);
  }
  return { n: out.size, genes: [...out], kept, missing, prefixes };
}

/** A set's rule column from its list as typed (`set_rules`, else its genes): "Names start with MT-", "List", or both. */
export function setRule(genes: readonly string[]): string {
  const prefixes = genes.filter((t) => t.endsWith('*') && t.length > 1).map((t) => t.slice(0, -1));
  const plain = genes.length - prefixes.length;
  if (prefixes.length && !plain) return REF_TEXT.namesStart(prefixes);
  if (prefixes.length) return REF_TEXT.listAndNames(prefixes);
  return REF_TEXT.list;
}

/** A GAF collection's rule column: "GAF · ToxoDB 68 · terms from go-basic.obo". */
export function collectionRule(c: GeneSetCollection): string {
  const s = c.source;
  return s.kind === 'gaf' ? [`GAF`, s.gaf, s.go_release ? `terms from ${s.go_release}` : ''].filter(Boolean).join(' · ') : REF_TEXT.list;
}

/** The sets of one tab of a component (collections are enrichment sets). */
export function setsOf(items: readonly GeneSetItem[], genome: string, tab: 'qc' | 'enrichment'): GeneSetItem[] {
  return items.filter((s) => s.component === genome && (isCollection(s) ? tab === 'enrichment' : s.kind === tab));
}

/** A reference's gene sets (those of its components). */
export const refSets = (items: readonly GeneSetItem[], r: Reference) => items.filter((s) => !!s.component && r.components.some((c) => c.genome === s.component));

// ---------------------------------------------------------------- the registry's migration

/** The user's registry entries (format v1 or v2, read by readDoc) as references, one component each, so nothing a user
 *  added is lost: each of their annotation releases (on their genome or a built-in), and each of their genomes without
 *  one. Organisms and strains alone are no component (they stay in the registry). */
export function migrateRegistry(user: GenomesDoc, reg: Registry, taken: Iterable<string> = []): Reference[] {
  const out: Reference[] = [];
  const ids = new Set(taken);
  const add = (genome: string, annotation: string | null) => {
    const g = genomeById(reg, genome);
    if (!g) return;
    const a = annotation ? annotationById(reg, annotation) : null;
    const v = componentView(reg, { genome, annotation });
    const name = autoName(g.organism_name || organismById(reg, g.organism)?.name || '', v.tag, a?.release ?? '');
    const id = newRefId('reference', name, ids);
    ids.add(id);
    out.push({ id, name, components: [{ genome, annotation: a ? annotation : null }], extras: [] });
  };
  const withRelease = new Set<string>();
  for (const a of user.annotations) {
    withRelease.add(a.genome);
    add(a.genome, a.id);
  }
  for (const g of user.genomes) if (!withRelease.has(g.id) && !g.organism_level) add(g.id, null);
  return out;
}

// ---------------------------------------------------------------- Export / Import

/** Export's file: the references, their gene sets, and the user's registry entries they need (gene table links left
 *  out: files aren't exported). JSON until the app reads and writes zip archives. */
export interface LibraryExport {
  format: 'sclab-genomes';
  version: 1;
  references: Reference[];
  gene_sets: GeneSetItem[];
  registry: ReturnType<typeof forSclab>;
  extra_files: Record<string, ExtraFile>;
  /** the app's: custom sets' lists as typed */
  set_rules: Record<string, string[]>;
}

/** `refs`: the registry's references to export (without `modified`); `items`: every gene set (the document's and the GO
 *  collections kept apart). */
export function exportLibrary(doc: LibraryDoc, refs: readonly Reference[], user: GenomesDoc, items: readonly GeneSetItem[] = doc.gene_sets): LibraryExport {
  const genomes = new Set(refs.flatMap((r) => r.components.map((c) => c.genome)));
  const anns = new Set(refs.flatMap((r) => r.components.map((c) => c.annotation).filter((a): a is string => !!a)));
  const ug = user.genomes.filter((g) => genomes.has(g.id));
  const orgs = new Set(ug.map((g) => g.organism));
  const strains = new Set(ug.map((g) => g.strain).filter(Boolean) as string[]);
  const sub: GenomesDoc = {
    version: 2,
    organisms: user.organisms.filter((o) => orgs.has(o.id)),
    strains: user.strains.filter((s) => strains.has(s.id)),
    genomes: ug,
    annotations: user.annotations.filter((a) => anns.has(a.id)).map(({ table: _t, ...a }) => (void _t, a)),
  };
  const extras = new Set(refs.flatMap((r) => r.extras.map((x) => x.id)));
  const sets = items.filter((s) => !!s.component && genomes.has(s.component));
  return {
    format: 'sclab-genomes',
    version: 1,
    references: refs.map(({ modified: _m, ...r }) => (void _m, structuredClone(r))),
    gene_sets: sets.map((s) => structuredClone(s)),
    registry: forSclab(sub),
    extra_files: Object.fromEntries(Object.entries(doc.extra_files).filter(([k]) => extras.has(k))),
    set_rules: Object.fromEntries(sets.filter((s) => doc.set_rules[s.id]).map((s) => [s.id, [...doc.set_rules[s.id]]])),
  };
}

export interface LibraryImport {
  file: string;
  refs: Reference[];
  /** ids the library already has */
  dups: string[];
  data: LibraryExport;
  /** the file's references and gene sets as written, for sclab's checks (genomes.check, gene_sets.validate) */
  raw: { references: unknown[]; gene_sets: unknown[] };
}

/** Import's ask: the file's references, those already in the library (`have`: its reference ids). A file that isn't
 *  one throws ("Not a genomes file"); sclab checks the entries next (state/references.svelte.ts: importError). */
export function planLibraryImport(name: string, text: string, have: Iterable<string>): LibraryImport {
  const raw = JSON.parse(text) as unknown;
  if (!isObj(raw) || raw.format !== 'sclab-genomes' || !Array.isArray(raw.references)) throw new Error(REF_TEXT.notLibrary);
  if (raw.references.some((r) => !readReference(r))) throw new Error(REF_TEXT.notLibrary);
  const refs = raw.references.map(readReference).filter((r): r is Reference => !!r);
  const data: LibraryExport = {
    format: 'sclab-genomes',
    version: 1,
    references: refs,
    gene_sets: (Array.isArray(raw.gene_sets) ? raw.gene_sets : []).map(readGeneSetItem).filter((s): s is GeneSetItem => !!s),
    registry: (isObj(raw.registry) ? raw.registry : { version: 2, organisms: [], strains: [], genomes: [], annotations: [] }) as LibraryExport['registry'],
    extra_files: readLibrary({ extra_files: raw.extra_files }).extra_files,
    set_rules: readLibrary({ set_rules: raw.set_rules }).set_rules,
  };
  const ids = new Set(have);
  return {
    file: name,
    refs,
    dups: refs.filter((r) => ids.has(r.id)).map((r) => r.id),
    data,
    raw: { references: [...raw.references], gene_sets: Array.isArray(raw.gene_sets) ? [...raw.gene_sets] : [] },
  };
}

/** Import: Skip duplicates (the library's copies stay) or Replace (the file's win), into the registry's references
 *  (`user`, stamped `now`); their registry entries added (a conflict: Replace takes the file's); their gene sets into
 *  the document (`doc`'s gene_sets: every set, GO collections too). */
export function applyLibraryImport(
  plan: LibraryImport,
  doc: LibraryDoc,
  user: GenomesDoc,
  mode: 'skip' | 'replace',
  now: number,
): { doc: LibraryDoc; user: GenomesDoc; imported: number; skipped: number; replaced: number } {
  const dups = new Set(plan.dups);
  const incoming = plan.refs.filter((r) => mode === 'replace' || !dups.has(r.id));
  const byId = new Map(incoming.map((r) => [r.id, { ...r, modified: now }]));
  const mine = user.references ?? [];
  const references = mine.map((r) => byId.get(r.id) ?? r);
  for (const r of byId.values()) if (!mine.some((x) => x.id === r.id)) references.push(r);
  const genomes = new Set(incoming.flatMap((r) => r.components.map((c) => c.genome)));
  const sets = plan.data.gene_sets.filter((s) => !!s.component && genomes.has(s.component));
  const setIds = new Set(sets.map((s) => s.id));
  const gene_sets = mode === 'replace' ? [...doc.gene_sets.filter((s) => !setIds.has(s.id)), ...sets] : [...doc.gene_sets, ...sets.filter((s) => !doc.gene_sets.some((x) => x.id === s.id))];
  const extra_files = { ...doc.extra_files, ...plan.data.extra_files };
  const set_rules = { ...doc.set_rules };
  for (const s of sets) {
    if (mode === 'skip' && doc.gene_sets.some((x) => x.id === s.id)) continue;
    if (plan.data.set_rules[s.id]) set_rules[s.id] = [...plan.data.set_rules[s.id]];
    else delete set_rules[s.id];
  }
  let nextUser = user;
  try {
    const rp = planImport(JSON.stringify(plan.data.registry), user);
    nextUser = applyImport(rp, user, new Set(mode === 'replace' ? rp.conflicts.map((c) => c.id) : []), now).doc;
  } catch {
    /* no registry part: the references name built-ins only */
  }
  const deleted = { ...(nextUser.deleted ?? {}) };
  for (const id of byId.keys()) delete deleted[id];
  return {
    doc: { ...doc, gene_sets, extra_files, set_rules },
    user: { ...nextUser, references, deleted },
    imported: incoming.length,
    skipped: mode === 'skip' ? dups.size : 0,
    replaced: mode === 'replace' ? dups.size : 0,
  };
}

// ---------------------------------------------------------------- the strings

/** The page's strings (layouts/genomes-library-mock.md, verbatim; "invented" where the spec gave none). */
export const REF_TEXT = {
  title: 'Genomes',
  addGenome: 'Add genome',
  libraryActions: 'Library actions',
  importLibrary: 'Import library…',
  exportLibrary: 'Export library…',
  // empty
  emptyTitle: 'No genomes yet',
  emptyText: 'Add a genome to annotate datasets with gene names and gene sets',
  // columns
  colName: 'Name',
  colGenes: 'Genes',
  colSets: 'Gene sets',
  colUsed: 'Used by',
  used: (n: number) => (n ? plural(n, 'dataset') : 'Not used'),
  /** the export file: sclab-genomes.zip in the spec; JSON until the app has zip support */
  libraryFile: 'sclab-genomes.json',
  exported: (file: string) => `Exported ${file}`,
  // Import library
  importAsk: (n: number) => `Import ${plural(n, 'genome')}?`,
  alreadyIn: (n: number) => `${fmt(n)} already in your library`,
  fromFile: (file: string) => `From ${file}`,
  cancel: 'Cancel',
  replace: 'Replace',
  skipDuplicates: 'Skip duplicates',
  import: 'Import',
  imported: (n: number, skipped: number, replaced: number) =>
    `Imported ${plural(n, 'genome')}${skipped ? ` · skipped ${fmt(skipped)}` : replaced ? ` · replaced ${fmt(replaced)}` : ''}`,
  cantRead: (file: string, detail: string) => `Can't read ${file} · ${detail}`,
  notLibrary: 'Not a genomes file', // invented (as the registry's)
  // the assistant
  close: 'Close',
  steps: ['Species', 'Assembly', 'Release', 'Annotation'] as const,
  species: 'Species',
  searchSpecies: 'Search species',
  newSpecies: (q: string) => `Use '${q}' as a new species`,
  taxon: 'Taxon ID',
  optional: 'optional',
  other: 'Other…',
  strain: 'Strain',
  noStrain: 'No strain',
  newStrainOpt: 'New strain…',
  newStrain: 'New strain',
  more: 'More',
  strainTaxon: 'Strain taxon ID',
  aliases: 'Aliases',
  assemblyName: 'Assembly name',
  genbank: 'GenBank accession',
  badGca: 'Use a GCA accession, e.g. GCA_000006565.2',
  refseq: 'RefSeq accession',
  badGcf: 'Use a GCF accession, e.g. GCF_000006565.2', // invented (the spec checks only GenBank)
  release: 'Release',
  annotation: 'Annotation',
  gffFile: 'GFF or GTF file',
  chooseFile: 'Choose file…',
  noFile: 'No file chosen',
  url: 'URL',
  read: 'Read',
  downloadFrom: (src: string) => `Download from ${src}`,
  download: 'Download',
  /** the Release field's placeholder: an Ensembl species', else the spec's */
  releasePlaceholder: (source: string) => (source === 'Ensembl' ? 'Ensembl 113' : 'ToxoDB 66'),
  qcSets: 'QC gene sets',
  reading: 'Reading', // invented (as Make gene table's)
  /** "Gene table · 8,322 genes · IDs like TGME49_200010" */
  readLine: (n: number, example: string) => `Gene table · ${plural(n, 'gene')}${example ? ` · IDs like ${example}` : ''}`,
  name: 'Name',
  back: 'Back',
  next: 'Next',
  added: (name: string) => `Added ${name}`,
  // reference detail
  backToLib: '← Genomes',
  genomeActions: 'Genome actions',
  duplicate: 'Duplicate',
  export: 'Export…',
  delete: 'Delete',
  /** "68,210 genes · used by 2 datasets" */
  refLine: (genes: number | null, used: number) => [genes != null ? plural(genes, 'gene') : '', used ? `used by ${plural(used, 'dataset')}` : 'not used'].filter(Boolean).join(' · '),
  components: 'Components',
  colSpecies: 'Species',
  colStrain: 'Strain',
  colAssembly: 'Assembly',
  colRelease: 'Release',
  colIds: 'Gene IDs',
  marker: 'marker',
  dash: '—',
  newGenome: 'New genome…',
  fromLibrary: 'From your library',
  addExtra: 'Add extra sequences…',
  geneSets: 'Gene sets',
  newSet: 'New gene set',
  importSets: 'Import…',
  importSetsLabel: 'Import gene sets',
  gafFile: 'GAF file…',
  listText: 'Gene list as text…',
  listFile: 'Gene list file…',
  tabs: { qc: 'QC', enrichment: 'Enrichment' } as const,
  qcHint: 'Each set gives a per-cell % of counts, usable as a QC filter',
  noQc: 'No QC sets',
  noEnrichment: 'No enrichment sets',
  namesStart: (p: string[]) => `Names start with ${p.join(' or ')}`,
  listAndNames: (p: string[]) => `List + names starting with ${p.join(' or ')}`, // the board's
  list: 'List',
  genes: (n: number) => plural(n, 'gene'),
  terms: (n: number) => plural(n, 'term'),
  edit: (name: string) => `Edit ${name}`,
  deleteAsk: (name: string) => `Delete ${name}?`,
  deleteUsed: (n: number) => (n ? `Used by ${plural(n, 'dataset')} · they keep their gene table` : 'Not used by any dataset'),
  deleted: (name: string) => `Deleted ${name}`,
  duplicated: (name: string) => `Duplicated as ${name}`,
  copyName: (name: string) => `${name} copy`,
  genomeTwice: (name: string) => `Already in this reference · ${name}`, // invented
  /** under Components with an open dataset (sclab's assign_summary; Mockups 2026-12-24) */
  foundIn: (dataset: string, pct: number) => `${dataset} · ${pct}% of genes found in this reference`,
  notInDataset: (dataset: string, n: number, total: number) =>
    `${dataset} · ${n.toLocaleString('en-US')} of ${plural(total, 'gene')} not in this reference`,
  noneFound: (dataset: string, total: number) =>
    `${dataset} · none of ${plural(total, 'gene')} found in this reference · check the gene IDs or the reference`,
  // GAF file… (the spec has the menu item only; invented)
  gafTitle: 'Import GAF file',
  gaf: 'GAF file',
  obo: 'GO ontology',
  oboHint: 'go.obo or go-basic.obo · from geneontology.org',
  readingPct: (label: string, pct: number) => `${label} · ${Math.round(pct)}%`,
  building: 'Building sets',
  goNames: { BP: 'GO · biological process', MF: 'GO · molecular function', CC: 'GO · cellular component' } as Record<string, string>,
  addedGo: (terms: number) => `Added GO · ${plural(terms, 'term')}`,
  noGoTerms: 'No GO sets of 3 or more genes', // invented
  // gene set dialog
  newSetTitle: 'New gene set',
  editSetTitle: 'Edit gene set',
  kind: 'Kind',
  component: 'Component',
  genesLabel: 'Genes',
  genesHint: 'One ID or name per line · end with * to match by prefix',
  /** "3 genes not in this reference · TGME49_999999, …" */
  notIn: (missing: string[]) => `${plural(missing.length, 'gene')} not in this reference · ${missing[0] ?? ''}${missing.length > 1 ? ', …' : ''}`,
  save: 'Save',
  add: 'Add',
  // gene set dialog, Find genes (HANDOFF "Find genes in the gene set dialog")
  findGenes: 'Find genes',
  findPlaceholder: 'surface antigen · "exact phrase" · SAG OR SRS · -pseudo · SRS*',
  findRegexPlaceholder: 'Regular expression · case is ignored',
  findFields: { id: 'ID', name: 'Name', desc: 'Description' } as const,
  findRegex: 'Regex',
  /** the ? tooltip, one line per rule; with Regex on it is the placeholder's line */
  findHelp: ['words · all must match', '"…" · exact phrase', 'OR · either', '-word · exclude', '* · any characters', 'Matches anywhere in the field', 'Case is ignored'],
  matches: (n: number, inSet: number) => `${fmt(n)} match · ${fmt(inSet)} already in the set`,
  matchesBroad: (n: number) => `${fmt(n)} match · check the pattern before adding`,
  inSet: 'in set',
  showAllRows: (n: number) => `Show all ${fmt(n)}`,
  addGenes: (n: number) => `Add ${plural(n, 'gene')}`,
  addedGenes: (n: number) => `Added ${plural(n, 'gene')}`,
  genesIn: (n: number, component: string) => `${plural(n, 'gene')} in ${component}`,
  noGeneTable: (component: string) => `${component}'s gene table isn't loaded`,
  loadGeneTable: 'Load gene table',
  noMatch: 'No match',
  unclosedQuote: 'Unclosed quote',
  invalidPattern: (reason: string) => `Invalid pattern · ${reason}`,
  searchStopped: 'Search stopped after 2 s · simplify the pattern',
  savedSet: (name: string, n: number) => `Saved ${name} · ${plural(n, 'gene')}`,
  addedSet: (name: string, n: number) => `Added ${name} · ${plural(n, 'gene')}`,
  // the genes view (specs genomes-gene-table.md; counts joined by a no-break space)
  backTo: (name: string) => `← ${name}`,
  editView: 'Edit',
  showGenes: (n: number, component: string) => `Show ${fmtCount(n, 'gene')} of ${component}`,
  searchGenes: 'Search genes',
  filterTerms: 'Filter terms',
  genesCount: (n: number) => fmtCount(n, 'gene'),
  termsCount: (n: number) => fmtCount(n, 'term'),
  /** "38 of 120 genes" while a search narrows the rows */
  ofGenes: (k: number, n: number) => `${fmt(k)} of ${fmtCount(n, 'gene')}`,
  ofTerms: (k: number, n: number) => `${fmt(k)} of ${fmtCount(n, 'term')}`,
  /** the count line's tail parts (zero parts left out): " · 4 renamed · 1 ambiguous · 3 unknown" */
  statusCount: { renamed: (n: number) => `${fmt(n)} renamed`, ambiguous: (n: number) => `${fmt(n)} ambiguous`, unknown: (n: number) => `${fmt(n)} unknown` },
  selected: (n: number) => `${fmt(n)} selected`,
  colId: 'ID',
  colDescription: 'Description',
  colStatus: 'Status',
  colCurrent: 'Current ID',
  colTerm: 'Term',
  statusWord: { unknown: 'Unknown', renamed: 'Renamed', ambiguous: 'Ambiguous' } as const,
  markName: { renamed: 'Renamed ID', ambiguous: 'Ambiguous ID' } as const,
  /** a status word's hover (the glossary's: "<term> · <expansion>", then the meaning; gene-aliases.md §8), the set-page
   *  variant: "this list" for "the dataset" */
  statusTip: {
    unknown: 'Unknown · unknown ID\nThe ID is not in the gene info release or its alias table',
    renamed: 'Renamed · renamed ID\nThe gene has another ID in the gene info release · this list keeps its own',
    ambiguous: 'Ambiguous · ambiguous ID\nThe old ID maps to several current genes · left without a name',
  } as const,
  /** the ID cell's tooltip status line (gene-aliases.md §4) */
  tipUnknown: (release: string) => `Unknown ID · not in ${release}`,
  tipRenamed: (release: string) => `Renamed ID · gene info from ${release}`,
  tipAmbiguous: (ids: string[]) => `Ambiguous ID · maps to ${ids.length > 3 ? `${ids.slice(0, 3).join(', ')} and ${fmt(ids.length - 3)} more` : ids.join(', ')}`,
  tipSeveral: (release: string) => `Ambiguous ID · maps to several genes${release ? ` in ${release}` : ''}`,
  copyIds: (n: number) => (n ? `Copy ${fmtCount(n, 'gene ID')}` : 'Copy gene IDs'),
  copyTermIds: (n: number) => (n ? `Copy ${fmtCount(n, 'term ID')}` : 'Copy term IDs'),
  copyActions: 'Copy actions',
  scopeAll: (n: number) => `All ${fmtCount(n, 'row')}`,
  scopeShown: (n: number) => `Shown · ${fmt(n)}`,
  scopeSelected: (n: number) => `Selected · ${fmt(n)}`,
  copyNames: 'Copy names',
  copyCurrent: 'Copy current IDs',
  copyTable: 'Copy table',
  downloadRows: (n: number) => `Download CSV · ${fmtCount(n, 'row')}`,
  downloadTerms: (n: number) => `Download CSV · ${fmtCount(n, 'term')}`,
  downloadPairs: (n: number) => `Download term × gene · ${fmtCount(n, 'term')}`,
  copiedIds: (n: number) => `Copied ${fmtCount(n, 'gene ID')}`,
  copiedTermIds: (n: number) => `Copied ${fmtCount(n, 'term ID')}`,
  copiedNames: (n: number, none = 0) => `Copied ${fmtCount(n, 'name')}${none ? ` · ${fmtCount(none, 'gene')} ${none === 1 ? 'has' : 'have'} no name` : ''}`,
  copiedCurrent: (n: number, none = 0) => `Copied ${fmtCount(n, 'current ID')}${none ? ` · ${fmtCount(none, 'gene')} ${none === 1 ? 'has' : 'have'} none` : ''}`,
  copiedRows: (n: number) => `Copied ${fmtCount(n, 'row')}`,
  copyBlocked: "Can't copy · clipboard blocked",
  downloaded: (file: string) => `Downloaded ${file}`,
  cantDownload: (file: string, detail: string) => `Can't download ${file} · ${detail}`,
  noGenes: 'No genes',
  // extra sequences
  extraTitle: 'Add extra sequences',
  fasta: 'FASTA file',
  gtf: 'GTF file',
  /** "tdTomato.fa · 1 sequence" */
  fastaLine: (file: string, n: number) => `${file} · ${plural(n, 'sequence')}`,
  constructOrMarker: 'Construct or marker',
  markerHint: 'DE and enrichment mark or skip these',
  noSequences: 'No sequences in this file', // invented
};
