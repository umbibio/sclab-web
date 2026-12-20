# Dataset info (spec from Mockups, 2026-12-20)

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
- Saving: fields save on blur, with no Save button. A muted "Saved" appears briefly at the top right.

3) Samples tab
- Top: "One row per: sample_id ▾" (any categorical cell column; auto-picks sample_id, then batch). Then "Columns ▾" to
  show or hide fields.
- Default columns: Assay, Tissue, Disease, Sex, Donor, Condition. The rest come from the menu: tissue_type,
  development_stage, self_reported_ethnicity (only offered when the organism is human), suspension_type, timepoint,
  replicate, batch.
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
