// The Genomes page's reference library (docs/contracts/genomes.md, "Reference library"): references (one or more
// genomes, each an assembly of the registry with an annotation release, plus extra sequences such as markers), gene
// sets (QC, enrichment), their summaries, checks, the registry's migration into references, Export / Import, and the
// page's strings. Pure: no Svelte, no backend (scripts/test-references.mjs).
//
// STAND-IN (sclab batch 1): references live app-side in exactly the shape sclab's registry `references` section will
// take ({"id","name","components":[{"genome","annotation"}],"extras":[{"id","name","flag","genes"}]}); checkReference
// stands in for `assign_components`, a component's gene count (the gene table's rows) for `assign_summary`.
// STAND-IN (sclab batch 2): gene sets live app-side in exactly the shape of `sclab.gene_sets` (a set has all six keys
// {"id","name","kind","component","genes","source"}, component null when none; a collection
// {"id","name","component"?,"source","sets"}; unknown keys refused: geneSetShapeError stands in for `validate`);
// parseGeneList and matchGenes mirror `parse_gene_list` and `match`. GO collections (ids "go:BP", "go:BP:<gaf>", set ids
// GO ids) wait for `read_gaf` / `go_collections`: GAF/OBO import is off.
import { forSclab, genomeById, annotationById, organismById, planImport, applyImport, type GenomesDoc, type Registry, type ResolvedGenome } from './genomes.ts';

// ---------------------------------------------------------------- the shapes (sclab's, unchanged)

/** A genome of a reference: a registry genome (assembly) and its annotation release (null: none chosen yet, e.g. a
 *  migrated genome without a release). */
export interface Component {
  genome: string;
  annotation: string | null;
}

/** Extra sequences (a FASTA, optionally a GTF): their gene ids; `flag` "marker" / "construct" (DE and enrichment mark or
 *  skip these), null for plain extra sequences. */
export interface Extra {
  id: string;
  /** null when left out (sclab: name, flag and genes may be omitted; null, null and []) */
  name: string | null;
  flag: 'marker' | 'construct' | null;
  genes: string[];
}

export interface Reference {
  id: string;
  name: string;
  components: Component[];
  extras: Extra[];
}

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

// ---------------------------------------------------------------- the app's document (stand-in storage)

/** A gene table's row count and an example ID (STAND-IN for sclab's `assign_summary`), by its Files path. */
export interface TableInfo {
  genes: number;
  example: string;
}

/** The files extra sequences were read from (shown in the Assembly column). */
export interface ExtraFile {
  fasta: string;
  gtf?: string | null;
}

/** What the app keeps (localStorage): the references and gene sets in sclab's shapes; `tables`, `extra_files` and
 *  `set_rules` are the app's own (never sent to sclab): `set_rules` keeps a custom set's list as typed (with its "MT-*"
 *  prefix rules, for the rule column and Edit), while the set's `genes` hold what the rules matched.
 *  `migrated`: the registry's user entries were turned into references once. */
export interface LibraryDoc {
  version: 1;
  references: Reference[];
  gene_sets: GeneSetItem[];
  tables: Record<string, TableInfo>;
  extra_files: Record<string, ExtraFile>;
  set_rules: Record<string, string[]>;
  migrated?: boolean;
}

export const emptyLibrary = (): LibraryDoc => ({ version: 1, references: [], gene_sets: [], tables: {}, extra_files: {}, set_rules: {} });

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

const SET_KEYS = ['id', 'name', 'kind', 'component', 'genes', 'source'];
const COLLECTION_KEYS = ['id', 'name', 'component', 'source', 'sets'];
const GAF_KEYS = ['kind', 'gaf', 'go_release', 'namespace', 'term'];
const text = (o: Record<string, unknown>, k: string, optional = false) => (optional && o[k] == null) || (typeof o[k] === 'string' && (optional || !!o[k]));

function sourceError(v: unknown, inSet: boolean): string {
  if (!isObj(v)) return REF_TEXT.notGeneSet;
  if (v.kind === 'custom') return Object.keys(v).length === 1 ? '' : REF_TEXT.unknownKey(unknownKey(v, ['kind']));
  if (v.kind !== 'gaf') return REF_TEXT.notGeneSet;
  const keys = inSet ? GAF_KEYS : GAF_KEYS.filter((k) => k !== 'term');
  const k = unknownKey(v, keys);
  if (k) return REF_TEXT.unknownKey(k);
  const miss = keys.find((x) => !(x in v));
  if (miss) return REF_TEXT.missingKey(miss);
  if (!text(v, 'gaf', true) || !text(v, 'go_release', true) || !['BP', 'MF', 'CC'].includes(v.namespace as string)) return REF_TEXT.notGeneSet;
  return inSet && !text(v, 'term') ? REF_TEXT.notGeneSet : '';
}

