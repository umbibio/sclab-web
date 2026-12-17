# Glossary hover: term list (DRAFT)

**Status: DRAFT.** Abbreviations and jargon found in the app's UI strings (src/lib) and in the sclab step and param
labels the panels show (sclab 6ce9229, `examples/processor_steps`). Expansions and meanings below are drafts for
Mockups to rewrite (docs/contracts/feedback-2026-12-17-ui.md 1c). The tooltip shows "<term> · <expansion>" and, muted,
the meaning. Wired so far, with these draft texts: HVG, PCA, UMAP, DE (`GLOSSARY` in src/lib/glossary.ts; step panels'
titles and param labels, result headers).

| Term | Draft expansion | Draft one-line meaning | Where it shows |
| --- | --- | --- | --- |
| HVG | highly variable genes | Genes that vary most between cells · used for PCA and clustering | Preprocess: "HVG methods", "HVG combine", "Keep only HVGs"; size check notice |
| PCA | principal component analysis | Compresses the genes into a few components that keep most of the variation | step PCA; plot axes "PC1"; "Use representation" options |
| PC | principal component | One axis of the PCA | plot axes "PC1", "PC2" |
| UMAP | uniform manifold approximation and projection | A 2D or 3D map of the cells in which similar cells sit close together | step UMAP; plot data "X_umap"; workflow slots "UMAP · integrated" |
| DE | differential expression | Genes whose expression differs between groups of cells | result names "DE · leiden · wilcoxon"; step chip "DE"; Keep only HVGs tooltip |
| QC | quality control | Removes cells and genes with too few counts | step QC; size check after QC |
| kNN / neighbors | k-nearest-neighbor graph | Links each cell to its most similar cells · clustering and UMAP use it | step Neighbors, "N neighbors", "Needs PCA" |
| Leiden | Leiden clustering | Groups the cells of the neighbor graph into clusters | step Cluster, column "leiden" |
| Resolution | clustering resolution | Higher gives more, smaller clusters | Cluster |
| logFC | log fold change | How much higher (positive) or lower a gene is in the group than in the reference | DE table, volcano x axis |
| adj. p | adjusted p-value | p-value corrected for testing many genes (Benjamini–Hochberg) | DE table "adj. p-value", volcano |
| p-value | p-value | Chance of a difference at least this large with no real difference | DE table |
| score | test score | The test's statistic · ranks genes for cell-level methods | DE table |
| % in group | percent of cells expressing | Share of the group's cells with any count of the gene | DE table, dot plot |
| wilcoxon / t-test / logreg | Wilcoxon rank-sum test / Welch's t-test / logistic regression | Cell-level DE tests | DE "Method" |
| pseudobulk | pseudobulk | Sums counts per sample and group, then tests samples, not cells | DE methods "pseudobulk_*", server setup "Pseudobulk DE · limma" |
| CPM | counts per million | Counts scaled so each cell totals one million | normalization notes, Layer roles |
| Library size | library size normalization | Scales each cell to the same total count | Preprocess "Normalization" |
| Log1p | log(1 + x) | Log of the normalized counts, keeping zeros at zero | Preprocess "Log1p", layer names "…log1p" |
| Scale | scaling (z-score) | Centers each gene at 0 with unit variance | Preprocess "Scale" |
| regress out | regress out | Removes the part of each gene explained by a covariate (total counts, n genes) | Preprocess "Regress out total counts", "Regress out n genes" |
| total counts / n genes | total counts / genes detected | Counts per cell / genes with any count per cell | QC columns `total_counts`, `n_genes_by_counts` |
| counts / lognorm / scaled | raw counts / log-normalized / scaled | What a matrix holds · steps pick the right one | Layer roles |
| doublet | doublet | Two cells captured as one barcode | Doublet detection, Combine calls, "Drop doublets" |
| scrublet / scDblFinder / doubletdetection | doublet detection methods | Score each cell's chance of being a doublet | Doublet detection "Flavor", Combine calls |
| batch | batch | Cells processed together (a sample, a run) · may differ for technical reasons | "Group by batch", Integration, merge's sample label |
| Integration | batch integration | Aligns batches so the same cell types overlap | step Integration |
| harmony / rPCA / CCA | Harmony / reciprocal PCA / canonical correlation analysis | Integration methods | Integration "Flavor" |
| BBKNN | batch-balanced k-nearest neighbors | Neighbors found within each batch, then joined | Neighbors "Group by batch" |
| embedding | embedding | Coordinates of the cells in a reduced space (PCA, UMAP) | plot data, "Use representation" |
| pseudotime | pseudotime | Each cell's position along a path, from start to end | Guided Pseudotime |
| principal curve | principal curve | A smooth curve through the middle of the cells | Guided Pseudotime "Order" |
| Polar | polar order | Orders cells by angle around their center (cycles) | Guided Pseudotime "Order" |
| SNR | signal-to-noise ratio | How clearly a gene follows the pseudotime | Guided Pseudotime fits |
| Roughness | roughness penalty | Higher gives smoother fits | Guided Pseudotime fits |
| scType | scType | Cell type scores from a marker gene file | step "Cell type (scType)" |
| CellTypist | CellTypist | Cell types from a trained model | plugin step |
| N top genes | number of top genes | How many HVGs to keep | Preprocess |
| seurat / seurat_v3 / cell_ranger | HVG methods | Ways to pick highly variable genes | Preprocess "HVG methods" |
| Zero center | zero center | Center each gene at 0 before PCA | UMAP / PCA |
| barcode | cell barcode | The cell's ID from sequencing · names each cell | Cells table, Attach Metadata, Export cells table |
| Ensembl ID | Ensembl gene ID | A stable gene ID (ENSG…) instead of a gene symbol | merge preview |
| equalize depth | depth equalization (binomial thinning) | Thins deeper samples' counts to the shallowest's median | Merge |
| h5ad / Zarr / mtx | file types | AnnData file, chunked folder, 10x matrix folder | open, export (wording.md: "file type") |

Notes:
- "First appearance per panel": a panel is a step panel or a result (GlossaryScope).
- Not in the list on purpose: words the wording glossary already defines in plain terms (dataset, layer, kernel, browser
  storage).
