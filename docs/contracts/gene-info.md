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

## Implementation: sclab functions (sclab 0.5.0.dev80)

`src/py/sclab_web/gene_info.py` is a thin layer over sclab:

- **Attach gene info** (the app's step: its History label, params and replay stay) calls `sclab.tools.annotate.attach_gene_info`. Its `key` is "Match on", `id_column` the ID column, `columns` the checked columns, `on_conflict` "If a column exists" (Replace `replace`, Keep both `keep_both`, Skip `skip`; always passed, default `replace`). The ID column options' counts ("gene_id · 18,204 matched") and the preview rows are the same call with `inplace=False`. The run records `matched`, `total`, `strip_version`, `added` (sclab's `added`) and `added_from` (its `columns`).
- **Make gene table** reads with `sclab.io.read_gene_annotation` (`feature`, `id_attr` = "ID from", `fields` = the columns, `location`). `attrs["stats"]` gives the feature counts (`features`), the fill rates (`filled`) and the repeats and rows without an ID (`repeated_ids`, `missing_ids`). The samples come from a second read with every attribute as a field.
  - "gene" is what sclab reads for it: every gene-level type (`gene`, `pseudogene`, `*_gene`). Its count in "Feature type" is their sum.
  - The scan lists the attributes of the default type; another type's come with `gene_table.scan` `feature` (one more pass; the dialog asks on choosing it).
  - sclab has no progress hook: "Reading" shows the start and the end.
  - An attribute named like one of sclab's own columns (`gene_id`, `symbol`, `biotype`, `description`, `seqid`, ...) is read as the ID of a separate pass.
- sclab's own step Attach Gene Info (name `attach_gene_info`, Processing; GTF / GFF3 only) is taken out of the session's steps (`gene_info.add_steps`): the app's step has the same name. This waits for sclab's step to accept a table (tsv / csv); then the app's wrapper goes and sclab's step is used.
