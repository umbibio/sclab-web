# Dataset info (spec from Mockups, 2026-12-20)

> 2026-12-24 (docs/contracts/datasets-page.md): the Info sub-page and its Dataset / Samples editors are replaced by
> the dataset view's Info tab (species, reference, description, publishing) and a read-only Samples tab. The record,
> the `dataset_info` rpc and the History step below are unchanged.

User decisions (2026-12-20): CELLxGENE field names; no required fields (checklist only); sclab owns the record
(`sclab.dataset_info`: CELLxGENE keys where the current schema puts them, ours in `uns["sclab"]["dataset_info"]`,
per-sample values as `{"from": col, "map": {...}}`, `check()`, `cellxgene_check()`, History step `dataset_info`,
`Session.dataset_info()` with the field schema). The app build waits for the sclab release.

1) Where
- Datasets page details panel: a "Dataset info" section with the title, the checklist chip, and "Edit…".
- "Edit…" opens a full sub-page, "Datasets › pbmc-12k › Info". The 320 px panel is too narrow for the editor. It has two
  tabs, "Dataset" and "Samples", and a back link "← Datasets".
- The same info feeds About this dataset, the Datasets table's Genome column (replacing the session tags), and the
  published viewer's About panel.

2) Dataset tab
- A form, max 720 px wide, with a label column and a field column, in sections with headings.
- Each field has a plain label, with the CELLxGENE key in monospace, muted, under the label (e.g. "Self-reported
  ethnicity", then `self_reported_ethnicity`).
- Sections:
  - "Description": Title; Description (textarea, markdown).
  - "Organism and genome": Organism; Genome assembly; Annotation release.
    - A "Suggest" link runs guess_genomes and shows a dashed suggestion, "GRCh38 · Ensembl 116 · from ENSG IDs". A click
      accepts it.
  - "Processing": Pipeline, Version, Reference (citation or URL).
  - "Publication":
    - DOI. A malformed value gets amber "Doesn't look like a DOI".
    - "Accessions": repeatable rows with Type (GEO / SRA / ArrayExpress / Other) and ID, plus "Add accession".
  - "License": a select (CC BY 4.0, CC0 1.0, CC BY-NC 4.0, Other…). Other shows a text field.
  - "People": "Contributors" as repeatable rows (Name, ORCID optional, Role), and "Contact email".
  - "Defaults": "Batch columns" (multi-select of cell columns, key `batch_condition`) and "Default embedding".
    `default_embedding` (top-level uns) is in every dataset summary (rpc `summary`, any open path: h5ad, view only,
    Zarr, a kernel) when it is a non-empty string of at most 256 characters; the first plot shows it when it names an obsm key of 2 or more components (the same name with or
    without `X_`), before the usual pick (a 2D UMAP, any UMAP, PCA; `plots.autoDataKey`).
- Saving: fields save on blur, with no Save button. A muted "Saved" appears briefly at the top right.

3) Samples tab
- Top: "One row per: sample_id ▾" (any categorical cell column; auto-picks sample_id, then batch). Then "Columns ▾" to
  show or hide fields.
- Default columns: Assay, Tissue, Disease, Sex, Donor, Condition. The rest come from the menu: tissue_type,
  development_stage, self_reported_ethnicity (only offered when the organism is human), suspension_type, timepoint,
  replicate.
- Table: the first column is the sample value plus its cell count, then one column per field.
  - Spreadsheet-like editing: click to edit, Tab and Enter to move, paste a TSV block, Ctrl/⌘+D to fill down.
- Column header menu: "Set all…", and "Copy from column…", which maps values from an existing cell column (e.g.
  condition from treatment).
- A field that varies within a sample shows "Mixed", muted and italic. Editing it asks first: "Set Tissue for all 2,140
  cells in s1?".
- "Cell type": not per sample. It's a line above the table, "Cell type from: leiden_named ▾".

4) Ontology IDs
- Editing a cell or field opens a small popover with the label, and under it "Ontology ID", muted, placeholder "e.g.
  UBERON:0002048".
- A filled ID shows as a small dot in the cell. Tooltip "lung · UBERON:0002048".
- A malformed ID gets amber "Doesn't look like an ontology ID".
- Leave room for a lookup button next to the ID field, for later.

5) Checklist
- Chip "Ready to publish · 6 of 14" with a small ring. When complete: "Ready to publish" with a check.
- Shown in the Datasets details panel, at the top of the Info page, and as a muted line in the Export .h5ad dialog
  ("Dataset info · 6 of 14 · Review").
- Clicking it opens a popover list: done items with a check, missing ones with an empty circle and "Missing", muted,
  never red. Each item jumps to its field.
- Items:
  - title, description, organism, genome assembly, annotation release, pipeline, license, DOI or an accession, contact;
  - per-sample assay, tissue, disease, sex and donor (every sample filled);
  - the cell type column.
- It never blocks anything.

6) History: one lightweight entry per editing burst (merged until another step runs, or after 5 min idle): "Edit
dataset info · title, license, 3 sample fields". No restore point. It replays.

7) Glossary additions
- "ontology ID": "A standard ID for a term, such as UBERON:0002048 for lung".
- "accession": "The ID of a dataset in a public archive, such as GEO or SRA".
- "annotation release": "The version of the gene annotation used, such as Ensembl 116".
- "assay": "The method used to measure the cells, such as 10x 3' v3".
- "suspension type": "Whole cells or nuclei".
- "donor": "The individual the sample came from".
- "development stage": "The donor's age or stage".
- "batch columns": "Cell columns that mark technical batches".
- "CELLxGENE": "A public single-cell data portal and its metadata standard".

