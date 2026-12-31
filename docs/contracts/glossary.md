# Glossary hover: term list and texts

**Status: FINAL** for the rows marked "final" (Mockups, 2026-12-17, `sclab-web-mockups/layouts/tips-glossary-final.md`);
rows marked "draft" are not in the final list and keep the first draft's text. Terms were found in the app's UI strings
(src/lib) and in the sclab step and param labels the panels show (sclab 6ce9229, `examples/processor_steps`). The tooltip
shows "<term> · <expansion>" and, muted, the meaning. The registry is `GLOSSARY` in src/lib/glossary.ts: every final
row, plus the draft rows that are specific names (Leiden, Resolution, logFC, pseudobulk, CPM, doublet, BBKNN, pseudotime,
principal curve, SNR, Roughness, scType, CellTypist, Ensembl ID, barcode). Not registered (plain words or option
values, no label to attach to): wilcoxon / t-test / logreg, total counts / n genes,
counts / lognorm / scaled, scrublet / scDblFinder / doubletdetection, Integration, harmony / rPCA / CCA, embedding,
N top genes, seurat / seurat_v3 / cell_ranger.

Wired in: step panels (title, param labels), result names (DE), table headers (DataGrid: DE table "adj. p", "score",
"logFC", "% in group"; Cells and Genes columns), the picker's file-type hints, the Export dialog's file type, the Merge
dialog's "Equalize depth". Not wired: plot axes ("PC1"; canvas), layer roles. First appearance per panel underlines;
headers and controls show the tooltip on hover without an underline.

