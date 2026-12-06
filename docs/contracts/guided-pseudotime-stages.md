# Guided Pseudotime in stages

Status: in sclab 0.5.0.dev36 (develop 612539f), pinned. `cells_values` empty means all categories; `order_rep` and
`order_dims` None mean the guide's; the subset argument is `cells` (a positional boolean mask) on drawn_path,
path_signal, estimate_start and pseudotime. Extra reasons: "Draw needs exactly 2 components", "Subset by 'x' not
found", "Categories 'x' not found", "Choose an 'Embedding'", "Embedding 'x' not found". Pinned dev42 (2026-12-05):
`cells_values` empty means none ("No cells selected"); unset, it follows the default, all categories (the app's
"All" unsets it). The app's panel follows the mock (StepPanel.dc.html `pseudotime`: Cells · Order · Fit); rpc's
`obs.value_counts` gives the category counts. User decisions 2026-12-03. Owners: sclab API, scLab Dev; panel layout, SCLab Web Mockups; RPC and
UI, sclab-web.

Guided Pseudotime stays **one step** (`guided_pseudotime`, one Run, one history entry). Its panel has three sections,
in order. Each section's output feeds the next, and sclab keeps each stage's result, so changing a later stage doesn't
redo an earlier one.

| Stage | Purpose | Output |
|---|---|---|
| 0 · Cells | Which cells take part | a cell mask |
| 1 · Order | A first ordering of those cells | an initial order (today: `obs["drawn_path"]`) |
| 2 · Fit | A curve fitted through the ordered cells, then Start | `obs[key_added]`, `obsm[key_added + "_path"]` |

## Stage 0 · Cells

- A **category filter**: one categorical obs column, and the categories to keep. Default: all cells.
  (A lasso selection may come later; it isn't part of this proposal.)
- Cells left out get NaN in `obs[key_added]`, and they aren't used by stage 1 or 2.
- Proposed params:
  - `cells_key`: an obs column, or None for all cells
  - `cells_values`: a list of categories
  - Reason when the filter is empty: "No cells selected".

## Stage 1 · Order

- **Method**: Draw | Auto.
- **Embedding**: any obsm key, not only PCA (`order_rep`).
- **Components**: `order_dims`.
  - Draw needs exactly 2 (the drawing is 2D).
  - Auto takes 2 today. It may take ≥2 later (a planned method), so the param is a list, not a pair.
  - Until then, Auto with more than 2 gives the reason "Auto uses 2 components for now".
- **Filter by distance** (`residue_threshold`) belongs to this stage: it sets which cells near the path get an order.
- The existing `guide` (`{"path", "basis", "dims"}`) stays the drawn path. Its `basis`/`dims` must equal
  `order_rep`/`order_dims`. A path drawn on other axes is stale and gives the reason "Draw the path again: the embedding
  changed".
- Old histories that have `guide` but no `order_rep`/`order_dims` take them from `guide.basis`/`guide.dims`.

## Stage 2 · Fit

- **Fit on** (`use_rep`): any obsm key, with X_pca as the default.
- Roughness, SNR and Key added are unchanged.
- **Start** (closed paths only) sits at the end of this stage. It is unchanged: As drawn | Total counts drop | Manual,
  with Smoothing, Start offset and Reverse direction. It still needs a closed path; an open path keeps "As drawn".

## Asks for scLab Dev (sclab)

1. Add the params above:
   - `cells_key` and `cells_values`
   - `order_method` (Draw | Auto)
   - `order_rep` and `order_dims`
   - `use_rep` keeps its name
   - Names are open to your preference: tell us the final ones.
2. Apply the cell subset in both stages, with NaN outside it. Stay `lazy_ok` (the subset reads obs only).
3. Cache per stage: changing Fit or Start params doesn't redo Order, and changing Start doesn't refit (as today).
4. Validate reasons:
   - an empty subset
   - a guide whose basis or dims differ from `order_rep`/`order_dims`
   - Draw without exactly 2 dims
   - Auto with more than 2 dims (for now)
5. `drawn_path`/`path_signal` and `estimate_start` take the subset, so the app's Signal and Start plots match the
   run.

## Asks for SCLab Web Mockups (layout)

1. One Guided Pseudotime panel with three sections: Cells, Order and Fit (with Start at its end). Each section needs
   a header and a short status line when collapsed (e.g. "1,204 of 3,000 cells", "Drawn · closed · 42 points",
   "PCA · 12 components").
2. Cells: a category picker (a column, then a multi-select of its categories, each with its count).
3. Order:
   - a method segment, Draw | Auto
   - an embedding select
   - a components picker: 2 for Draw; several for Auto later
   - Filter by distance
   - While drawing, the main plot shows the chosen embedding and components.
4. Fit:
   - Fit on (default PCA), Roughness, SNR, Key added and Start (the current Start controls)
   - A non-PCA choice shows a muted note: "Fit on UMAP · distances not preserved".
5. The Signal and Start plots stay where they are today (results tabs).

## App side (sclab-web)

- RPC: pass the new params through, and give the Signal and Start plots the subset.
- Stale-path handling moves to the "embedding changed" reason.
- Mock backend: support the new params.

## Order · Auto method (sclab dev44–dev48, in the app 2026-12-06)

Spec: SCLab Web Mockups' HANDOFF, Guided Pseudotime, "Order · Auto method" (the Previews are a later track).

- Params: `order_auto` Polar | Principal curve (Auto only); `order_shape` Closed | Open (Principal curve only);
  `order_dims` (Polar: exactly 2; Principal curve Closed: the columns searched, Open: the columns used; unset = the
  first min(10, n), recorded explicitly); `order_fit_key` / `order_fit_values` (Principal curve: the cells that fit the
  curve, unset values = all; every selected cell still gets an order); `root_key` / `root_values` (Open: Start at and
  Start categories, none by default; the direction only, so a change reruns Fit, not the curve). Hidden ones are not
  sent (omit_hidden).
- Reasons, in Order: "Polar uses 2 components for now", "Principal curve needs 2 or more components", "Principal curve
  needs at least 10 cells in the fit subset (got N)", "Fit subset by '<col>' not found", "Fit categories '<v>' not
  found", "Start at '<col>' not found", "Start categories '<v>' not found"; in Fit (Open with Start not As drawn): "The
  path is open: choose Start 'As drawn'".
- panel_state `loop_fit` (Closed) / `path_fit` (Open): the last run's curve (256 points in the curve's columns), null
  after another Order. The app shows the result block and Show curve only while Order holds the run's embedding,
  components and Shape. rpc adds to the one present: `too_far`, the cells of the panel's Cells selection with NaN in
  `obs["drawn_path"]` (one number; dev48's Principal curve orders every selected cell, so it is 0 and the "too far"
  part never shows), and for Open `flipped`: the curve reversed when the panel's Start at would flip the direction
  (sclab's rule: the start cells' mean order above 0.5), as the next run would.

