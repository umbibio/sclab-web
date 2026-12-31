# CSV safety: spreadsheet formula injection

Datasets can come from an untrusted `?open` link or a shared file. A cell such as `=HYPERLINK(...)` must not run when an
export or a copy is opened or pasted in Excel or Sheets.

## Rule
A text cell gets a leading `'` when all of these hold:

1. it is longer than 12 characters;
2. its first character is `=`, `+`, `-`, `@`, tab or carriage return;
3. it is not a number: a strict float parse (optional sign, decimals, exponent; no spaces, underscores or hex), or
   `inf`, `infinity`, `nan` with an optional sign, in any case.

Numbers in numeric columns are never touched, nor is text of 12 characters or fewer. The rule applies to column names,
row names and values, before any CSV quoting (a quoted cell starts `"'=`). In TSV and one-per-line copies, tabs and line
breaks inside a value then become spaces. In CSV a value with a carriage return is quoted.

Why 12: an attack that does anything needs about 9 characters or more, sending data out about 20 or more, and typical
labels stay as they are (`+`, `-`, `-/-`, `+/-`, `-ve`, `-/- KO`, `+/+ wildtype`, `CD4+`).

The prefix is part of the exported text: an exported table attached back to a dataset keeps the `'`.

## Code
`src/lib/csvSafe.ts` and `src/py/sclab_web/csv_safe.py`. Both run `tests/csv-safety-cases.json`;
`npm run test:csv-safety` also compares the two on generated values. A new export or copy of tabular text goes through
one of them.

| Export or copy | Writer |
| --- | --- |
| Cells / Genes table Export… | `cells_export.table_csv` (mock: `mockTableExport`) |
| Result view Download CSV | `resultViews.tableCsv` |
| Result view Download all | rpc `results.table` |
| DE, marker and Periodic genes CSV | `results.exportCsv` |
| Enrichment Export TSV | `enrichment.tsvText` |
| Datasets Export list… | `records.listCsv` |
| Copy genes (Periodic genes, enrichment, PCA) | `lineList` |
| Copy gene IDs / names / current IDs, Copy term IDs / names (Genomes) | `lineList` |
| Copy table (Genomes) | `tsvCell` |
| Download CSV, Download term × gene (Genomes) | `resultViews.tableCsv` |
| DE Excel export | rpc `result.xlsx_write` (`csv_safe.excel_entry`) |

In Excel files the same rule also covers array formulas (`{=…}`, over 12 characters), which the writer would otherwise
store as formulas. Sheet names are left as they are.

## Not covered
Text meant for code or for a program to read: `.h5ad`, `.zarr`, JSON, workflow TOML, Python code, BibTeX / RIS, and the
gene table that Make gene table saves in Files (Attach Gene Info reads it back). Files downloaded from Files are passed
through byte for byte.