| Term | Expansion | One-line meaning | Text | Where it shows |
| --- | --- | --- | --- | --- |
| HVG | highly variable genes | Genes that vary most between cells · used for PCA and clustering | final | Preprocess: "HVG methods", "HVG combine", "Keep only HVGs"; size check notice |
| PCA | principal component analysis | Reduces the genes to a few components that keep most of the variation | final | step PCA; plot axes "PC1"; "Use representation" options |
| PC | principal component | One axis of the PCA | final | plot axes "PC1", "PC2" |
| UMAP | uniform manifold approximation and projection | A 2D or 3D map where similar cells sit close together | final | step UMAP; plot data "X_umap"; workflow slots "UMAP · integrated" |
| DE | differential expression | Genes whose expression differs between groups of cells | final | result names "DE · leiden · wilcoxon"; step chip "DE"; Keep only HVGs tooltip |
| QC | quality control | Checks cells and genes by their counts and filters out poor ones | final | step QC; size check after QC |
| neighbors | k-nearest-neighbor graph | Links each cell to its most similar cells · clustering and UMAP use it | final | step Neighbors, "N neighbors", "Needs PCA" |
| Leiden | Leiden clustering | Groups the cells of the neighbor graph into clusters | draft | step Cluster, column "leiden" |
| Resolution | clustering resolution | Higher gives more, smaller clusters | draft | Cluster |
| logFC | log fold change | How much higher (positive) or lower a gene is in the group than in the reference | draft | DE table, volcano x axis |
| adj. p | adjusted p-value | p-value corrected for testing many genes | final | DE table "adj. p-value", volcano |
| p-value | p-value | Chance of a difference this large if there were none | final | DE table |
| score | test statistic | Ranks the genes · higher comes first | final | DE table |
| % in group | percent of cells expressing | Share of the group's cells with the gene detected | final | DE table, dot plot |
| wilcoxon / t-test / logreg | Wilcoxon rank-sum test / Welch's t-test / logistic regression | Cell-level DE tests | draft | DE "Method" |
| pseudobulk | pseudobulk | Sums counts per sample and group, then tests samples, not cells | draft | DE methods "pseudobulk_*", server setup "Pseudobulk DE · limma" |
| CPM | counts per million | Counts scaled so each cell totals one million | draft | normalization notes, Layer roles |
| Library size | total-count normalization | Scales each cell to the same total count | final | Preprocess "Normalization" |
| Log1p | log(1 + x) | Log of the counts · zeros stay zero | final | Preprocess "Log1p", layer names "…log1p" |
| Scale | scaling to z-scores | Each gene centered at 0 with unit variance | final | Preprocess "Scale" |
| regress out | regress out | Removes the variation explained by a covariate, such as total counts | final | Preprocess "Regress out total counts", "Regress out n genes" |
| total counts / n genes | total counts / genes detected | Counts per cell / genes with any count per cell | draft | QC columns `total_counts`, `n_genes_by_counts` |
| counts / lognorm / scaled | raw counts / log-normalized / scaled | What a matrix holds · steps pick the right one | draft | Layer roles |
| doublet | doublet | Two cells captured as one barcode | draft | Doublet detection, Combine calls, "Drop doublets" |
| scrublet / scDblFinder / doubletdetection | doublet detection methods | Score each cell's chance of being a doublet | draft | Doublet detection "Flavor", Combine calls |
| batch | batch | Cells processed together · can differ for technical reasons | final | "Group by batch", Integration, merge's sample label |
| Integration | batch integration | Aligns batches so the same cell types overlap | draft | step Integration |
| harmony / rPCA / CCA | Harmony / reciprocal PCA / canonical correlation analysis | Integration methods | draft | Integration "Flavor" |
| BBKNN | batch-balanced k-nearest neighbors | Neighbors found within each batch, then joined | draft | Neighbors "Group by batch" |
| embedding | embedding | Coordinates of the cells in a reduced space (PCA, UMAP) | draft | plot data, "Use representation" |
| pseudotime | pseudotime | Each cell's position along a path, from start to end | draft | Guided Pseudotime |
| principal curve | principal curve | A smooth curve through the middle of the cells | draft | Guided Pseudotime "Order" |
| Polar | polar order | Orders cells by angle around a center · for cycles | final | Guided Pseudotime "Order" |
| SNR | signal-to-noise ratio | How clearly a gene follows the pseudotime | draft | Guided Pseudotime fits |
| Roughness | roughness penalty | Higher gives smoother fits | draft | Guided Pseudotime fits |
| scType | scType | Cell type scores from a marker gene file | draft | step "Cell type (scType)" |
| CellTypist | CellTypist | Cell types from a trained model | draft | plugin step |
| N top genes | number of top genes | How many HVGs to keep | draft | Preprocess |
| seurat / seurat_v3 / cell_ranger | HVG methods | Ways to pick highly variable genes | draft | Preprocess "HVG methods" |
| Zero center | zero center | Shifts each gene to mean 0 before PCA | final | UMAP / PCA |
| barcode | cell barcode | The cell's ID from sequencing · names each cell | draft | Cells table, Attach Metadata, Export cells table |
| Ensembl ID | Ensembl gene ID | A stable gene ID (ENSG…) instead of a gene symbol | draft | merge preview |
| equalize depth | depth equalization | Thins deeper samples' counts down to the shallowest one's depth | final | Merge |
| h5ad | AnnData file | One file with the matrix, cell and gene tables | final | open, export, picker hints |
| Zarr | Zarr folder | AnnData stored as a folder of chunks | final | open, export, picker hints |
| mtx | 10x matrix folder | Matrix, barcodes and features files from Cell Ranger | final | open, export, picker hints |
| GFF/GTF | gene annotation file | Gene positions and attributes for a genome | final | Make gene table, Attach gene info "From GFF/GTF…" (gene-info.md §4) |
| feature type | feature type | The kind of record, such as gene or mRNA | final | Make gene table "Feature type" (gene-info.md §4) |
| attribute | attribute | A named field on each record, such as ID or Name | final | Make gene table "ID from", "Columns" (gene-info.md §4) |
| restore point | restore point | A saved copy of the data before a step · lets you go back to it | final | Datasets page "Restore points" (datasets-files-pages.md §3) |
| fingerprint | fingerprint | A short code computed from a file's contents · tells copies and changed files apart | final | Datasets and Files pages "Fingerprint" (datasets-files-pages.md §3) |
| ontology ID | ontology ID | A standard ID for a term, such as UBERON:0002048 for lung | final | Info page "Ontology ID" (dataset-info.md §7) |
| accession | accession | The ID of a dataset in a public archive, such as GEO or SRA | final | Info page "Accessions" (dataset-info.md §7) |
| annotation release | annotation release | The version of the gene annotation used, such as Ensembl 116 | final | Info page "Annotation release" (dataset-info.md §7) |
| assay | assay | The method used to measure the cells, such as 10x 3' v3 | final | Info page Samples "Assay" (dataset-info.md §7) |
| suspension type | suspension type | Whole cells or nuclei | final | Info page Samples "Suspension type" (dataset-info.md §7) |
| donor | donor | The individual the sample came from | final | Info page Samples "Donor" (dataset-info.md §7) |
| development stage | development stage | The donor's age or stage | final | Info page Samples "Development stage" (dataset-info.md §7) |
| batch columns | batch columns | Cell columns that mark technical batches | final | Info page "Batch columns" (dataset-info.md §7) |
| CELLxGENE | CELLxGENE | A public single-cell data portal and its metadata standard | final | Info page (dataset-info.md §7) |
| taxon ID | taxon ID | The species' number in NCBI Taxonomy, such as 9606 for human | final | Genomes page "NCBI taxon ID" (genomes.md §9) |
| assembly | assembly | A genome sequence version, such as GRCh38 | final | Info page "Genome assembly" (genomes.md §9) |
| strain | strain | A genetic variant within a species, such as ME49 | final | Genomes page "Strain" (genomes.md §9) |
| gene ID pattern | gene ID pattern | How a genome's gene IDs start · used to guess the genome | final | Genomes page "Gene ID patterns" (genomes.md §9) |
| genome prefix | genome prefix | Text before each gene ID that names its genome · added when genomes share one reference | final | Attach gene info's folded line; the `Prefix` header of Split genomes (split-genomes.md) |
| extra sequences | extra sequences | Genes of no genome, such as a marker or a construct · gene info skips them | final | Split genomes' Genome select; "2 extra sequences · skipped"; Genomes page |
| periodic | periodic time | A time that wraps · the end meets the start | final | Periodic genes: step, catalog, result name (time-and-pca-steps §0) |
| cosinor | cosinor test | Fits a cosine wave to each gene along a periodic time · tests the fit | final | Periodic genes (time-and-pca-steps §0) |
| Harmonics | harmonics | Waves per cycle the fit can use · 1 is a single cosine | final | Periodic genes "Harmonics" (time-and-pca-steps §0) |
| Amplitude | amplitude | Half the swing of the fitted wave, in log expression | final | Periodic genes table (time-and-pca-steps §0) |
| Peak time | peak time | Time at which the gene's fit is highest | final | Periodic genes table (time-and-pca-steps §0) |
| gene tag | gene tag | A true/false gene column · usable as a gene subset | final | Columns panel (Genes) (time-and-pca-steps §0) |
| Bandwidth | kernel bandwidth | Width of the smoothing, as a fraction of the time range | final | Time density (time-and-pca-steps §0) |
| zone | zone | Cells around one density peak, between two valleys | final | Time density (time-and-pca-steps §0) |
| real time | real time | Pseudotime rescaled so that equal spans hold equal numbers of cells | final | Time density (time-and-pca-steps §0) |
| Onset / Offset | onset / offset | Where the trend crosses half its peak height, before and after the peak | final | Gene trends (time-and-pca-steps §0) |
| PC subset | PC subset | The principal components later steps use | final | PCA (time-and-pca-steps §0) |
| loading | loading | A gene's weight in a principal component | final | PCA (time-and-pca-steps §0) |
| Same | same ID | The ID is the same in the gene info release | final | Attach gene info "Gene IDs" headers, Info (gene-aliases.md §8; explicit only) |
| Renamed | renamed ID | The gene has another ID in the gene info release · the dataset keeps its own | final | the same; Genes filter (gene-aliases.md §8; explicit only) |
| Ambiguous | ambiguous ID | The old ID maps to several current genes · left without a name | final | the same (gene-aliases.md §8; explicit only) |
| Unknown | unknown ID | The ID is not in the gene info release or its alias table | final | the same (gene-aliases.md §8; explicit only) |
| alias table | gene alias table | Old gene IDs and the current ID of each | final | Attach gene info "No alias table · renamed IDs count as unknown" (gene-aliases.md §8) |
| Aligned to | alignment release | The annotation release the reads were aligned to · its IDs are the dataset's | final | Attach gene info panel, Info › Alignment › Gene info (gene-aliases.md §8; explicit only) |

Notes:
- "Explicit only" (`explicit: true` in GLOSSARY): plain words ("Same", "Unknown", "Aligned to") that are never found in
  running text by `splitTerms` / `firstTerm`; a component names the entry (`glossaryEntry('Renamed')`) on the header
  or label it belongs to.
- "First appearance per panel": a panel is a step panel or a result (GlossaryScope).
- Not in the list on purpose: words the wording glossary already defines in plain terms (dataset, layer, kernel, browser
  storage).
