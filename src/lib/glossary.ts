// Glossary hover (docs/contracts/feedback-2026-12-17-ui.md 1c): the terms the app explains on hover, and the search
// that finds them in a label. The tooltip reads "HVG · highly variable genes", with an optional muted second line (the
// meaning). The texts are Mockups' final ones (docs/contracts/glossary.md) except the entries marked `draft`, which the
// final list does not cover.

export interface GlossaryEntry {
  /** the term as shown in the tooltip's first part ("HVG") */
  term: string;
  /** what it stands for ("highly variable genes") */
  expansion: string;
  /** one muted line: what it means here (optional) */
  meaning?: string;
  /** how it appears in labels; whole words only. Default: the term, case as written, an optional plural "s". */
  match?: RegExp;
  /** the final list does not cover it: the draft text */
  draft?: boolean;
  /** a plain word ("Same", "Unknown"): never found in text (splitTerms, firstTerm); only where a component names it
   *  (glossaryEntry) */
  explicit?: boolean;
}

/** The terms the app explains. Final text unless `draft`. Whole words, case as the UI writes them. */
export const GLOSSARY: GlossaryEntry[] = [
  { term: 'HVG', expansion: 'highly variable genes', meaning: 'Genes that vary most between cells · used for PCA and clustering', match: /\bHVGs?\b/ },
  { term: 'PCA', expansion: 'principal component analysis', meaning: 'Reduces the genes to a few components that keep most of the variation' },
  { term: 'PC', expansion: 'principal component', meaning: 'One axis of the PCA', match: /\bPC\d*\b/ },
  { term: 'UMAP', expansion: 'uniform manifold approximation and projection', meaning: 'A 2D or 3D map where similar cells sit close together' },
  { term: 'DE', expansion: 'differential expression', meaning: 'Genes whose expression differs between groups of cells', match: /\bDE\b/ },
  { term: 'QC', expansion: 'quality control', meaning: 'Checks cells and genes by their counts and filters out poor ones' },
  { term: 'neighbors', expansion: 'k-nearest-neighbor graph', meaning: 'Links each cell to its most similar cells · clustering and UMAP use it', match: /\b(?:kNN|[Nn]eighbors)\b/ },
  { term: 'adj. p', expansion: 'adjusted p-value', meaning: 'p-value corrected for testing many genes', match: /\badj\. p(?:-value)?(?![\w-])/ },
  { term: 'p-value', expansion: 'p-value', meaning: 'Chance of a difference this large if there were none', match: /\bp-value\b/ },
  { term: 'score', expansion: 'test statistic', meaning: 'Ranks the genes · higher comes first', match: /\bscore\b/ },
  { term: '% in group', expansion: 'percent of cells expressing', meaning: "Share of the group's cells with the gene detected", match: /% in group/ },
  { term: 'Library size', expansion: 'total-count normalization', meaning: 'Scales each cell to the same total count' },
  { term: 'Log1p', expansion: 'log(1 + x)', meaning: 'Log of the counts · zeros stay zero' },
  { term: 'Scale', expansion: 'scaling to z-scores', meaning: 'Each gene centered at 0 with unit variance' },
  { term: 'regress out', expansion: 'regress out', meaning: 'Removes the variation explained by a covariate, such as total counts', match: /\b[Rr]egress out\b/ },
  { term: 'batch', expansion: 'batch', meaning: 'Cells processed together · can differ for technical reasons', match: /\b[Bb]atch(?:es)?\b/ },
  { term: 'Polar', expansion: 'polar order', meaning: 'Orders cells by angle around a center · for cycles' },
  { term: 'Zero center', expansion: 'zero center', meaning: 'Shifts each gene to mean 0 before PCA', match: /\b[Zz]ero center\b/ },
  { term: 'equalize depth', expansion: 'depth equalization', meaning: "Thins deeper samples' counts down to the shallowest one's depth", match: /\b[Ee]qualize depth\b/ },
  { term: 'h5ad', expansion: 'AnnData file', meaning: 'One file with the matrix, cell and gene tables' },
  { term: 'Zarr', expansion: 'Zarr folder', meaning: 'AnnData stored as a folder of chunks', match: /\b[Zz]arr\b/ },
  { term: 'mtx', expansion: '10x matrix folder', meaning: 'Matrix, barcodes and features files from Cell Ranger' },
  // docs/contracts/gene-info.md §4 (final)
  { term: 'GFF/GTF', expansion: 'gene annotation file', meaning: 'Gene positions and attributes for a genome', match: /\bGFF\/GTF\b/ },
  { term: 'feature type', expansion: 'feature type', meaning: 'The kind of record, such as gene or mRNA', match: /\b[Ff]eature type\b/ },
  { term: 'attribute', expansion: 'attribute', meaning: 'A named field on each record, such as ID or Name', match: /\b[Aa]ttributes?\b/ },
  // docs/contracts/datasets-files-pages.md §3 (final)
  { term: 'restore point', expansion: 'restore point', meaning: 'A saved copy of the data before a step · lets you go back to it', match: /\b[Rr]estore points?\b/ },
  { term: 'fingerprint', expansion: 'fingerprint', meaning: "A short code computed from a file's contents · tells copies and changed files apart", match: /\b[Ff]ingerprints?\b/ },
  // docs/contracts/dataset-info.md §7 (final)
  { term: 'ontology ID', expansion: 'ontology ID', meaning: 'A standard ID for a term, such as UBERON:0002048 for lung', match: /\b[Oo]ntology IDs?\b/ },
  { term: 'accession', expansion: 'accession', meaning: 'The ID of a dataset in a public archive, such as GEO or SRA', match: /\b[Aa]ccessions?\b/ },
  { term: 'annotation release', expansion: 'annotation release', meaning: 'The version of the gene annotation used, such as Ensembl 116', match: /\b[Aa]nnotation release\b/ },
  { term: 'assay', expansion: 'assay', meaning: "The method used to measure the cells, such as 10x 3' v3", match: /\b[Aa]ssays?\b/ },
  { term: 'suspension type', expansion: 'suspension type', meaning: 'Whole cells or nuclei', match: /\b[Ss]uspension type\b/ },
  { term: 'donor', expansion: 'donor', meaning: 'The individual the sample came from', match: /\b[Dd]onors?\b/ },
  { term: 'development stage', expansion: 'development stage', meaning: "The donor's age or stage", match: /\b[Dd]evelopment stage\b/ },
  { term: 'batch columns', expansion: 'batch columns', meaning: 'Cell columns that mark technical batches', match: /\b[Bb]atch columns\b/ },
  { term: 'CELLxGENE', expansion: 'CELLxGENE', meaning: 'A public single-cell data portal and its metadata standard', match: /\bCELLxGENE\b/ },
  // docs/contracts/genomes.md §9 (final)
  { term: 'taxon ID', expansion: 'taxon ID', meaning: "The species' number in NCBI Taxonomy, such as 9606 for human", match: /\b[Tt]axon IDs?\b/ },
  { term: 'assembly', expansion: 'assembly', meaning: 'A genome sequence version, such as GRCh38', match: /\b[Aa]ssembl(?:y|ies)\b/ },
  { term: 'strain', expansion: 'strain', meaning: 'A genetic variant within a species, such as ME49', match: /\b[Ss]trains?\b/ },
  { term: 'gene ID pattern', expansion: 'gene ID pattern', meaning: "How a genome's gene IDs start · used to guess the genome", match: /\b[Gg]ene ID patterns?\b/ },
  // split-genomes.md §7 (final)
  { term: 'genome prefix', expansion: 'genome prefix', meaning: 'Text before each gene ID that names its genome · added when genomes share one reference', match: /\b[Gg]enome prefix(es)?\b/ },
  { term: 'extra sequences', expansion: 'extra sequences', meaning: 'Genes of no genome, such as a marker or a construct · gene info skips them', match: /\b[Ee]xtra sequences?\b/ },
  // time-and-pca-steps.md §0 (final)
  { term: 'periodic', expansion: 'periodic time', meaning: 'A time that wraps · the end meets the start', match: /\b[Pp]eriodic\b/ },
  { term: 'cosinor', expansion: 'cosinor test', meaning: 'Fits a cosine wave to each gene along a periodic time · tests the fit', match: /\b[Cc]osinor\b/ },
  { term: 'Harmonics', expansion: 'harmonics', meaning: 'Waves per cycle the fit can use · 1 is a single cosine', match: /\b[Hh]armonics\b/ },
  { term: 'Amplitude', expansion: 'amplitude', meaning: 'Half the swing of the fitted wave, in log expression', match: /\b[Aa]mplitude\b/ },
  { term: 'Peak time', expansion: 'peak time', meaning: "Time at which the gene's fit is highest", match: /\b[Pp]eak time\b/ },
  { term: 'gene tag', expansion: 'gene tag', meaning: 'A true/false gene column · usable as a gene subset', match: /\b[Gg]ene tags?\b/ },
  { term: 'Bandwidth', expansion: 'kernel bandwidth', meaning: 'Width of the smoothing, as a fraction of the time range', match: /\bBandwidth\b/ },
  { term: 'zone', expansion: 'zone', meaning: 'Cells around one density peak, between two valleys', match: /\b[Zz]ones?\b/ },
  { term: 'real time', expansion: 'real time', meaning: 'Pseudotime rescaled so that equal spans hold equal numbers of cells', match: /\b[Rr]eal time\b/ },
  { term: 'Onset / Offset', expansion: 'onset / offset', meaning: 'Where the trend crosses half its peak height, before and after the peak', match: /\b(?:Onset|Offset)\b/ },
  { term: 'PC subset', expansion: 'PC subset', meaning: 'The principal components later steps use', match: /\bPC subset\b/ },
  { term: 'loading', expansion: 'loading', meaning: "A gene's weight in a principal component", match: /\b[Ll]oadings?\b/ },
  // specs gene-aliases.md §8 (final): plain words, explicit only (the Gene IDs headers, Info › Alignment › Gene info)
  { term: 'Same', expansion: 'same ID', meaning: 'The ID is the same in the gene info release', explicit: true },
  { term: 'Renamed', expansion: 'renamed ID', meaning: 'The gene has another ID in the gene info release · the dataset keeps its own', explicit: true },
  { term: 'Ambiguous', expansion: 'ambiguous ID', meaning: 'The old ID maps to several current genes · left without a name', explicit: true },
  { term: 'Unknown', expansion: 'unknown ID', meaning: 'The ID is not in the gene info release or its alias table', explicit: true },
  { term: 'alias table', expansion: 'gene alias table', meaning: 'Old gene IDs and the current ID of each', match: /\b[Aa]lias tables?\b/ },
  { term: 'Aligned to', expansion: 'alignment release', meaning: "The annotation release the reads were aligned to · its IDs are the dataset's", explicit: true },
  // not in the final list: the draft texts (docs/contracts/glossary.md)
  { term: 'Leiden', expansion: 'Leiden clustering', meaning: 'Groups the cells of the neighbor graph into clusters', match: /\bLeidens?\b/, draft: true },
  { term: 'Resolution', expansion: 'clustering resolution', meaning: 'Higher gives more, smaller clusters', draft: true },
  { term: 'logFC', expansion: 'log fold change', meaning: 'How much higher (positive) or lower a gene is in the group than in the reference', draft: true },
  { term: 'pseudobulk', expansion: 'pseudobulk', meaning: 'Sums counts per sample and group, then tests samples, not cells', match: /\b[Pp]seudobulk\b/, draft: true },
  { term: 'CPM', expansion: 'counts per million', meaning: 'Counts scaled so each cell totals one million', draft: true },
  { term: 'doublet', expansion: 'doublet', meaning: 'Two cells captured as one barcode', match: /\b[Dd]oublets?\b/, draft: true },
  { term: 'BBKNN', expansion: 'batch-balanced k-nearest neighbors', meaning: 'Neighbors found within each batch, then joined', draft: true },
  { term: 'pseudotime', expansion: 'pseudotime', meaning: "Each cell's position along a path, from start to end", match: /\b[Pp]seudotime\b/, draft: true },
  { term: 'principal curve', expansion: 'principal curve', meaning: 'A smooth curve through the middle of the cells', match: /\b[Pp]rincipal curve\b/, draft: true },
  { term: 'SNR', expansion: 'signal-to-noise ratio', meaning: 'How clearly a gene follows the pseudotime', draft: true },
  { term: 'Roughness', expansion: 'roughness penalty', meaning: 'Higher gives smoother fits', draft: true },
  { term: 'scType', expansion: 'scType', meaning: 'Cell type scores from a marker gene file', draft: true },
  { term: 'CellTypist', expansion: 'CellTypist', meaning: 'Cell types from a trained model', draft: true },
  { term: 'Ensembl ID', expansion: 'Ensembl gene ID', meaning: 'A stable gene ID (ENSG…) instead of a gene symbol', match: /\bEnsembl IDs?\b/, draft: true },
  { term: 'Kernel limit', expansion: 'kernel memory limit', meaning: "The kernel's limit · else the machine's memory, shared", draft: true },
  { term: 'barcode', expansion: 'cell barcode', meaning: "The cell's ID from sequencing · names each cell", match: /\b[Bb]arcodes?\b/, draft: true },
];

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const patternOf = (e: GlossaryEntry): RegExp => e.match ?? new RegExp(`\\b${escape(e.term)}s?\\b`);

