// Gene id prefixes as sclab strips them (sclab._gene_annotation.GENE_ID_PREFIXES, 0.5.0.dev98): one leading prefix that
// GFF3 writers add (Ensembl gene: / transcript:, NCBI gene- / rna- / cds-) is dropped from every gene id sclab reads
// (gtf_genes, gtf_gene_ids, read_gene_table, read_gene_annotation with any id_attr) and before it compares ids
// (gene_table_sha's ids, assign_components, attach_gene_info's retry). The app's own readers and the mock do the same.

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
