# Datasets page: one list, dataset records, lineage (2026-12-24)

Spec: Mockups `layouts/datasets-page-mock.md` (with "Lineage and attachable tables, 2026-12-24"), board
`layouts/project/Datasets.dc.html`. It replaces the old Datasets page, its "In this browser" section and the separate
Dataset info page (Info is a tab of the dataset view). Strings: `DSP_TEXT` in `src/lib/storage/records.ts` (verbatim);
the Info tab's in `InfoTab.svelte`.

Code: `src/lib/storage/records.ts` (entries, sections, lineage views, export/import, migration; pure),
`src/lib/state/records.svelte.ts` (the store, hooks from the session), `src/lib/state/datasetsPage.svelte.ts` (the
page's view model), `src/lib/ui/datasets/{DatasetsPage,DatasetView,SummaryTab,InfoTab,ColumnPicker}.svelte`.
Stand-ins: `src/lib/lineage.ts`, `src/py/sclab_web/lineage.py`. Tests: `npm run test:datasets-page-ui`,
`tests/py/test_lineage.py`.

## Records

The app keeps one entry per dataset it has seen, in `localStorage["sclab.datasetRecords"]` (`{v: 1, records}`). The
session list (`datasets.list`) is per page; a session dataset links to its entry (`DsRecord.entry`). An entry holds
its own copy of the info (`info`), the last-read Samples and History, its browser copy (`copy`), its source as a label
(never a query string, a key or a presigned URL), its tables, the columns chosen for "Add on open", and its lineage.

- **Raw source**: opened from a source with no successful History step. Identified by content: the file's SHA-256
  (streamed in the worker, `file.sha256`) and the content signature (`lineage.signature`). Opening the same file
  (hash, e.g. after a reload) or a re-saved one (the signature of a raw entry) finds its entry: "Recognized … · info
  restored" only when a value was written ("Recognized …" otherwise; not written: kept as edits for the next load), the entry keeps its name, a new file joins its sources.
  When the entry's browser copy is that file plus only Edit Dataset Info steps, the reopened dataset writes to it on
  Unload (one Stored row); a copy with other steps is left alone. An empty info read never replaces an entry's info.
- **Ordinary save** (Save…, Export…, under the entry's name) and a step: the same entry; when the content changed,
  `{content_signature, history_hash, step}` is appended to `lineage.content_history`, the id stays.
- **Save under a new name**: a new entry (new id, `derived_from` "processed" with the History range), the session
  dataset moves to it; the old entry keeps its record without the data. Merge: a new entry (`merge_input` per input,
  with the label column's value). Duplicate: a new "processed" entry.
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
- **S3 sources**: "Not stored · source in S3" (cell: "Source in S3"); Open source again opens the S3 access dialog
  on the bucket and folder (the key ID of a known connection); the picker then lists that folder. No secret is kept.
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
.h5ad, Duplicate, Unload, Remove from list…. List ⋯: Merge…, Export list…, Export records…, Import records….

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
reads it on its next load. An entry whose copy is gone is marked "Browser copy lost".

## Lineage stand-in (sclab `uns["sclab"]["lineage"]`, `sclab.lineage/1`)

sclab 0.5.0.dev95 has `sclab.lineage`; until the app pins it, the record is kept app-side only (never written into
`uns`). Shapes in `src/lib/lineage.ts` ("STAND-IN (sclab lineage)"), the same as sclab's: activity `load` · `save_as` ·
`merge` · `split`; `content_history` starts with the creation signature, `step` is a History index (null before
any); an unhashable source has `id` and `file_sha256` null; a split part has no sources. `cs1` is byte-compatible with
`sclab.lineage.content_signature` (`tests/py/test_lineage.py::test_cs1_matches_sclab`): sha256 of
`b"cs1\n<n_obs>\n<n_vars>\n"`, the sorted obs names joined by `\n`, `b"\n\0\n"`, the sorted var names likewise,
`b"\n\0\n"`, the total of layer `counts` (else X) as ASCII: an exact int when every value is integral, else
`repr(math.fsum(...))`. `history_hash` is sclab's (`_history.history_hash`).

Swap at the pin: `read_adata(..., file_sha256, file_name)` makes the record on load, `lineage.read` / `refresh` /
`save_as` replace the builders in `src/lib/lineage.ts`, `peek_sclab` reads a stored file's record, `split_by_input`
enables Split…; `src/py/sclab_web/lineage.py`'s `signature` goes.

## Not built

- The Attach Metadata step's Source redesign (In this browser · Upload · URL · S3 · Server, the inline picker): step
  panels are out of scope here. Attaching from the Datasets page goes through the column picker.
- Split… (needs sclab's `split_by_input`).
- The gene-ID line for a dataset not open (it needs the data: shown for the open one, the Genomes page's wording).
- Tables of other datasets (Show tables for other datasets) and attaching another dataset's columns (needs
  `peek_sclab`).
- Per-sample species is not written into the data (no sclab field); it lives in the records.
