# Genomes page (designer's spec, 2026-12-20, verbatim)

> **Replaced on 2026-12-24 by the reference library** (section "Reference library" at the end; spec
> `layouts/genomes-library-mock.md` in the mockups repo). The registry below (format v2, RPCs, presets, pickers, the
> genome form) is still what files, datasets and Make gene table use; the page's tree, details and GFF dialog are gone.

Genomes page spec. Your model is right; this is the shape.

1) Name and place
- Page "Genomes", after Files in the page nav.
- Header line, muted: "Saved in this browser", or "Saved in this browser and on the server" when a kernel is connected. Storage as you propose. Per entry, the newer copy wins.

2) Layout: two panes
- Left (320 px): a tree, organism › genome › annotation release, with a "Filter" field and chips "All · Mine · Built-in".
  - Built-in rows carry a small muted "Built-in" tag. Mine come first within each level.
- Right: the details panel for the selected entry.
  - Built-ins are read-only, with "Duplicate to edit". The copy is "ME49 (copy)", marked Mine, and its guess patterns take priority over the built-in's.
  - Mine are editable in place (saved on blur) and have Delete.

3) Toolbar "Add ▾"
- Items: "Organism", "Genome", "Annotation release", "From a GFF/GTF…", divider, "Import…", "Export…".
- Context buttons too: an organism's details have "Add genome", a genome's have "Add annotation release".
- The genome pickers elsewhere (file tags, Dataset info, Make gene table) end with "Add genome…". It opens the genome form as a dialog.

4) Forms
- Organism:
  - "Name" (the only required field, e.g. "Toxoplasma gondii")
  - "Short label" ("T. gondii")
  - "NCBI taxon ID" (digits, else "Use digits only"), with a "Look up ↗" link to NCBI Taxonomy in a new tab
  - "Strain"
- Genome:
  - "Organism" (select)
  - "Name" ("ME49")
  - "Aliases" (chips)
  - "Source" (Ensembl / NCBI / VEuPathDB / UCSC / Custom)
  - "Gene ID patterns" (chips: a prefix like "TGME49_", or a regex written as /…/)
  - A live test line under the patterns, against the current dataset: "Matches 8,104 of 8,322 genes in pbmc-12k". No dataset: "Open a dataset to test".
- Annotation release:
  - "Genome" (select)
  - "Name" ("ToxoDB 68")
  - "Date"
  - "Source URL"
  - "Annotation file" (FileField, GFF/GTF)
  - "Gene table" (FileField). When an annotation file is set and no table: the link "Make gene table…".

5) From a GFF/GTF…
- Pick a file. It's read, then one dialog shows three blocks, Organism / Genome / Annotation release, prefilled.
- An existing match is selected; otherwise it's "New".
- Muted line on top: "Read from the file: taxon 5811 · build ME49 · IDs start with TGME49_".
- Buttons Cancel / "Add". Toast "Added ME49 · ToxoDB 68".

6) Import / Export (JSON)
- Export: dialog with "Only my entries" (checked), file "sclab-genomes.json". Muted note: "File links aren't exported".
- Import: preview "3 organisms, 5 genomes, 4 releases".
  - Conflicts are listed with "Keep mine | Replace" each, default Keep mine.
  - Button "Import". Toast "Imported 11 entries".
  - Errors: "Can't read sclab-genomes.json · <detail>".

7) Rename and delete
- Tags and dataset info point to entries by a stable id, so a rename shows everywhere at once.
- Delete confirm names the usage: "Delete ME49? · used by 4 files and 2 datasets · their tags stay as plain text". An organism adds "· and its 2 genomes".
- Tags left without an entry show as plain text with no organism grouping. Dataset info keeps the written value, since it's saved as text.
- Built-ins can't be deleted.

8) Empty: built-ins are always there. With "Mine": "No entries of your own · use Add or Import".

9) Glossary additions
- "taxon ID": "The species' number in NCBI Taxonomy, such as 9606 for human".
- "assembly": "A genome sequence version, such as GRCh38".
- "strain": "A genetic variant within a species, such as ME49".
- "gene ID pattern": "How a genome's gene IDs start · used to guess the genome".

## Data format (scLab Dev's proposal, sclab will own it as `sclab.genomes`; not built yet)

