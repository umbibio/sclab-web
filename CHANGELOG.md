# Changelog

User-facing changes in each sclab-web release. Versions follow npm semver (`X.Y.Z-dev.N` while in development).

Entries are grouped as Added, Changed, Fixed and Security. **Results may change** lists anything that can make a replayed History give different numbers than before. Read it before rerunning an old analysis.

Releases before 0.1.0-dev.65: see the git tags (`v*`).

## Unreleased

## 0.1.0-dev.69 · 2027-01-01

### Fixed
- A link's title= names the dataset again, also when the file records a title of its own (dev.68 showed the file's).
- A file open view only until Layer roles no longer shows "Not saved · Set layer roles first", and can be unloaded: there is nothing to save until its layer roles are set.

## 0.1.0-dev.68 · 2027-01-01

### Added
- Links can name their dataset: add title= to an ?open= or viewer #src= address, and copied links show a readable name= (and keep the title).
- Viewer: Layers (Plot and Analyze tabs) picks the layer gene plots and cell-level tests read and the raw counts layer, for this page only. Links can set both with `roles=`.
- Viewer: Analyze DE has limma, edgeR and DESeq2 (pseudobulk, sclab's Python ports), with a required Samples column; each method's package loads on first use.
- Viewer: Export on results (CSV).
- Viewer: Open in sclab ↗ opens the dataset, its layer roles and the view in the full app (builds that set the app's address).

### Changed
- Viewer: Analyze has no Layer field of its own; it reads the Layers picks.
- Viewer: genes are read from the same layer before and after Python starts (the Layers pick).
- Viewer: views pinned on a dataset opened by address are kept per address (they were shared by all of them; the old ones go to the first address you open).
- Uses sclab 0.5.0.dev130; kernel backends need that version or newer.
- Pseudobulk DE with a Samples column: a contrast with fewer than 2 samples on a side is left out and marked not tested, and the others run (the run used to fail).
- Pseudobulk DE no longer copies the whole dataset, so it needs less memory.
- Viewer: a pseudobulk contrast that can't be fitted or tested is listed as not tested, with the reason in the line's tooltip.
- Viewer: a Wilcoxon or t-test contrast with fewer than 2 cells on a side shows that reason in the "Not tested" tooltip and is counted in the run's message.

### Fixed
- .h5ad files written by anndata before 0.8 open again when they open view only (a file with scaled or unlogged data, say), and Layer roles then analyzes them. A 0.7 file's data stays in the file until then, as a newer one's (genes aren't plotted before); files of 0.6 and older are read whole into memory.
- .h5ad files written by anndata before 0.7 no longer fail at the size check when they have embeddings.
- Datasets with "/" in a name (a Visium library in uns, an embedding, a metadata column) can be saved again. In the saved file "/" reads %2F for other tools; this app restores the names.
- Viewer: a gene is read from a gene-indexed layer even when X is dense, large or absent.
- Viewer: datasets without X can be analyzed with the Layers picks.
- Viewer: genes of a dense X can be plotted once Python has started; until then the plot says it is waiting.
- Viewer: a result's settings line wraps instead of cutting the layer name, and names pseudobulk methods as the form does.
- Downloaded scripts no longer list packages that aren't installed in their header.
- The gene shortcut "by leiden" uses the first categorical column on data without a leiden column (hidden when there is none).

## 0.1.0-dev.67 · 2026-12-31

### Added
- UMAP: Layout presets (Tightest to Loosest), and a hint saying how many neighbors the graph was built on.
- UMAP: Keep alt-preset UMAPs runs several presets at once; each one but Default keeps its own embedding (UMAP · tight) beside the main UMAP.
- Columns panel (Cells) lists the embeddings; select them to drop them (Drop embeddings, in History). UMAP's kept copies can be dropped from its panel too.
- Install sclab as an app (Chrome, Edge): Settings › General
- Gene Set Scores, Enrichment, scType and PCA enrichment have Match on: the column of gene IDs or names the listed genes are looked up in. Auto picks the one most of them are in; each choice shows how many genes it finds. A run that would find none is off and says why.
- Gene Set Scores with Score each genome: what a run will skip as empty has a line in the panel, History says what was skipped, and the run's toast counts the genomes and sets.
- Split genomes writes gene names from a prefixed gene_symbols or feature_name column when the gene IDs carry the prefixes.
- Attach gene info: when gene IDs have genome prefixes (GRCh38_, mm10___, Pf_), Split genomes… gives each gene its genome and an ID without the prefix (gene_id, gene_genome; the dataset's gene IDs stay as they are). Each prefix gets a suggested genome to check, or extra sequences, or no genome; the split is in History and replays.
- Split genomes also writes gene names without the prefix (gene_name; a name column the dataset has is kept) and "Names from" is preset to it.
- Match lines name the column genes matched on ("matched on gene_id"), unless it is the gene IDs themselves.
- Attach gene info after a split, or on a file that has gene_id and gene_genome: one block per genome, matched on gene_id, with a match line in each block; extra sequences are skipped and counted.

### Fixed
- A term's tooltip no longer stays up after keyboard focus leaves it.
- Add genome: Enter in Name adds the genome.

### Changed
- Uses sclab 0.5.0.dev126; kernel backends need that version or newer. Files read with gene IDs as the names keep the gene symbols in a gene_symbols column.
- UMAP's Min. distance, Spread and other settings are under More options.
- Attach gene info tags an Ensembl genome's genes in gene_genome by its hosted tables' name ("Homo_sapiens.GRCh38", before "HsapiensGRCh38"); VEuPathDB genomes are unchanged ("Pfalciparum3D7"). Earlier runs still read as the same genome.

### Results may change
- Attach gene info on a file that brings its own gene_genome column (sclab-reads): each genome's genes are the ones that column tags, not the ones found in its gene table, so a rerun can differ from an earlier one.
- Gene Set Scores, Enrichment, PCA enrichment and scType now choose the column genes match on by how many of the listed genes each column has (Match on), not always the gene IDs: a list of symbols can now match a symbol column, and one of IDs gene_id. A rerun can differ; replaying an earlier History matches as it did.
- Gene Set Scores with Score each genome no longer writes empty genome columns: a genome's gene set when none of its genes are in that genome, and a genome's % column when the data has none of its genes. A rerun removes such a column an earlier run wrote, and replaying an earlier History skips them too.

## 0.1.0-dev.66 · 2026-12-31

### Added
- Open page: This computer browses folders you add (Chrome and Edge on a computer; read only, never uploaded): breadcrumbs, Datasets only, sorting, Open on each row. A dataset opened from there opens again from its folder (Open source again, Start over, Resume), also after a reload; on a Jupyter kernel its files upload on Open.
- Attach gene info: one block per genome of the dataset's reference (else the genome guessed from gene IDs, else All genes), each with its Gene info: a hosted release (the latest preselected), a table in Files, a file dropped in (a GFF, a gene table, VEuPathDB's _GeneAliases.txt) or None. A hosted release's tables are fetched when chosen, to count its genes, and saved to Files when you Run.
- Attach gene info tells each genome's genes by its tables: a gene belongs to a genome when its ID is in that genome's gene table or alias table. Each block shows its genes ("5,720 genes · by gene table"); genes in no table are skipped and counted, genes in two genomes' tables are counted (the first genome keeps them), both with their IDs in a tooltip; a genome with no genes blocks Run. Each run tags its genome's genes in a gene_genome column; a gene another genome already has is skipped as a conflict.
- Attach gene info with an alias table: gene IDs of an older release are resolved first; gene_id_current, gene_id_status and gene_id_targets are added, the toast counts renamed and ambiguous IDs (Show genes), and a Gene IDs block sums up the last run per genome.
- VEuPathDB genomes: links to the release's GFF and _GeneAliases.txt (a site login is needed); a GFF alone works too.
- Datasets › Info › Alignment has a Gene info row: per genome, the release the data was aligned to, the gene info and alias table attached (— without one), and how many IDs were renamed, ambiguous or unknown, with when it was attached and a link to Attach gene info.
- About this dataset (viewer) names the attached gene info releases, e.g. "Gene info · Ensembl 116 · PlasmoDB 72".
- A replay stopped by a hosted gene info table missing from Files says so ("Replay stopped at Attach gene info · Ensembl 116 isn't in Files") with Download, which fetches it and goes on with the replay.
- Glossary hovers for Same, Renamed, Ambiguous, Unknown, Aligned to and alias table.
- Gene IDs renamed or ambiguous in the attached gene info are marked in gene search rows and tables; gene tooltips say why (renamed, maps to several genes, not in the release).
- Gene search finds a gene by its current ID too.
- History & tables › Genes: the Genes filter offers Renamed IDs, Ambiguous IDs and Unknown IDs, with live counts.
- Result tables: a Current ID column in the Columns menu.
- Genomes: a gene set's genes as a table. Click a set to see its genes (ID, name, description), search, sort and tick rows, then copy the gene IDs, names or the table, or download it as CSV. GO collections list their terms first; a term opens its genes. A genome's Genes count opens its whole gene table. Edit is now the set's pen, or Edit in its table.
- Workflows page: Use this workflow, also with no data open. The workflow in use is tagged In use in the list (the Default tag is gone); with a dataset open, it switches as the step row's picker does and keeps changed values.
- Press C (or click Color above the plot) to choose the color column from a searchable list; with no column matching, its last row searches genes. Settings › Keyboard has a Single-key shortcuts switch (on by default) that turns off the letter keys C and I.

### Changed
- Uses sclab 0.5.0.dev114; kernel backends need that version or newer.
- Gene CSV exports add gene_id_current and gene_id_status after symbol, when the dataset has them.
- Add gene info… opens the Attach gene info panel; the Add gene info dialog is gone.
- History shows Attach gene info with an alias table as one line per genome (release, fingerprint, aligned release, columns, renamed, ambiguous and unknown IDs); the genomes of one run are grouped as "Attach gene info · GRCh38, 3D7". Earlier entries read as before.
- History: each genome's Attach gene info line says how many genes were tagged with the genome and, when any, how many were skipped as another genome's ("5,720 tagged · 4 conflicts").
- The Columns panel names Attach gene info as the writer of the gene columns it added, gene_id_current and gene_id_status included.
- Citations list each hosted gene info release a run read, its alias table's too, once per release.
- A replay refused because a recorded gene alias table can't be read or has changed reads "Replay stopped at Attach gene info · <file> missing" (or "changed").
- Datasets › Info › Species in sample: each species is a search of your Genomes library (5 matches, the common name muted) with "Use '…' as a new species" and an explicit "Look up '…' in NCBI Taxonomy" row (sends only the typed name, only when you choose it). Picked species are added to your library as Mine; the taxon ID shows as an NCBITaxon tag and is saved with the species.
- Open page tabs: This computer · Single dataset · URL · S3 (on a Jupyter kernel: Server files first). Single dataset is the former Local file tab (on a kernel, the former This computer tab); a row's Open on Server files and S3 now opens at once.

### Fixed
- Datasets: Start over… is back in the dataset's ⋯ menu
- A dataset no longer fails to open, switch to or restore when the chosen workflow comes from a plugin that isn't installed here (picked on a Jupyter kernel with the plugin, then back in the browser): it opens with Standard, a warning says so once ("Droplet QC needs scbamqc · using Standard"), and its History stays as it was. The choice is kept and applies again where the plugin is installed.
- Workflows page with no dataset open: steps show their names and parameters instead of their keys and "Parameters unknown" (which now shows only for a step that isn't installed).
- The workflow picker shows a plugin's workflow as "Droplet QC · scbamqc" again (the space before the dot was missing).
- Viewer: a 3D first plot no longer leaves Python waiting under "Still loading". The same when the first plot is a Genes plot, or shows a message instead of a plot.
- A wrapped line above a 3D plot (the cell count) is no longer cut off.
- Start over works after a reload · a dataset keeps its original file
- / no longer moves to the gene search while a dialog or menu is open.

## 0.1.0-dev.65 · 2026-12-30

### Added
- Label… with a new key: list its categories, choose the value of the other cells (missing or a category) and the category the selected cells get. Every category is kept in the column, also ones no cell holds yet.
- Label… with an existing categorical key: its list ends in New category….
- Invert the selection (the Invert link in the Select tab, or I): the cells left that aren't selected, with Undo.
- Sessions: work in the browser is saved as you go and resumed from the start page, Datasets › Sessions or a `?session=` link (open datasets, the one in front, plot tabs, panels and step values; not the selection or the Select tab's filters, so a resumed session starts with nothing selected); while the session is saved, datasets are not marked "Unsaved changes"; steps since the last save can be replayed; a second tab opens a session view only; hints when browser storage runs low.
- Sessions: when a stored copy is lost, Locate file… or Open source again reopens the source and offers every recorded step to replay; recorded steps are never dropped without a message.
- Find genes in the New / Edit gene set dialog: search a genome's gene table by ID, name and description (words, exact phrases, OR, exclusions, wildcards or a regular expression) and add the selected genes to the set.
- Self-hosted builds: `npm run build:pyodide` takes extra local wheels (`--extra-wheel`, `SCLAB_EXTRA_WHEELS`), so plugins load in the browser at boot.
- Periodic genes step: cosinor fits along a periodic pseudotime, with Profile, Peak times and gene tags you can use wherever genes are chosen.
- PCA tools: component variance, loadings, column associations and enrichment per pole.
- PC subsets: save sets of components and use them in Neighbors, Integration and Guided Pseudotime.
- Folder storage: keep datasets, files and restore points in a folder you choose, and move them in and out of the browser. Conflicting files are never overwritten.
- `?open` links can set roles, basis, color and title.
- Zarr stores open by link, from the URL tab or from a local folder, whatever their address ends in.
- 3D embeddings in embeds, with a 2D | 3D switch.
- Viewer mode (first pass): Zarr datasets draw from the first paint, and Python starts only when needed.
- All · None buttons and an "n of m" count on longer checkbox groups.
- Integration's Genes offers periodic genes and other gene tags.
- With a Jupyter kernel, the Open page has a This computer tab: a file from this computer is uploaded to the kernel, then size-checked.

### Changed
- Inverted lassos, boxes and multi-column selections stay reproducible as code, also after another Invert. History and Keep / Drop slots show what is left out as `not (…)`; a view link of such a selection needs this version or newer.
- History rows of an added categorical column name its categories in order, where they gave only their number.
- Plot legends: the NA row highlights and selects the cells without a value, like a category row.
- NA picks are written as filters: History reads `leiden is NA` and the code uses `.isna()`, where both had a cell mask.
- Plot tab: Basis comes before Dimensions, and 3D shows only for embeddings with 3 or more components.
- Embeddings with 3 or more components, PCA included, open in 3D, in the app, the viewer and embeds. The app keeps your 2D pick per basis; links and saved views keep their own dimensions, and an embed's `dims` wins.
- Uses sclab 0.5.0.dev112; kernel backends need that version or newer.
- History entries written by plain sclab's Periodic Genes step replay here.
- The workflow editor leaves out step settings it has no control for; one a workflow sets shows as text, with its reset.
- Links to Hugging Face, figshare, Zenodo and GitHub now follow redirects, in `?open` and in embed and viewer links. The final address must be https and not blocked, and it is never shown or recorded. Links to other hosts still refuse redirects.
- Files dropped into a storage folder by hand show "Added to <folder> outside sclab". This stays across moves, copies and reloads.
- Embeds on phones no longer show "Open on a computer" when no viewer is set.

### Fixed
- With a Jupyter kernel, Load of a dataset stored in this browser now works: its stored copy is uploaded to the kernel ("Uploading to the kernel · …") and opens there with its History. A picked file uploads the same way; when this page no longer has it, the row offers Locate file…. A folder from this computer, which a kernel can't open, says so and offers Use Python in this browser.
- The link dialog no longer shifts when its scrollbar appears.
- The code of Keep, Drop, Label and the Guided Pseudotime cell subset no longer fails on a range filter over a whole-number or decimal column with missing values; those cells count as not selected, as in the app.
- Sessions: Replay or Discard of the steps since the last save no longer adds a second copy of each saved plot tab. A session saved with duplicate tabs opens each tab once.
- Sessions: the Recent sessions row shows the shape of the dataset as last saved, where it could show the shape it had when opened.

### Security
- Spreadsheet-facing exports and copies (CSV, TSV, Excel, Copy genes) put an apostrophe before text cells that could run as formulas. A cell gets one when it is longer than 12 characters, starts with = + - @, a tab or a carriage return, and is not a number. Short labels such as `+/+` or `-/-` are unchanged.
- Link requests send no cookies or referrer. Blocked hosts are refused before any request is made.
