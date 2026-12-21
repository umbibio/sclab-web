# Range filters on embeddings

Keep/Drop and Select filters on embedding coordinates (sclab 0.5.0.dev78). The base design is in the mockups HANDOFF:
- "User feedback batch 2026-12-17" §3, box and axis selections as ranges: a 2D box makes two range filters, an
  axis-margin drag makes one, and both show as editable range cards in Select.
- "Keep / Drop workflow slot", editable filters: a label row, a range slider with number inputs, Reset, and a count.

## sclab API

- The filters key `"obsm:<key>:<dim>"` takes `between`, `ge` or `le`. It goes in the same `filters` dict as obs columns:
  `{"obsm:X_umap:0": {"between": [-1, 1.5]}, "obsm:X_umap:1": {"ge": 0}}`.
- Slot `panel_state` columns: each embedding dimension is `{column, op, value, default, min, max}`. `min` and `max` are
  None while the embedding is missing.
- `Session.run` raises a reason before changing anything. Replay without the embedding stops.

## Labels

- Name the axis the way the plot does, counting from 1:
  - `X_umap` → "UMAP 1", "UMAP 2"
  - `X_pca` → "PC 1"
  - `X_tsne` → "t-SNE 1"
  - any other key: drop `X_` and add the number
- Formats: "UMAP 1 2.1–5.4", "UMAP 1 ≥ 2.1", "UMAP 2 ≤ 3.2".
- The raw key (`obsm:X_umap:0`) appears only in the tooltip.

## Add filter (Select)

- The column list gets an "Embeddings" group after the cell columns, with one entry per dimension.
- Each entry gets the same range control as a numeric column. There is no "is one of".

## Missing embedding

- **Keep/Drop slot:**
  - The filter values show read-only, with the muted line "Needs UMAP · run it first".
  - Run is disabled with that reason. This replaces sclab's "Embedding 'X_umap' not found…".
- **Select card whose embedding has gone:** the card is dimmed, with "X_umap is gone · rerun UMAP or remove this filter".

## Out of range

Field error: "UMAP 1 runs from −8.2 to 12.4".

## Built (web)

- Labels, texts, precision and the messages: `src/lib/plot/embedRange.ts` (tests: `test:embed-range`). `X_2Dumap` reads "UMAP", `X_3Dumap` "UMAP 3D".
- Plain box on an embedding → two cards; axis-margin drag (left and bottom margin of a 2D embedding, 16 px, no tool needed) → one. Ctrl/⌘ narrows (a range on the same coordinate meets); a plain drag replaces the drawn ranges and keeps obs cards. Shift/Alt fold the ranges into one box part first, so the union or subtraction is a cell mask ("union of selections" / "subtraction"). Lasso and 3D stay as they were.
- Axis-margin drag on every 2D plot, not only embeddings: on a plot of obs columns or a gene (Gene Expression) the left and bottom margins (the tick-label gutters) take it too. One range on that variable, recorded as a 1D plot's range is (an obs column: sclab `between`, exact, as code; a gene: a cell mask, "gene on an axis"); a log axis's ends go back to values. Ctrl/⌘ narrows, Shift adds, Alt removes, as for a box (the range is a shape part, not a Select card). Numeric axes only (categorical columns cannot be an axis). Tests: `test:select`, `test:embed-range-ui` §9.
- Cards: raw key in the tooltip, Reset back to the drag's ends, typed values outside the axis give the field error and are not applied.
- Slot and Select flows: `test:embed-range-ui`; real backend: `scripts/check-select.mjs` ("RANGE FILTERS OK").
