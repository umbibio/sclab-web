# Inspector › Plot tab and category labels

Designer spec, 2026-12-18. Strings verbatim.

## 3) Inspector › Plot tab

- Sections in order: Axes, Color, then "More options" (collapsed). When anything inside differs from the default, its header reads "More options · 2 set".
- The 1D Group by / Split by / Color by controls stay in their own section, as now.
- Axes: segmented "Embedding | Metadata".
  - Embedding: Basis select, then Dimensions (1D | 2D | 3D), then X and Y dimension selects (and Z for 3D). No scale
    controls.
  - Metadata: X column and Y column, each with its Linear/Log scale beside it.
- Color: segmented "Metadata | Gene".
  - Metadata: Column select (with "None"). For categories: Palette and the "Labels on plot" switch. For numbers: Color scale and Colormap.
  - Gene: the gene search field, Layer, Color scale, Colormap, and "Draw high values on top".
- Each side remembers its last values, so switching back restores them.
- Dimensions (user and designer decision, 2026-12-29):
  - 3D is an option only for a basis with 3 or more components; otherwise it is hidden, with no reason line. 1D and 2D
    then keep the width they have beside 3D (a third each), left-aligned, and the control's outline ends after 2D (two
    thirds of the width); its height is unchanged.
  - A basis with 3 or more components opens in 3D, PCA included.
  - 2D or 3D picked by the user is kept per basis: a basis switched to 2D opens in 2D the next time.
  - In 1D, switching basis keeps 1D. In 3D, switching to a basis with 2 components shows 2D; a basis with 3 or more
    opens as above.
  - Dimensions a view link or a saved view names win.
- More options: Size (point size, emphasis) and Appearance (opacity, outline, background).

## 4) Category labels on the plot

- A switch "Labels on plot" in Color › Metadata, for categorical columns only. Saved with the view and in view links.
- Look:
  - The category name at the median position of its cells.
  - 12 px semibold in ink, with a 3 px halo in the plot's background color. No box.
- Collisions: nudge up to one label height. If labels still overlap, hide the label of the smaller category; the legend and hover still name it.
- Selection: labels of categories with no selected cells dim like the points.
- Over 40 categories: the switch is disabled, with tooltip "40 categories at most".
- Labels are included in PNG/SVG exports.
- 3D: labels float at the median position, with no collision handling.

Keep the existing controls' behaviour; this is a reorganisation plus labels. Keep old saved views and view links loading: map old fields to the new structure, and add the label flag with default off.

## As built (2026-12-18)

- Saved views: `web.labels` and `web.high_on_top` in the view spec (older views: labels off, high values on top).
  View links: `labels_on_plot` and `high_on_top` in the plot controls (missing: the same defaults; link version 1).
- "More options" counts marker size, emphasize (not in 1D), opacity, equal aspect and hover info against a fresh
  plot's; its header uses the Preprocess panel's words ("More options · 2 set").
- Remembered sides are per cell plot (the main plot or a colored tab) for the session, not saved with views.
- The 2D or 3D picks by basis are remembered the same way (`SideMemory.dims`, plotTab.ts). Only the Dimensions switch
  records one: a 2D the app sets (Guided Pseudotime's drawing, order preview and fitted curve, which draw in 2D only)
  is not kept.
- A basis opens (`onBasis`, plots.svelte.ts) when the Basis select picks it, when the main plot follows the data to it
  and when a step, workflow, preset or `?open` link shows it. A run's or preset's own axes or dimensions win. A view
  link without `n_dimensions` is 2D (the format's default).
- Without WebGL2 nothing opens in 3D by itself.
- The viewer (the tier too) is the same Plot tab, with the same rules.
- The Gene side with no gene yet keeps the plot on its column; Layer, Color scale, Colormap and "Draw high values on
  top" wait (disabled) until a gene is picked. A column picked elsewhere (a table click) returns to Metadata.
- "Draw high values on top" applies to gene colors; off draws them in the fixed shuffled order (NA first).
- Labels dim (the "not selected" grey at 70%) only in 2D, where the points dim; the Views tab's PNG of a pinned view
  carries them too.
- Invented: "No embedding yet" (the Embedding side's tooltip without an embedding).
- Not built: Palette, outline and background (no such controls existed; the reorganisation keeps the existing ones:
  marker size, emphasize, opacity, equal aspect, hover info).
