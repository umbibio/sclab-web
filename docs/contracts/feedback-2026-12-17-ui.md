# User feedback batch 2026-12-17 (designer spec)

Strings verbatim.

## 1a. "New workflow"
- Workflows page header, right of the title, primary button (the page's main action).
- Also the first item in the workflow picker: "New workflow…", above a divider.
- Empty page: "No workflows yet" with the same button centred.

## 1b. First-visit hints
- Small card anchored to its target: accent-soft fill, hairline border, a pointer. One line (two at most) saying what the
  thing is for, e.g. "Drag along an axis to select a range". Buttons "Got it" (secondary, small) and a muted
  "Hide all tips" link.
- At most one at a time and one per page/view per visit; only after 1 s idle; never while loading or a job runs; never
  dims or blocks; Esc = "Got it".
- "Got it" hides that hint for good (browser storage); "Hide all tips" turns all off.
- Settings › General: switch "Show tips", button "Reset tips" (toast "Tips reset").
- Never in the viewer or embed. Hint list with targets → Mockups writes the text.

## 1c. Glossary hover
- Terms in labels, headings and messages: dotted underline on first appearance per panel only. Tooltip after 500 ms:
  "HVG · highly variable genes", optional muted second line with a one-line meaning.
- In buttons, chips and table cells: no underline; same tooltip on hover of the whole control / column header.
- Underlined terms are keyboard-focusable; tooltip on focus. Term list → Mockups writes expansions and meanings.

## 2. Export cells table, merged dataset
Extended to Cells and Genes by table-export.md (Rows, one Export… button, summary line; the old Download CSV is gone).
- "Samples": checklist with cell counts per sample and "All"; summary "3 of 5 samples · 8,200 cells".
- "Columns": checklist with "All" / "None"; a filter field above 12 columns. Barcode always included (locked, tooltip
  "Always included").
- "Barcodes": segmented "Original" | "Merged", default Original on merged datasets; muted note "Original: as in each
  sample's file". With Original and >1 sample, the sample column is forced on (locked, tooltip "Needed to tell repeated
  barcodes apart"). Not kept for this merge: Original disabled, tooltip "Original barcodes weren't kept for this merge".
- File name default "<dataset>_cells.csv", or "<sample>_cells.csv" for one sample.
- Not merged: Samples and Barcodes hidden.

## 3. Box and axis selections as ranges (needs sclab filters on embedding coordinates)
- 2D box → two range filters on embedding coordinates, read like other ranges: "UMAP 1 2.1–5.4", "UMAP 2 −1.0–3.2";
  rounded to 3 significant figures of the axis span; log axes in data units.
- One axis: drag in the axis margin (tick-label gutter); col/row-resize cursor on hover; draws a band across the plot;
  one range filter. No modifier; a first-visit hint introduces it.
- Modifiers: Ctrl/⌘ intersect keeps filters (AND); Shift add / Alt subtract become a cell mask with the existing tooltip
  "Recorded as a cell mask · union of selections · details in Select" (or "· subtraction").
- Lasso and 3D stay masks. Select tab: the usual editable range filter cards.

## 4. Preprocess
- "Group by" only when sclab detects more than 1 batch or sample; otherwise hidden.
- Regress-out options behind a collapsed "More options"; header "More options · 1 set" when anything inside is set.
- Scale off by default once sclab changes it; label stays "Scale".

## 5. UMAP presets: later; the debug explorer has no design.
