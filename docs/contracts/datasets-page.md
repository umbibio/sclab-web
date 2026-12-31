# Datasets page: one list, dataset records, lineage (2026-12-24)

Spec: Mockups `layouts/datasets-page-mock.md` (with "Lineage and attachable tables, 2026-12-24"), board
`layouts/project/Datasets.dc.html`. It replaces the old Datasets page, its "In this browser" section and the separate
Dataset info page (Info is a tab of the dataset view). Strings: `DSP_TEXT` in `src/lib/storage/records.ts` (verbatim);
the Info tab's in `InfoTab.svelte`.

Code: `src/lib/storage/records.ts` (entries, sections, lineage views, export/import, migration; pure),
`src/lib/state/records.svelte.ts` (the store, hooks from the session), `src/lib/state/datasetsPage.svelte.ts` (the
page's view model), `src/lib/ui/datasets/{DatasetsPage,DatasetView,SummaryTab,InfoTab,ColumnPicker}.svelte`.
Lineage: sclab's (`sclab.lineage`), through `src/py/sclab_web/lineage.py` (rpc `lineage.read` / `write` /
`save_as`); `src/lib/lineage.ts` reads it (the mock's mirror: `src/lib/backend/mockLineage.ts`). Tests: `npm run
test:datasets-page-ui`, `tests/py/test_lineage.py`, `npm run smoke` and `check:kernel` with a dataset.

## Records

The app keeps one entry per dataset it has seen, in `localStorage["sclab.datasetRecords"]` (`{v: 1, records}`). The
session list (`datasets.list`) is per page; a session dataset links to its entry (`DsRecord.entry`). An entry holds
its own copy of the info (`info`), the last-read Samples and History, its browser copy (`copy`), its source as a label
(never a query string, a key or a presigned URL), its tables, the columns chosen for "Add on open", and its lineage.

- **Raw source**: opened from a source with no successful History step. Identified by content: sclab's record of it
  (`read_adata(..., file_name=)` hashes the file and signs its content; the app reads it with `lineage.read`). Opening
  the same file (hash, e.g. after a reload; only while the data is still its raw content) or a re-saved one (the
  signature of a raw entry) finds its entry, and the entry's record is written into the data (`lineage.write`, the
  re-saved file joining its sources); a file the app saved carries its entry's record and finds that entry by id (a
  file saved under a new name: the entry made from it). "Recognized … · info
  restored" only when a value was written ("Recognized …" otherwise; not written: kept as edits for the next load), the entry keeps its name, a new file joins its sources.
  When the entry's browser copy is that file plus only Edit Dataset Info steps, the reopened dataset writes to it on
  Unload (one Stored row); a copy with other steps is left alone. An empty info read never replaces an entry's info.
- **Ordinary save** (Save…, Export…, under the entry's name) and a step: the same entry; when the content changed,
  `{content_signature, history_hash, step}` is appended to `lineage.content_history`, the id stays (sclab after a step
  that changes cells, genes or counts; `lineage.read` with `refresh` when the dataset leaves or is saved).
- **Save under a new name**: a new entry (sclab's `save_as`: new id, `derived_from` "processed" with the History
  range `steps` `{from, to, history_hash}` sclab fills, both ends included: from the entry after the one the record was
  made or last saved at), the session dataset moves to it; the old entry keeps its record without the data. The file
  written has the old id (the save comes first). Merge: a new entry (sclab's `merge_datasets` record: `merge_input` per
  input, by the label column's value; the app passes `lineage_ids` {value: {id, name}}, its inputs' entries and names,
  so an input read again from its file is still named by its entry; an input not in it by its own record, signed
  first, each part carrying its parent's record, the merge's sources the inputs'). Duplicate: a new "processed" entry, its record
  made app-side (the copy is not the open dataset, `steps` null), written into its data on its next load.
- **Large lazy opens** (a local file or folder of 1 GiB or more, `SIGN_MAX_BYTES`; URLs stay signed): opened with
  `read_adata(..., sign=False)`, so the record has no signature or file hash yet and the open is not matched. On Load
  the app reads the record with `refresh` (sclab signs it) and matches it to an entry by content signature (a raw
  entry's), the provisional entry dropped when nothing was kept on it; "Recognized …" as on open. Small files and
  in-memory reads are signed on open.
- **The data carries its entry's record**: on open, on a load (browser copy, source, a kernel's dataset made current)
  and when it leaves, the app reads the data's record; another id (a duplicate, a source read again, Start over, a copy
  of an older app) gets the entry's written in (`lineage.write`: sclab's validate, then signed again); an entry with a
  placeholder record (made before its data was read: a migrated browser copy, a session dataset not linked yet) takes
  the data's record under its id.
- **Unload** keeps the last saved browser copy: the dataset becomes Stored and stays in the list. One with no browser
  copy yet gets one first (nothing to lose: no ask). Unsaved changes since a copy ask "Unsaved changes are lost". A
  kernel frees its memory (no browser copy there).
- **Info differs**: a processed entry's description (title, description, tissue, assay, suspension type, donor,
  development stage) differs from its raw record's: "Differs from the raw source · Update source · Keep". Keep
  remembers the raw record's info; a change there shows the line again.
- The open dataset: each Info save goes into its entry too (as edits, `infoEdits`), so a reload or a crash before
  the next browser copy keeps it; the next load writes what the data lacks.
- A dataset not open: Info tab edits are kept in its entry (`infoEdits`, null = removed) and written through Edit
  Dataset Info once its load is over (the values only: an obs column's summary as `dataset_info.get` reads it is never
  sent); the entry drops them when the step succeeded.
- **Source file not found**: a source that can't be read again (Load / Open source again fail, a local file gone) is
  kept in the entry (`sourceMissing`) past the session.
- **From a folder added on This computer** (docs/contracts/open-folders.md): the entry keeps a local reference (the
  folder's id and the path inside it; never exported, never synced). With nothing of it here the row is "Not stored ·
  source available" with `Open source again`: read from that folder, no dialog (a kernel: a file, uploaded; a Zarr or
  10x mtx keeps `Use Python in this browser`). Not connected: asked in that click; declined `Can't load <name> ·
  <folder> isn't allowed` + `Allow access`; the folder gone `Can't load <name> · <folder> isn't found · moved or
  deleted` + `Locate file…` / `Open…`; the file not at its path: `Source file not found` (a storage read probes these
  while their folder is readable, never prompting). A removed folder: as a picked file (`Locate file…` / `Open…`). Load
  of its stored copy takes the source back for Start over (records.ts `restageLocal`).
- **S3 sources**: "Not stored · source in S3" (cell: "Source in S3"); Open source again opens the S3 access dialog
  on the bucket and folder (the key ID of a known connection); the picker then lists that folder. No secret is kept.
- **Info › Species in sample** (Mockups layouts/specs/organism-lookup.md; `state/speciesField.svelte.ts`, strings
  `TAXON_TEXT` in `src/lib/taxonomy.ts`): one row per species (rows, not chips: each has its Strain), the species field
  a lookup over the Genomes library (the Add genome assistant's matcher, `matchSpecies`: up to 5, the common name
  muted, the taxon ID at the right; no text: the reference's species not listed yet, then Mine, then the short list;
  species of other rows left out), then "Look up '…' in NCBI Taxonomy" (from 3 characters) and "Use '…' as a new
  species". NCBI is called only when that row is chosen (a click, or ↓ to it and Enter; nothing is highlighted when no
  library row matches, so a stray Enter sends nothing): one GET to NCBI Datasets `taxonomy/taxon_suggest/<text>` from
  the browser (also with a kernel), the text only (no cookies, referrer or key), 10 s, species rank only (a strain hit
  shows its library species by name), 5 of N, results not kept; failure "Can't reach NCBI Taxonomy · <status | No
  answer>" + Retry; offline the row is off. A CSP violation for the host (a deploy that blocks it) drops the row for
  the page; "Look up ↗" (NCBI in a new tab) stays beside the taxon ID field. A species picked from NCBI or typed as new
  is added to the library as Mine (`{id, name, taxon_id?}`). The tag `NCBITaxon:<id>` reads the item's `taxon_id`, else
  the library's; Mine: a button that opens the Taxon ID field on a line under the row (focused; digits only, saved into
  the library and this dataset's item; Enter or Escape give focus back to the tag), "Add taxon ID" without one;
  built-in: read-only. The species field is 320 px and doesn't shrink; its list 440 to 520 px from the field's
  left edge (past 520 the common name is cut, never the scientific name; the row's tooltip has it all); Strain 200 px; Escape in Strain puts its value
  back and stays in the view. Saved items: `{organism: <species id>, strain?, taxon_id?}`
  (`taxon_id` the bare number as text; sclab 0.5.0.dev114 keeps the key, the pinned dev112 round-trips it). Text not
  picked is never saved (blur, Tab, Escape put the stored name back; Escape never reaches the page). Picking another
  species on a row clears its strain; samples set by hand to the old one ask first ("2 samples use … · remove it from
  them too?"). A stored species the library lacks: a readable name (never its raw id: that is the tooltip; wording.md,
  "Species in sample: a species the library lacks") + "· not in your library", and "Add to library" under the row. "In the reference · …" + Add
  appends the reference's species the rows don't list. The checklist's organism item focuses the first species field.
- **Samples tab**: sample_id · Species and strain · Cells. A sample holds one or more species (infection data: host +
  parasite), each with an optional strain; by default every species in Info › Species in sample, no strain (never "Not
  set" while Info lists species; none there: "No species · add them in Info", a link to Info). The cell shows muted
  chips ("Human", "T. gondii · RH") and looks like text; a click, or the bar "Set species and strain for 3 samples…" on
  the ticked rows, opens a popover: one row per species in Info (checkbox, Strain combobox from the strain list or
  typed), Cancel / Apply. Kept in the entry (`sampleSpecies`: sample → `[{species, strain?}]`; sclab has no per-sample
  species field). The strains also go into obs `strain` when every sample has at most one (the open dataset's through
  Edit Dataset Info, one map from the sample column; another's on its next load); a sample with two strains keeps
  them in the record only. Removing a species in Info that samples were set to use asks "2 samples use Toxoplasma
  gondii · remove it from them too?" ("1 sample uses … · remove it from that sample too?"), Cancel / Remove (Cancel
  keeps it); samples left at the default follow Info. Any removal: the toast "Removed Toxoplasma gondii · Undo"
  (Undo puts back Info and every sample's setting, strains included). The popover closes on Escape, a click outside
  or a second click on its cell.
- **Gene info** (Info › Alignment, under Reference; specs gene-aliases.md §7, `GeneInfoRow.svelte`): read only, one
  row per genome from the latest Attach gene info run with provenance (`geneInfoRecords.latestByGenome`): Genome ·
  Aligned to · Gene info · Aliases · Renamed · Ambiguous · Unknown, then muted "Attached Dec 30" and the link "Attach
  gene info" (the open dataset only); "Not attached" + the link. A dataset not open shows its record's copy
  (`DsRecord.geneInfo`, written with `recent` when it stops being current). Under 760 px (the Info form, container
  `dsinfo`) the counts fold into one muted line per genome.
- **Reference not in the library**: Info and the list show its name as last seen (`refName`, "GRCh38 · Ensembl 110")
  with muted "· not in your library"; Add genome… opens the assistant with that name filled in.
- **Duplicate**: one new entry ("pbmc-12k copy", then "pbmc-12k copy (2)", against the records' names too), with its browser copy (linked before the storage read, so the copy never migrates as
  an entry of its own); copying stored data (a browser copy, or the current dataset written there) asks nothing; a second
  copy in a kernel's memory asks only when it would go over the memory limit.

## List

Sections Open · Stored · Not stored partition every entry (Open: in memory; Stored: a browser copy, not loaded; Not
stored: the rest, incl. "Not stored · source available", "No data · record only", lost copies, missing files). The
segments All · Open · Stored · Not stored filter them; the filter text matches name, source, species, reference.
Actions by status: Analyze (current), Switch to, Load, Open source again (row button "Open source"), Locate file…,
Open… (a record: the file opened next is linked to it, then its Add on open columns are attached). ⋯: Download
.h5ad, Duplicate, Start over…, divider, Unload, Remove from list…. Start over… is on for the current dataset only
(docs/contracts/start-over.md; off as History's button is, with its reason); another open one: "Open it first"; one not
loaded: "Load it first". List ⋯: Merge…, Export list…, Export records…, Import records….

With nothing open (docs/contracts/start-page.md): the Open section reads "No datasets open" + "Open…" (the start page
spec; the segment's empty text too), and a row's Load shows "Loading · 40 of 120 MB" in its Status cell, then Analyze;
a failure shows "Can't load <name> · <detail>" under its name with Retry as its action, no toast. The row keeps its place and
Last opened while it loads and after a failure (updated once the load succeeds). The start page's
"Stored datasets" lists this page's Stored rows and loads them through the same Load.

Escape closes the top one only (a confirm or the column picker, then a popover or menu, the checklist), focus back
on what opened it; with none open, the dataset view goes back. A dialog of another part of the app handles its own.

Columns (Mockups 2026-12-24): Name (the rest, min 240 px) · Cells × genes 136 px right-aligned · Species 168 px ·
Reference 192 px · Status 184 px (short tags, full text in the tooltip) · Last opened 96 px (`--sc-w-col-md`, muted
12 px) · Actions 136 px, always reserved (the row action on hover / focus, ⋯ at the right edge). Below 1360 px the
Reference column hides and joins the name's sub-line.

The column picker starts with nothing ticked; columns already in the dataset are off ("in dataset"). Change on a
dataset not open ticks its Add on open choice again.

## Records file (`sclab-records.json`)

`{"format": "sclab-records/1", "exported": <ISO>, "records": [...]}`. Browser copies are not exported (`copy: null`).
`scrub` drops keys named like secrets (secret, token, password, access key, credentials, presigned/signed URL) at any
depth and strips query strings and user info from URLs. Import: "Replace" or "Skip existing" for entries already
here (by id).

## Migration

On the page's storage read (`browserCopies.refresh`), every browser copy with no entry becomes a Stored entry (name,
shape, source label, saved time from its `.json` record). The dataset info inside the copies is unchanged; the entry
reads it on its next load. An entry whose copy is gone is marked "Stored copy lost".

## Lineage (sclab `uns["sclab"]["lineage"]`, `sclab.lineage/1`, sclab 0.5.0.dev97)

sclab makes and keeps the record; the stand-ins are gone (`lineage.signature`, `file.sha256`, the record builders of
`src/lib/lineage.ts`). `read_adata(path, file_name=<the name shown>)` makes it for a raw file (sha256 of the file, or of
a folder's manifest; sclab hashes it, also in the browser), the steps append content changes, `lineage.refresh` /
`save_as` / `merge_datasets` as above. rpc: `lineage.read {refresh}` → `{record}` (null: none; not signed again in
view only; an unsigned lazy open is signed by `refresh`), `lineage.write {record}` (ValueError when sclab's `validate`
refuses), `lineage.save_as {name}` (steps filled by sclab, after a refresh), `merge.create {…, lineage_ids}`
(`{value: {id, content_signature?, name?}}`, by the inputs' values; values not among the inputs dropped). Each
entry keeps a copy of its data's record for the list while the data is not open.

Kept app-side (`src/lib/lineage.ts`, no Python): `placeholder` (an entry whose data has not been read: replaced by the
data's record on its next load), `duplicateOf` (Duplicate: the copy is written in browser storage, or beside the open
dataset in a kernel, not opened), `forSclab` (a placeholder's content changes without a History hash left out before
`lineage.write`), and the readers over the record (`fileHashes`, `rawContent`, `rawSignatures`, `parseLineage`) that the
list, the chain and records import use for datasets not open. `table.columns` stays the app's (sclab has no column
picker).

## Not built

- The Attach Metadata step's Source redesign (In this browser · Upload · URL · S3 · Server, the inline picker): step
  panels are out of scope here. Attaching from the Datasets page goes through the column picker.
- Split… (Mockups' Split dialog): sclab's `split_by_input` is in the pin (dev95); the dialog, the parts written as
  browser copies and their entries are not built yet.
- The gene-ID line for a dataset not open (it needs the data: shown for the open one, the Genomes page's wording).
- Tables of other datasets (Show tables for other datasets) and attaching another dataset's columns: `peek_sclab` (in
  the pin) would read a stored file's columns and record without its data; not used yet. Browser copies found without
  an entry (migration) predate the records, so they carry no record for it to read.
- Per-sample species is not written into the data (no sclab field); it lives in the records.
