# sclab dev76 features: UI spec (design session, 2026-12-16)

Build as specced. Take the strings verbatim; list any invented ones.

## 1. R toggle
- Lives in Settings › Backend, kernel mode only, and only when the kernel has R (otherwise hidden, as now).
- A switch, "Use R methods", off by default, with the muted note "Adds methods that run in R, like scDblFinder and edgeR".
- Remembered per server address in browser storage, applied on connect.
- Off-state reason on R methods, replacing sclab's: "Uses R · turn on R methods in Settings › Backend", with the last part as a link.
- Replay on a kernel with R: "Replay stopped at <label> · uses R", with the button "Turn on R methods" next to Cancel. The button turns the setting on and continues the replay.
- In the browser, or on a kernel without R: "Replay stopped at <label> · uses R · needs a Jupyter kernel with R", with no button.

## 2. Counts-layer warning
- Step panel (QC, Preprocess, Doublet detection): the existing amber line under the step header, "Layer counts doesn't look like raw counts · <reason>", with the link "Layer roles".
  - The layer name is in monospace.
  - sclab's "(…)" becomes " · <reason>", e.g. "not whole numbers".
  - It doesn't block Run.
- Dataset level: in Layer roles, the row's Detected cell turns amber with the same reason, in the conflict style used there.
- A small amber tag "Check counts" in the dataset header opens Layer roles. It goes away when the user picks a different Raw counts layer, or confirms the current one with a "Keep" button in the Layer roles row.

## 3. Results viewers
- They live in the existing Results tab, using the descriptor + registry model. Each History entry with views becomes a Results entry, listed by label with the plugin name muted.
- Links to it: the step panel's done line gets "View results" after a run, and the History row gets a small "Results" link.
- Table: the existing results table.
  - The header line reads "1,000 of 24,512 rows" when cut off, with "Download all" next to it. That fetches the full table as CSV under the given download name.
  - When the table is complete: "Download CSV".
  - Virtual scrolling, no paging.
- Figure:
  - Full width of the pane. Height from the figure's layout, else 420 px.
  - The app's font and background, but the figure's own colors.
  - Plotly's mode bar is reduced to Download PNG and SVG.
- Markdown: prose up to 72 characters wide, no raw HTML, and links open in a new tab.
- Group:
  - Its children stack as sections with headings, in order.
  - A nested group gets smaller headings; anything deeper than 2 levels is flattened.
  - With more than 4 sections, show a jump list at the top.

## 4. Resources in FileField
- The picker gets a "Built-in" section first, when the param has resources.
- Each row shows the name, the muted description, the size ("3.4 MB"), and "License: CC BY 4.0" in small text. The citation is in a row tooltip.
- Choosing one:
  - The field shows "Downloading ScTypeDB full · 1.2 of 3.4 MB" with a thin bar.
  - Then the field shows the name with a "Built-in" tag.
  - Once downloaded it's cached: the row shows a muted "Downloaded", and later picks are instant.
- Error: "Can't download ScTypeDB full · <detail>", with "Retry".
- Its citation is added to the Citations tab when a step using it runs.
- History: "markers = ScTypeDB full (built-in)".

## 5. Plot presets
- A "Presets" menu button at the top of the inspector's plot controls, above Group by. Hidden when no preset applies.
- The menu lists each label with its plugin name muted on the right.
- Choosing a preset replaces the current plot tab's settings and shows the toast "Applied <label>" with "Undo".
- Ctrl/⌘-click opens it in a new tab instead, as the gene shortcuts do.
- The button shows the preset's label while the settings still match it, and goes back to "Presets" after any edit.
- Presets are separate from saved Views: applying one saves nothing.