## As built (sclab 0.5.0.dev85)

Strings, UI and flows above are as specced, except where noted here.

**The record is sclab's.** The app writes only through sclab's step "Edit Dataset Info" (name `dataset_info`, params
`{"info": {...}}`), run as a basic step (`steps.runBasic`, so a job with a History entry and **no restore point**: only
the steps in `RESTORE_POINT`, `state/steps.svelte.ts`, take one). History, replay and "Code"
(`sclab.dataset_info.write(adata, {...})`) are sclab's. `steps.list` leaves the step out, so it is not a step panel.
- Reads: `dataset_info.get` (`src/py/sclab_web/dataset_info.py`): `Session.dataset_info()` plus `suggest` (each
  suggested genome with its evidence, the organism with its name), `row_columns`, `by` and `samples`. `dataset_info.samples`
  (`by`, `columns`): per row its key (as sclab's maps match it) and cell count, per field its value, `{"mixed": k,
  "missing": m}`, or null (pandas groupby; a row with some cells empty is Mixed). Both are kernel files too.
- The editor is driven by `fields()`; a field with `values` (Tissue type, Suspension type) edits with a select.
- sclab's `write` checks types and mappings (`ValueError`, nothing written) but not ontology ID syntax; malformed IDs
  are saved and flagged (amber in the editor, "invalid" in `check()`).

**Per-sample editing.** A save writes each field as `{"from": <row column>, "map": {row: value}}` with the values read
plus the edit (Mixed and empty rows are not in the map). Because an unmapped row becomes empty, a save that would clear
another row's Mixed values asks first with an invented "Clear Tissue in s2 (Mixed)?"; editing a Mixed row asks the
spec's "Set Tissue for all 2,140 cells in s1?". Copy from column… writes `{"from": <column>}` when the column is one
value per row with distinct values or varies within a row, otherwise a map from the row column. An ontology-looking
pasted value goes to the `_ontology_term_id` column.
- **No `batch` field** (sclab 0.5.0.dev84; user decision 2026-12-20): sclab's optional obs field `batch` is removed
  (`fields()`, `check()` and `write` no longer know it; `write({"batch": ...})` raises `ValueError`). Batches are marked
  only by `batch_condition` (the Dataset tab's "Batch columns"), so the Samples Columns menu has no Batch. The row
  column's automatic pick still falls back to an obs column named `batch` (it is a cell column, not a field), and
  sclab's own `batch` obs column from merge or integration is untouched. When `batch_condition` is unset or empty and
  obs has a `batch` column, sclab's `check()` item for `batch_condition` says "the 'batch' column looks like one; add it
  to batch_condition": the app shows that message as a muted line under the checklist and under Batch columns (not an
  item, the count stays 15).

**History bursts.** sclab's History cannot amend an entry, and merging saves into one entry would not replay exactly
(each save is computed against the columns as they were). So every save is its own History entry and replays as it
ran; the History view merges consecutive successful "Edit Dataset Info" entries less than 5 min apart, with no other
step between, into one row "Edit dataset info · title, license, 3 sample fields" (`historyRows.ts`, `bursts` in
`src/lib/datasetInfo.ts`). A refused save leaves no entry.

**Genome tags.** The Datasets table's Genome column and its chips read and write `genome` in the record (the
annotation release of an existing assembly is kept). Session tags set before are moved into `genome` on the first edit
when the record has none. A dataset that is not current shows what its record had when it was last current
(`DsRecord.infoBrief`).

**Strain and accession** (sclab 0.5.0.dev90). The per-sample field `strain` (the cells' strain or line, sclab's own)
is in the Samples tab's Columns menu. A `genome` entry may carry `accession` (the NCBI assembly accession, versioned;
malformed: `invalid`): a registry genome picked (by name or alias, Genomes…, Add genome…, Suggest) writes its own,
another assembly text drops it, and a kept genome keeps the one it had. The cells' strain is never compared with the
genome's.

**Checklist.** 15 items, as the list in §5 (the chip example says "of 14"). An item is done when `check()` says
present, except: organism (ID or label), genome assembly (any genome), annotation release (every genome has one),
pipeline (a name), "DOI or an accession", and the per-sample items, which need every row filled (label or ID) when
there is a row column. The Export dialog's line is the current dataset's (another's from its record); Review closes the
dialog and opens the Info page.

**About.** About this dataset (viewer) shows the record's title and description when the configuration has none, the
organism and genome, the DOI (unless the citation has one), the accessions and the license.

**Invented strings**: "Citation or URL" (Reference placeholder), "License name" (Other… field), "Add contributor",
"Remove", "None" (empty select), "Clear <field> in <rows> (Mixed)?", "Apply" (Set all… / Copy from column… forms),
"No cell column to make rows of", "Edit dataset info" (the History row; the step's own name is "Edit Dataset Info"),
"N sample fields", and the Ontology ID placeholders per field other than Tissue (e.g. EFO:0009922, PATO:0000461,
NCBITaxon:9606, CL:0000236).

**Not built**: a "Fill feature_name from symbol" action (not in the spec). The lookup button (room kept).
