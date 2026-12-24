# Dataset switcher, Datasets page, Unload and Remove

> Superseded on the Datasets page (2026-12-24, docs/contracts/datasets-page.md): Unload keeps the last saved browser
> copy and the dataset becomes Stored; datasets stay in the list as records. The top-bar switcher below is unchanged.

Designer's spec (2026-12-20), saved verbatim. The update at the end replaces
the "it has no source file · it leaves the list" wording.

**Unload semantics (case b):**
- Unload drops the stored copy, so unsaved changes are lost, and the dataset reloads from its source.
- A merged dataset (no source) leaves the list on Unload. Use a confirm in Remove's style: "Unload <name>? · it has no source file · it leaves the list", with buttons Cancel / Save… / "Unload" (danger).

**SPEC (strings verbatim)**

1) Top-bar switcher
- Rows have two lines:
  - Line 1: the name. The current one gets a check and accent text.
  - Line 2, muted: "8,057 × 18,210 · Saved", or amber "Unsaved changes", or "Not loaded".
  - A small location icon on the right (browser or server).
- No ⋯ on rows. Click switches. ↑↓ and Enter work.
- Footer: "Open dataset…", "Merge datasets…", a divider, then "Manage datasets…", which opens the Datasets page.
- The loader returns to where it was opened: from the Datasets page (Open…, a Load that asks first) it shows over that page, and Back and a canceled or failed open stay there; from anywhere else (top bar, empty state, examples, ?open=) it replaces Analyze. A successful open goes to Analyze from both.

2) Datasets page
- Row ⋯, in order:
  - "Open" (or "Load and open" for Not loaded)
  - "Rename"
  - "Duplicate"
  - divider
  - "Save…"
  - "Export…"
  - divider
  - "Start over…"
  - divider
  - "Unload"
  - "Remove" (danger)
- Details panel:
  - Primary "Open" (hidden when current) or "Load".
  - Then the secondary buttons: Save…, Export…, Duplicate, Start over….
  - At the bottom, as quiet text buttons: Unload, then Remove (danger).
- Not loaded rows: Duplicate, Save, Export and Start over are disabled, tooltip "Load it first". Memory shows "—".
- Bulk: a checkbox column with a header checkbox. With rows checked, the toolbar is replaced by "2 selected" · "Merge datasets…" · "Unload" · "Remove" · "Clear selection".
  - Merge needs 2 or more (tooltip "Select 2 or more"). Not-loaded rows are loaded by the merge flow.
  - Merge opens the existing merge flow with those datasets preselected.

3) Unload (case b)
- Confirm "Unload pbmc-12k? · unsaved changes are lost", with buttons Cancel / Save… / "Unload" (danger). Saved datasets need no confirm.
- Toast "Unloaded pbmc-12k · 1.4 GB freed".
- Current dataset: switch to the next loaded one, and the toast adds " · switched to Bladder". With none left, show the empty state.
- Bulk: "Unloaded 3 datasets · 2.1 GB freed". Confirm "Unload 3 datasets? · 2 have unsaved changes · they're lost".
- Everywhere the app said "Close dataset", it now says "Unload" (Settings › Memory's Close too). The old discard-changes confirm becomes this one.

4) Remove (always confirm)
- "Remove pbmc-12k? · its History and restore points go too · the file itself isn't touched". Buttons Cancel / "Remove" (danger).
  - With unsaved changes, add " · unsaved changes are lost" and a "Save…" button.
- Bulk: "Remove 3 datasets? · their History and restore points go too · the files aren't touched".
- Toasts "Removed pbmc-12k" / "Removed 3 datasets". No Undo. (This replaces the earlier Close-with-Undo on non-current rows.)
- Removing the current dataset switches as in Unload.

5) Clicking a Not loaded dataset (switcher or page)
- Run the existing size check. If it passes, load directly: chip "Loading pbmc-12k", then switch.
- If it warns, show the size check dialog as on first open.
- Source gone: "Can't load pbmc-12k · the original file isn't available · Remove also drops its History", with "Cancel", "Remove" (no second confirm) and "Open…" (review 2026-12-20).
- Unload on a Not loaded row is disabled with the tooltip "Already unloaded" (review 2026-12-20).

6) Current-dataset actions keep their current places: Save in the top bar, Start over in the dataset area and History.

**Update (designer, 2026-12-20)**

- Not loaded rows never say "History kept"; it's just "Not loaded".
- Merged datasets, or any dataset without a source:
  - Confirm "Unload merged-1? · it has no source file, so it leaves the list · save it first to keep it". Buttons Cancel / Save… / "Unload" (danger).
  - Once saved, the saved file is its source. It then stays listed as Not loaded like any other, with no confirm when there are no unsaved changes. Check that Save sets the record's source.
  - Bulk: count these in the confirm. "Unload 3 datasets? · 1 has unsaved changes · 1 has no source file and leaves the list". Only include the clauses that apply.
  - Toast for a single one: "Unloaded merged-1 · removed from the list".

## Selected-state redesign (2026-12-20)

