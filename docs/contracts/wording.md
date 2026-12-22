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
| genome | a file's or dataset's tag: the assembly or strain ("GRCh38", "ME49"), an entry of the Genomes page shown by its name; the organism is only a label to group by | organism (as the tag), species, build, reference |
| Genomes | the page of organisms › genomes › annotation releases (docs/contracts/genomes.md) | registry, catalog |
| organism | the Genomes page's species entry: a name ("Toxoplasma gondii"), its NCBI taxon ID, a strain | species, taxon (alone) |
| annotation release | a genome's gene annotation version ("ToxoDB 68", "Ensembl 116") | annotation version, GTF release |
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
