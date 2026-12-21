# Make categorical: designer spec, 2026-12-21 (verbatim; waits on the sclab step)

- Action: a row icon button on numeric columns in the Columns panel, where categoricals show "Edit categories". Use a tag icon, tooltip "Make categorical". It's also in the row ⋯, if the panel has one.
- Disabled reasons (tooltips):
  - "Unavailable while a step runs"
  - "Not available in view only"
- More than 200 distinct values: confirm "cluster has 1,204 distinct values · make it categorical anyway?", Cancel / "Make categorical".
- Done:
  - Toast "cluster is now categorical · 12 categories". The category editor opens on that column.
  - History "Make categorical · cluster · 12 categories".
- The hint after Attach Metadata:
  - A muted info line under the step's done strip, one per qualifying column, up to 3: "cluster looks like categories · Make categorical", with the action as an inline link. More than 3: "+2 more", which expands.
  - Each line has a × that dismisses it for that column. The lines stay until dismissed, acted on, or the step runs again.
- In the Columns panel, too: qualifying numeric columns (whole numbers, 50 or fewer distinct values) get a small muted tag "looks like categories" beside their type. It's informational, with no dismiss. The row's icon is the action.
