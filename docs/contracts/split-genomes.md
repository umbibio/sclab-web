# Split genomes

Spec: sclab-web-mockups `layouts/specs/split-genomes.md`. A reference of several genomes puts a genome prefix before each
gene ID (`GRCh38_`, `mm10___`, `Pf_`), so gene info can't match them. The split lives at the top of Attach gene info.

Code: rules, strings (`SPLIT_TEXT`) and sclab's names `lib/splitGenomes.ts`; state `state/splitGenomes.svelte.ts`;
panel `ui/workspace/SplitGenomes.svelte`; blocks after a split `state/geneInfoPanel.svelte.ts`; mock
`backend/mockSplitGenomes.ts`. Test: `npm run test:split-genomes-ui`.

## What the app asks of sclab (0.5.0.dev117)

The names are in `lib/splitGenomes.ts` (`DETECT_PREFIXES`, `SPLIT_STEP`, the columns, the params). With an sclab
without `detect_prefixes`, rpc answers no rows and nothing shows. Real backend: `tests/py/test_split_genomes.py`,
`npm run smoke:split-genomes`.

- **Detection** `genomes.detect_prefixes {registry, reference}` → `{rows}`: rpc (`sclab_web.genomes.detect_prefixes`)
  calls `sclab.genomes.detect_prefixes(adata.var_names, registry, var=adata.var, reference=)`. A row:
  `{prefix, genome, n, examples, how, needs_split, column}`, by `n`, then one for the genes without a prefix
  (`prefix` ''); that one alone: nothing to split; no genes: `[]`. `prefix` includes its separator. `genome` is a
  registry id or null. `how`: `genome column`, `id pattern`, `common prefix` or `none`; `column`: the var column
  (`genome`) behind a `genome column` row.