Plain JSON, versioned:
```
{"version": 1,
 "organisms": [{"name", "taxon_id", "strain"?}],
 "genomes": [{"name", "organism", "aliases": [...], "build_regex"?, "id_patterns": [{"regex", "label", "strain"?}], "source"?}],
 "annotations": [{"genome", "release", "date"?, "source"?, "url"?, "table"?}]}
```
- `sclab.genomes.presets()` returns the built-ins in this format.
- `load(obj)` validates and merges user entries over presets: user wins on name clashes; duplicate regexes are reported; invalid regex rejected at load.
- `guess_genomes(data, registry=None)` and `dataset_info.check(adata, registry=None)`: explicit argument, no global state (History replay).
- Custom regexes get the `(?<![A-Za-z0-9])` prefix guard.
- An organism with no NCBITaxon is allowed (cellxgene_check flags it).
- Pending questions to scLab Dev: stable `id` per entry; prefix shorthand in id_patterns; presets with resolved taxon ids. (ANSWERED below.)

## Section 4 REPLACED (designer, 2026-12-20, fitted to sclab's model; verbatim)

Organism
- Fields: "Name" (required), "NCBI taxon ID" + "Look up ↗", "Strain".
- Drop "Short label", since sclab has no field for it. Use the name as is.
- No taxon: a muted hint under the field, "Without it, the CELLxGENE check flags this organism".

Genome
- Fields: "Organism", "Name", "Aliases" (chips), "Source" (select: Ensembl / NCBI / VEuPathDB / UCSC / Custom).
- "Gene ID patterns": a small table, one row per pattern.
  - Columns: "Starts with" (monospace, e.g. TGME49_), "Label" (e.g. "ME49 genes"), "Strain" (optional), then a muted live count ("8,104 genes" in the current dataset), then ⋯.
  - The row ⋯ has "Use a regex" and "Remove". In regex mode the first column reads "Regex" and shows /…/.
  - "Add pattern" below the table.
  - Invalid regex: an inline error, "Not a valid pattern · <detail>". The entry isn't saved until it's fixed.
  - Duplicate pattern: amber, but saving still works: "Also used by GT1".
- "More options" (collapsed) holds "Build name pattern", with the hint "Matches the genome name in 10x and GFF files".
- A user entry named like a built-in shows a muted line at the top of the panel: "Replaces the built-in ME49".

Annotation release
- Fields: "Genome", "Release" (e.g. ToxoDB 68), "Date", "Source", "URL", "Gene table" (FileField into Files).
- Drop the separate "Annotation file" field, since sclab has none. The gene table field's picker keeps "From GFF/GTF…", which opens Make gene table and fills the field.

Elsewhere
- In Dataset info, a genome that isn't in Genomes stays as typed, with a muted hint "Not in Genomes · Add genome…". It's never an error.

## sclab's confirmed model details (scLab Dev, 2026-12-20)
1. load() takes any partial dict (one genome plus its organism, no annotations), merged over presets; missing sections fine. A step stores the entries it used in its params (History replays without the library). A reference to an id not present (and not a preset) raises at load().
2. Every entry has a required `id`, a slug unique within its section: `organism:tgondii-me49`, `genome:ME49`, `annotation:toxodb-68`. `name` is display only. References (genome.organism, annotation.genome, dataset_info genome entry, file tags) use ids. Preset ids are fixed forever. A user entry with a preset's id overrides that preset on purpose.
3. presets()/load() return normalized JSON entries, references resolved: genomes carry organism_name and taxon_id; annotations carry genome_name, organism_id, taxon_id; each entry has "source": "preset" | "user".
4. id_patterns items: {"prefix": "TGME49_"} or {"regex": "..."}, plus optional label and strain. Prefix is escaped and start-anchored with the barnyard guard; regex compiled at load(), a bad one rejected with the entry id. Presets use prefix where enough.

## Format v2 (sclab 0.5.0.dev90)

Supersedes the data format and "organism strain" notes above. Hierarchy: species (`organisms`) › `strains` › reference
assemblies (`genomes`, with an NCBI `accession`) › `annotations` (releases).

```
{"version": 2,
 "organisms":   [{"id", "name", "taxon_id"?}],
 "strains":     [{"id", "name", "organism", "taxon_id"?, "aliases"?}],
 "genomes":     [{"id", "name", "organism", "strain"?, "accession"?, "refseq_accession"?, "aliases"?, "build_regex"?,
                  "id_patterns"?, "organism_level"?, "source"?}],
 "annotations": [{"id", "genome", "release", "date"?, "source"?, "url"?, "table"?}]}
```

- `accession`: `GC[AF]_` + 9 digits + `.` + version (GenBank preferred); `refseq_accession` the paired `GCF_`. A
  genome's `strain` is of its organism, and is the strain the assembly was built from (not a sample's). Organism-level
  genomes have neither strain nor accession.
