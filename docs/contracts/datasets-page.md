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
  (hash) or a re-saved one (the signature of a raw entry) finds its entry: "Recognized … · info restored", the
  entry keeps its name, the new file joins its sources.
- **Ordinary save** (Save…, Export…, under the entry's name) and a step: the same entry; when the content changed,
  `{content_signature, history_hash, step}` is appended to `lineage.content_history`, the id stays.
- **Save under a new name**: a new entry (new id, `derived_from` "processed" with the History range), the session
  dataset moves to it; the old entry keeps its record without the data. Merge: a new entry (`merge_input` per input,
  with the label column's value). Duplicate: a new "processed" entry.
- **Unload** keeps the last saved browser copy: the dataset becomes Stored and stays in the list.
- **Info differs**: a processed entry's description (title, description, tissue, assay, suspension type, donor,
  development stage) differs from its raw record's: "Differs from the raw source · Update source · Keep". Keep
  remembers the raw record's info; a change there shows the line again.
- A dataset not open: Info tab edits are kept in its entry and written through Edit Dataset Info when it is next
  loaded.

## List

Sections Open · Stored · Not stored partition every entry (Open: in memory; Stored: a browser copy, not loaded; Not
stored: the rest, incl. "Not stored · source available", "No data · record only", lost copies, missing files). The
segments All · Open · Stored · Not stored filter them; the filter text matches name, source, species, reference.
Actions by status: Analyze (current), Switch to, Load, Open source again, Locate file…, Open… (a record: the file
opened next is linked to it). ⋯: Download .h5ad, Duplicate, Unload, Remove from list…. List ⋯: Merge…, Export list…,
Export records…, Import records….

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
- The Info tab's gene-ID check line ("Gene IDs match · 98% …").
- Tables of other datasets (Show tables for other datasets) and attaching another dataset's columns (needs
  `peek_sclab`).
- S3 and presigned sources can't be read again from a record (their label has no credentials): Open… picks again.
