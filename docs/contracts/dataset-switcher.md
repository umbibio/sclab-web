# Dataset switcher, Datasets page, Unload and Remove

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
