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