## Previews (sclab dev49, in the app 2026-12-06)

Spec: SCLab Web Mockups' HANDOFF, Guided Pseudotime, "Previews". None adds a History entry or changes Run.

- Actions on the step, through `step.action` (`Session.run_action`; `entry` is null): `preview_order` (Cells and Order
  as a run does them: `obs["drawn_path"]`, `uns["drawn_path"]`, the Order cache and the curves; Open reports progress
  "Fitting path · i of 3", passed by rpc as for a run) and `preview_fits` (Fit on along the current order, kept as
  panel_state `fit_preview`; writes nothing). Disabled with sclab's reason (the action's tooltip): the Cells and Order
  reasons, "Preview the order first" (no `obs["drawn_path"]`), "Choose a 'Use representation'". The app runs them as
  jobs without a run status, a History attempt or a "done" toast.
- panel_state: `polar_fit` (Polar's curve, centre, zero angle, counterclockwise), `loop_fit` / `path_fit` (now also from
  a preview), `fit_preview` (null after any run or `preview_order`). rpc adds `order_counts` {`ordered`, `too_far`}: the
  panel's Cells selection against `obs["drawn_path"]`, and `too_far` on whichever curve is present.
- rpc `pseudotime.fit_dots`: the fit preview's dots, the first 16 columns of Fit on against `obs["drawn_path"]` for at
  most 1,500 cells of the Cells selection with an order, as buffers (`t`, `values`; see the worker's withBuffers).
- The app: Cells greys the cells outside the selection (and fades the cells outside Principal curve's fit subset) while
  the step's panel is in view and the main plot shows Order's embedding; Preview order colors the cells by
  `obs["drawn_path"]` (cyclic for a closed order, viridis for an open one; Color by order, off after a run) and shows
  the curve (Show curve) and the block "Curve through N cells"; Preview fits opens "Pseudotime · fit preview" (small
  multiples, the SNR slider as min SNR, live). Both are "Out of date" once the settings they were made from change.
  Plot signal is gone (Preview fits replaces it); rpc's `pseudotime.signal` stays for scripts.