function setError(v: unknown): string {
  if (!isObj(v)) return REF_TEXT.notGeneSet;
  const miss = SET_KEYS.find((k) => !(k in v));
  if (miss) return REF_TEXT.missingKey(miss);
  const k = unknownKey(v, SET_KEYS);
  if (k) return REF_TEXT.unknownKey(k);
  if (!text(v, 'id') || !text(v, 'name') || !text(v, 'component', true) || (v.kind !== 'qc' && v.kind !== 'enrichment')) return REF_TEXT.notGeneSet;
  if (!Array.isArray(v.genes) || !v.genes.every((g) => typeof g === 'string')) return REF_TEXT.notGeneSet;
  return sourceError(v.source, true);
}

/** A gene set's or collection's shape problem as `sclab.gene_sets.validate` refuses it ('' fine): all six keys of a
 *  set (component null when none), a collection's component optional, unknown keys refused, a set id once per
 *  collection. */
export function geneSetShapeError(v: unknown): string {
  if (!isObj(v) || !('sets' in v)) return setError(v);
  const miss = COLLECTION_KEYS.find((k) => k !== 'component' && !(k in v));
  if (miss) return REF_TEXT.missingKey(miss);
  const k = unknownKey(v, COLLECTION_KEYS);
  if (k) return REF_TEXT.unknownKey(k);
  if (!text(v, 'id') || !text(v, 'name') || !text(v, 'component', true) || !Array.isArray(v.sets)) return REF_TEXT.notGeneSet;
  const e = sourceError(v.source, false);
  if (e) return e;
  const seen = new Set<string>();
  for (const x of v.sets) {
    const ex = setError(x);
    if (ex) return ex;
    const id = (x as GeneSet).id;
    if (seen.has(id)) return REF_TEXT.setIdTwice(id);
    seen.add(id);
  }
  return '';
}

/** A gene set or collection read back (null: refused, see geneSetShapeError). */
export function readGeneSetItem(v: unknown): GeneSetItem | null {
  return geneSetShapeError(v) ? null : (structuredClone(v) as GeneSetItem);
}

const REF_KEYS = ['id', 'name', 'components', 'extras'];
const COMP_KEYS = ['genome', 'annotation'];
const EXTRA_KEYS = ['id', 'name', 'flag', 'genes'];
const unknownKey = (o: Record<string, unknown>, keys: string[]) => Object.keys(o).find((k) => !keys.includes(k)) ?? '';

/** A reference's shape problem as sclab's load() refuses it ('' fine): unknown keys are rejected; extras may leave out
 *  name, flag and genes. */
export function referenceShapeError(v: unknown): string {
  if (!isObj(v) || typeof v.id !== 'string' || !v.id) return REF_TEXT.notLibrary;
  const k = unknownKey(v, REF_KEYS);
  if (k) return REF_TEXT.unknownKey(k);
  for (const c of Array.isArray(v.components) ? v.components : []) {
    if (!isObj(c) || typeof c.genome !== 'string' || !c.genome) return REF_TEXT.notLibrary;
    const kc = unknownKey(c, COMP_KEYS);
    if (kc) return REF_TEXT.unknownKey(kc);
  }
  for (const x of Array.isArray(v.extras) ? v.extras : []) {
    if (!isObj(x) || typeof x.id !== 'string' || !x.id) return REF_TEXT.notLibrary;
    const kx = unknownKey(x, EXTRA_KEYS);
    if (kx) return REF_TEXT.unknownKey(kx);
  }
  return '';
}

/** A reference read back (null: refused, see referenceShapeError); an extra's missing name, flag, genes: null, null, []. */
export function readReference(v: unknown): Reference | null {
  if (referenceShapeError(v)) return null;
  const o = v as Record<string, unknown>;
  const components = (Array.isArray(o.components) ? (o.components as Record<string, unknown>[]) : []).map((c) => ({
    genome: c.genome as string,
    annotation: typeof c.annotation === 'string' && c.annotation ? c.annotation : null,
  }));
  const extras = (Array.isArray(o.extras) ? (o.extras as Record<string, unknown>[]) : []).map((x) => ({
    id: x.id as string,
    name: typeof x.name === 'string' ? x.name : null,
    flag: (x.flag === 'marker' || x.flag === 'construct' ? x.flag : null) as Extra['flag'],
    genes: strs(x.genes),
  }));
  return { id: o.id as string, name: typeof o.name === 'string' ? o.name : (o.id as string), components, extras };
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
  const assembly = g ? g.name : c.genome;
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
  const nm = r.extras.filter((x) => x.flag).length;
  const nx = r.extras.length - nm;
  if (nm) parts.push(plural(nm, 'marker'));
  if (nx) parts.push(plural(nx, 'extra sequence'));
  return parts.join(' + ');
}

