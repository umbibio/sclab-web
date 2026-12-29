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
| Built-in / Mine | the app's own Genomes entries (read-only) / the user's | preset, default, custom, user entry |
| fingerprint | a file's content hash, shortened | sha256 |
| package | an optional Python package (Settings → Packages) | dep, feature, extra |
| restore point | a saved copy taken before a step | snapshot (of the dataset) |
| History | the recorded steps; replayed to rebuild a dataset | log |
| Log | the app's messages (Log tab) | console |
| check | looking at a URL or a file before opening it | probe |
| file type | `.h5ad`, `.h5`, `.zarr`, mtx | suffix, extension |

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
| the dialog | `Open this dataset?` · the name · `1.2 GB` or `Size unknown` · `From <host>` |
| not https | `Only https addresses can be opened` |
| a file or a Zarr store that didn't answer | `Can't reach <host> · <why>` (`404 Not Found`, `Blocked or no answer · server must allow this site (CORS)`, `No answer`) |
| no zarr.json or .zmetadata | `Not a Zarr store · no zarr.json or .zmetadata at this address` |
| a v3 store without consolidated metadata | `No consolidated metadata · write with sclab.io.write_web_zarr` |

No file type is refused from the address: any https address that isn't an `.h5ad` or `.h5` is checked as a Zarr store
after Open.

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
| Analyze | `Default` (invented: the Layer field's default, the layer genes are colored from) · `Temporary` (tooltip `Temporary · not saved · gone when this page closes`) · `Results stay in this page · never saved` · `DE` · `Gene list score` · `Compare` · `Selection vs rest` · `Groups` · `Group by` · `Group` · `All groups` · `Reference` · `Rest` · `Method` · `Layer` · `Genes` · `Name` · `Run` |
| Analyze lines | `Selection · 2,340 cells` · `Paste genes · one per line or comma-separated` · `5 of 6 genes found · not found: CD3X` · `Score 1` · `Under 5 s` · `About 40 s · in the browser` · `· can't be stopped, only closed` |
| Run is off | `Select cells first` · `Choose a group` · `Paste genes first` · `No genes found in this dataset` · `Too large to analyze in the browser` (SPEC adds `· Open in sclab` once that button exists; the estimate line says it too) · `<name> is running` |
| after a run | `<name> finished` + `View results` · `Score 1 added · temporary` · `Failed · <first line>` |
| while it runs | `Running · 1:23` · `Close` · `Can't be stopped in the viewer · Close ends it and restarts Python` · `Plots that need new data wait until it ends` · job chip `DE · 1:23` |
| Close | `Close this analysis?` · `<name> is still running · closing ends it and restarts Python` · `Open tabs and pins stay · other temporary results are lost` · `Keep running` · `Close and restart` · toast `Stopped · <name>` |
| Results | `No stored results in this dataset` · `Analyze runs a temporary DE or gene list score` · group `Temporary · <n>` · a score's row `Gene list score · 5 of 6 genes` |
| entry points | + menu `DE`, `Gene list score` (each with the tag) · `DE vs rest` beside the selection chip |
| signed address (§3.12) | About: the address without its query, then `signed` · `Can't link · signed address` · `Can't embed · signed address` |
| a download past the cap | `Too large for the viewer · over 1 GB · limit 1 GB` (invented: the size isn't known) |
| a store Python can't be shown (invented) | `No consolidated metadata · the viewer reads consolidated stores only` · `Can't read in the browser · X: chunks of 400 MB decoded · limit 64 MB` · a request the guard refuses: `Not read in the viewer · <address>` |

## Embed: 3D embeddings

Build spec: `sclab-web-mockups/embed-viewer/SPEC.md` §2.11 and §4; the texts are `EMBED_TEXT` in `src/embed/text.ts`
(with every other string of the embed).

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
| settings | `Time` · `Bins` · `Adjusted p below` · `More options · 1 set` · `Harmonics` · `Layer` |
| a Time option | `pseudotime · periodic` · `pseudotime_2` · `real_time · 24 h · periodic` |
| under Bins (muted; the second amber) | `10 bins · 212 cells in the smallest` · `2 of 10 bins under 30 cells · left out` |
| under Harmonics above 1 | `Peak time is the first harmonic's` |
| field errors | `Use a whole number from 4 to 100` · `Use a whole number from 1 to 4` · `Use a number above 0, up to 1` |
| above Run | `Under 5 s` |
| toast | `Periodic genes · 412 of 18,204 genes` · `Periodic genes · none at adj. p 0.05` |
| result summary | `412 of 18,204 genes · 10 bins · 1 harmonic · adj. p 0.05 · counts` |
| selector, figures | `Periodic · 412` \| `All · 18,204` · `Profile` · `Peak times` |
| Profile | `SAG1 · peak 0.31 · amplitude 1.24 · adj. p 2.1e-8` · `2 bins left out · under 30 cells` |
| table | `Search genes` · `Gene` · `Amplitude` · `Peak time` · `adj. p` (full `adj. p-value`) · `R²` · `p-value` · `Mean` · `No periodic genes at adj. p 0.05 · Show all` |
| Export menu | `Copy genes` · `Download CSV · 412 rows` · toast `Copied 412 genes` |
| stale | `pseudotime changed since this run · rerun to update` |
| History parameters | `pseudotime · counts · 10 bins · 1 harmonic · adj. p 0.05` |
| Genes choice | `All genes · 18,204` · `Highly variable genes · 2,000` · `Periodic genes · 412` · another tag `<column> · <n>` |
| Enrichment › Lists | group `Tags` |
| Columns panel (Genes) | `gene tag` · `Written by Periodic genes` |
| Terms | the §0 rows: glossary.md |

## PCA view and PC subsets

pca-tools.md; `PCA_TEXT` in `src/lib/pcs.ts`. Texts of time-and-pca-steps.md §D unless marked "new" (not in the spec).

| Where | Text |
| --- | --- |
| tab, list header | `PCA · components` · `30 components` |
| list head, while loading | `PC` · `Variance` · `Top genes` · `Top column` · `Computing summaries` |
| loadings | `Loadings` (new) · `PC 3 · 6.2% of variance` · `Top` · `+ genes` · `− genes` · `Copy genes` · `No loadings in this dataset · run PCA` |
| columns | `Columns` (new) · `PCs × columns` · `Column` · `Type` · `r` · `R²` · type cell `number` / `category` (new) · `3 columns left out` |
| strongest column | `leiden · R² 0.82` · `total_counts · r −0.71` |
| gene sets | `Gene sets` (new) · `PCs` · `PC 3` · `Subset · 6` · `All · 30` · `Top genes` · `Collections` · `Significance (q) below` · `Enrich` · `Under 5 s` · `Running · 0:04` · `Stopped · 0:04` |
| gene sets, results | `No enrichment of top genes yet` · `term · q 1.2e-6 · 14 genes` · `No significant terms` · `Open enrichment` · toast `PCA enrichment · 14 significant terms` / `PCA enrichment · no significant terms` |
| subset bar | `PC subset` · placeholder `1–5, 7` · `6 of 30` · `none` · `Save subset` · `Not applied` |
| subset errors | `Use numbers and ranges from 1 to 30` · `Choose at least 2 PCs` · `Unavailable while a step runs` · `Not available in view only` |
| toast | `Saved PC subset · PCs 1–5, 7 · choose it in Neighbors, UMAP or Guided Pseudotime` |
| saved list | `PCs 1–5, 7` · `Delete` · off: `Used by Neighbors` |
| PCA panel | `PC subset · none` · `Choose` · `New subset` |
| representation choices | `PCA · all 30` · `PCA · PCs 1–5, 7` |
| under Use representation | `6 of 30 components` · `Change` |
| UMAP, Cluster, Transfer Metadata, scType by cells | `Neighbors on PCA · PCs 1–5, 7` |
| amber | `PC subset changed since Neighbors ran · rerun Neighbors` · `PC subset is from an older PCA · choose again` |
| History steps | `PC subset` · `Delete PC subset` (new) · `PCA enrichment` |
| History parameters | `PCs 1–5, 7 · 6 of 30` · `use_rep=PCA · PCs 1–5, 7, n_neighbors=20` · `PC 3 · top 100 · GO BP (1,204 sets)` |
| Results | `PCA · 30 components` · `PCA enrichment · GO BP` (new) |
| Terms | the §0 rows: glossary.md |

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
