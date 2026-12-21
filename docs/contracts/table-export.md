# Export table (Cells and Genes): UI spec (design session, 2026-12-21)

Extends feedback-2026-12-17-ui.md §2 (Export cells table) to the Genes table. Build as specced; strings verbatim.

## 1. Button
- "Export…" (secondary), in the place of the old Download CSV. Tooltip "Export this table to a file".
- The FrameTools chevron menu ("All rows · CSV") is gone. Its choice moves into the dialog.

## 2. Dialog, from top to bottom
- Title: "Export cells table" / "Export genes table".
- "Rows", first, only while a search is active: segmented "Shown · 1,204" | "All · 8,057". Default Shown.
  - With no search: no control, just a muted line "All 8,057 rows".
  - The current sort applies to both choices.
- Cells only: "Samples" (merged datasets), as today.
  - Rows and Samples combine: the rows exported are the chosen Rows, limited to the checked samples. The counts follow live.
- "Columns": as today. The table's visible columns start ticked, in table order.
- Cells only: "Barcodes", as today.
- "File name": defaults "<dataset>_cells.csv" / "<dataset>_genes.csv" ("<sample>_cells.csv" for one sample, as now).
- A summary line above the buttons, muted and live: "1,204 rows · 12 columns". The column count includes the barcode / gene id column, so it matches the file (designer, 2026-12-21).
  - Nothing to export: "No rows to export", with Export disabled. Zero columns: "Choose at least one column".
- Buttons Cancel / "Export". Toasts "Cells table saved · 1,204 rows" / "Genes table saved · 18,210 rows".

## 3. Other "Download CSV" buttons stay as they are
Result views' Download CSV / Download all, History data frames. Rule: "Export…" opens a dialog wherever there are
choices (rows, columns, samples); "Download CSV" is a one-click download where there are none.

## Implementation notes
- Search and sort apply as the table applies them (rpc `_frame_select`, in Python; the search looks in the table's
  visible columns). CSV replies reach the page through MEMFS files like every reply.
- RPC: `table.export_info` / `table.export_csv` (`table`: "obs" | "var"), sclab_web.cells_export.
