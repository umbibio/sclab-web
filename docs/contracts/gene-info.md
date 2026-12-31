# Gene info: Attach gene info, Make gene table (GFF/GTF), hosted gene tables

Designer's spec (2026-12-18), strings verbatim.

## SPEC (strings verbatim)

1) Attach gene info: a STEP, since it changes the dataset. It goes in History and replays.
- In the catalog next to Attach Metadata. The panel mirrors Attach Metadata.
- "Table": the FileField, showing the Files group "Gene info" first, then other tables. Below the field, a link "From GFF/GTF…" (opens tool 2).
- "ID column": auto-picked as the column with the most overlap with the gene ids. Each option shows its overlap: "gene_id · 18,204 matched".
- "Match on": "Gene IDs", or a name column, if the dataset has one. Default Gene IDs.
- Match line:
  - "18,204 of 20,113 genes matched".
  - Below 50%: amber, adding "· check the ID column".
  - Zero: Run is disabled with "No genes matched · check the ID column".
- "Columns": a checklist of all columns except the ID, all checked. A column that already exists gets a small amber "exists" tag.
- "If a column exists": segmented "Replace | Keep both | Skip". Default Replace. Keep both adds "_2".
- Preview: the first 5 matched rows with the chosen columns. Unmatched genes get empty values.
- Done:
  - Toast "Attached 3 columns to 18,204 genes".
  - If the gene names setting was on "None (use IDs)" or auto, it picks up the new symbol and description columns.
- History: "Attach gene info · TGME49_genes.tsv · 3f2a9c1d · 3 columns · 18,204 of 20,113 matched".

2) Make gene table (GFF/GTF): file-level, NOT in History, since it doesn't touch the dataset.
- The resulting table remembers its source (file name, fingerprint, options), shown in its Files details popover.
- Entry points:
  - "Make gene table…" in the ⋯ menu of .gff / .gff3 / .gtf rows in Files (.gz variants too).
  - The "From GFF/GTF…" link in Attach gene info.
- Dialog "Make gene table":
  - Source file at the top, in monospace.
  - "Feature type": a select with counts, "gene · 8,322", "mRNA · 8,920". Default gene.
  - "ID from": attributes, each with a sample value, e.g. "ID · TGME49_200010".
    - Not unique: amber "1,203 repeats · the first row is kept".
  - "Columns": a checklist of attributes with how often each is filled ("Name · 98%", "description · 76%"). Checked if over 50%.
    - Plus a "Location" checkbox (seqid, start, end, strand), off by default.
  - Preview: the first 5 rows.
  - File name: default "<source>_genes.tsv". The genome tag is copied from the source file.
  - Buttons: Cancel / "Save table" / "Save and attach" (primary, only with a dataset open; it opens Attach gene info with the table picked).
  - Large files: "Reading 120 of 340 MB" with a bar.
  - Error: "Can't read toxo.gff · <detail>".
  - GTF attributes (key "value";) and GFF3 attributes (key=value; URL-escaped) both need to work.

3) Hosted gene tables and the offer
- When the genes look like IDs with no name column (use the existing id_kind / label_info), show a quiet note, not a toast:
  - In Data › Genes and at the top of the Genes tab: muted "Genes are IDs without names", with the link "Add gene info…".
  - In the gene search dropdown's footer: "Showing IDs · Add gene info…".
  - Hidden per dataset by a × on the note ("Don't show for this dataset").
- "Add gene info…" opens a dialog, "Add gene info", with up to three choices:
  - Hosted matches, ranked by overlap. Each row: "ToxoDB 68 · ME49", muted "8,322 genes · 97% match · 1.2 MB · CC BY 4.0", and "Use".
    - Use downloads it (explicit click, with progress), saves it to Files under Gene info (tagged with the genome, license and citation like built-in resources), then opens Attach gene info with it picked.
    - Its citation goes into Citations when the step runs.
  - "Use my own table…", which opens Attach gene info.
  - "From a GFF/GTF…", which opens Make gene table.
- No hosted match: muted "No hosted gene info matches these IDs", with the other two choices below.
- Hosted rows below 50% overlap are not listed.

4) Glossary additions
- "GFF/GTF · gene annotation file": "Gene positions and attributes for a genome".
- "feature type": "The kind of record, such as gene or mRNA".
- "attribute": "A named field on each record, such as ID or Name".

## Hosted tables: the catalog (lead's notes)

