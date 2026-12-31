# Gene sets and Enrichment

sclab 0.5.0.dev94 provides two steps: `gene_set_scores` (Processing) and `enrichment` (Analysis). The design is
sclab-web-mockups `layouts/enrichment-mock.md` (board `project/Enrichment.dc.html`). The wire types are in
`src/lib/backend/protocol.ts`.

## Steps list

- rpc `steps.list` lists both steps under the labels "Gene sets" and "Enrichment"; sclab's short labels are kept.
- Each step's panel replaces the generic fields:
  - `GeneSetsFields.svelte`
  - `EnrichmentFields.svelte`
  - `QcFilters.svelte`, added under QC's own fields
- State lives in `state/geneSetSteps.svelte.ts`. Strings and rules are in `src/lib/geneSetSteps.ts`.

## The dataset's reference

- The reference is Dataset info's `reference` field: a reference id in the library (the registry's `references`).
- The QC sets, lists and collections offered are those of the reference's components, grouped as "Human · GRCh38":
  - the genome's common name, else the species shortened ("T. gondii")
  - then the component's tag
- With no reference, a grey note shows: "This dataset has no reference" with "Open Genomes" (the app has no Reference field yet; the mock's "set one in Dataset info" waits for it).

## Gene sets

| Param | What the app sends |
| --- | --- |
| `sets` | the QC sets ticked, as sclab.gene_sets' JSON; `null` when none |
| `reference` | the reference id, only with Score each genome on |
| `registry` | the Genomes page's document, only with Score each genome on; the rpc converts it to sclab's registry |
| `layer` | the generic select |

Run reasons, in the app's order:
1. "Needs a reference"
2. "Choose a gene set or Score each genome"

Then sclab's own.

**Writes** follows sclab's `score_columns`:
- Each column is "pct_counts_" + the id, with every character outside [A-Za-z0-9_] replaced by "_". A repeated name gets "_2", "_3".
- The ids come in this order: the sets, then the component genomes, then the extras.
- A column already in obs is tagged "replaces".

**After a run:**
- The rpc answers `done`, which becomes the toast:
  - "Gene sets · 5 columns added · 2 replaced"
  - "Gene sets · 3 columns added"
  - "Gene sets · 7 columns replaced"
- With Score each genome, the run also sends `gene_tables` (sclab dev96's hidden param): the gene tables the app has read of the reference's components, as the Genomes page sends them; a component without one is scored by its ID patterns. With them `gene_table_sources`: each table's own file (its TSV in Files), for a replay to read it again; the backend sends sclab only those that read back to the table sent (checked with sclab's `source_holds`; sclab dev98+ refuses a run whose source doesn't; the step's dev99 `gene_table_source_mismatch` is not sent, and sclab records it nowhere; docs/contracts/genomes.md, Shapes and checks). sclab records each table as `{source, n, sha}` (`source` null for one dropped); History shows them as "Human (62,700 genes)". A replay of an entry whose table has no source, or whose source no longer reads to the recorded sha (sclab dev100 also accepts dev97's and dev98's readings of the same file), stops with sclab's reason, as is ("Replay stopped at <step> · <reason>").
- The summary's `gene_set_columns` maps column → id. It comes from `uns["sclab"]["gene_set_scores"]` and covers only the columns still in obs.
- Labels: "% <set name>", "% Human", "% <extra name>". Elsewhere they show:
  - Color picker: a "Gene sets" optgroup with entries like "% Mitochondrial · pct_counts_gene_set_Mitochondrial"
  - Columns panel: named by its label ("% Mitochondrial", the column name as tooltip), a muted "gene set" tag on the second line

## QC: gene set filters

**Cards**
- A set's column gets a card by itself. A genome's or extra's column comes in through "+ Add filter", whose menu heading is "Gene sets".
- × removes a card.
- The ≤ field takes a number from 0 to 100. An empty field means no limit.
- The violin and "N cells over" come from `qc.filter_stats {columns, max}`:
  - `top` is a round axis end
  - `bins` holds 40 counts from 0 to `top`
  - `over` counts the cells above the value, or NaN

**Run**
- With a bad value, the Run reason is "Check the Filters".
- step.run takes `qc_filters: {column: max}`. After QC, the rpc runs `filter_rows {filters: {column: {le: max}}}`, which adds a History entry of its own.
- The answer's `done` is "QC · 361 cells removed". The count covers the cells removed by the whole run.
- If the filters would leave 0 cells, the rpc refuses with QC's "No cells left · loosen the filters".

## Enrichment

**Fields**

| Field | Sent as |
| --- | --- |
| Method | `method` (ora \| gsea). Switching resets the set sizes: ORA 3 with no maximum (`max_size` 0), GSEA 15–500 |
| Genes from: DE result | `de_key` (options labelled "DE · leiden · 3 groups vs rest"); `contrasts`: `[]` when all are ticked (sclab: all), else the ticked ones; `direction` (ORA) |
| Genes from: Gene lists | Off under GSEA. `gene_lists {name: genes}`: the reference's custom sets ticked, and "Pasted genes" (parsed by `gene_sets.parse`, counted by `gene_sets.match` without `var_names`, against the open dataset; on var gene_id where the steps match it, split-genomes.md) |
| Collections | The reference's GO collections (BP, MF, CC), then its custom enrichment sets, each as a collection of one. Default: the GO BP collections |
| Cut-offs | `padj`, `logfc` (ORA from DE), `alternative`, `rank_by`, `nperm`, `seed`, `min_size`, `max_size`, `alpha`. Each value is sent once it reads right; while one doesn't, Run is blocked |
| More options | `ontology_path` (Files picker), `name` (its placeholder is the automatic name) |

**Staging**
- Collections are large. They go once through `gene_sets.stage {key, item}`, and the param then holds `[{"$staged": key}]`.
- The key is the id plus what tells the content apart. For a GO collection that is the term count and release; for a set, a hash of its genes.
- step.panel_state and step.run resolve the stubs. The panel's value answers the stubs as sent.
- Before a run, the app stages its choice again, so a restarted Python still has it.

**Run reasons, in order**
1. "Choose a contrast"
2. "Choose a list or paste genes"
3. "No collections · add them on the Genomes page"
4. "Choose a collection"
5. "Check <field>"

With no DE result, sclab's own reason shows instead ("Run Differential Expression first").

**Estimate, above Run**
- ORA: "Under 5 s".
- GSEA: "About 1 min · 3 contrasts × 10,000 permutations · in the browser".
  - The time is sclab's `seconds_hint`. When sclab gives none, it is 2.7 s + 1.8 ms per contrast × permutation.
  - Over 2 min the line is amber: "About 3 min in the browser · fewer permutations or a server is faster".
  - On a kernel, "in the browser" is left out.

**After a run**
- The toast is "Enrichment · 42 significant terms", or "Enrichment · no significant terms".
- The result opens in its plot tab. "View results" on the strip opens it too.

## Match on

Gene sets, Enrichment, scType and PCA enrichment have the param `gene_key` (sclab dev121), labelled "Match on": the
var_names (None) or a text / categorical var column, by default the one most of the listed genes are in (of `gene_id`,
the first name column and the var_names). Strings: wording.md, "Match on"; form: `ui/workspace/MatchOnField.svelte`.

- **Auto** is the form's first option: the param unset, so sclab's default follows the genes listed. It is never sent or
  recorded; History and replay have the column.
- **rpc** (`sclab_web.match_on`): a panel with the param also answers `match_on {set, auto, total, counts}`: whether
  the step holds a column (else Auto), what Auto resolves to, the distinct genes listed (0: none yet) and per option
  column how many of them it matches. scType's are of its markers file.
- A replay's panel holds the recorded column (None for an entry from before `gene_key`): rpc sets it on the session after
  `session.replay`, until it is unset (Auto).
- A run that would find none of its genes is refused (sclab itself writes zeros and says so in the run message): the
  panel answers `no_match` and, when nothing else blocks, `reason`, so Run is off with it as its tooltip; `step.run`
  refuses it too, before anything changes. A list with no genes keeps the empty-set reason. The advice after it, in
  order: scType with "Match case" on, `try Match case off` (with the count found with it off); no other column to
  choose, none; else `try another Match on column`. scType's marker line carries no advice.
- `n_listed` and `n_matched`, recorded by sclab's steps, are not settings: History leaves them out, and a replay of
  what already ran is not run again for them.
- `gene_sets.match {genes, key?}` and `genes.tagged {column, key?}` take the column (the pasted genes' count, the
  tags' genes); without `key`, the one the genes match most.
- A workflow export leaves `gene_key` out: it names a column of the data.
- PCA enrichment (the app's step, `sclab_web.pcs`) declares the param as sclab's steps do; the PCA view's block asks
  `step.panel_state` for it. It records no match counts.

## Empty genome columns

Gene sets with "Score each genome" (a `reference`): sclab (dev126) writes no empty genome column.

- A genome's set is skipped when none of the genes it matches is in that genome (with no gene assigned to the genome:
  when it matches none). A genome's "%" column is skipped when the data has none of its genes (by its gene table, else
  its ID patterns). Extras, and sets of no component, are always written.
- A column skipped this way that an earlier run wrote is removed. The run message names what was skipped, History
  records `skipped: [{genome, set}]` (`set` null: the "%" column) and `columns` (those written); both depend on the
  data, so a replay of what already ran is not run again for them. Older entries replay with skipping too.
- The app only predicts it for the panel (`genome_skips`, `sclab_web.match_on.genome_skips`): a muted line per genome
  none of whose sets will be written (without sets: whose "%" won't), else one per skipped set and one for a skipped
  "%"; Writes leaves the skipped columns out. With no gene table and no gene in any genome (`genome_no_tables`), one
  line under Writes stands for the "%" lines. History does the same
  for a run with no gene table and no "%" written: "No % columns · no gene tables". Run is off only when nothing matches in any genome (nor extra sequence,
  nor set of none).
- History has a line per skipped genome, set and "%" column, and the toast counts genomes and sets; wording.md,
  "Match on".

## Results

`results.list` has kind `enrichment` with `enrichment: EnrichmentInfo`:
- lists in table order, with ids "list|direction"
- collections, with `short`: "GO BP", or the collection's name
- `has_go`, `de`, `alpha`, `n_tests`, `n_sig`

The result's name is the run's Name, as typed. Without one the app names it (`src/lib/enrichmentNames.ts`, pure, used by the results store for the list, the plot tab, the header, Export TSV and the delete toast, and by the step for the Name placeholder): "Enrichment · ORA · GO BP + Bradyzoite markers", colliding collections with their species ("GO BP · Human + GO BP · T. gondii"), and a name already taken by an earlier result gets " (2)", " (3)". The rpc's own `name` (species unknown to it) is replaced on the list's arrival. A rerun adds a result.

Collections whose names collide carry their species, only then: the Collection filter ("GO BP · Human", "GO BP · T. gondii"), the name of a result without a Name ("Enrichment · ORA · GO BP · Human + GO BP · T. gondii") and History ("GO · biological process · Human (1,204 sets)"). The step's Collections list is grouped by genome and stays as is.

Opening a result (a run, View results, a term in the inspector) also selects it in the inspector's Results tab.

Lists: the Dots column heads and the table's List column leave out the "<identity> · " every list shares; the direction stays visible ("leiden 2 · up"). The full label is the tooltip. With 6 or more lists the columns are 72px; heads rotate 45° when one is wider than its column. The legend has its own column. The grid scrolls sideways only (at most 20 rows, so its height is its content's, head included); the term labels stay on the left.

Expanded rows show the genes as chips with "Copy genes": ORA the genes found, GSEA the leading edge.

History finds the step by name (an entry records sclab's description, "Gene Set Scores", "Enrichment") and shows Gene sets' and Enrichment's params short: sets, collections and gene lists as names and counts ("Mitochondrial (12 genes)", "GO BP (1,204 sets)"), the written columns by name, no genome library. The entry keeps them whole. Any step's value over 2,000 characters shows as "[N items]", "{N keys}" or cut text.

| Method | Returns |
| --- | --- |
| `enrichment.view` | a filtered, sorted page, plus the Dots and Bars numbers (over every filter but Significant only) |
| `enrichment.top` | each list's 5 significant terms with the lowest q (the inspector) |
| `enrichment.table` | sclab's table as stored, for Export TSV |

Views: `ui/results/EnrichmentView.svelte` and `EnrichmentCompact.svelte`; state in `state/enrichmentView.svelte.ts`.

## Known limits

- A run doesn't replace the earlier result: sclab numbers the key (`enrichment_2`).
- History keeps a run's collections and gene sets in full. The summary shortens lists longer than 50 items, so such an entry may not replay after a backend switch or a restore.

## Tests

- `npm run test:gene-set-steps`
- `npm run test:enrichment-view`
- `tests/py/test_enrichment.py`
- The smokes, both backends: a Gene Set Scores run, and a staged ORA with a custom collection
