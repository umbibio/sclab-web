// Gene id prefixes as sclab strips them (sclab._gene_annotation.GENE_ID_PREFIXES, 0.5.0.dev98+): one leading prefix that
// GFF3 writers add (Ensembl gene: / transcript:, NCBI gene- / rna- / cds-) is dropped from every gene id sclab reads
// (gtf_genes, gtf_gene_ids, read_gene_table, read_gene_annotation with an id-like id_attr: idLike, dev99) and before it
// compares ids (gene_table_sha's ids, assign_components, attach_gene_info's retry). The app's own readers and the mock
// do the same. And a gene table's columns as sclab picks them (sclab.genomes._pick, 0.5.0.dev99): pickColumn.

export const GENE_ID_PREFIXES = ['gene:', 'gene-', 'transcript:', 'transcript-', 'rna-', 'cds-'] as const;

/** The prefixes as a regex group, for an id-reading regex: `(?:gene:|gene-|…)`. */
export const ID_PREFIX_GROUP = `(?:${GENE_ID_PREFIXES.join('|')})`;
const ID_PREFIX = new RegExp(`^${ID_PREFIX_GROUP}`);

/** `id` without one leading gene id prefix ("gene:ENSG0001" → "ENSG0001"; "rna-gene-x" → "gene-x"). */
export const stripIdPrefix = (id: string) => id.replace(ID_PREFIX, '');

/** A GTF / GFF3 attribute column's gene id (`gene_id "…"`, `ID=…`, `gene_id=…`) without its id prefix: match[1]. For
 *  guessing from a file's head (organisms.ts, genomes.ts' sniffAnnotation). */
export const GENE_ID_RE = new RegExp(`(?:gene_id\\s+"|\\bID=|gene_id=)${ID_PREFIX_GROUP}?([A-Za-z0-9_.:-]+)`);
export const GENE_ID_RE_G = new RegExp(GENE_ID_RE.source, 'g');

/** read_gene_annotation strips an id prefix from an ``id_attr`` that holds ids (sclab dev99 ``_id_like``): ``ID``,
 *  ``Parent`` or a name ending in ``_id``, any case; not ``Name``, ``locus_tag``, ``description``. */
export const idLike = (attr: string) => {
  const a = attr.toLowerCase();
  return a === 'id' || a === 'parent' || a.endsWith('_id');
};

/** A gene table's id / name / description columns, the first found of each (sclab.genomes._TABLE_*_COLUMNS, dev99). */
export const TABLE_ID_COLUMNS = ['gene_id', 'id', 'ID', 'Gene stable ID'] as const;
export const TABLE_NAME_COLUMNS = ['gene_name', 'name', 'symbol', 'Name', 'gene_symbol', 'Gene name'] as const;
export const TABLE_DESCRIPTION_COLUMNS = ['description', 'desc', 'product', 'Gene description'] as const;

const columnKey = (name: string) => name.toLowerCase().replaceAll(' ', '').replaceAll('_', '');

/** sclab's ``_pick``: the first of ``names`` that is one of ``columns`` as written; else the first of them that one is,
 *  ignoring case, spaces and underscores (the first such column); null for none. */
export function pickColumn(columns: readonly string[], names: readonly string[]): string | null {
  const exact = names.find((n) => columns.includes(n));
  if (exact !== undefined) return exact;
  const keys = new Map<string, string>();
  for (const c of columns) if (!keys.has(columnKey(c))) keys.set(columnKey(c), c);
  for (const n of names) {
    const c = keys.get(columnKey(n));
    if (c !== undefined) return c;
  }
  return null;
}
