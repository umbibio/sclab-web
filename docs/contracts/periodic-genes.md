# Periodic genes

The step "Periodic genes" (time-and-pca-steps.md §0, §A): which genes follow a cosine wave along a periodic time.
Texts: wording.md. Code: src/py/sclab_web/periodic.py, src/lib/periodic.ts, src/lib/timeGenes.ts.

## Step

The app registers it (Analysis) over `sclab.tools.cellflow.periodic_genes(adata, time_key, method="cosinor")`; sclab
has no step of its own for it.

| Param | Default | Range |
| --- | --- | --- |
| `time_key` | newest periodic time | periodic time records |
| `n` (Bins) | 10 | 4–100, whole |
| `alpha` | 0.05 | above 0, up to 1 |
| `n_harmonics` | 1 | 1 to (n − 2) / 2 |
| `layer` | the Raw counts layer (`CountsLayer`) | layers |

Run is off with, in order: no time record; no periodic one; no raw counts; a field out of range (`Check <field>`); two
bins with one name (sclab names a bin by its centre to 2 decimals); no bin with 30 cells; fewer filled bins than
2 × harmonics + 2. `step.panel_state` adds `periodic: {bins, smallest, under}`
(cells per bin, counted as sclab bins them) for the line under Bins.

## Time records and gene tags

`dataset.summary` carries:

- `times`: `[{column, t_range, periodic, t_units}]`, oldest first (History's last writer of a column is newest): each
  obs column with a record `uns[column]` holding a finite, increasing `t_range`. `periodic` is true only for a boolean
  true. A record that can't be read is left out. Preview order's `drawn_path` is not one.
- `gene_tags`: `[{column, n}]`: every true/false var column and how many genes it marks.

The Time field reads `times`; so does the Genes tab's Cyclic period (a periodic time's length). The Genes choice reads
`gene_tags`.

## Written

var `periodic`, `cosinor_amplitude`, `cosinor_peak_time`, `cosinor_phase`, `cosinor_padj`, `cosinor_pvalue`,
`cosinor_r_squared`, `cosinor_intercept`; varm `profile`, `cosinor_fit`, `harmonic_amplitudes`; uns `periodic_genes`,
with `time_record` and `time_values`, digests of the time's record and of its column (to 1e-9) at the run, and
`time_cells`. The result is stale when the record no longer matches, or the values no longer do while there are as many
cells as at the run (Keep / Drop alone leaves fewer).

A result is listed only for `uns["periodic_genes"]` with `params.method` "cosinor"; one that can't be read is left out.

## The result view

A dragged peak time range keeps its chip (with ×) over Profile as over Peak times, as long as the table is filtered.
With no periodic genes and Periodic chosen, Profile draws no gene.

## RPC

| Method | Result |
| --- | --- |
| `results.list` | one entry, `kind: "periodic_genes"`, key `periodic_genes`, groups `periodic` and `all`, `periodic: {time_key, t_range, t_units, n_periodic, n_genes, bins, dropped, stale}` |
| `result.table` | `peak: [lo, hi]` limits the rows to that peak time range; `lo > hi` wraps over the cycle's end |
| `periodic.profile` `{gene}` | binned values, their times, the fit at 101 points, peak time, amplitude, adj. p |
| `periodic.peaks` `{group, query}` | histogram of peak times, 50 bins |
| `genes.tagged` `{column}` | the genes a tag marks, in var order |
| `var.table`, `table.export_info`, `table.export_csv` | `tag`: only the genes that tag marks |

All read only; the published viewer allows `periodic.profile` and `periodic.peaks`.

## Where a tag shows

PCA's Genes mask (labelled as the Genes choice), Enrichment's Lists (group Tags, sent as `gene_lists`), the Genes table
(`periodic` as a check, a Genes filter beside the search, Export's Rows while filtered), the Columns panel (`gene tag`).

## Not built

- Integration's Genes list: sclab accepts only highly variable genes or all.
- Gene trends (not built), and the `periodic` tag on gene search rows (a proposal in the spec).