- Derived (sclab's output, ignored on input): strains `organism_name`; genomes `organism_name`, `taxon_id`,
  `strain_name`, `strain_taxon_id`; annotations `genome_name`, `organism_id`, `taxon_id`, `accession`; all `source_kind`.
- v1 is migrated on read, by `sclab.genomes.load`, the app (`readDoc`: localStorage, server file, Import) and the
  kernel (`sclab_web.genomes.migrate`, which keeps `modified`): an organism with a `strain` becomes a strain (same id)
  of the organism of its name (else a new `<id>-species` one); genomes on it refer to that organism and the strain; a
  built-in organism or genome stored as is is the current built-in. `builtin:saccharomyces-cerevisiae-s288c` is a strain
  now.
- Storage: localStorage `sclab.genomes.v2`; `sclab.genomes.v1` is read while there is no v2 document and never written
  (an earlier version of the app on the same origin keeps its own). The server file `<root>/.sclab/genomes.json` is
  rewritten as v2 on the next save (earlier versions then refuse it).

Genomes page (kept minimal, a redesign is pending): no Strain field on organisms; a genome's form has "Strain" (the
organism's strains; shown when there are any) and "Accession" (an error when malformed; the paired RefSeq accession is
dropped when it changes); neither for species-wide IDs. Strains are no tree level and have no form (they come from the
built-ins, migration and Import; deleting an organism deletes the user's strains of it); a genome's tree row shows its
strain when it differs from the genome's name. The filter also matches strain names and accessions. Import's preview
names strains when the file has any.

## App implementation (sclab-web)

sclab does the work wherever Python runs (Pyodide worker, kernel); the JS in `src/lib/genomes.ts` is only the fallback
(the mock backend, a server whose sclab predates dev85, the moment before Python answers). Code: `src/lib/genomes.ts`
(format, v1 migration, JS fallbacks, Import/Export, tree, strings), `src/lib/genomePresets.ts` (generated), `src/lib/state/genomes.svelte.ts`
(store, sync, RPCs, forms), `src/lib/state/genomesPage.svelte.ts`, `src/lib/ui/genomes/*`, `src/py/sclab_web/genomes.py`.
Tests: `test:genomes`, `test:genomes-ui`, `tests/py/test_genomes.py`, `smoke:genomes -- data.h5ad` (Pyodide),
`check:kernel-files`.

### RPCs (sclab_web.genomes)

| Method | sclab |
|-|-|
| `genomes.features` → `{available}` | `import sclab.genomes` works |
| `genomes.presets` → `{registry}` | `presets().to_dict()` |
| `genomes.load {doc}` → `{registry, errors}` | `load(doc)`; when it raises, entries are added one by one and the refused ones listed with sclab's message (the rest still load) |
| `genomes.check {doc, section, entry}` → `{error, patterns}` | `count_matches([p], [])` per pattern; `load()` of the user's other entries plus this one |
| `genomes.count {patterns}` | `count_matches(patterns, adata.var_names)` |
| `genomes.sniff {name, head, doc}` | `sniff_annotation(temp file, registry=load(doc))` (a path, so gzip detection works; the app decompresses a .gz head) |
| `genomes.guess {doc, ids?, header?}` | `guess_genomes(var or adata, load(doc))`: a file's gene ids (a DataFrame index, the GTF/GFF header items in `attrs`), else the open dataset |
| `genomes.saved` / `genomes.save` | kernel only: the sidecar (below) |

`doc` is always the user's entries (`forSclab`: section keys only, no `modified`, no tombstones). `dataset_info.get`
passes `registry=load(doc)` to `Session.dataset_info` and `guess_genomes`; the suggestion's `"id"` is written into the
genome entry when accepted. No step takes a registry today (the `dataset_info` step's params are `{"info"}` only), so
there is nothing to trim to "the entries a step used" yet.

### Presets

The page must render (tree, tag labels, pickers) before Python is ready and in mock mode, so the app bundles a
build-time snapshot of `presets().to_dict()` (`npm run build:genome-presets` after a pin; `tests/py/test_genomes.py`
fails while it differs from the pinned sclab's, `smoke:genomes` compares it with Pyodide's). The backend's
`genomes.presets` replaces it when it answers. sclab's ids throughout (`builtin:homo-sapiens`, `builtin:GRCh38`,
`builtin:ME49`, …); the marker key is `source_kind`.

### App-side rules

- The registry the app reads: the JS merge (`merge()`, mirroring `load()`: users first, an entry equal to the built-in of
  its id is that built-in, refused entries left out) at once, then `genomes.load`'s answer. Duplicated patterns ("Also
  used by …") and "Replaces the built-in X" (a user entry with a built-in's id or name) are computed in JS on top.
- Patterns: `{"prefix"}` kept as typed (sclab: then a digit); `/…/` becomes `{"regex"}` without slashes; an empty label
  is left out (sclab defaults it). The JS fallback mirrors sclab's matching (guard `(?<![A-Za-z0-9])`, search, prefix +
  `\d`), but JS and Python regexes differ (lookbehind, named groups `(?<n>…)` vs `(?P<n>…)`, inline flags, `\Z`): with
  Python the form's pattern errors and the counts are sclab's.