- No real catalog exists yet. A catalog interface: a JSON list of entries {id, source, release, genome, organism, n_genes,
  size, license, citation, url, sha256, id_sample or id list/bloom for overlap}.
- The catalog URL comes from config, empty by default. With no catalog configured, the dialog shows the no-match state
  plus the two other choices.
- Download only on the "Use" click, verify sha256, and save to Files.

## As built (sclab 0.5.0.dev85)

`src/py/sclab_web/gene_info.py` is a thin layer over sclab. Strings, UI and flows above are as specced; this is what sits under them.

**Attach gene info is sclab's own step Attach Gene Info** (name `attach_gene_info`, description "Attach Gene Info", Processing, order 6, right after Attach Metadata). The app has no step of its own: one entry in the catalog, and History, replay, "Code" and `outputs` are sclab's.
- Params: `path` (a GFF/GTF or a table: csv, tsv, txt, xlsx, `.gz`; the app's picker takes tables, a GFF/GTF goes through "From GFF/GTF…"), `key` ("Match on"), `id_column`, `columns`, `on_conflict` ("If a column exists": Replace `replace`, Keep both `keep_both`, Skip `skip`). `feature`, `id_attr` and `fields` are GFF-only and hidden for a table.
- The app passes `on_conflict` `replace` unless the user chose, and always an explicit `id_column` (the table column that matches most genes, as the panel shows it; ties: the first), so History records both. sclab's own "auto (best match)" (`id_column` None) is not offered. `key` is only a `var` column the dataset has; "Match on" lists "Gene IDs" and the dataset's names columns.
- A run records the params plus `path_file`, `path_sha256`, `path_size` and `matched`, `total`, `added`, `strip_version`. A replay refuses a changed or missing file ("... is missing or changed (sha256 differs)"). The History label, the toast ("Attached 3 columns to 18,204 genes") and the gene names pickup read `added` (and `columns`, to map a Keep both `Name_2` back to `Name`; sclab records no `added_from`).
- The panel (`gene_info.adapt`, after sclab's `panel_state`) words sclab's: the ID column options with their overlap, "Match on", "If a column exists", Columns without the ID column, the reasons ("Choose a table file", "Can't read <file> · <detail>", "No genes matched · check the ID column", "Choose columns to attach"), and `gene_info`: the match, the "exists" columns and the preview. Overlaps and preview rows are dry runs of `sclab.tools.annotate.attach_gene_info(..., inplace=False)` on the table read with `sclab.io.read_table` (all text, kept for the same file version).
- sclab's panel message after a run ("8 of 10 genes matched on 'ensembl'; added: ...") is not shown: the panel has its own match line.

**Earlier History entries.** dev.50 and before recorded the app's own step: description "Attach gene info", params `match_on`, `if_exists`, `added_from`, a hosted table's `source`. They still display (History matches the step name case-insensitively) and replay: `gene_info.legacy` maps one to sclab's entry (`Attach Gene Info`, `match_on` to `key`, `if_exists` to `on_conflict`, `source` and `added_from` dropped) in `session.replay`, for the entries still to apply.

**A hosted table's citation** was the step's hidden `source` param; sclab's step has none. It is found by the table's file fingerprint: `citations.list` and `citations.export` take `hosted` ({sha256: {id, name, source, license, citation, url, ...}}, built by the app from Files' `hosted` meta); Data lists the ones an Attach Gene Info run read (its `path_sha256`). An earlier entry's own `source` still counts.

**Make gene table** reads with `sclab.io.read_gene_annotation` (`feature`, `id_attr` = "ID from", `fields` = the columns, `location`). `attrs["stats"]` gives the feature counts (`features`), the fill rates (`filled`) and the repeats and rows without an ID (`repeated_ids`, `missing_ids`). The samples come from a second read with every attribute as a field.
- "gene" is what sclab reads for it: every gene-level type (`gene`, `pseudogene`, `*_gene`). Its count in "Feature type" is their sum.
- The scan lists the attributes of the default type; another type's come with `gene_table.scan` `feature` (one more pass; the dialog asks on choosing it).
- sclab has no progress hook: "Reading" shows the start and the end.
- An attribute named like one of sclab's own columns (`gene_id`, `symbol`, `biotype`, `seqid`, ...) is read as the ID of a separate pass; `description` is the normalized Description ("Gene descriptions in gene tables" below).
- IDs (sclab 0.5.0.dev99): one leading `gene:`, `gene-`, `transcript:`, `transcript-`, `rna-` or `cds-` is stripped when "ID from" holds ids (`ID`, `Parent` or a name ending in `_id`, any case: Ensembl GFF3 `ID=gene:ENSG…` gives `ENSG…`), so is a `gene_id` column read as an ID pass; another "ID from" (`Name`, `locus_tag`) and the other columns (sclab's `fields`, dev100: only the id column is normalised; a field `ID` keeps its `gene-`) are kept as written (dev98 stripped any "ID from": a `Name=gene-rich1` lost its `gene-`). Attach gene info's retry strips them too, with versions, on both sides. The mock (`mockGeneInfo.ts`) and the app's own readers (`src/lib/geneIds.ts`) use the same list.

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

## Gene descriptions in gene tables (designer, 2026-12-25, for sclab dev98; strings verbatim)

Extends Make gene table (above) and gene-names.md, which stay in force.

- **Make gene table › Columns:** one normalized row "Description · 76%", whatever the source. Muted source after it: "from description", "from product (mRNA)" for NCBI child features, or "from gene_description". The raw attributes that fed it are not listed again. Same default rule as other columns: checked over 50%. Saved column name `description`, so gene-names auto-detect finds it.
- **Preview:** Description is the last column, max 320 px, one line, ellipsis, with the full text in a tooltip. No wrapping.
- **Gene table views** (Files preview and the release's gene table in Genomes): same Description column, same truncation and tooltip.
- **After Attach gene info:** description is in the Columns checklist (same rule) and lands in var as `description`. From then on, gene-names.md applies: line 2 in search rows, the second tooltip line on gene chips and titles, and "Description" in table column menus. This covers Enrichment's gene and leading-edge chips; no new surface.
- **Not added:** a separate gene info panel, a dataset-level description editor, any extra step.
- **Empty values:** a blank cell in tables and previews. The tooltip drops the description line, and search rows show a single line. No "No description" string anywhere; the fill % in Columns already says how many genes have one.

As built (`gene_info.py` `_descriptions` / `_scan_attributes` / `table`, `mockGeneInfo.ts` `rowDescription` / `gffScan` / `gffTable`, `state/geneTable.svelte.ts` `columnChoices`, `ui/geneinfo/MakeGeneTableDialog.svelte`, `files.ts` `descColumn` / `previewColumns`, `files.py` `preview_columns`, `ui/files/PreviewView.svelte`; tests `test:gene-table` (sections "Description", "mock and Python agree"), `test:gene-labels`, pytest `test_gene_info.py`, `test_files.py`)
- A row's Description: sclab's own `description` column of read_gene_annotation (the feature's `description=`; sclab 0.5.0.dev99, asked with `description_source=True`: a GFF3 row without one takes the `product=` of the first feature under it, `Parent=`, e.g. an NCBI gene its mRNA's), else a GTF's `gene_description` (read as a field; `DESCRIPTION_ATTRS`). Its source per row is sclab's `description_source` ("description", "product (mRNA)", "product (ncRNA)", ...) or the attribute used; the row's label is the source most rows took (ties: the first seen). So an NCBI GFF3's genes get a Description, "from product (mRNA)". The raw `description` attribute's sample ("ID from") stays the row's own. `_reads_description_source()` (a signature check) is true from dev99, the pinned minimum.
- The mock mirrors it (`mockGeneInfo.ts` `childProducts` / `rowDescription`): a GFF3 row's own `description=`, else the first later row of another type whose `Parent=` names its ID (prefixes stripped) with a `product=`, "product (<type>)", else `gene_description`. The mock's synthetic annotation (a .gff3 / .gtf URL added to Files) carries the mock genes' descriptions (GFF3 `description=`, GTF `gene_description`).
- `gene_table.scan` gives, per feature type, `description`: `{filled, sample, source, keys}` or null (no row has one). `keys`: the description attributes the rows have; Columns leaves them out and adds the Description row last; "ID from" leaves them out too.
- A table with the Description has it last, as `description` (after Location too). Its cells are blank where no row value; the History of Attach gene info and the var column are as for any column (all checked in its Columns, as sclab's step has them).
- Previews: the Make gene table preview, the Files preview (FileField's disclosure: Files, a release's gene table in Genomes; the Add file dialog) mark the Description column (`desc`: the width left, 120-320 px, one line, ellipsis, `title` the full text; none on a blank cell). A table preview's Description column is the first header, any case, of gene-names' description columns (description, gene_description, product); the preview shows it last, also when it is past the first 6 columns. No tabular figures on it.
- Mockups' fixes (2026-12-25, approved with these):
  - Narrow containers: the Description column fills the width the other columns leave, 120-320 px, one line with an ellipsis inside the panel; it never makes a table scroll sideways (the table `fit`: width 100%; the column width 100% from 120 px; its text in a `clip` span of at most 320 px). Every table with one: the Make gene table preview, the Files preview, Attach gene info's own Preview (the 360 px inspector).
  - Headers keep the raw column names (`description`); "Description" is only the checkbox's.
  - "ID from" leaves out the attributes that feed the Description (description, gene_description); every option's sample is one line, cut at 24 characters with an ellipsis ("ID · XYZ_1").
  - Attach gene info's Preview: a Description column (description, gene_description, product; not the ID column) gets the same treatment, in place among the chosen columns; names sans, IDs mono as before.
- Invented strings: none. "Description" and "from <source>" are the spec's; the source text is the attribute name or sclab's.


## Gene aliases: the panel per genome (sclab 0.5.0.dev114; spec: sclab-web-mockups layouts/specs/gene-aliases.md)

Extends §1 and replaces the Add gene info dialog (`Add gene info…` opens the step panel). State:
`state/geneInfoPanel.svelte.ts`; panel: `ui/workspace/GeneInfoFields.svelte`; strings: `GI_TEXT` (geneInfoStep.ts).
Gene IDs with genome prefixes, and the blocks after a split or from a file's gene_genome: [split-genomes.md](split-genomes.md).

- **Blocks:** one per component genome of Info › Alignment › Reference, else the genome guessed from the gene IDs,
  else `All genes` (no hosted releases: the index carries no gene IDs to rank by overlap). The panel reads the
  dataset's info itself (`dsInfo.ensure()` in `ensure()`), so the reference counts before Info was ever opened. A
  guessed genome shows `Aligned to · Not set · Set in Info`.
- **Genes per genome** (spec "Genes per genome"): table membership only. A gene is a genome's when its ID (var_names,
  or `Match on`) is a current ID of its gene info or an alias in its alias table (sclab's public `resolve_gene_ids`;
  a table's gene_id always current; a version on one side matches). `gene_info.members` counts each block in block
  order, within the step's `genes` (a boolean var column) when set: the first block keeps a gene, a later one or a
  gene `var["gene_genome"]` gives another genome counts as a conflict. Heading: `5,720 genes · by gene table`
  (`· within <column>` with `genes`); last block: `312 genes in no genome · skipped`, `4 genes in 2 genomes · first match kept`,
  IDs (at most 10, then `+ N more`) in the tooltip, shown once every block is counted. A genome of 0 genes blocks Run
  (`No genes match <genome>`; `· check the file` under a file). One genome counts the same way. The match line (dry
  run with `genome=`: of the genome's genes, `6,100 of 6,105 genes matched`) shows with one block only.
- **Narrow panel (the docked inspector, a block under 360 px):** the heading's genes count goes on its own muted line
  under the genome name; the Gene info select goes under its label. The Gene IDs table is as wide as the panel, never
  wider, with the blocks' inner padding at both ends; the genome column shrinks first (ellipsis, full name as its
  title); zeros are muted text, non-zero Renamed / Ambiguous / Unknown counts links. Tables with a gene id's mark
  (History & tables › Genes) size the ID column to the longest ID plus 16 px for the mark, so the mark never cuts the ID.
- **Runs:** `genome=` the block's genome code (VEuPathDB / Ensembl code, e.g. `Pfalciparum3D7`; '' for All genes),
  every param given (a session keeps the last run's values: a block without an alias table passes `aliases: ''`).
  sclab tags the genome's genes in the categorical `var["gene_genome"]` and records `n_tagged` / `n_conflict` in the
  provenance; a replay runs the same params, so the same genes.
- **Fetch on select:** a hosted release chosen (the preselected latest too) not in Files is fetched (genes and aliases
  tables, sha256 checked) into memory, read in the browser (gene ids, alias rows) and counted (`Counting…`). A failed
  fetch: `Counted at Run · can't reach <host>` (host from the build's URL), not blocked before Run; over 20 MB together
  by the HEAD sizes: no fetch, `Counted at Run · N MB to download`. Run saves the fetched bytes to Files (no second
  download). The estimate shows what's left to download: `Downloads N MB` (the tables not yet fetched) while any
  remains, `Under 5 s` once every table is fetched (Mockups d).
- **Hosted index:** `<base>/index.json` and `<base>/<Stem>/<Stem>.genes.tsv.gz` / `.aliases.tsv.gz`; the base comes
  from the build (`VITE_SCLAB_GENE_INFO_URL`; empty: no index, nothing fetched). `index.json`: `{genomes: [{source,
  genome, latest, releases: [{release, stem}]}]}`; a VEuPathDB source is the site, the genome its organism code
  (matched to the registry by `genomeForCode`). `<Stem>.meta.json` (read when a release is shown or run): `counts`
  (genes; aliases total / symbol / old_id / synonym), `licence`, `files` {name: sha256}. An alias table of 0 rows is not
  downloaded; one without old IDs (symbols only) shows `No alias table · …` too. Sizes: HEAD's Content-Length per file
  (HEAD refused: size unknown, no `Downloads …` line). Tables not fetched on select download on Run, inside the job (`steps.prepares`), sha256 checked,
  saved to Files with `meta.gene_info` {role, genome, release, stem} and `meta.hosted` (Citations).
- **File…:** a dropped / chosen / server file goes to Files; `gene_info.sniff` reads its role (gene info: GFF / GTF,
  gene table, any table with an ID column picked in the panel; aliases: VEuPathDB `_GeneAliases.txt`, long table);
  `gene_info.check` is the match line (sclab's dry run, `inplace=False`, with the block's `genome`; one block only).
  A dropped file's release fills `Release` only when it is of the genome's own source (VEuPathDB site or hosted
  source): an Ensembl table on a ToxoDB genome leaves Release and the links on ToxoDB's. `Match on` leaves out what
  gene info wrote (gene_id_current / _status / _targets, gene_genome, every run's `added`). Gene labels (marks, the
  Genes filter) and the panel's counts read again after each run (`geneInfoMark`: History's gene info runs).
- **Run:** one sclab run per block with a source (`steps.plans`): `path`, `aliases`, `alignment_release` (the
  reference's annotation release), `genes`, `genome`, `columns`, `id_column`; runs after the first use `on_conflict: replace`.
  One toast for the job (`steps.doneToasts`), with `Show genes` → `showGenesWithStatus`.
- **Replay:** a hosted table missing from Files is offered for Download (`replayDownloaders[attach_gene_info]`).
- **Records (sclab dev114):** var.labels' `id_targets` come from `var["gene_id_targets"]` (";"-joined; none without
  the column); `id_release` per gene from the runs with status counts in History order: a `genome` run over the genes
  `var["gene_genome"]` tags with it, an earlier run over its `genes` (else all genes). History's line of a genome run
  adds `5,720 tagged · 4 conflicts` (provenance `n_tagged`, over a split's or a file's gene_genome `n_selected`;
  `n_conflict`, conflicts only when any). "N columns"
  leaves out gene_id_current / _status / _targets and gene_genome (`geneInfoRecords.ts`).
  Info › Gene info lists the latest run per genome from its provenance, with or without an alias table (none:
  Aliases `—`, no counts); the Gene IDs rows only the runs with status counts. A recorded genome shows as the library
  genome's short label (`genomeShort`; by code, else by id), never the code (Mockups a, h).
- **Dev host** (synthetic data only, `scripts/gene-host-fixtures.mjs`): `npm run dev:gene-host` serves index.json,
  meta.json and the tables at `http://127.0.0.1:8787/v1` (ToxoDB 68 full, 67 empty alias table, 66 symbols only, a
  made-up Ensembl genome, an entry without a stem, Ensembl 116/115 human with made-up ENSG ids); `npm run
  dev:gene-info` starts it and `vite` with `VITE_SCLAB_GENE_INFO_URL` pointed at it. States at
  `/_mode?tables=ok|slow|fail|big&index=ok|down&hosted=all|human|toxo|none` (or `?reset`; flags `--tables=…
  --index=… --hosted=… --slow=<s>`, `--host-port=` for dev:gene-info): slow streams each table over 8 s, fail answers
  503 to a table GET, big makes HEAD say 15 MB a table (`big,slow` both), index down answers 404, hosted narrows the
  index's genomes. Reload the app after a switch.
  The mock's genes from the URL: `?backend=mock&genes=ids` (ME49-like ids: ME49 guessed), `genes=aliases` (ids with
  an alias run's id columns), `genes=mixed` (made-up human ids, then ME49's, with the reference `Human + T. gondii
  (mock)`), default `symbols` (`backend/mockGeneSwitch.ts`).
