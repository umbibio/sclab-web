# First-visit hints: list with targets (DRAFT)

**Status: DRAFT.** Places where users miss functionality, with a target and a one-line draft text. Mockups writes the
final text (docs/contracts/feedback-2026-12-17-ui.md 1b); nothing here is in the app yet. The registry is `TIPS` in
`src/lib/state/tips.svelte.ts` (`{id, target, text, page?}`); `target` is a CSS selector, and a tip waits until its target
is in the page and visible. Rules (built): one at a time, one per page per visit, after 1 s idle, never while loading or
a job runs, Esc = "Got it", "Got it" kept in browser storage, "Hide all tips", Settings › General "Show tips" /
"Reset tips", off in the viewer and embed (`tips.suppressed`).

Pages: `picker`, `workspace:analyze`, `workspace:data` (History & tables), `workspace:workflows`, `workspace:settings`.

| # | id | page | target (selector) | draft text |
| --- | --- | --- | --- | --- |
| 1 | `new-workflow` | workspace:workflows | `.lhead [data-sc="btn-primary"]` (Workflows page, "New workflow") | Start a workflow from scratch · add steps and their defaults |
| 2 | `select-modifiers` | workspace:analyze | `[role="toolbar"][aria-label="Plot tools"] [aria-label="Lasso select"]` | Shift adds to the selection · Alt subtracts · Ctrl intersects |
| 3 | `axis-range` | workspace:analyze | axis margin of a 2D plot (to come, section 3: needs a `data-tip="axis-margin"` on the gutter) | Drag along an axis to select a range |
| 4 | `pin-view` | workspace:analyze | `[aria-label="Pin view"]` | Pin this plot to Views · come back to it in one click |
| 5 | `copy-link` | workspace:analyze | `[data-copy-link="plot"]` | Copy a link to this exact view · it opens with the same dataset |
| 6 | `gene-shortcuts` | workspace:analyze | `[aria-label="Add shortcut"]` | Keep genes you check often one click away |
| 7 | `select-tab` | workspace:analyze | `[data-tabs="insp"] [role="tab"]:nth-child(3)` (needs a `data-tip="select-tab"` on the Select tab) | Selections land here · edit ranges, combine filters, keep or drop cells |
| 8 | `keep-drop` | workspace:analyze | Select tab's "Drop selected" (needs a `data-tip="keep-drop"`) | Keep or drop the selected cells · recorded in History, replayable |
| 9 | `step-catalog` | workspace:analyze | `[aria-label="Add step"]` | Add any step · or press Ctrl K |
| 10 | `next-step` | workspace:analyze | `.nextbtn` (step panel, "Next · …") | Go to the next step of the workflow |
| 11 | `view-only` | workspace:analyze | `[aria-label="View only"]` | Look around without changing the data · steps are hidden |
| 12 | `inspector-collapse` | workspace:analyze | `[aria-label="Collapse inspector"]` | More room for the plot · the tabs stay on the edge |
| 13 | `workflow-picker` | workspace:analyze | `[data-wf-menu] button[aria-haspopup="menu"]` | Switch workflows · your changed values are kept |
| 14 | `history-replay` | workspace:data | History tab's restore point (`[aria-label="Restore point"]`) | Go back to before a step · restore points are kept per step |
| 15 | `columns-panel` | workspace:data | Cells tab's Columns button (needs a `data-tip="columns"`) | Show, add or edit cell columns |
| 16 | `export-cells` | workspace:data | Cells tab's "Export…" (needs a `data-tip="export-cells"`) | Export the cells table · original barcodes for each sample |
| 17 | `code-tab` | workspace:data | History & tables' Code tab (needs a `data-tip="code-tab"`) | The Python that reproduces this analysis |
| 18 | `result-click` | workspace:analyze | a result's volcano (needs a `data-tip="volcano"`) | Click a gene to color the plot by it |
| 19 | `merge` | workspace:analyze | dataset menu's Merge (`[aria-label^="Merge "]`) | Combine datasets into one · each keeps a sample label |
| 20 | `files-library` | workspace:settings | Settings › Files (`#setnav-files`) | Tables and gene sets steps can use · added once, reused |

Notes:
- Targets marked "needs a `data-tip`" have no stable selector today; the attribute is added when the tip goes live.
- One per page per visit: the order above is the priority within a page.