/** A component's gene count (STAND-IN for sclab's `assign_summary`: the gene table's row count; null unknown). */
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

/** STAND-IN (sclab batch 1) for `assign_summary`'s rows: one per component in reference order (genomes, then extras),
 *  then one for the unassigned; n_genes the gene table's rows (an extra's genes), null unknown; fraction of the known
 *  total. */
export interface SummaryRow {
  component: string | null;
  kind: 'genome' | 'extra' | null;
  n_genes: number | null;
  fraction: number | null;
}

export function assignSummary(reg: Registry, r: Reference, tables: Record<string, TableInfo>): SummaryRow[] {
  const rows: SummaryRow[] = [
    ...r.components.map((c) => ({ component: c.genome, kind: 'genome' as const, n_genes: componentGenes(reg, c, tables), fraction: null })),
    ...r.extras.map((x) => ({ component: x.id, kind: 'extra' as const, n_genes: x.genes.length, fraction: null })),
    { component: null, kind: null, n_genes: 0, fraction: null },
  ];
  const total = rows.reduce((a, x) => a + (x.n_genes ?? 0), 0);
  return rows.map((x) => ({ ...x, fraction: x.n_genes != null && total ? x.n_genes / total : null }));
}

// ---------------------------------------------------------------- checks (STAND-IN for sclab's assign_components)

/** A reference's problems: a genome twice; an extra gene id twice (among the extras, or an id of a component's gene
 *  table when `tableIds` gives them). [] fine. */
export function checkReference(reg: Registry, r: Reference, tableIds?: ReadonlySet<string>): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const c of r.components) {
    if (seen.has(c.genome)) out.push(REF_TEXT.genomeTwice(genomeById(reg, c.genome)?.name ?? c.genome));
    seen.add(c.genome);
  }
  for (const x of r.extras) if (seen.has(x.id)) out.push(REF_TEXT.extraIsGenome(x.id));
  const ids = new Set<string>();
  for (const x of r.extras)
    for (const g of x.genes) {
      if (ids.has(g) || tableIds?.has(g)) out.push(REF_TEXT.geneTwice(g));
      ids.add(g);
    }
  return out;
}

// ---------------------------------------------------------------- files

/** A FASTA's sequence names (each header's first word). */
export function fastaNames(text: string): string[] {
  const out: string[] = [];
  for (const l of text.split(/\r?\n/)) if (l.startsWith('>')) out.push(l.slice(1).trim().split(/\s+/)[0] ?? '');
  return out.filter(Boolean);
}

/** An annotation's gene ids, in order, once each (sclab's gtf_gene_ids): a GTF's every row's gene_id (construct GTFs
 *  often have only exons); a GFF3's gene features' ID=. */
export function gtfGeneIds(text: string): string[] {
  const out = new Set<string>();
  for (const l of text.split(/\r?\n/)) {
    if (!l || l.startsWith('#')) continue;
    const c = l.split('\t');
    if (c.length < 9) continue;
    const gtf = /gene_id\s+"([^"]+)"/.exec(c[8]);
    if (gtf) {
      out.add(gtf[1]);
      continue;
    }
    const gff = c[2] === 'gene' ? /(?:^|;)\s*ID=(?:gene:)?([^;\s]+)/.exec(c[8]) : null;
    if (gff) out.add(gff[1]);
  }
  return [...out];
}

// ---------------------------------------------------------------- gene sets

/** A gene list as typed or read from a file (mirrors `sclab.gene_sets.parse_gene_list`): split on whitespace, commas,
 *  semicolons or newlines, `#` starts a comment to the end of its line; repeats dropped, the first kept. */
export function parseGeneList(text: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const line of String(text ?? '').split(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/)) {
    const body = line.split('#')[0];
    for (const t of body.split(/[\s,;]+/)) {
      if (!t || seen.has(t)) continue;
      seen.add(t);
      out.push(t);
    }
  }
  return out;
}

/** A version suffix ("ENSG00000141510.17" → "ENSG00000141510"; GENCODE's "….15_PAR_Y" → "…_PAR_Y"), as sclab strips it. */
export const stripVersion = (id: string) => id.replace(/\.\d+(_PAR_Y)?$/, '$1');

/** Which `varNames` a gene list names, versions stripped on both sides (mirrors `sclab.gene_sets.match`): `matched` the
 *  varNames entries in their order, `unmatched` the list's genes naming none, in its order. */
export function matchGenes(genes: readonly string[], varNames: readonly string[]): { matched: string[]; unmatched: string[] } {
  const g = new Set(genes.map((x) => stripVersion(String(x))));
  const n = new Set(varNames.map((x) => stripVersion(String(x))));
  return {
    matched: varNames.map(String).filter((x) => g.has(stripVersion(x))),
    unmatched: genes.map(String).filter((x) => !n.has(stripVersion(x))),
  };
}

