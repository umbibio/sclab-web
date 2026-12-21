# Genomes page (designer's spec, 2026-12-20, verbatim)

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