/** The entry of a term ("HVG"), or undefined. */
export const glossaryEntry = (term: string, list: readonly GlossaryEntry[] = GLOSSARY): GlossaryEntry | undefined =>
  list.find((e) => e.term === term);

/** The tooltip's first line: "HVG · highly variable genes". */
export const glossaryLine = (e: GlossaryEntry): string => `${e.term} · ${e.expansion}`;

/** The whole tooltip as plain text (a native title, a label): the line, then the meaning after " · ". */
export const glossaryTitle = (e: GlossaryEntry): string => (e.meaning ? `${glossaryLine(e)} · ${e.meaning}` : glossaryLine(e));

export type GlossarySegment = { text: string; entry?: GlossaryEntry };

/** `text` cut into plain runs and glossary terms, in order (the earliest match wins; a term found inside another's
 *  match is not). */
export function splitTerms(text: string, list: readonly GlossaryEntry[] = GLOSSARY): GlossarySegment[] {
  const out: GlossarySegment[] = [];
  let rest = text;
  while (rest) {
    let best: { at: number; len: number; entry: GlossaryEntry } | null = null;
    for (const e of list) {
      if (e.explicit) continue;
      const m = patternOf(e).exec(rest);
      if (m && m[0] && (!best || m.index < best.at || (m.index === best.at && m[0].length > best.len))) best = { at: m.index, len: m[0].length, entry: e };
    }
    if (!best) {
      out.push({ text: rest });
      break;
    }
    if (best.at > 0) out.push({ text: rest.slice(0, best.at) });
    out.push({ text: rest.slice(best.at, best.at + best.len), entry: best.entry });
    rest = rest.slice(best.at + best.len);
  }
  return out;
}

/** The first glossary term in `text` (a button's or header's label), or undefined. */
export const firstTerm = (text: string, list: readonly GlossaryEntry[] = GLOSSARY): GlossaryEntry | undefined =>
  splitTerms(text, list).find((s) => s.entry)?.entry;