/** A component's gene table read for the checks: each row's ID and name (names '' when the table has none). */
export interface GeneIndex {
  ids: string[];
  names: string[];
}

/** A gene table (TSV with a header; the first column the ID; a Name / gene_name / symbol column the name). */
export function geneIndexOf(text: string): GeneIndex {
  const lines = text.split(/\r?\n/).filter(Boolean);
  const head = (lines.shift() ?? '').split('\t');
  const ni = head.findIndex((h) => /^(name|gene_name|gene_symbol|symbol)$/i.test(h.trim()));
  const ids: string[] = [];
  const names: string[] = [];
  for (const l of lines) {
    const c = l.split('\t');
    ids.push(c[0] ?? '');
    names.push(ni > 0 ? (c[ni] ?? '') : '');
  }
  return { ids, names };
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

const isRule = (t: string) => t.endsWith('*') && t.length > 1;

/** A set's entries checked against its component's gene table: plain entries as `matchGenes` against the table's IDs
 *  and names; "X*" (app-side, sclab has no prefix rules) expands to the genes whose name, or ID, starts with X. No table:
 *  plain entries are kept unchecked, prefix rules can't expand. */
export function checkGenes(entries: readonly string[], index: GeneIndex | null): GeneCheck {
  const prefixes = entries.filter(isRule).map((t) => t.slice(0, -1));
  const plain = entries.filter((t) => !isRule(t));
  const out = new Set<string>();
  const missing: string[] = [];
  const kept: string[] = [];
  if (!index) {
    for (const t of plain) out.add(t);
    return { n: out.size, genes: [...out], kept: [...plain], missing: entries.filter(isRule), prefixes };
  }
  const unmatched = new Set(matchGenes(plain, [...index.ids, ...index.names.filter(Boolean)]).unmatched);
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

export function exportLibrary(doc: LibraryDoc, refs: readonly Reference[], user: GenomesDoc): LibraryExport {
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
  const sets = doc.gene_sets.filter((s) => !!s.component && genomes.has(s.component));
  return {
    format: 'sclab-genomes',
    version: 1,
    references: refs.map((r) => structuredClone(r)),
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
}

/** Import's ask: the file's references, those already in the library. A file that isn't one throws
 *  ("Not a genomes file"). */
export function planLibraryImport(name: string, text: string, doc: LibraryDoc): LibraryImport {
  const raw = JSON.parse(text) as unknown;
  if (!isObj(raw) || raw.format !== 'sclab-genomes' || !Array.isArray(raw.references)) throw new Error(REF_TEXT.notLibrary);
  for (const r of raw.references) {
    const e = referenceShapeError(r);
    if (e) throw new Error(e);
  }
  for (const g of Array.isArray(raw.gene_sets) ? raw.gene_sets : []) {
    const e = geneSetShapeError(g);
    if (e) throw new Error(e);
  }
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
  const have = new Set(doc.references.map((r) => r.id));
  return { file: name, refs, dups: refs.filter((r) => have.has(r.id)).map((r) => r.id), data };
}

/** Import: Skip duplicates (the library's copies stay) or Replace (the file's win); their registry entries added (a
 *  conflict: Replace takes the file's). */
export function applyLibraryImport(
  plan: LibraryImport,
  doc: LibraryDoc,
  user: GenomesDoc,
  mode: 'skip' | 'replace',
  now: number,
): { doc: LibraryDoc; user: GenomesDoc; imported: number; skipped: number; replaced: number } {
  const dups = new Set(plan.dups);
  const incoming = plan.refs.filter((r) => mode === 'replace' || !dups.has(r.id));
  const byId = new Map(incoming.map((r) => [r.id, r]));
  const references = doc.references.map((r) => byId.get(r.id) ?? r);
  for (const r of incoming) if (!doc.references.some((x) => x.id === r.id)) references.push(r);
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
  return {
    doc: { ...doc, references, gene_sets, extra_files, set_rules },
    user: nextUser,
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
  /** the Download row while no download source exists (the spec has no such state) */
  needsSclab: 'Needs sclab update', // invented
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
  geneTwice: (id: string) => `Gene ID used twice · ${id}`, // invented
  extraIsGenome: (id: string) => `Extra id is a genome id · ${id}`, // invented
  unknownKey: (k: string) => `Unknown key · ${k}`, // invented
  missingKey: (k: string) => `Missing key · ${k}`, // invented
  setIdTwice: (id: string) => `Set id used twice · ${id}`, // invented
  notGeneSet: 'Not a gene set', // invented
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
  savedSet: (name: string, n: number) => `Saved ${name} · ${plural(n, 'gene')}`,
  addedSet: (name: string, n: number) => `Added ${name} · ${plural(n, 'gene')}`,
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
