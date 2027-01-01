# Wording

House style: terse fragments joined by " · ", sentence case, no trailing period, no full sentences in UI chrome.
Decimal units (GB = 1e9) with a no-break space before the unit. "Can't", not "Cannot" or "Could not". "Canceled".
An error says what happened, then what to do: `Bucket not found · check the name and endpoint`.
A capitalized word after " · " names a button or a section (`Upload link expired · Retry to continue`).

## R

Mention R only where the user can act on it: a Jupyter kernel whose machine has R (`R_HOME`, `R` on the PATH, or rpy2
installed; rpc `_r_present`). Elsewhere (the browser, a kernel without R) R-only options are not listed, a choice left
with one option is hidden (scDblFinder's Backend), and Settings → Packages leaves out the R packages. Generated code and
History are not affected.

## Glossary

| Use | For | Not |
| --- | --- | --- |
| dataset | the data open in the app (one `.h5ad`, `.zarr`, 10x `.h5` or mtx folder) | file (except the file on disk), AnnData, adata |
| cells × genes | the dataset's two axes | observations, variables, obs × var, n_obs |
| column | a per-cell value (cluster, total_counts, a label) | obs column, metadata field |
| category | one value a categorical column can hold, used by a cell or not | level (as UI text), class |
| Missing (NA) | a cell without a value in a column, where it is chosen as one | empty, null, unassigned |
| Invert | select the cells left that aren't selected; the folded row reads "Not leiden = 1" (one part) or "Not (…)" | negate, complement, reverse |
| layer | a named matrix of the dataset, X included (Layer dropdowns) | matrix |
| matrix | only in Layer roles, where X, layers and `adata.raw` are listed together | |
| result | a table a step adds (DE, markers); its key is the data's name | uns entry |
| view only | opened without loading into memory (Zarr, large files) | lazy, lazily, view-only mode |
| load into memory | what makes view-only data computable | materialize |
| browser | Python running in this tab (Pyodide) | worker, WebAssembly, wasm |
| Jupyter kernel / kernel | Python on a server | backend process, comm |
| server | the machine the kernel runs on; "Server files" are its files | kernel machine, host |
| shared machine | a kernel without its own memory limit | host RAM, shared host |
| kernel limit | a kernel's own memory limit | cgroup limit, RSS |
| browser storage | where the browser keeps datasets and Files | OPFS, MEMFS |
| Files | the files steps use: this browser's and the server's (the Files page) | library |
| genome | a file's or dataset's tag: the assembly or strain ("GRCh38", "ME49"), shown by its name; the species is only a label to group by | organism (as the tag), build |
| reference | a Genomes library entry used for alignment: one or more genomes plus optional extra sequences (markers, constructs) | genome bundle, index |
| Genomes | the page of references (the library), each with its genomes and gene sets (docs/contracts/genomes.md, "Reference library") | registry, catalog |
| species | the top level of a genome: a name ("Toxoplasma gondii"), its NCBI taxon ID; strains and assemblies under it | organism (except below), taxon (alone) |
| organism | only the CELLxGENE organism field of Dataset info | species (there) |
| annotation release | a genome's gene annotation version, written as source and number ("ToxoDB 68", "Ensembl 113") | annotation version, GTF release |
| gene ID pattern | how a genome's gene IDs start: a prefix ("TGME49_") or a regex written as /…/ | ID rule, regex (alone) |
| genome prefix | the text a multi-genome reference puts before each gene ID to name its genome ("GRCh38_", "mm10___", "Pf_") | gene ID pattern (how the ID itself starts), tag, namespace |
| split genomes | give each gene its genome and a prefix-free ID; the dataset stays one | separate, demultiplex, strip prefixes |
| extra sequences | genes of no genome that a reference adds: markers, constructs | extras (as UI text), spike-ins, other |
| Built-in / Mine | the app's own Genomes entries (read-only) / the user's | preset, default, custom, user entry |
| fingerprint | a file's content hash, shortened | sha256 |
| package | an optional Python package (Settings → Packages) | dep, feature, extra |
| restore point | a saved copy taken before a step | snapshot (of the dataset) |
| History | the recorded steps; replayed to rebuild a dataset | log |
| Log | the app's messages (Log tab) | console |
| check | looking at a URL or a file before opening it | probe |
| file type | `.h5ad`, `.h5`, `.zarr`, mtx | suffix, extension |
| gene info | names, descriptions and other gene columns attached from a release or a file | gene annotation (as UI text), gene metadata |
| Aligned to | the annotation release whose gene IDs the dataset has | original release, source release |
| alias table | a table from old gene IDs to current ones | mapping file, ID history, synonyms |
| current ID | a gene's ID in the attached gene info release | new ID, updated ID |
| hosted | gene info this site serves | remote, online, cloud |
| latest | the newest hosted release | current (kept for IDs), newest |

## Incomplete files

An HDF5 file (`.h5ad`, 10x `.h5`) says in its header how long it is (`src/lib/storage/hdf5Header.ts`, the kernel's
`sclab_web/hdf5_header.py`). A shorter one is refused. Sizes are `6.8 of 8.4 MB`, exact bytes when the two would read
the same.

| When | Text | Where |
| --- | --- | --- |
| the chosen local file is short | `File incomplete · 6.8 of 8.4 MB · copy it again from its source` | under Open, which is off |
| the same, found by the kernel or a later read of the file | the same | `Can't open · …` |
| a download gave fewer bytes | `File incomplete · 6.8 of 8.4 MB read` | `Can't open · …` |
| the browser reported the whole file, then read less | `Browser read 6.8 of 8.4 MB · try again or another browser` | `Can't open · …` |

The error's type (`FileIncomplete`) is not shown.

## Report a problem

`docs/contracts/report-problem.md`; the texts are `REPORT_TEXT` in `src/lib/reportProblem.ts`.

| Where | Text |
| --- | --- |
| the item, the dialog's title | `Report a problem` |
| the field and its placeholder | `What happened` · `What you did · what you saw` |
| the checkbox, the collapsed section | `Include session log` · `Preview` |
| in Preview | `Logs can name datasets, files and genes · edit before sending` |
| in Preview | `Title · UMAP fails` and `Also sent · sclab-web 0.1.0 · live · pyodide · Firefox 131 · Linux` |
| over the size limit | `Over 200 KB · oldest lines cut` |
| the description holds a secret | `Keys and tokens are cut from the report` |
| buttons | `Copy report` · `Send report` |
| copy toasts | `Report copied` · `Can't copy · clipboard blocked` |
| Send is off | `Send needs 10 characters under What happened` |
| sending | `Waiting for the report page…` |
| sent | `Passed to the report page · finish there` (message) · `Report page opened · finish there` (URL) |
| not sent | `Pop-up blocked · allow pop-ups or Copy report` · `No answer from the report page · Copy report instead` · `Can't reach the report page · Copy report instead` |
| cooldown | `Sent a moment ago · try again in a minute` |

## Opening an address (`?open=`)

`docs/contracts/url-args.md`; the texts are `URL_ARGS_TEXT` in `src/lib/urlArgs.ts`. Refusals have Close only.

| When | Text |
| --- | --- |
| the dialog | `Open this dataset?` · the link's title (body text, cut at 80 characters) over the name (muted, mono), or the name alone · `1.2 GB` or `Size unknown` · `From <host>` |
| the dialog, a link with roles (muted, layer names mono, the step's role names in lower case) | `Layer roles · X: log-normalized · raw: raw counts` |
| the dialog, a link with more than one `open` (muted; the count of `open`s) | `Only the first of 3 datasets opens for now` |
| after Open, every link role accepted | `Layer roles set from the link` with `Change` (toast) |
| a link role the data contradicts (its row in Layer roles, amber) | `<role> doesn't fit <layer> · <reason>` (`counts doesn't fit X · not whole numbers`) |
| a basis, color or layer of the link the dataset lacks | `Not in this dataset: X_tsne, celltype` (the view links' note; at most 5 names, each cut to 40 characters, then `and 2 more`) |
| once open, `roles`, `basis` or `color` not valid (the names of those dropped; as the note above) | `Ignored from the link: roles, color` |
| a link over 8,000 characters (Close only) | `Link too long · at most 8,000 characters` |
| not https | `Only https addresses can be opened` |
| a host the reader refuses (private, loopback, a wildcard DNS service, the deploy's list; a user name or password), before any request | `Can't show data from <host> · this host is blocked` (the viewer's words) |
| a file or a Zarr store that didn't answer | `Can't reach <host> · <why>` (`404 Not Found`, `Blocked or no answer · server must allow this site (CORS)`, `No answer`) |
| a redirect from a host not listed for redirects (`url-args.md`) | `Can't reach <host> · Redirects elsewhere · use the direct address` |
| a followed redirect ending on a blocked or http address | `Can't reach <host> · Redirects to a blocked address` |
| the kernel, a redirect from a host not listed | `Can't download <name> · Redirects elsewhere · use the direct address` |
| the kernel, a redirect to a private or blocked address, to http or another scheme | `Can't download <name> · Redirects to a blocked address` |
| the kernel, other refused downloads (the raw text in the log only) | `Can't download <name> · HTTP 404` · `… · Private address blocked` · `… · Too many redirects` |
| the kernel, a `.zarr` link | `Can't download <name> · Zarr links don't open on a Jupyter kernel · use Python in this browser` (a page served by the Jupyter server has no Python in the browser: ends at `on a Jupyter kernel`) |
| no zarr.json or .zmetadata | `Not a Zarr store · no zarr.json or .zmetadata at this address` |
| a v3 store without consolidated metadata | `No consolidated metadata · write with sclab.io.write_web_zarr` |

No file type is refused from the address: any https address that isn't an `.h5ad` or `.h5` is checked as a Zarr store
after Open, then, when there is none, as a file (an API's download link). The reasons in a refused role's note are the
Layer roles step's own (`not whole numbers`, `whole numbers`, `negative values`, `not log-normalized`, `no negative
values`).

## The viewer tier

sclab-web-mockups/embed-viewer/SPEC.md §3.1, §3.3, §3.4, §3.5, §3.10, §3.12, verbatim; the texts are `VIEWER_TEXT` in
`src/lib/viewer/text.ts`.

| When | Text |
| --- | --- |
| top bar | `Data from <host>` |
| a blocked host | `Can't show data from <host> · this host is blocked` |
| neither Zarr nor `.h5ad` | `Unsupported file type · use Zarr or .h5ad` |
| an `.h5ad` over the cap | `Too large for the viewer · 2.3 GB · limit 1 GB` |
| the plot area until the first plot draws | `Loading · <host>`, after 5 s `Still loading · <host> is slow` |
| Python starting | `Starting Python…` (a queued Run), `Starting Python · 40%` (top bar) |
| before Python is ready | `Waiting for Python` (About, Code, Results) · the estimate ends `· Python starts first, about 20 s` |
| Python failed | `Python didn't start` + `Retry` · controls: `Needs Python · it didn't start` |
| Analyze | `Temporary` (tooltip `Temporary · not saved · gone when this page closes`) · `Results stay in this page · never saved` · `DE` · `Gene list score` · `Compare` · `Selection vs rest` · `Groups` · `Group by` · `Group` · `All groups` · `Reference` · `Rest` · `Method` · `Genes` · `Name` · `Run` |
| Analyze lines | `Selection · 2,340 cells` · `Paste genes · one per line or comma-separated` · `5 of 6 genes found · not found: CD3X` · `Score 1` · `Under 5 s` · `About 40 s · in the browser` · `· can't be stopped, only closed` |
| Run is off | `Select cells first` · `Choose a group` · `Paste genes first` · `No genes found in this dataset` · `Too large to analyze in the browser` (`· Open in sclab` when the build has that link; the estimate line says it too) · `<name> is running` |
| after a run | `<name> finished` + `View results` · `Score 1 added · temporary` · `Failed · <first line>` |
| while it runs | `Running · 1:23` · `Close` · `Can't be stopped in the viewer · Close ends it and restarts Python` · `Plots that need new data wait until it ends` · job chip `DE · 1:23` |
| Close | `Close this analysis?` · `<name> is still running · closing ends it and restarts Python` · `Open tabs and pins stay · other temporary results are lost` · `Keep running` · `Close and restart` · toast `Stopped · <name>` |
| Results | `No stored results in this dataset` · `Analyze runs a temporary DE or gene list score` · group `Temporary · <n>` · a score's row `Gene list score · 5 of 6 genes` |
| entry points | + menu `DE`, `Gene list score` (each with the tag) · `DE vs rest` beside the selection chip |
| signed address (§3.12) | About: the address without its query, then `signed` · `Can't link · signed address` · `Can't embed · signed address` |
| a download past the cap | `Too large for the viewer · over 1 GB · limit 1 GB` (invented: the size isn't known) |
| a redirect not followed (`url-args.md`, Redirects; the words of `?open`), on the plain page, no Retry | `Can't reach <host> · Redirects elsewhere · use the direct address` · `Can't reach <host> · Redirects to a blocked address` |
| a store Python can't be shown (invented) | `No consolidated metadata · the viewer reads consolidated stores only` · `Can't read in the browser · X: chunks of 400 MB decoded · limit 64 MB` · a request the guard refuses: `Not read in the viewer · <address>` |

Layers, pseudobulk DE and Open in sclab (`layouts/specs/viewer-first-slice.md` §6, verbatim; `VIEWER_TEXT`):

| Where | Text |
| --- | --- |
| Layers row | `Layers · <name>` · `not set` · `waiting for Python` · `none` · tooltip `Plot and test with <layer> · raw counts: <layer or none>` |
| popover | `Layers` · `This page only · never saved` · `Plot and test with` · `Raw counts` · `None` · `Choose a layer` · kinds `raw counts` `log-normalized` `scaled` `other` · ` · tests only` |
| under a select | `From the link` · `From the dataset` · `Suggested` · `Tests only · gene plots need a gene-indexed copy` · `limma, edgeR and DESeq2 need raw counts` · `No raw counts in this dataset` · `Waiting for Python` · `Needs Python · it didn't start` |
| a gene plot with no layer | `Set layers first` / `This dataset has no X · choose the layer gene plots read` · `Gene plots need a gene-indexed copy` / `<layer> has none · choose another in Layers` · `Layers` · until Python is ready: `Waiting for Python` / `Gene plots from <layer> need Python · about 20 s` |
| Method | groups `Cell-level` · `Pseudobulk · Python ports` · `limma` `edgeR` `DESeq2` (` · needs raw counts`) · `Pseudobulk · Python port · pylimma (limma-voom)` · `… · edgepython (quasi-likelihood F-test)` · `… · pydeseq2 (Wald test)` · `Reads <layer> · <kind>` |
| Samples | `Samples` · `Choose a column` · `donor · 4 samples` · `<column> · same as Group by` · `Suggested` · `Columns` · `4 vs 20 samples` · `6 contrasts · 4 to 20 samples per side` · ` · 212 cells without a sample left out` · tooltip `Pseudobulk samples · one per sample and group` |
| estimate parts | ` · pylimma loads first, 8.6 MB` (edgepython, pydeseq2) |
| Run | `Loading pylimma…` · `Can't load pylimma · <detail>` + `Retry` |
| Run is off | `Set layers first` · `Needs log-normalized data · see Layers` · `Needs raw counts · see Layers` · `Choose a Samples column` · `Needs a sample column · this dataset has none` · `T cell has 12 cells · needs 30` · `Each side needs 2 samples · T cell has 1` · `… · T cell has 1, rest has 1` · `No contrast has 2 samples per side` |
| a warning | `X is scaled · fold changes aren't meaningful` |
| not tested | `Under 2 samples per side · not tested: B cell, pDC` · `Under 30 cells · not tested: Mast cell` · `Not tested: NK` · `Model fit failed · not tested: NK, pDC` · `Test failed · not tested: NK` (sclab's reason in the tooltip, a row per group: `NK · <sclab's reason>`) · ` and 2 more` · toast ` · 2 contrasts not tested` |
| Open in sclab | `Open in sclab ↗` · `Opens this dataset in the full app · the view is carried` · `… · temporary results aren't carried` · `Can't open in sclab · signed address` · `Open in sclab` (after `Too large to analyze in the browser · `) |

## Embed: redirects

`url-args.md`, Redirects: the words are `?open`'s (`URL_ARGS_TEXT`).

| Where | Text |
| --- | --- |
| the reach state, no Retry | `Can't reach <host>` over `Redirects elsewhere · use the direct address` or `Redirects to a blocked address` |
| the band, a read after the first plot, no Retry | `Can't load <name> · Redirects elsewhere · use the direct address` · `Can't load <name> · Redirects to a blocked address` (new) |

## Embed: 3D embeddings

Build spec: `sclab-web-mockups/embed-viewer/SPEC.md` §2.11 and §4; the texts are `EMBED_TEXT` in `src/embed/text.ts`
(with every other string of the embed).

An embedding of a basis with 3 or more components, PCA included, opens in 3D (`dims` 1,2,3; user decision 2026-12-29,
as in the app). An explicit `dims` wins, a view link's payload always says its own. The switch shows only for such a
basis.

| Where | Text |
| --- | --- |
| the Dimensions switch (accessible name `Dimensions`; its row in Options) | `2D` · `3D` |
| the icon button on the plot once the camera has moved | `Reset view` |
| a one-finger drag across the plot, inline on touch | `Use two fingers to turn the plot` |
| the band, no WebGL or a lost context; the off `3D`'s tooltip | `3D isn't available in this browser · showing 1 and 2` |
| the end of the plot's accessible name | ` · 3D` |

## Periodic genes

time-and-pca-steps.md §0 and §A, verbatim; the texts are `PE_TEXT` (src/lib/periodic.ts), `TIME_TEXT` and `GENES_TEXT`
(src/lib/timeGenes.ts) and, for the reasons Python says, src/py/sclab_web/periodic.py. Behaviour:
periodic-genes.md.

| Where | Text |
| --- | --- |
| step, History, result name | `Periodic genes` · `Periodic genes · pseudotime` |
| catalog row greyed | `Needs a periodic pseudotime` |
| Run off | `Needs a pseudotime · see Guided Pseudotime` · `Needs a periodic pseudotime · fit a closed path in Guided Pseudotime` · `Needs raw counts · see Layer roles` · `No bin has 30 cells · use fewer bins` · `Too few bins for 2 harmonics · needs 6, has 5` · `Check Bins` · `Check Adjusted p below` · `Check Harmonics` |
| a run that fails for bins only some of which are short (a replayed periodogram) | `Some bins have fewer than 30 cells · use fewer bins` (new) |
| a replayed entry refused (sclab's reasons in these words; any other stays sclab's) | time column gone `No column '<key>' in this dataset` (not new: the gene shortcuts already use it, `genes.ts:350`) · no time recorded `Needs a pseudotime · see Guided Pseudotime` · not periodic `Needs a periodic pseudotime · fit a closed path in Guided Pseudotime` · layer gone, or not raw counts `Needs raw counts · see Layer roles` · bins as under Run off |
| settings | `Time` · `Bins` · `Adjusted p below` · `More options · 1 set` · `Harmonics` · `Layer` |
| a Time option | `pseudotime · periodic` · `pseudotime_2` · `real_time · 24 h · periodic` |
| Time with no column to choose (off) | `No periodic time yet` (new) · a field that takes any time: `No time yet` (new) |
| Profile, the Periodic list empty | `No periodic genes at adj. p 0.05` |
| under Bins (muted; the second amber) | `10 bins · 212 cells in the smallest` · `2 of 10 bins under 30 cells · left out` |
| field errors | `Use a whole number from 4 to 100` · `Use a whole number from 1 to 4` · `Use 1 · 5 bins allow 1 harmonic` (new) · `Use a number above 0, up to 1` |
| above Run | `Under 5 s` |
| toast | `Periodic genes · 412 of 18,204 genes` · `Periodic genes · none at adj. p 0.05` |
| result summary | `412 of 18,204 genes · 10 bins · 1 harmonic · adj. p 0.05 · counts` |
| selector, figures | `Periodic · 412` \| `All · 18,204` · `Profile` · `Peak times` |
| Profile | `SAG1 · peak 0.31 · amplitude 1.24 · adj. p 2.1e-8` · with Harmonics above 1 `SAG1 · peak 0.31 · peak value 4.12 · amplitude 1.24 · adj. p 2.1e-8` (new) · `2 bins left out · under 30 cells` |
| table | `Search genes` · `Gene` · `Amplitude` · `Peak time` · `adj. p` (full `adj. p-value`) · `R²` · `p-value` · `Mean` · `No periodic genes at adj. p 0.05 · Show all` |
| Export menu | `Copy genes` · `Download CSV · 412 rows` · toast `Copied 412 genes` |
| stale | `pseudotime changed since this run · rerun to update` |
| History parameters | `pseudotime · counts · 10 bins · 1 harmonic · adj. p 0.05` · a periodogram run `pseudotime · counts · 12 bins · periodogram` (new) |
| Genes choice (also PCA's Genes; Integration's, in this order) | `All genes · 18,204` · `Highly variable genes · 2,000` · `Periodic genes · 412` · another tag `<column> · <n>` |
| Enrichment › Lists | group `Tags` |
| Columns panel (Genes) | `gene tag` · `Written by Periodic genes` |
| Terms | the §0 rows: glossary.md |

## PCA view and PC subsets

pca-tools.md; `PCA_TEXT` in `src/lib/pcs.ts`. Texts of time-and-pca-steps.md §D unless marked "new" (not in the spec).

| Where | Text |
| --- | --- |
| tab, list header | `PCA · components` · `30 components` |
| list head, while loading | `PC` · `Variance` · `Top column` · `Computing summaries` |
| loadings | `Loadings` (new) · `PC 3 · 6.2% of variance` · `Top` · `+ genes` · `− genes` · `Copy genes` · `No genes` (new, an empty pole) · `No loadings in this dataset · run PCA` |
| columns | `Columns` (new) · `PCs × columns` · grid header `PC 7` · compact `PCs 1–10 · Expand for all` · `Column` · `Type` · `r` · `R²` · type cell `number` / `category` (new) · `3 columns left out` |
| strongest column | `leiden` `R² 0.82` · `total_counts` `r −0.71` · none `—` |
| gene sets | `Gene sets` (new) · `PCs` · `PC 3` · `Subset · 6` · `All · 30` · `Top genes` · `Collections` · `Significance (q) below` · `Enrich` · `Under 5 s` · `Running · 0:04` · `Stopped · 0:04` |
| gene sets, results | `No enrichment of top genes yet` · row `term` with `q 1.2e-6 · 14 genes` on its right (compact: `q 1.2e-6`, the opened row `14 genes`) · tooltip `term · q 1.2e-6 · 14 genes` · `No significant terms` · a pole without genes to test `No genes` · `Open enrichment` · toast `PCA enrichment · 14 significant terms` / `PCA enrichment · no significant terms` |
| subset bar | `PC subset · 6 of 30` · `PC subset · none` · placeholder `1–5, 7` · `Save subset` · `Not applied` |
| subset errors | `Use numbers and ranges from 1 to 30` · `Choose at least 2 PCs` · `Unavailable while a step runs` · `Not available in view only` |
| toast | `Saved PC subset · PCs 1–5, 7 · choose it in Neighbors, Integration or Guided Pseudotime` |
| saved list | `PCs 1–5, 7` · `Delete` · off: `Used by Neighbors` · PCA panel, 4 or more `Show all 5` (new), expanded `Show fewer` (new) |
| PCA panel | `PC subset · none` · `Choose` · `New subset` |
| representation choices | `PCA · all 30` · `PCA · PCs 1–5, 7` · of an older PCA `PCA · PCs 1–5, 7 · older PCA` (new) |
| under Use representation | `6 of 30 components` · `Change` |
| UMAP, Cluster, Transfer Metadata, scType by cells | `Neighbors on PCA · PCs 1–5, 7` |
| amber | `PC subset changed since Neighbors ran · rerun Neighbors` · `PC subset is from an older PCA · choose again` |
| History steps | `PC subset` · `Delete PC subset` (new) · `PCA enrichment` |
| History parameters | `PCs 1–5, 7 · 6 of 30` · `use_rep=PCA · PCs 1–5, 7, n_neighbors=20` · `PC 3 · top 100 · GO BP (1,204 sets)` |
| Results | `PCA · 30 components` · `PCA enrichment · GO BP` (new) |
| Enrichment tab and view heading, 3 or more collections | `Enrichment · GO BP + 2 more` · tooltip: the result's name |
| Terms | the §0 rows: glossary.md |

## Workflow editor: settings without a control

A File or Data param has a row only when the workflow sets it: its value as text (read only), with the reset. The text
is `valueText` in `src/lib/ui/workflows/valueText.ts`.

| Value | Text |
| --- | --- |
| a file | its name |
| a selection | History's words: `total_counts ≥ 500 + lasso on UMAP` · `cell mask · 4,305 cells` |
| Components | `UMAP 1, UMAP 3` · no embedding set `1, 3` |
| Path | `Drawn · 24 points · UMAP 1 × UMAP 2` · `Auto` |
| gene sets, lists | `Cell cycle · 2 genes` · several `Cell cycle · 2 genes, Hypoxia · 40 genes` |
| collections, gene tables | the same: `GO BP · 3 sets` · `Human · 62,700 genes` |
| Roles | `X: log-normalized · counts: raw counts` (the `?open` dialog line's form) |
| a list past 5 names | `g1, g2, g3, g4, g5 and 2 more` |
| a value that can't be listed | `3 items` · `2 keys` (new) · empty `None` |

## All · None

A checkbox group's label line: a multi-choice field (`ParamField`), each group's heading in the Gene sets and
Enrichment checklists (`CheckGroups`; a group without a head uses the field's label), and Guided Pseudotime's
`Categories`, `Fit categories` and `Start categories`. Shown from 4 options; the texts
are `CHECK_ALL_TEXT` in `src/lib/checkAll.ts`.

| Where | Text |
| --- | --- |
| right after the label, disabled options counted too | `3 of 12` |
| at the line's right, two buttons (the `·` is text); off when it would change nothing (`aria-disabled`, still focusable) | `All` · `None` |
| their accessible names | `Select all <label>` · `Clear <label>` |

## Group labels (app and embed)

Build spec: HANDOFF "Group labels in the app's violin, box and strip plots" (2026-12-28); the text is
`GROUP_LABELS_TEXT` in `src/lib/plot/cutLabel.ts` (the embed's `EMBED_TEXT.groupNames` is the same function).

| Where | Text |
| --- | --- |
| a plot's accessible description (1D violins and strips, the Genes tab's violins, the dot plot; the embed's too) | `Groups: T cells, B cells, NK` · past 50 names `Groups: <50 names> and 12 more` |
| a cut label: hover, or a tap on touch (shown a moment) | the group's full name |
| a cut label as drawn | start and end around `…` (`gametoc…_HR2`) · labels one plot's cut makes alike (or that could read as each other's names): split elsewhere (`gametocyte_ma…A`, `gametocyte_fe…A`), else the end alone (`…R1_replicate_A`), the start alone (`gametocyte_ma…`), the part where they differ (`…HR1_…`) · every group label (1D violins, the Genes tab's and the embed's, the dot plot's groups and bracket names) through the same cut · the dot plot's names over gene brackets: the same cut, -45° when a bracket keeps under 6 characters |

## Storage in a folder on this computer

Mockups HANDOFF "Storage in a folder on this computer"; `docs/contracts/browser-storage.md` ("In a folder"); the texts
are `PLACE_TEXT` in `src/lib/state/storagePlace.svelte.ts`. "Browser copy lost" is now `Stored copy lost` for either
place (`BACKING_TEXT`, `DSP_TEXT.copyLost`).

| Where | Text |
| --- | --- |
| Settings › Storage, first row | `Keep new data in` · `Browser storage` · `A folder` |
| a folder connected | `<folder> · 4 stored · 2.9 GB` (the name in mono) · `Change folder…` · `Stop using folder…` |
| no folder picker (Firefox, Safari, phones) | `Folders need Chrome or Edge on a computer · data stays in browser storage` |
| sclab data found in the folder (toast) | `Found 3 stored datasets in <folder>` |
| a `sclab/` that isn't sclab's | `<folder>/sclab holds other files · choose another folder` |
| the first-time dialog | `Move browser storage to <folder>?` · `4 datasets · 2.9 GB · Files and snapshots included` · `Not now` · `Copy` · `Move`; only files there: `Files · 28 B` |
| an entry's Storage tab | `Stored in <folder>` · `Stored in this browser` · `Move to folder` · `Move to browser` |
| an entry's Storage tab, folder data | `Stored copy` · `Delete stored copy` · `Delete the stored copy of <name>?` · toast `Deleted stored copy · 28 MB freed`; the place section's heading `Stored in <folder>` with `4 stored · 2.9 GB` (no browser warning) |
| the moving strip | `Moving 2 of 4 · <name> · 1.2 GB` · `Stop` (datasets counted; files and restore points move along uncounted) |
| the moving strip, files and restore points | `Moving files · <name>` · `Moving restore points` |
| after a move (under the strip) | `<name> left in <folder>` (a file dropped there by hand: copied, never deleted) · `<name> not moved · a different copy is already in <place>` (the other place holds another save of it), places `<folder>` or `this browser` |
| a restore point written to the folder (over 2 s) | `Saving restore point · 1.2 GB` (no Stop) |
| a restore point not written | `Restore point not saved · <reason>` · `Retry` |
| stopped (toast) | `Stopped · moved 2 of 4` (datasets) |
| a move waiting for a save under way | strip `Waiting to move · saving` (no progress) · `Stop`; stopped while waiting: toast `Stopped · nothing moved` |
| a step running | `Move` · `Copy` · `Move to folder` · `Move to browser` · `Retry` off, tooltip `Unavailable while a step runs`; Stop using's `Move its data to this browser first` off with the same line under it |
| a failed move | `Moved 2 of 4 · <reason>` · `Retry`; reasons `the disk is full`, `access to <folder> was lost`, `<name> couldn't be read` |
| a move whose datasets moved, a file or restore point not | `Files not moved · <reason>` · `Retry` (*invented*) |
| moving back without room | `Not enough browser storage · needs 2.9 GB · 1.1 GB free` |
| Stop using | `Stop using <folder>?` · `Its data stays in the folder · new data goes to browser storage` · `Move its data to this browser first` · `Cancel` · `Stop using` |
| the band (Datasets, Start) | `<folder> needs your permission again` · `Access to <folder> was denied` · `Allow access` |
| the band, folder gone | `<folder> isn't found · moved or deleted` · `Choose folder…` · `Use browser storage` |
| an entry's tag | `Not connected` · `Folder not found` (also Load's tooltip) · `Changed outside sclab` · `Stored copy lost` |
| the status line of a lost copy | `Stored copy lost · open the source again` |
| a save declined (toast) | `Not saved · <folder> isn't allowed` (one toast; no `Can't unload · …` after it) |
| a save to a folder not found (toast) | `Not saved · <folder> isn't found · moved or deleted` |
| an unreadable record or files.json entry (Settings, under the folder) | `<name> couldn't be read` |
| a copy that is gone (load, merge, duplicate) | `Can't load <name> · its stored copy is gone` · `Can't merge · <name>'s stored copy is gone` · `Can't duplicate <name> · its stored copy is gone` |
| the Start page's stored list | heading `Stored datasets`; both places holding data: line 2 ends `· in this browser` or `· in <folder>` |
| the Datasets page, both places holding data | a row's line under its name ends `· in this browser` or `· in <folder>`; the detail header: a muted tag `in this browser` / `in <folder>` |
| an entry's Storage tab, a copy not loaded yet | `Size` its file's size (no in-memory note); a dropped file's `Source` (kept by its copies, while it has no source of its own): `Added to <folder> outside sclab` |
| sizes under 1 MB | `28 B` · `24 KB` (not `0 MB`) |
| usage lines (Datasets toolbar, Settings) | `4 stored in <folder> · 2.9 GB` · `2 stored in this browser · 0.4 GB` |
| Files page header | `In <folder>` · `In this browser` |

## Find genes (gene set dialog)

Build spec: HANDOFF "Find genes in the gene set dialog" (2026-12-29); the texts are the `find…` entries of `REF_TEXT` in
`src/lib/references.ts`, the query rules `src/lib/geneFind.ts`. `<component>` is the component's short label (`ME49`,
`GRCh38`).

| Where | Text |
| --- | --- |
| the collapsible section above the Genes box, and the field's label | `Find genes` |
| the field's placeholder | `surface antigen · "exact phrase" · SAG OR SRS · -pseudo · SRS*` · with Regex on `Regular expression · case is ignored` |
| the toggle chips | `ID` · `Name` · `Description` · `Regex` |
| the `?` tooltip, one line each | `words · all must match` · `"…" · exact phrase` · `OR · either` · `-word · exclude` · `* · any characters` · `Matches anywhere in the field` · `Case is ignored`; with Regex on the one line `Regular expression · case is ignored` |
| the count line | `128 match · 12 already in the set` · empty query `8,322 genes in ME49` |
| All · None | `116 of 116` |
| a gene already in the set | `in set` |
| past 200 rows | `Show all 1,240` |
| the button and, for 3 s, the line after it | `Add 116 genes` · `Added 116 genes` |
| no gene table for the component | `ME49's gene table isn't loaded` · `Load gene table` (none when the component has no annotation release) |
| no match | `No match` |
| unclosed quote | `Unclosed quote` |
| invalid regex | `Invalid pattern · Unterminated group` (the browser's reason) |
| over 2,000 matches (amber) | `2,431 match · check the pattern before adding` |
| the search took over 2 s | `Search stopped after 2 s · simplify the pattern` |

## Genes view

Build spec: `layouts/specs/genomes-gene-table.md` (2026-12-30, with its Download section); the texts are the genes view
entries of `REF_TEXT` in `src/lib/references.ts`. Counts join their noun with a no-break space (`fmtCount`).

| Where | Text |
| --- | --- |
| back link | `← Toxoplasma ME49` (the reference) · `← GO · biological process` (from a term) |
| title row | `Edit` (a custom set) |
| the component's Genes link, accessible name | `Show 8,322 genes of ME49` |
| the search field | `Search genes` · terms `Filter terms`; the `?` is Find genes' lines |
| count line | `120 genes` · `38 of 120 genes` · tail ` · 4 renamed · 1 ambiguous · 3 unknown` (zero parts left out) · `1,204 terms` · `38 of 1,204 terms` · `Reading` · `Unclosed quote` |
| selection | `3 selected` · `All` · `None` (`Select all Genes`, `Clear Genes`) |
| headers | `ID` · `Name` · `Description` · `Status` · `Current ID` · `Term` · `Genes` |
| status words, marks | `Unknown` · `Renamed` · `Ambiguous` · marks `Renamed ID` · `Ambiguous ID` |
| the ID tooltip's last line | `Unknown ID · not in ToxoDB 68` · `Renamed ID · gene info from ToxoDB 68` · `Ambiguous ID · maps to <ids>` |
| a status word's tooltip on gene set and component pages (glossary.md's rows, gene-aliases.md §8, with "this list" for "the dataset"; a plain title until the shared glossary hover) | `Unknown · unknown ID` / `The ID is not in the gene info release or its alias table` · `Renamed · renamed ID` / `The gene has another ID in the gene info release · this list keeps its own` · `Ambiguous · ambiguous ID` / `The old ID maps to several current genes · left without a name` |
| copy button | `Copy 120 gene IDs` · `Copy gene IDs` (off) · `Copy 1,204 term IDs` · `Copy term IDs` (off) |
| ⋯ menu | `Copy actions` · head `All 120 rows` · `Shown · 38` · `Selected · 3` · `Copy names` · `Copy current IDs` · `Copy table` · `Download CSV · 120 rows` · terms `Download CSV · 1,204 terms` · `Download term × gene · 1,204 terms` |
| toasts | `Copied 120 gene IDs` · `Copied 1 gene ID` · `Copied 117 names · 3 genes have no name` · `Copied 117 current IDs · 3 genes have none` · `Copied 120 rows` · `Copied 1,204 term IDs` · `Downloaded GRCh38_Mitochondrial_genes.csv` · `Can't copy · clipboard blocked` · `Can't download <file> · <detail>` |
| under the header | `No genes` · `No match` |
| the gene table | `ME49's gene table isn't loaded` · `Load gene table` · `Can't read ME49_genes.tsv · <reason>` |
| file names (not UI text) | `GRCh38_Mitochondrial_genes.csv` · `<reference>_<component>_genes.csv` · `<reference>_GO-0006915_genes.csv` · invented: `<reference>_<collection>_terms.csv`, `<reference>_<collection>_term_genes.csv` |
| TSV / CSV headers (not UI text) | `gene_id` · `symbol` · `gene_id_current` · `gene_id_status` · `description` · `term_id` · `term` · `n_genes` |

## Plot legend: NA row

A click selects the cells without a value, with the modifiers, in every plot.

| Where | Text |
| --- | --- |
| the row's label | `NA` |
| a category "NA" in a column with missing values too: its row, the selection chip | `"NA"` · `leiden = "NA"` |
| its tooltip | `Select leiden is NA` |
| its tooltip in violins (no missing value is drawn; hover and focus change nothing) | `Missing values aren't drawn in violins` |
| the selection, History ("is" for missing only) | `leiden is NA` · with categories `leiden in 1, 3 or NA` · as code |
| a real category, "NA" too | `leiden = NA`, as any value |
| removed from a selection | History `leiden is not NA` |
| Keep / Drop slot (panel, History) | `leiden is NA` · `leiden is not NA` · `leiden is one of 1, 3 or NA` |
| under an edited list that takes NA too | `or NA` |
| Workflows editor's tests | `is NA` · `is not NA` |
| the one case no filter says (categories and NA both removed) | `Recorded as a cell mask · missing values` · `as mask` |


## Loading on a Jupyter kernel

Mockups, 2026-12-30. A dataset this browser holds (its stored copy, a picked file) is uploaded to the kernel to load. The
texts are `LOAD_KERNEL_TEXT` in `src/lib/state/datasets.svelte.ts`; `no stored copy` is the sessions' `SESSION_TEXT.noCopy`.

| When | Text |
| --- | --- |
| the job card's second line, uploading | `Uploading to the kernel · 12 of 40 MB` |
| the job card's second line, once uploaded | `Reading <name> on the kernel` |
| its stored copy is gone (toast, with `Open source again`; no source here: `Open…`) | `Can't load <name> · no stored copy` |
| a folder from this computer (toast; the start page's row too) | `Can't load <name> · folders from this computer don't open on a kernel` with `Use Python in this browser` |
| a Datasets row with a local folder and no data here | `Use Python in this browser` (its click says the line above, then switches) |
| a Datasets row with a picked file this page no longer has | `Locate file…` (the file chosen is uploaded) |
| the Open page's tab | `Single dataset`: `Drop a file here` · `Files: .h5ad, 10x .h5` · `Uploaded to the kernel · size check first, against kernel memory`; a folder: `Folders from this computer don't open on a kernel · use Server files` |
| the Open page's `This computer` (folders added here) | a file's `Open` uploads it (`Uploaded to the kernel · size check first, against kernel memory`); Zarr and 10x mtx rows listed, off, tooltip `Folders from this computer don't open on a kernel · use Server files`; empty state `Add a folder to browse its datasets · files upload to the kernel on Open` |
| a Datasets row with a file from an added folder, its folder readable | `Open source again` (read from the folder, uploaded; no dialog) |

A page the Jupyter server serves has no Python in the browser: no `Use Python in this browser` (the folder's toast has no
action, its row keeps `Open…`).

## Open page: This computer

Mockups spec `open-folders.md` (2026-12-30), verbatim; `FOLDERS_TEXT` in `src/lib/state/localFolders.svelte.ts`
(docs/contracts/open-folders.md). Reused strings (`PLACE_TEXT`, ServerSource's table, LocalSource's notices) are
unchanged.

| Where | Text |
| --- | --- |
| tabs | browser `This computer` · `Single dataset` · `URL` · `S3`; kernel `Server files` · `This computer` · `Single dataset` · `URL` · `S3` |
| off tab (Firefox, Safari, phones): tooltip (never the tab in view, no panel) | `Browsing folders needs Chrome or Edge on a computer` |
| list | `Folders` · `Add folder…` · × `Remove from list` (accessible name `Remove <folder> from list`) |
| toasts | `Removed <folder> from the list` + `Undo` · `<folder> is already in the list` · `<folder> is the storage folder · its datasets are on the Datasets page` |
| empty state | `No folders yet` · `Add a folder to browse its datasets · not uploaded` (kernel: `… · files upload to the kernel on Open`) |
| crumb bar | `Files on this computer` · `Datasets only` · filter `Filter this folder` (accessible name) |
| table | `Folder listing` (accessible name) · `10x mtx · 3 sets` · `Storage folder` (tooltip `Stored datasets are on the Datasets page`) · `.h5ad.gz` tooltip `Gzip files not supported` |
| listing | `Listing… 12,000 items` · `Reading sizes · 2,400 of 10,000` · `First 50,000 items shown · this folder holds more` · `No matches in this folder` · `No files in this folder` |
| errors | `<path> isn't found · showing <parent>` · `Can't read <folder>` + `Retry` · `Can't open · <name> isn't found · moved or deleted` |
| opening a Zarr | `Reading folder · 12,000 files` |
| Datasets, Sessions | `Can't load <name> · <folder> isn't allowed` + `Allow access` · `Can't load <name> · <folder> isn't found · moved or deleted` + `Locate file…` / `Open…` |
| local-only tag | `This computer only` (tooltip `Works on this computer only`) |

## Workflow not installed here

The workflow chosen is the app's, kept across backends (localStorage `sclab-web.workflows.ref`, JSON `{key, name,
plugin}`; a custom one `{toml, name}`; an earlier build's bare key is rewritten as JSON when read). What is sent with an
open, switch, restore or activation is the effective workflow for that backend: the choice if its `workflow.list` lists
it (read before the first send, with or without a dataset open), else Standard. The choice is kept and applies again on a
backend that has the plugin. Python still falls back to Standard for a key it lacks (rpc `_host_workflow`), as a safety
net. Said once per backend switch or page load, as a warning: `wfMissingText` in `src/lib/state/workflows.svelte.ts`.

| When | Text |
| --- | --- |
| the choice's name and plugin stored | `Droplet QC needs scbamqc · using Standard` |
| no plugin stored (a built-in another sclab lacks) | `Transfer metadata isn't installed here · using Standard` |
| only the key stored (chosen in an earlier build) | `droplet_qc isn't installed here · using Standard` |

## Workflows page: Use this workflow

HANDOFF "Workflows page: use a workflow without data". `WF_USE_TEXT` in `src/lib/state/workflows.svelte.ts`. The open
workflow's header: `Use this workflow` (btn-secondary) first among the actions; the one in use has no Use button, and an
`In use` tag with a check beside the name field (the style of `Built-in · read-only`, after it). The list: `In use` on
the workflow in use (one row; on the selected row a surface fill with a line border), no `Default` tag, no button per
row. With no data open, "in use" is the workflow the next dataset opens with on this backend. The dataset in the toast is
named as the top bar names it (no file extension). The fallback toast keeps `using Standard`, and a workflow name of up
to 20 characters, on one line (no-break spaces).

| When | Text |
| --- | --- |
| off: a plugin's workflow this backend lacks (listed from what the app knows) | `scbamqc isn't installed in this backend` |
| off: errors (before unsaved changes: it can't be saved) | `Fix 3 errors first` · `Fix 1 error first` |
| off: unsaved changes | `Save changes first` |
| off: a step runs, a switch | the page's lock text (`editor.lockText`) |
| used, a dataset open (a switch, changed values kept) | `Using Strict QC · synthetic_a` |
| used, no dataset open | `Using Droplet QC · for the next dataset` |

## Plot bar: Color column (C)

| Text | Where |
| --- | --- |
| `Color column · C` | the plot bar's Color part; `Color column` while Settings › Keyboard "Single-key shortcuts" is off |
| `Invert selection · I` | the Select tab's Invert; `Invert selection` while single-key shortcuts are off |
| `Locked while drawing a path · finish drawing first` | the Color part while a pseudotime path is drawn (faint) |
| `Search genes for 'CD3E'` · `No columns match` · `38 of 126 columns` | the Color column picker |
| `Colored by leiden` · `Color removed` | its polite live region |
| `Single-key shortcuts` | Settings › Keyboard switch (on by default) |

Hints for `/`, `?` and `[ ]` keep their key with the switch off: those keys still work.

## Species in sample: a species the library lacks

Mockups layouts/specs/organism-lookup.md, with Mockups' answer of 2026-12-30. `TAXON_TEXT` in `src/lib/taxonomy.ts`;
the readable name is `speciesLabel` in `src/lib/references.ts`. A stored species whose id or name the Genomes library
doesn't have is never shown by its raw registry id: the id's prefix (`organism:`, `builtin:`) is dropped, a trailing
`-2` too, hyphens read as spaces. The raw id goes in the name's tooltip only. The readable name is what Look up sends to
NCBI Taxonomy, what `Use '…' as a new species` offers and what the × toast names; the Datasets list and the Samples
chips read it too. The tag still shows the item's `taxon_id` when it has one.

| When | Text |
| --- | --- |
| the field at rest (`organism:Cryptosporidium-parvum`) | `Cryptosporidium parvum` · muted `· not in your library`; tooltip `organism:Cryptosporidium-parvum` |
| the link under the row: adds it as Mine (the readable name, the item's taxon ID), as a new species is added; the tail goes | `Add to library` |
| × | `Removed Cryptosporidium parvum` · `Undo` |

## Settings › General: Install app

`INSTALL_TEXT` in `src/lib/state/install.svelte.ts`. The row shows only while the browser offers an install and the app
isn't running installed.

| Text | Where |
| --- | --- |
| `Install app` | the row's label |
| `Install…` | its button: the browser's install prompt |
| `Opens in its own window · still needs a connection` | its help line |

## Match on (gene lists)

The `gene_key` param of Gene sets, Enrichment, scType and PCA enrichment (sclab dev121; docs/contracts/enrichment.md,
"Match on"). Label as Attach gene info's. `MATCH_TEXT` in `src/lib/matchOn.ts`; rpc `sclab_web.match_on`.

| When | Text |
| --- | --- |
| label | `Match on` |
| help | `The var names or the var column the listed genes are looked up in; default: the one most of them match` |
| first option, before the genes are counted | `Auto` |
| first option | `Auto · gene_id · 118 of 120` (`Auto · var_names · …` when that is the var names) |
| a column | `symbol · 96 of 120` (`var_names (index) · 0 of 120`) |
| a match line (pasted genes, scType, History of scType and PCA enrichment), any column but the var names | `… · matched on symbol` |
| History of Gene sets and Enrichment | `gene_key=symbol` (nothing for the var names; the match counts are not shown) |
| a run that finds none of its genes: Run is off with this as its tooltip and in the panel; a queued run's step error and job card | `0 of 120 genes found · matched on symbol · try another Match on column` (no `matched on` for the var names) |
| the same, scType with "Match case" on (comes first) | `0 of 120 genes found · matched on symbol · 96 found with Match case off`; `… · try Match case off` when none is found with it off either |
| the same, with no other column to choose | `0 of 120 genes found` |
| Score each genome, under Match on: a genome that will be skipped | `T. gondii · 0 of 40 genes found · skipped` (its sets' genes, else its gene table's size; `T. gondii · 0 genes found · skipped` with neither) |
| the same, one of a genome's sets (its others are written) | `T. gondii · Apicoplast · 0 of 12 genes found · skipped` |
| the same, a genome's "%" column while its sets are written | `ME49 · % column skipped · none of its genes found` (the genome named as in the lines above) |
| under Writes, no gene table and no gene in any genome (no line per genome for "%" then) | `No % columns · they need a gene table per genome` |
| History of a run that skipped, a line per genome (the genome's short label) | `ME49 skipped · 0 of 40 genes found` (`ME49 skipped` when the count isn't known); a set alone: `ME49 · Apicoplast skipped · 0 of 12 genes found`; a "%" alone: `ME49 · % column skipped` |
| History of a run without any gene table and no "%" written: one line instead of the "%" ones | `No % columns · no gene tables` |
| the run's toast, after its column counts | `Gene sets · 3 columns added · 1 genome skipped` · `· 2 sets skipped` (sets of genomes that are written) · `· 1 genome · 2 sets skipped` |
| Score each genome, nothing in any genome and no gene set | `No genes found in any genome · check the gene IDs or the reference` |

## Split genomes: gene IDs from a column

sclab dev122 takes `gene_id` from a prefixed var column (`gene_ids`) when the gene names are symbols
(docs/contracts/split-genomes.md). Said only when it happens. `SPLIT_TEXT.idsFrom` / `fromNames` in
`src/lib/splitGenomes.ts`.

| When | Text |
| --- | --- |
| the line under the prefix table | `Adds gene_id, gene_genome, gene_name · IDs from gene_ids · the dataset's gene IDs stay as they are` |
| History's head line | `2 genomes · 4,399 + 3,105 genes · adds gene_name · IDs from gene_ids` |
| some genes have no usable ID there (both lines) | `… · IDs from gene_ids · 3 IDs from gene names` (`1 ID from gene names`) |

## UMAP step: presets and Keep alt-preset UMAPs

sclab dev123's `preset` and `keep_alt_presets`. `UMAP_TEXT` in `src/lib/state/umapPresets.ts`.

| When | Text |
| --- | --- |
| the control's label | `Layout` |
| its segments | `Tightest` · `Tight` · `Default` · `Loose` · `Loosest`; `Custom` (a state, after an edit) |
| a segment's tooltip | `Min. distance 0.2 · spread 1.0` |
| under it, with a neighbor graph | `Built on 15 neighbors · fewer: finer local detail · more: broader layout · set in Neighbors` (`Neighbors` opens that step) |
| the toggle and its help line | `Keep alt-preset UMAPs` · `Default writes UMAP · other presets write their own (UMAP · tight) · a rerun replaces its own` |
| Min. distance and Spread with the toggle on (tooltip) | `Set by the presets · turn off Keep alt-preset UMAPs to edit` |
| no preset selected: Run is off with this | `Choose a preset` |
| Run with several | `Run 3 presets` |
| job card while they run | `UMAP · tight · 2 of 3`; 2D and 3D, one counter over both: `UMAP 2D · tight · 2 of 6`; 3D alone: `UMAP 3D · tight · 1 of 3` |
| a copy's name in plots and pickers | `UMAP · tight` (3D: `UMAP 3D · tight`; a 2D copy beside a 3D UMAP: `UMAP 2D · tight`; axes `UMAP 1 · tight`) |
| the 3D axis selects (Plot tab) | the embedding named over them (`UMAP 3D · tight`), `X axis` · `Y axis` · `Z axis`, options `1` · `2` · `3` (PCA: `PC1`…) |
| the list under the toggle, its rows and × | `Kept copies` · a row per copy, named as plots name it · `Drop UMAP · tight` |
| the order of UMAPs with copies (picker, Kept copies, Columns) | the 2D UMAP, its copies in preset order, the 3D UMAP, its copies |
| the folded params | `More options` |
| History, one preset | `UMAP` · `tight · min. distance 0.2` (3D: `… · 3D`; Default and Custom as any step) |
| History, several | `UMAP` · `3 presets · default, tight, loose`, then a line per preset `tight · min. distance 0.2` |

## Drop embeddings

sclab dev123's `drop_embeddings`, in the Columns panel of Cells and UMAP's Kept copies. `EMB_TEXT` in
`src/lib/state/columns.ts`.

| When | Text |
| --- | --- |
| the section under the obs columns; without embeddings | `Embeddings` · `No embeddings yet` |
| a row | the name as plots show it · `X_2Dumap_tight · 2D` · `Written by UMAP` |
| the panel's Drop button | `Drop 1 embedding` · `Drop 2 columns · 1 embedding` |
| the footer under both lists | `12 columns · 4 embeddings` (the embeddings part only when there are any) |
| the confirm's title | `Drop 1 embedding?` · `Drop 2 columns and 1 embedding?` |
| an embedding's usage line | `shown in the plot` · `selection filter` · `UMAP output` |
| the same, other steps built on it (amber; warns only) | `Neighbors was built on it · it stays as it is` · `Neighbors and UMAP were built on it · they stay as they are` |
| toast | `Dropped UMAP · tight` · `Dropped 2 embeddings`, then `· plot now shows UMAP` when a plot switched |
| History | `Drop embeddings` · `UMAP · tight, UMAP · loose` |
| the names in a History line, for copies | as they read when the step ran, kept when the 3D UMAP comes or goes: `UMAP 2D · tight, UMAP 3D · tight` (recorded beside the entry, not in its params; an entry without them: as the data reads now) |