Supersedes the details panel layout above (the panel's buttons and quiet links). Duplicate, Start over…, Unload and Remove move from visible buttons and links into the panel's ⋯ menu, in the row menu's order. Designer's spec, verbatim:

### Datasets page, selected-state redesign (designer, 2026-12-20, verbatim)

Root causes found in DatasetsPage.svelte
- Undefined tokens:
  - --sc-accent-bg: the selected row falls back to surface-2, the same as the details panel, so the selection doesn't show.
  - --sc-hover.
  - --sc-warn-bg: the Duplicate ask bar.
  - Use tokens that exist: --sc-accent-soft and --sc-surface-2, and the warn soft token from tokens.css.
- Everything is 12 px (fs-sm), muted, at one weight. Labels, values and links look alike, so nothing has hierarchy.
- 5 small buttons wrap in 320 px. The destructive pair sits at the bottom as links, far from the other actions.

1) Selected row
- Background --sc-accent-soft, plus a 2 px accent bar on the left edge (inset box-shadow). Hover on other rows: --sc-surface-2.
- "Open" tag: 12 px, accent-soft fill with --sc-accent-ink text, radius 3. Not the solid accent with white 11 px text.

2) Table
- Body text at fs-md (14 px, or 13 px compact). Headers at fs-sm in --sc-ink-2, not muted. Rows 36 px.
- Tags at 12 px with a --sc-line border and --sc-ink-2 text. Nothing on this page goes below 12 px.

3) Details panel (360 px, background --sc-surface, left border --sc-line-soft, padding 16, sections separated by hairlines with 12 px above and below)
- Header block:
  - The name, fs-lg semibold, with a pencil icon button beside it (tooltip "Rename") for inline rename. Then the "Open" tag if current.
  - Status line, fs-sm, muted: "8,057 × 18,210 · 1.4 GB · Saved 2 h ago". "Unsaved changes" is amber. Not loaded reads "Not loaded".
- Action bar, right under the header, md buttons (32 px), one row:
  - Other datasets: "Open" (primary), "Save…", "Export…", then a ⋯ button.
  - The current dataset: "Save…" (primary while there are unsaved changes, else secondary), "Export…", ⋯.
  - Not loaded: "Load" (primary), ⋯.
  - Hide actions that don't apply instead of showing them disabled.
  - The ⋯ menu: "Duplicate", "Start over…", divider, "Unload", "Remove" (danger).
  - This departs from the switcher spec: Duplicate, Start over, Unload and Remove move from visible buttons and links into the panel's ⋯. The order is unchanged, so it matches the row menu.
- Sections. Each has a header row with the label on the left (fs-sm, semibold, --sc-ink-2) and its action on the right as a link:
  - "Dataset info" · "Edit…". Content: the title at fs-md in ink, or muted "No title". Then the Ready to publish chip.
  - "Genome" · "Edit". Content: the tags.
  - "Source". Content: the file name in monospace, 13 px, ink. Then "Fingerprint 3f2a…9c1d" in monospace, 12 px, muted. Then muted "Opened 10:42".
  - "Recent steps" · "Open History". Content: the last 3 steps at fs-md, each with its time muted on the right. Empty: muted "No steps yet".
- Panel text sizes: content fs-md, meta fs-sm, labels fs-sm semibold.

4) Row ⋯ menu
- At least 200 px wide, 32 px items at fs-md, ink text.
- Disabled items in muted text, with the reason as tooltip.
- Remove last, after a divider, in --sc-danger-ink.

5) Bulk mode
- The page header turns into a bar: --sc-accent-soft background, 44 px.
- Content: "2 selected" (semibold, ink), then sm secondary buttons (not ghost): "Merge datasets…", "Unload", "Remove" (secondary with danger ink). On the right, "Clear selection" as a link.
- The details panel shows a summary: "2 datasets · 2.1 GB", plus their names. No per-dataset sections.

6) Duplicate ask bar: use the warn soft token, not the missing one, and keep it inside the header area.

7) Dark mode: the same tokens, no hard-coded colors.

Strings
- New: "Rename" (pencil tooltip), "No title", "No steps yet", "Recent steps", "Source", "2 datasets · 2.1 GB".
- Everything else stays.

### Review additions (browser check and designer, 2026-12-20)

- Root cause of the bordered boxes: base.css's global `.field` (input style) leaked into the panel's `.field` sections. The panel's sections are `.ds-sec`: no borders, hairline separators only (no fieldset, no legends). No page class may reuse a base.css class (`.field`, `.card`, `.cap`, `.mono`, `.btn`, `.icon-btn`) for another purpose.
- Hit areas: every text link and icon button at least 24 px tall (links inline-flex, min-height 24 px); checkboxes 16 px inside a 24 px label.
- The header bar is 44 px in both modes (the table doesn't shift when bulk mode starts); the Duplicate ask sits under the bar, inside the header. Bulk buttons are sm secondary, never ghost.
- The panel's action bar is one row that never wraps (360 px holds primary, two secondary buttons and the ⋯).
- Row ⋯: a quiet icon button, no border, 28 px hit area. Shown on row hover, on keyboard focus within the row (:focus-within), on the selected row and while its menu is open; always shown under `@media (hover: none)`.
- Themes: tokens only, so every Settings › Appearance theme (there is no dark one) gets the page right.
- Test: scripts/test-css-vars.mjs fails when a var(--x) used in src/lib/ui is defined nowhere (tokens.css, base.css, or its INLINE allowlist).
