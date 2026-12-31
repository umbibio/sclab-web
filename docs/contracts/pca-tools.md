# PCA tools

The PCA results view and PC subsets (time-and-pca-steps.md §0, §D). Texts: wording.md. Code: src/py/sclab_web/pcs.py,
src/lib/pcs.ts, src/lib/state/pcaView.svelte.ts, src/lib/ui/results/Pca*.svelte.

## Subsets

`sclab.tools.pca.select_pcs` writes `obsm["X_pca_pcs_<ranges>"]` (`X_pca_pcs_1-5_7`: sorted, so one set has one key)
and `uns["pc_subsets"][key] = {pcs, source}`. A subset is only ever a choice inside a step; `X_pca` stays the default
and several subsets exist side by side.

| Step (hidden from the step list) | Params | Over |
| --- | --- | --- |
| `pc_subset` ("PC subset") | `pcs`, `of` | `select_pcs` |
| `drop_pc_subset` ("Delete PC subset") | `key`, `pcs` | `drop_pc_subset` |
| `pc_enrichment` ("PCA enrichment") | `collections`, `pcs` (null: all), `n`, `alpha`, `key_added` | `pc_enrichment` |

They are History entries, so replay (Stop, Cancel, reopen) recreates a subset before the steps that read it, and the
generated code has the sclab calls.

- **Which records count**: only one with `source == "X_pca"`, `pcs` ascending in 1..(PCs of `X_pca`), under the key
  those PCs give, with a matrix of that many columns. Any other record a file holds is ignored (never an error), and
  its `obsm` entry is a plain embedding. The app reads a key's PCs from its name up to PC 10,000.
- **Used by**: the last successful run of each step (per output) whose `use_rep` or `order_rep` is the subset. Delete
  is off for such a subset. Integration's output is named after its input, so each input counts.
- **Older PCA**: a subset is stale when its matrix no longer equals those columns of `X_pca`.
- **All columns**: Neighbors on a subset uses all its columns (its `dims` is ignored and hidden). So does Guided
  Pseudotime, by sclab's default (dev108: `n_dims` None), so History and the code carry no `n_dims`; an older entry
  that recorded it replays with it.

## RPC

| Method | Params | Returns |
| --- | --- | --- |
| `pca.summary` | | `n`, `ratio`, `loadings` (whether `pca.loadings` answers), `columns` (`key`, `kind`, `values`: Pearson's r of a number, R² of a category), `left_out` |
| `pca.loadings` | `pc`, `n` = 20 | `plus`, `minus`: `[[gene, loading]]` |
| `pca.enrichment` | `pc` | null, or per pole `tested` (it had genes to test), the number of significant terms and the 5 of lowest q; from the newest "PCA enrichment" after the last PCA that covers the component |

All three are computed on demand, write nothing and are allowed in view only. `dataset.summary` carries
`pc_subsets: [{key, pcs, stale, used_by}]` and `graph_rep` (the neighbors graph's representation). `results.list` has
one entry of kind `pca` ("PCA · 30 components"); `step.panel_state` of Neighbors and Integration names the subsets in
`use_rep`'s options.

## View

The plot tab "PCA · components", History & tables' Results and, in one column, the inspector's Results tab. Left: the
variance figure (the subset's components marked), the subset bar and the components. Right: the selected component's
loadings, the obs columns, and the gene sets of its top genes (with "Match on", the column those genes are looked up
in: enrichment.md, "Match on"). The PCA panel lists the saved subsets; the panels of
Neighbors and Integration say "6 of 30 components"; the graph's readers (UMAP, Cluster, Transfer Metadata, scType by
cells) say which subset Neighbors used.

UMAP has no representation of its own: it lays out the neighbors graph, so its panel has the muted line instead of an
Embedding choice.
