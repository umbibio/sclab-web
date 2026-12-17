# First-visit hints: ids, targets, final text

**Status: FINAL.** Text by Mockups (2026-12-17, `sclab-web-mockups/layouts/tips-glossary-final.md`); ids, targets and order
as in the first draft. `inspector-collapse` (draft 12) is dropped: obvious from the control. The registry is `TIPS` in
`src/lib/state/tips.svelte.ts` (`{id, target, text, page?, disabled?}`); `target` is a CSS selector, and a tip waits
until its target is in the page and visible. A tip with `disabled` is registered and never shown. "Ctrl" in a text shows
as "⌘" on Mac (`tipText`). Rules (built): one at a time, one per page per visit, after 1 s idle, never while loading or
a job runs, Esc = "Got it", "Got it" kept in browser storage, "Hide all tips", Settings › General "Show tips" /
"Reset tips", off in the viewer and embed (`tips.suppressed`).

Pages: `picker`, `workspace:analyze`, `workspace:data` (History & tables), `workspace:workflows`, `workspace:settings`.

| # | id | page | target (selector) | text | note |
| --- | --- | --- | --- | --- | --- |
| 1 | `new-workflow` | workspace:workflows | `.lhead [data-sc="btn-primary"]` (Workflows page, "New workflow") | Build your own workflow · pick the steps and their defaults |  |
| 2 | `select-modifiers` | workspace:analyze | `[role="toolbar"][aria-label="Plot tools"] [aria-label="Lasso select"]` | Shift adds · Alt subtracts · Ctrl intersects |  |
| 3 | `axis-range` | workspace:analyze | `[data-tip="axis-margin"]` on the axis margin of a 2D plot | Drag along an axis to select a range | **disabled**: the margin range drag is not built |
| 4 | `pin-view` | workspace:analyze | `button[aria-label="Pin view"]` | Pin this plot to reopen it from Views |  |
| 5 | `copy-link` | workspace:analyze | `[data-copy-link="plot"]` | Copy a link that reopens this view |  |
| 6 | `gene-shortcuts` | workspace:analyze | `[data-tip="gene-shortcuts"]` (the first shortcut's body, plot row) | Open this gene as a violin or strip in one click · the arrow changes the columns |  |
| 7 | `select-tab` | workspace:analyze | `[data-tip="select-tab"]` (Inspector, Select tab) | Your selections appear here · edit or combine them |  |
| 8 | `keep-drop` | workspace:analyze | `[data-tip="keep-drop"]` (Select tab, "Drop selected") | Keep or drop these cells · History records it |  |
| 9 | `step-catalog` | workspace:analyze | `[data-tip="step-catalog"]` (step row, "All steps") | Run any step at any time · Ctrl K opens this list |  |
| 10 | `next-step` | workspace:analyze | `.nextbtn` (step panel, "Next · …") | Steps run in any order · this follows the workflow |  |
| 11 | `view-only` | workspace:analyze | `[aria-label="View only"]` | Explore without changing the data |  |
| 12 | `workflow-picker` | workspace:analyze | `[data-wf-menu] button[aria-haspopup="menu"]` | Switch workflows · values you changed are kept |  |
| 14 | `history-replay` | workspace:data | `[aria-label="Restore point"]` (History tab) | Go back to the data as it was before this step |  |
| 15 | `columns-panel` | workspace:data | `[data-tip="columns"]` (Cells and Genes tabs, Columns) | Show, add or edit cell columns |  |
| 16 | `export-cells` | workspace:data | `[data-tip="export-cells"]` (Cells tab, Export…) | Save the cells table to a file |  |
| 17 | `code-tab` | workspace:data | `#sectab-code` (History & tables, Code tab) | The Python that reproduces this analysis |  |
| 18 | `result-click` | workspace:analyze | `[data-tip="volcano"]` (a DE result's volcano) | Click a gene to color the plot by it |  |
| 19 | `merge` | workspace:analyze | `[data-tip="merge"]` (dataset menu, "Merge datasets…"; shows while the menu is open) | Combine datasets · each cell keeps its sample label |  |
| 20 | `files-library` | workspace:analyze | `[data-panel-section="files"] [aria-controls="lp-files-body"]` (the left panel's Files header) | Files that steps can use · add once, reuse anywhere |  |

Notes:
- Targets written `[data-tip="…"]` are attributes added to the element for the tip; the others are existing selectors.
- One per page per visit: the order above is the priority within a page.
- Tests: `scripts/test-feedback-ui.mjs` (registry, ids, Mac text) and `scripts/test-tips-targets.mjs` (each enabled tip's
  target is in the rendered UI).
