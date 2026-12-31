# Periodic genes

The step "Periodic genes" (time-and-pca-steps.md §0, §A): which genes follow a cosine wave along a periodic time.
Texts: wording.md. Code: src/py/sclab_web/periodic.py, src/lib/periodic.ts, src/lib/timeGenes.ts.

## Step

The app's step subclasses sclab's `PeriodicGenes` (dev107) and takes its place in sclab's registry before a Session is
built (`register_step("Analysis", replace=True)`, sclab dev109; process-wide, so a notebook on the app's kernel gets it
too): same name `periodic_genes`, description `Periodic Genes` (the History entry's `step`; shown as "Periodic genes"),
so History replays both ways. Params, `to_code`, `inputs` and `outputs` are sclab's, but for Time (periodic times only,
the newest first) and `alpha`'s label (`Adjusted p below`) and bounds (none, so the workflow editor keeps a number
field; above 0, up to 1 is checked for a new run). The app's adds the panel's checks and the time digests. The
panel runs `cosinor` (`steps.list` leaves out `method` and `min_pct_power_below`); a replayed `periodogram` entry runs,
and lists no result.

| Param | Default | Range |
| --- | --- | --- |
| `time_key` | newest periodic time | periodic time records |
| `method` (no field) | `cosinor` | `cosinor`, `periodogram` |
| `n` (Bins) | 10 | 4–100, whole |
| `layer` | the Raw counts layer (`CountsLayer`) | layers, not those ending `log1p` |
| `n_harmonics` | 1 | cosinor: 1 to (n − 2) / 2 |
| `alpha` | 0.05 | cosinor: above 0, up to 1 |
| `min_pct_power_below` | 0.75 | periodogram |

The other method's options are recorded as None, as sclab's step records them.

Run is off with, in order: no time record; no periodic one; no raw counts; a field out of range (`Check <field>`); no
bin with 30 cells; fewer filled bins than 2 × harmonics + 2. These are the panel's, for new runs. A replay of History
refuses only what sclab's step refuses (Bins above 100, `alpha` 0 and a time with no record all run), so every entry plain
sclab writes replays (sclab's params declare Bins from 4 and `alpha` 0 to 1; a replay does not check them). sclab's
refusals read in the app's words (wording.md), one without them in sclab's. An error of the run itself reads as one of the app's reasons, by sclab's `code`: `not_periodic`,
`too_few_bins`, and `too_few_cells_per_bin` (`No bin has 30 cells · use fewer bins`, or, when only some are short, which
a periodogram refuses, `Some bins have fewer than 30 cells · use fewer bins`); `not_raw_counts` (sclab dev109
`NotRawCountsError`) as `Needs raw counts · see Layer roles`. `step.panel_state` adds
`periodic: {bins, smallest, under}` (cells per bin, counted as sclab bins them) for the line under Bins.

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
`cosinor_r_squared`, `cosinor_intercept`, and `cosinor_curve_peak_time`, `cosinor_curve_peak_value` (the full curve's
peak, all harmonics); varm `profile`, `cosinor_fit`, `harmonic_amplitudes`; uns
`periodic_genes` (sclab's `params` and `bins`: the dropped bins and the true centres the result view reads; before
dev107 it has no `bins`, and the view reads the profile's columns),
with `time_record` and `time_values`, digests of the time's record (none without one) and of its column (to 1e-9) at
the run, and `time_cells`. The result is stale when the record no longer matches, or the values no longer do while there are as many
cells as at the run (Keep / Drop alone leaves fewer).

A result is listed only for `uns["periodic_genes"]` with `params.method` "cosinor"; one that can't be read is left out.

## The result view

"Peak time" is `cosinor_curve_peak_time` everywhere: the table's column (named so in the rows and the CSV), Peak times
and its range filter, Profile's caption and tick. A result from before sclab dev107 lacks it and reads
`cosinor_peak_time`; with one harmonic the two agree (within a thousandth of the cycle). `cosinor_peak_time` and
`cosinor_phase` are the first harmonic's and show in the Genes table only. With Harmonics above 1, Profile's caption adds
`peak value <v>` (`cosinor_curve_peak_value`). The result's Code selects the table's peak column; the step's recorded
call, params and History are unaffected.

A dragged peak time range keeps its chip (with ×) over Profile as over Peak times, as long as the table is filtered.
With no periodic genes and Periodic chosen, Profile draws no gene.

## RPC

| Method | Result |
| --- | --- |
| `results.list` | one entry, `kind: "periodic_genes"`, key `periodic_genes`, groups `periodic` and `all`, `periodic: {time_key, t_range, t_units, n_periodic, n_genes, bins, dropped, stale}` |
| `result.table` | `peak: [lo, hi]` limits the rows to that peak time range; `lo > hi` wraps over the cycle's end |
| `periodic.profile` `{gene}` | binned values, their times, the fit at 101 points, peak time, peak value (Harmonics above 1), amplitude, adj. p |
| `periodic.peaks` `{group, query}` | histogram of peak times, 50 bins |
| `genes.tagged` `{column}` | the genes a tag marks, in var order (their var gene_id where the steps match on it) |
| `var.table`, `table.export_info`, `table.export_csv` | `tag`: only the genes that tag marks |

All read only; the published viewer allows `periodic.profile` and `periodic.peaks`.

## Where a tag shows

PCA's Genes mask and Integration's Genes (labelled as the Genes choice; Integration's also in its order), Enrichment's Lists (group Tags, sent as `gene_lists`), the Genes table
(`periodic` as a check, a Genes filter beside the search, Export's Rows while filtered), the Columns panel (`gene tag`).

## Not built

- Gene trends (not built), and the `periodic` tag on gene search rows (a proposal in the spec).