- Build names: sclab matches them through `build_regex` only. A genome saved without one gets `^(?:name|alias…)$`
  (escaped; follows renames until the user types one), shown in More options.
- Guessing: file tags and the open dataset's genome go through `genomes.guess` with the user's registry; a match with
  `genome` null (organism-level) suggests the organism's first assembly in the registry (`assumed`, "check the
  assembly"); `low` records are dropped for files. When sclab finds nothing, the JS rules still add what sclab doesn't
  guess (symbol case, genome-prefixed symbols); without Python the JS rules do it all (user patterns first).
- Pickers (Genomes… dialog, Dataset info's list) leave out organism-level genomes ("Homo sapiens (Ensembl)" is not an
  assembly); the tree shows them.
- Tags by id: unchanged (a built-in assembly's name migrates to its id; plain text stays plain text).
- Storage (localStorage `sclab.genomes.v2`; with a kernel `<root>/.sclab/genomes.json`, newer `modified`
  wins per entry, tombstones). Entries are trimmed to sclab's keys before any RPC (load() rejects unknown keys).

### Invented strings

"Followed by a digit · use a regex for other IDs" (the Starts with hint), "Species-wide IDs" and "Same IDs in every assembly · guesses
name only the organism" (organism_level, under More options), "Pattern actions" (the row ⋯), "Use a prefix", "Add alias",
"Remove <alias>", "empty", "Select an entry", "No entries match", "Organism" / "Genome" / "Annotation release" (details
heading, GFF blocks), "From a GFF/GTF" (dialog title), "Export genomes" / "Export", "Import genomes", "Nothing new to
import", "None" (no strain), "Use an assembly accession · GCA_000001405.15", "Strain of another organism", "Species-wide
IDs · no strain or accession", "N entries with errors left out", "Deleted <name>", "Add genome" (dialog title), "Can't save to the server ·
<detail>"; validation (JS fallback): "Id required", "Name required", "Release required", "Organism required", "Genome
required", "No such entry · <id>", "Id used twice · <id>", "Not a genomes file", "Not a genomes file · version <n>". With
Python, an entry's own error is sclab's message (its entry prefix removed).

### Deviations

- No Strain column in the pattern table: sclab's patterns have only prefix/regex/label (unknown keys are rejected).
  A genome has its strain (format v2).
- "Add genome…" ends the Genomes… dialog (files and datasets), Make gene table's Genome select and Dataset info's hint.
- "From a GFF/GTF…" reads a file from this computer (it isn't added to Files); its release comes from a VEuPathDB file
  name (sclab's sniff has none).

## Make gene table: Genome and Release (designer, 2026-12-21, strings verbatim)

Two fields right under the source file line, before "Feature type".

- "Genome": a select of the Genomes entries grouped by organism, ending with "Add genome…" (the genome form as a dialog; the new genome comes back selected).
  - Prefilled from the source file's tag. Without a tag, sclab's `sniff_annotation` guess shows as a dashed suggestion, tooltip "Suggested · from the file header"; a click accepts it.
  - It can stay empty.
- "Release": a combo box listing the chosen genome's annotation releases. A new name can be typed ("ToxoDB 68"); prefilled from the header or the file name when sniff finds one. Disabled until a genome is chosen. Hint under it: "The table becomes this release's gene table".

On save
- The table is tagged with the genome.
- With a Release: the table is linked as that release's gene table (`table` of the annotation entry); a new name creates the release.
- Toast "Saved TGME49_genes.tsv · linked to ToxoDB 68", or just "Saved TGME49_genes.tsv".
- The release already has a gene table: confirm first, "ToxoDB 68 already has a gene table · replace the link?" with Cancel / Replace. The old file stays in Files.

As built (`state/geneTable.svelte.ts`, `ui/geneinfo/MakeGeneTableDialog.svelte`; test `test:gene-table`, `smoke:gene-info`)
- Genome ids are the registry's (`genomeStore.reg`, organism-level genomes left out as in the other pickers); the suggestion is `genomeOfSniff` (build, then ID prefix) on `sniffFile` of the source's head (a library file's `files.head`, a small `.gz` read whole; a server file's plain head; a server `.gz` gets no suggestion).
- A source tag that names no registry genome (plain text) is still copied to the table when Genome is empty; a registry genome cleared here is not.
- A built-in release takes the link as the user's entry of its id (a built-in with a table asks like any other).
- Invented strings: "None" (the empty Genome choice).

## Reference library (2026-12-24; spec `layouts/genomes-library-mock.md`, strings verbatim)

The Genomes page lists **references**: library entries used for alignment, one or more genomes plus optional extra
sequences (markers, constructs). Built-in species are not listed; they are the Add genome assistant's suggestions.

Code: `src/lib/references.ts` (pure: labels, summaries, the gene check, migration, Export / Import, strings `REF_TEXT`),
`src/lib/state/references.svelte.ts` (the store over sclab's functions, the GO collections, reading an annotation into a
gene table), `src/lib/state/genomesPage.svelte.ts` (the page, the assistant, the dialogs),
`src/lib/ui/genomes/GenomesPage.svelte`, `AddGenomeAssistant.svelte`, `GeneSetDialog.svelte`,
`ExtraSequencesDialog.svelte`, `GafDialog.svelte`; the mock backend's mirrors of sclab: `src/lib/backend/mockGeneSets.ts`.
Tests: `test:references` (pure, and the mirrors), `test:genomes-ui`, `tests/py/test_references.py`.

### Shapes and checks (sclab 0.5.0.dev99)

- Reference: the registry's `references` section (`sclab.genomes`), so it is stored with the registry (this browser's
  `sclab.genomes.v2`, and `<root>/.sclab/genomes.json` with a kernel), merged per entry (`modified`, tombstones in
  `deleted`) as the other sections: `{"id","name","components":[{"genome","annotation"}],"extras":[{"id","name","flag","genes"}]}`.
  `flag` is `"marker"`, `"construct"` or null; an extra may omit `name`, `flag`, `genes`. The section is sent only when
  it has entries. sclab's `load()` checks it (at least one component, distinct genomes, an annotation of that genome,
  extra ids unique and not a genome id, a gene id in one extra only): `genomes.check` with `section: "references"`
  before a change is stored (without Python, the JS mirror `referenceErrors` in `genomes.ts`); a refused entry is
  listed as the other sections' are.
- A component's Genes: its gene table's row count (cached in `tables`), a reference's Genes adds the extras' genes;
  each extra sequence (gene) is a row of its own, with its marker tag. With a dataset open, the dataset's genes are
  split over the reference by sclab's `assign_summary(var_names, reference, registry, gene_tables=)`
  (`genomes.summary`): the app reads the components' gene tables (Files) and sends each as `{gene_id, gene_name}`
  (`geneTableWire`); a component with a table has the genes whose name is one of its IDs or names (versions stripped
  on both sides), one without (or whose table can't be read) the genes its ID patterns match, an extra its genes
  exactly. Rows carry sclab's `method` (`"table"` · `"pattern"` · `"list"`; null for the genes of none), `n_table` and
  `ambiguous`. That gives the line under Components: "<dataset> · 98% of genes
  found in this reference" (muted; whole percents, rounded down, the name without its extension), or "<dataset> · 312
  genes not in this reference" (amber) under 90% found (`FOUND_NOTABLE`; the spec has no threshold).
- Gene Set Scores (dev97+) records each gene table sent by reference, `{source, n, sha}` (sclab's `gene_table_sha`:
  ids and names, ids without an id prefix since dev98), not its rows. `source` is the file a replay reads it from again
  with `read_gene_source` (a GTF / GFF3, or a TSV / CSV table read by `read_gene_table`: dev99 takes the id column as
  the first of `gene_id`, `id`, `ID`, `Gene stable ID` and the name column as the first of `gene_name`, `name`,
  `symbol`, `Name`, `gene_symbol`, `Gene name`, each as written, else ignoring case, spaces and underscores). The app
  sends `gene_table_sources`, per component the table's own file (its TSV in Files, the annotation's `table`: made with
  Make gene table, uploaded or hosted).
  sclab (dev98+) reads each source given before the run and raises `ValueError` (nothing runs, nothing recorded) when
  it doesn't hold the table sent ("The gene table source of 'G' ('…') does not hold the table given: …") or can't be
  read ("… cannot be read: …"). So the rpc first checks each source with sclab's own check (`genomes.table_sources`:
  `sclab.genomes.source_holds`, dev99: `{ok, source_n, source_sha, table_n, table_sha, error}`, never raising; a local
  file read once per version, which the run's own check then reuses) and sends only those that hold the table sent;
  another is dropped, with a log line saying why (its rows and sha against the table's, or the read error), the table
  recorded with `source: null`, and the run goes on. The app does not use the step's `gene_table_source_mismatch=
  "record_null"` (dev99; not recorded in History nor in the script): the check first keeps the reason in the log and
  adds no warning. The app reads a TSV's columns as sclab does (`geneIndexOf`: `pickColumn` in `src/lib/geneIds.ts`,
  dev99's picks), so a BioMart export or a `gene_symbol` column now keeps its source; a table without an ID column
  sclab knows (made with "ID from" `locus_tag`: the app takes the first column) is recorded without one. A replay of
  such an entry is refused before anything is applied with sclab's reason ("The gene table of '…' (n rows, sha256:…)
  was recorded without its source: …"), shown as "Replay stopped at Gene sets · <reason>". A table made from a GFF3
  with "ID from" `ID` (Ensembl `ID=gene:ENSG…`) gets its source: sclab writes its ids without `gene:` and hashes ids
  without it.
- A replay reads each recorded source again and accepts, in order, today's sha, the sha sclab dev97 recorded for a
  GTF / GFF3 whose ids it read with a prefix, and the sha dev98 recorded for a TSV / CSV (dev98's exact aliases only:
  a `gene_id` beside BioMart's `Gene name`, or a `gene_symbol` / `GENE_NAME` column, gave it the ids alone); on a match
  the step runs with today's table (sclab dev100). The generated code checks today's sha only. A source that gives the
  recorded sha under no reading is refused, nothing applied, with sclab's reason shown as is: "The gene table of 'G'
  (n rows, sha256:…) at '<source>' does not match the recorded table: it has m rows, sha sha256:…. The file changed,
  or this sclab version reads it differently (recorded with sclab <version>)", the version from the entry's
  `versions` (left out without one) (pytest `test_dev98_gene_table_records_replay`). The registry is still sent without the annotations'
  `table` (a library path as the browser names it, unlocalized on a kernel; sclab would read it at every run and record
  a mismatch without a source, with a warning). History shows each table as "Human (62,700 genes)", not its source.
  The mock records the source sent (else the annotation's table) without reading it.
- Gene ids (dev98): one leading `gene:`, `gene-`, `transcript:`, `transcript-`, `rna-` or `cds-` is stripped wherever
  sclab reads or compares ids (`gtf_genes`, `gtf_gene_ids`, `read_gene_table`, `read_gene_annotation` with an
  `id_attr` that holds ids: dev99 strips `ID`, `Parent` and `*_id` only, not `Name` or `locus_tag`; `gene_table_sha`, `assign_components` on both sides, `attach_gene_info`'s retry). The app's own readers do
  the same (`src/lib/geneIds.ts`: a gene table's IDs in `geneIndexOf`, the ids sniffed from a GFF / GTF head) and the
  mock mirrors it (`mockGeneSets.ts`, `mockGeneInfo.ts`).
- Descriptions: `gtf_genes` / `read_gene_source` return a third column, `description` (a GTF's
  `gene_description` / `description`, a GFF3 gene's `description=`, else its first child's `description=` or
  `product=`); `read_gene_table` reads a `description` / `desc` / `product` / `Gene description` column (dev99). They
  never change a sha. Make gene table's "description" column is `read_gene_annotation`'s own `description` with
  `description_source=True` (dev99: a GFF3 gene without `description=` takes its first child's `product=`; gene-info.md).
  The gene tables the app sends carry no description.
- An extra's genes: the GTF / GFF3's gene ids (`gtf_gene_ids` of the file's text: `genomes.gene_ids`), else the FASTA's
  sequence names (app-side; sclab has no FASTA reader).
- Gene set (`sclab.gene_sets`): all six keys `{"id","name","kind":"qc"|"enrichment","component","genes":[…],"source"}`,
  `component` a genome id or null; source `{"kind":"custom"}` or `{"kind":"gaf","gaf","go_release","namespace":"BP"|"MF"|"CC","term"}`;
  a collection `{id,name,component?,source,sets:[…]}`. Each item is checked by `validate` before it is stored
  (`gene_sets.validate`) and stored in sclab's JSON. Gene sets are stored once for the library; a reference shows the
  sets of its genomes.
- A custom set's list is read by `parse_gene_list` (`gene_sets.parse`) and its plain entries checked by `match` against
  the component's gene table's IDs and names (`gene_sets.match`), as the list changes (debounced) and again on Save.
  `X*` prefix rules are the app's (sclab has none): expanded on Save to the genes whose name (else ID) starts with X.
  The list as typed is the app's (`set_rules`, by set id; the rule column and Edit read it), never inside the set.
  The table is read through Files (`files.read`; the Pyodide worker posts its bytes as bytes, not JSON). A table that
  can't be read shows "Can't read <table> · <reason>" in amber and is read again on the next check.
- The assistant's last step offers a built-in species' standard QC sets, ticked: "QC gene sets" · Mitochondrial ·
  Ribosomal (human `MT-*`, `RPS*` + `RPL*`; mouse `mt-*`, `Rps*` + `Rpl*`; `QC_PRESETS`). Add genome makes the ticked
  ones from the new gene table by those prefix rules (none when a rule matches nothing, or the genome has a set of that
  name). T. gondii: none (sclab ships no apicoplast list). Nothing is added outside the assistant.
- GAF file…: the user picks a GAF and go.obo / go-basic.obo on this computer (nothing is downloaded); both go to Files,
  then `read_obo` + `read_gaf(ontology=)` + `go_collections(component=, gaf_name=)` (`gene_sets.go`, progress events
  while the files are read: "Reading go-basic.obo · 45%", then "Building sets"). The collections with terms are
  stored as `go:BP:<gaf>`, `go:MF:<gaf>`, `go:CC:<gaf>`, named as the board's rows ("GO · biological process", …),
  read-only; toast "Added GO · N terms". The row's rule shows the ontology's `data-version` (sclab keeps no obo name).
- Storage: the gene sets and the app's caches in localStorage `sclab.references.v1` `{version:1, gene_sets, tables,
  extra_files, set_rules, migrated, moved}` (`references` there only from earlier versions); GO collections (MBs) in
  IndexedDB `sclab-gene-sets` (this page's memory where there is none). This browser only.

### The genes view (2026-12-30; spec `layouts/specs/genomes-gene-table.md`, strings verbatim)

A read-only page level inside a reference (Genomes › reference › gene set), in the reference page's 1000 px column,
with `← <reference>`. **Row click changed:** a click, Enter or Space on any gene set row opens its genes (a custom
set's row used to open Edit); Edit is the row's pen and the view's `Edit` button. GAF sets and GO collections open too.
The Components table's Genes count is a link (`Show 8,322 genes of ME49`) to the component's Genes (its gene table).

- Rows: a set's stored `genes` resolved as the gene set dialog checks them (the component's gene table, versions
  stripped): by ID, then by name (a repeated name gives a row per gene); an entry not in the table is shown as written,
  `Unknown`. Columns ID, Name, Description (when the table has them); Status only when a row isn't blank. With an alias
  table (`geneAliases.of`, the gene-aliases work's hook; none until it ships) an entry not in the table but in it is
  `Renamed` (arrow mark, `Current ID` column) or `Ambiguous` (split mark, amber). Without a gene table: the ID column
  only, entries as written, no Status.
- Sort: three states (ascending, descending, the set's own order; terms: Term A to Z, Genes high to low first); text
  ignores case and reads digits as numbers; blanks last both ways; Status ascending puts Unknown, Ambiguous, Renamed
  first. Search: Find genes' plain rules (`searchPlain`, over ID, name, description and current ID), 200 ms after
  typing, highlights. Selection: a checkbox column (`DataGrid`'s `check`, 32 px), a row click toggles (not at the end of
  a text drag; a Shift+click is a range whatever the browser selected), Shift extends, All · None over the shown rows;
  it is cleared on leaving the view and after Save; search and sort are kept per set while the reference stays open.
  The focused row is ringed across its width. Status cells carry the glossary's hover, set-page variant ("this list" for "the
  dataset"; `REF_TEXT.statusTip`, a plain title until the shared glossary component). No rows: `No genes` under the
  header, the count line empty.
- Focus: opening a view, and Save from Edit, put it on the title (as wide as its text, 2 px around; its ring only when
  the last input was a key); a ⋯ menu action, or Escape while the menu is open (`genomesPage.escape()`, the view's
  `focusMore`), puts it back on ⋯.
- Copy and Download take the selected rows when any are shown, else every row the search leaves, in table order.
  `Copy N gene IDs` (one per line), ⋯ `Copy names`, `Copy current IDs` (with a Current ID column), `Copy table` (TSV),
  `Download CSV · N rows` (`resultViews.tableCsv`). Headers `gene_id`, `symbol`, `gene_id_current`, `gene_id_status`,
  `description`, the shown columns only; the status word in every row (`Same` for a gene of the table). Files
  `<reference>_<set>_genes.csv`, `<reference>_<component>_genes.csv`, `<reference>_<term ID>_genes.csv`, each part
  slugged (letters, digits, `-`). All through csv-safety.md.
- A GO collection opens its terms (Term, ID, Genes; `Filter terms`; no selection); a term opens the same genes view
  (`← GO · biological process`). Copy term IDs, names, table (`term_id`, `term`, `n_genes`); `Download CSV · N terms`
  and `Download term × gene · N terms` (`term_id`, `term`, `gene_id`, `symbol`, a row per pair, each term's genes
  resolved as its view does).
- Edit from the view: the dialog over the view; Save keeps the view (selection cleared), Delete returns to the
  reference page; a set removed elsewhere returns there too. Escape closes the ⋯ menu, else clears the search; it never
  leaves the view.
- Code: `src/lib/genesView.ts` (pure rules), `src/lib/state/genesView.svelte.ts` (GenesView, TermsView),
  `genomesPage.svelte.ts` (navigation: `openSet`, `openTerm`, `openComponent`, `levelBack`),
  `src/lib/ui/genomes/GenesView.svelte`, `DataGrid.svelte` (checkbox column, highlights, marks, `fit`). Test:
  `test:genomes-gene-table-ui`. Mock switches (shots) after `?backend=mock`: `genes=set|rule|term|component`,
  `unknown=0|3`, `aliases=0|1`, `table=ok|reading|missing|error` (`state/genesViewMock.ts`, synthetic data).
- Deviations: rows are not dimmed during a long sort or search (both run at once, on the main thread); the status words
  carry no glossary hover and the marks are drawn by the view itself until the gene-aliases work (GeneIdMark, glossary
  rows) is merged; the terms files' names are invented (`<reference>_<collection>_terms.csv`,
  `<reference>_<collection>_term_genes.csv`).

### Migration

On the first visit with no stored library, the registry's user entries become references: one per user annotation
release (on the user's genome or a built-in), plus one per user genome (not organism-level) without a release, with
`annotation` null. Works for a v1 document (read through `readDoc`) and v2. Done once (`migrated`). The app-side
references of earlier versions (`sclab.references.v1` `references`) move into the registry's section once (`moved`):
one the registry has unchanged is skipped, one whose id it has with other content gets a new id; the old copy stays.

### Export / Import

"Export library…" saves `sclab-genomes.json` `{format:"sclab-genomes", version:1, references, gene_sets, registry,
extra_files, set_rules}`: the references, their genomes' gene sets and the user's registry entries they need (file links
stripped). "Export…" on a reference saves the same for one (`<name>.json`). Import asks with the spec's strings;
duplicates are references with the same id: Skip duplicates keeps mine, Replace takes the file's; registry entries
merge as the registry's Import does. Before the ask, sclab checks the file's gene sets (`validate`) and references
(`load()` with the file's registry entries); the first problem is the toast "Can't read <file> · <reason>".

### Invented strings

"Reading", "Use a GCF accession, e.g. GCF_000006565.2", the JS
mirror's "Already in this reference · <genome>", "Gene ID used twice · <id>", "Extra id is a genome id · <id>",
"Release of another genome · <id>", "Needs a genome" (with Python, sclab's own reasons), "No sequences in this file",
"Not a genomes file" (as the registry's); the GAF dialog: "Import GAF file", "GAF file", "GO ontology", "go.obo or
go-basic.obo · from geneontology.org", "Reading <file> · p%", "Building sets", "Added GO · N terms", "No GO sets of 3 or
more genes".

### Deviations

- `sclab-genomes.zip` is `sclab-genomes.json`: the app has no zip support. The gene tables and FASTA / GTF files are
  not inside it (they stay in Files; the file lists the extras' file names).
- "Download from VEuPathDB / Ensembl" is hidden until sclab downloads annotations: sclab's presets carry no annotation
  URLs, and the app never fetches on its own. GFF or GTF file and URL + Read work (the backend downloads on Read).
- Release suggestions: the registry's annotation releases for that assembly, then a VEuPathDB species' current
  release (`releasePresets`: "ToxoDB 68", "PlasmoDB 68", "TriTrypDB 68"), preselected. Ensembl species get the field
  only, placeholder "Ensembl 113" (the spec lists Ensembl 113 / 112 as rows); a new species the field only.
- The built-in T. gondii assemblies show as TGA4 (ME49) and TGGT1 (GT1) (`assemblyName`, display only): sclab's
  presets name them by their strain.
- The assistant's species list without a search: the user's species, then the spec's five (`SHORT_LIST`); the picked
  species stays listed whatever the search. The matcher (`matchSpecies` in `references.ts`) is shared with Datasets ›
  Info › Species in sample (docs/contracts/datasets-page.md).
- Used by counts the datasets tagged with one of the reference's genomes (datasets don't record a reference yet).
- Without a dataset open, a component's Genes is its gene table's row count; a reference's Genes adds the extras' genes.
- A GO row's rule reads "GAF · <gaf> · terms from <data-version>" (the board: "terms from go-basic.obo").
- A GO namespace without terms is not stored (no empty row).
- Organism-only user entries (no assembly) stay in the registry; they cannot be a component.