- **Step** `split_genomes` (recorded; hidden by sclab, the catalog's `hidden` key, so not in the step list, the
  workflow editor or the catalog; it runs with `step.run` and replays): `prefixes {prefix: code | "extra" | null}` (a
  "Not a prefix" row is left out), `genome_column` (a `genome column` row's `column`), `reference`, `registry`,
  `on_conflict: "replace"` (gene_id or gene_genome exist). A genome is sent as the code of its hosted tables
  (`genomeCodes(g)[0]`: `Homo_sapiens.GRCh38`, `Pfalciparum3D7`; a species-wide entry: its id).
- It writes `var["gene_id"]` (prefix removed) and the categorical `var["gene_genome"]` (the code, `extra`; NA none).
  A gene tagged `extra` keeps its tag and gene_id; on replace, an extra an earlier split made (no
  `var["gene_extra_flag"]`, which sclab-reads sets on a file's extras; its prefix mapped to `extra` by that run) follows
  the new mapping. A split never writes `gene_extra_flag`.
- **History entry** (description `Split Genomes`) and `uns["sclab"]["split_genomes"]`: `prefixes {prefix:
  {genome, code} | "extra" | null}` (sclab normalises the codes sent), `genome_column`, `rows [{prefix, target, n}]`,
  `counts {code: genes}`, `n_unmapped`, `n_extra`, `duplicates {n, examples}` (n: genes whose gene_id repeats, the whole
  split); History also has `genome_entries {id: registry entry}` and `added`. History lines take `rows`; `duplicates.n`
  goes on the last line of a genome two prefixes share.
- **Attach gene info** over an existing gene_genome: with `genome=`, the genes so tagged, found or not; the provenance
  has `n_selected`, `selected_by: "tag"`, `n_extra` (History's "5,720 tagged" reads n_selected); `extra` and NA genes
  skipped. `key` defaults to `gene_id` after a split and is recorded.
- **gene_info.members** with `key="gene_id"`: each block's count of found genes is its match line.

## When it shows

- The folded line: not split, and a row has `needs_split`. Else nothing.
- Who wrote gene_genome (`splitKind`, sclab's rule, read from History): with var gene_id and gene_genome, a split in
  History (`split`); else, unless an Attach gene info run tagged genes itself (`provenance.n_tagged`), the file
  (`file`, sclab-reads); else neither.
- `file`: no detection, no line, no `Change`; blocks come from gene_genome, their count `· from the file`.
- After a split: `split by genome prefix · Change`; `Match on` preset to `gene_id` (until the user chooses); gene search
  matches gene_id as the other ID.
- `Genomes changed since this run · rerun to update`: a split after the last Attach gene info run (also the first split
  of a dataset that had gene info).

## Rows

- A row's genome (`suggestion`): the assembly its prefix names (name, alias or code; 3 characters or more), when the
  genes' own genome is of the same species or unknown: `Suggested · from the prefix`, plus `· mm10 is GRCm38` when the
  prefix uses another name. Else the genome column's (`Suggested · genome column`) or the ID pattern's
  (`Suggested · gene ID pattern`).
- A prefix with no library genome (a common prefix, a column value the library lacks) is on `No genome`, with its amber
  line, and offers `Extra sequences`. The amber note counts the prefix rows on `No genome` (`… · Add genome…`, opening
  Genomes), also while nothing is set.

## Genome codes

`genomeCodes(g)` lists the source's code first: VEuPathDB's for a VEuPathDB genome (or a VEuPathDB species' genome
with no source), else Ensembl's. `genomeForCode` resolves both, so earlier History (`HsapiensGRCh38`) still does, and
Info counts both spellings as one genome.

## Focus

- A select loses `Suggested` when changed, or opened (click, Space, Enter, the arrows) and left; Tab past it does not.
- `Split genomes…` keeps focus. `Change` moves it to the table's first select; `Cancel` returns it to the button that
  opened the table; after a split it goes to `Change`; after `Add genome…`'s dialog, to that row's select.
- The ring on `Change` shows whole after a keyboard click and not at all after a pointer's (`Split`, `Split again`,
  `Cancel`): no bar before the link. Its heading span is not clipped.

## The file's own gene_id

var `gene_id` with no `gene_genome`: under the table, amber, `Replaces the file's gene_id column`. The run sends
`on_conflict="replace"`, as for any existing `gene_id` or `gene_genome`.

## Choices the spec leaves open

- A genome column value the library lacks shows its amber line even when a pattern would name the genome.
- A species-wide genome (an Ensembl ID pattern names only the species) whose prefix names no assembly is proposed as the
  species' first in the registry, with `· check the assembly`.
- A row found by a common prefix that names a genome (`hg38_`) is proposed it too.
- The amber repeat note before a run counts, as `duplicates.n` does, the genes whose ID repeats among the prefixes on
  that genome.
- Three or more prefixes on one genome: `A, B and C all go to GRCh38`. Rows are by gene count, so the order in this
  line follows them.
- `Change` opens with the last run's choices and no evidence lines; a detected common prefix the run left out is
  `Not a prefix`, and a row it gave no genome is on `No genome`.
- A split's `gene_genome` value the library doesn't know is its own block, titled with the value.
- With a `genes` column set, a block's count and match line are within it.

## Open questions (switches: `SPLIT_OPTIONS`, each at the spec's text)

| Switch | Default | On |
| --- | --- | --- |
| `nameColumn` | off | the step also gets `name_column: true`, writes `var["gene_name"]` without the prefix (dev117's step has no such param: sclab needs it first) |
| `setsByGeneId` | off | a pasted gene list's "found" count matches gene_id once split (the steps need sclab) |
| `lackingGene` | `unknown` | `no_genome`: a gene its release lacks is counted in the genes in no genome |

## Mock

`?backend=mock&prefixes=two|barnyard|one|none|unassigned|same|repeat|reads|ownid`, `&split=1` (already split),
`&attached=1` (gene info in History). Made-up IDs only.
