# Keyboard shortcuts: final list (2026-12-20)

Order within each group is the display order. Mod = ⌘ on Mac, Ctrl elsewhere. Mac never uses Ctrl+click.

## General
| Action | Keys |
| --- | --- |
| Show keyboard shortcuts | ? |
| Open the step catalog | Mod+K |
| Search genes | / |
| Close a dialog, menu or panel | Esc |
| Move in menus and lists | ↑ ↓ (→ ← for submenus) |
| Choose | Enter |
| Switch tabs | ← → · Home · End |
| Save a rename / cancel it | Enter / Esc |
| Resize the inspector | ← → (on the divider) |

## Steps
| Action | Keys |
| --- | --- |
| Run or queue this step | Mod+Enter |
| Run or queue, then open the next step | Mod+Shift+Enter |
| Previous step / next step | [ / ] |
| Move a queued step | Space, then ↑ ↓, then Space |

Mod+Shift+Enter always runs (or queues) the step, also one already run with the same settings, so a second pass
through a workflow is the same key each time (user decision 2026-12-22). The "Next · PCA" button beside Run only
navigates; its tooltip says the key runs the step again first. While the step runs or waits in the queue, the key only
opens the next step.

## Plot
| Action | Keys |
| --- | --- |
| Choose the color column | C |
| Zoom | Wheel |
| Open in a new plot tab (gene shortcut, preset) | Mod+click |
| Open a gene shortcut's menu | ↓ (on the shortcut) |
| Move a gene shortcut | Space, then ← →, then Space |
| Close a plot tab | Middle-click |
| Finish a pseudotime path / discard it | Enter / Esc |
| 3D: rotate | Drag |
| 3D: pan | Shift+drag · right-drag |
| 3D: zoom | Wheel · middle-drag |
| 3D: reset the view | Double-click |

## Selection (on a plot; also for 1D ranges, group labels and legend items)
| Action | Keys |
| --- | --- |
| Select | Drag · click |
| Add to the selection | Shift+drag · Shift+click |
| Remove from the selection | Alt+drag · Alt+click |
| Keep only the overlap | Mod+drag · Mod+click |
| Invert selection | I |
| Discard the shape being drawn, or clear the selection | Esc |

Note: the modifier can change during a drag.

Axis ranges: a drag in the bottom or left margin of any 2D plot (embedding, obs columns, gene) selects a range on that axis, with the same modifiers.

## Tables
| Action | Keys |
| --- | --- |
| Open a gene or column in a new tab | Mod+click |
| Select a category's cells | Click (Shift adds · Alt removes · Mod keeps the overlap) |
| Use the highlighted row (table picker) | Enter · double-click |

## Sample editor (while editing a cell)
| Action | Keys |
| --- | --- |
| Move | Arrow keys · Tab · Shift+Tab |
| Extend the selection | Shift+arrow · Shift+click |
| Edit a cell | Enter · start typing |
| Save and move up | Shift+Enter |
| Cancel | Esc |
| Fill down | Mod+D |
| Paste rows from a spreadsheet | Mod+V |

## Dialogs
| Action | Keys |
| --- | --- |
| Confirm a single-field dialog | Enter |
| Adjust a slider | Arrow keys · Page Up/Down · Home · End |

## Workflows
| Action | Keys |
| --- | --- |
| Move a slot or step | Space, then ← →, then Space |

Left out of the list (standard behavior): typing to search in the catalog, wheel scrolling of the step row.

---

## Decisions (designer, 2026-12-20) and as built

The list above is the designer's, verbatim. `src/lib/util/shortcuts.ts` holds it as data (one source): the "?" dialog,
the Ctrl K catalog's "Keyboard shortcuts" (under "Help"), Settings › Keyboard, the rail footer's keyboard icon
("Keyboard shortcuts · ?") and the tooltip hints ("Run · ⌘↵", "Clear selection · Esc") all read it.

- **Display.** Mac: ⌘ ⌥ ⇧ ⌃ ↵, no "+" between keys, Apple's order (Mod+Shift+Enter → "⇧⌘↵"). Elsewhere:
  "Ctrl+Shift+Enter". A modifier with the mouse (or a spelled-out key): "Shift + drag", "⇧ + drag". Dialog: 680 px,
  "Filter shortcuts" (actions, group names and keys; "No shortcuts match"), groups in two columns, footer "Shortcuts
  don't work while typing in a field, except in the Sample editor". Esc closes; "?" opens it outside fields.
- **One Mod+click rule.** Mod = ⌘ on Mac, Ctrl elsewhere; a Mac never takes Ctrl+click. Where a click opens something
  (gene rows, column rows, gene shortcuts, presets, volcano and dot plot genes, dot plot group labels), Mod+click opens
  it in a new tab. Where a click selects cells (result category rows, 1D group labels, legend items), Mod+click keeps
  the overlap.
- **Legend** (with or without Split by): hover (or focus) highlights a category; a click selects its cells; Shift adds,
  Alt removes, Mod keeps the overlap, as a drag. The old "Mod+click adds / toggles" highlight and its tooltip are gone;
  the tooltip is "Select leiden = 3".
- **Legend NA row:** as a category row (cells without a value) · hover lights them in ink, others grey · tooltip
  "Select leiden is NA" · a category named "NA" is its own row, labelled "\"NA\"" where the column also has missing
  values · violins: hover changes nothing, tooltip "Missing values aren't drawn in violins".
- **NA as filters** (sclab 0.5.0.dev111), for Keep / Drop, Label, History, code, the Genes and Guided Pseudotime
  selections and view links:
  - NA only: `{"leiden": {"isna": true}}`, "leiden is NA" ("is" for missing only; a category is "leiden = 3");
  - categories and NA: `{"leiden": {"isin": ["1", "3"], "na": true}}`, "leiden in 1, 3 or NA";
  - a category named "NA": `{"leiden": {"isin": ["NA"]}}`, a value, "leiden = NA" (the selection chip quotes it,
    "leiden = \"NA\"", where the column also has missing values);
  - NA removed from a shape (or from a column not yet filtered): `{"leiden": {"notna": true}}`, "leiden is not NA";
  - categories and NA both removed ("not 3 and not NA"): no one filter says it, a mask ("missing values").
  Keep / Drop's slot panel writes "leiden is NA", "leiden is not NA" (nothing to edit) and "leiden is one of 1, 3 or
  NA" (an edit of the values sends `na` back, or sclab drops it). The Workflows editor has the tests "is NA" and
  "is not NA", and shows "or NA" after an In's values. History entries that stored a mask read "cell mask" as before.
- **3D zoom:** the wheel, middle-drag, a trackpad pinch (a wheel event with ctrlKey). No Mod+drag zoom.
- **Keyboard reorder** (gene shortcuts, queued steps, Workflows slots; Alt+←/→ and the handle's plain ↑↓ are gone):
  focus the item, Space picks it up, the arrows along the list move it (the list marks where it lands), Space or Enter
  drops it, Esc (or focus leaving) cancels. A polite live region says each step: "Picked up · UMAP, position 2 of 4",
  "UMAP, position 3 of 4", "Dropped · UMAP, position 3 of 4", "Move canceled · UMAP, position 2 of 4"; a refused queue
  drop says why ("UMAP needs Neighbors first"). ↓ on a gene shortcut opens its menu.
- **Selection mode menu** (plot toolbar, the Alt-free way): "Replace / Add / Remove / Overlap". It sets the op of the
  next drag, 1D range, group label or legend click, then goes back to Replace; modifier keys still override. While not
  Replace the toolbar button reads the mode ("Add"); tooltip "Mode: Add · next drag only".
- **Mod+Enter, Mod+K:** ⌘ on Mac, Ctrl elsewhere (Ctrl does nothing on a Mac).

Invented here (please review): the catalog group "Help"; the reorder messages above; the mode tooltip "… · next
selection only"; the mode menu's key hints (⇧ / ⌥ / ⌘ beside Add / Remove / Overlap); the Workflows strip hint "Drag or
Space, then ← → to reorder" (vertical lists: ↑ ↓, the queue); the combine icon on the mode button.

## Plot control keys (layouts/specs/control-shortcuts.md, 2026-12-30)

- **`C`: the Color column picker.** The plot bar's `Color` part is a button (tooltip `Color column · C`,
  `aria-keyshortcuts="C"`); it and `C` open a 280 px popover under it with the search focused: `None`, the columns in
  the Column select's order (heads `Columns` / `Gene sets` with Gene Set Scores columns), the current one checked.
  Typing filters (starts-with first, then contains); no column matching: `No columns match`, then
  `Search genes for '…'`, which hands the text to the gene search. Enter applies, Escape (and Tab, a press outside)
  closes with no change and never clears the selection. Live region: `Colored by leiden` / `Color removed`.
- **Plain-key guards** (`C` and `I`, util/keys.ts `isPlainKey`, `plotKeyBlocked`): no Ctrl, ⌘, Alt or Shift (Caps
  Lock is fine; Ctrl/⌘+C still copies) · not a repeat · not composing · not a key another handler took · not while
  focus is in an input, textarea, select or editable text · not with a menu, listbox or dialog open · not with the step
  catalog open · not while a lasso, box or range is dragged · not while a pseudotime path is drawn. Where `e.key` is not
  a Latin letter (other layouts), the physical key (`KeyC`, `KeyI`) counts. `C` also does nothing where there is no
  Color: 1D, Genes tabs, result figures and table tabs, the viewer tier before its first plot, the embed.
- **`/`** has the same guards (Shift allowed: some layouts type `/` with it), so it no longer moves focus to the gene
  search behind an open dialog or menu.
- **Settings › Keyboard: `Single-key shortcuts`** (on by default; WCAG 2.1.4), kept in browser storage
  (`sclab.singleKeys.off`). Off: `C`, `I` and the reserved letters below do nothing, and their tooltips drop the key
  (`Color column`, `Invert selection`; util/shortcuts.ts `keyHint`); `/`, `?` and `[ ]` stay, hints included.
- **Locked while drawing a path:** the Color part is faint, tooltip `Locked while drawing a path · finish drawing first`.
- **Reserved, not built** (util/shortcuts.ts `RESERVED_KEYS`): `E` embedding (Basis) · `D` Dimensions · `S` Size (2D,
  3D) or Split by (violins, Genes tabs) · `B` Box select · `L` Lasso select · `1`–`9` plot tabs (`1` the main plot).
  Rules: a plain key opens a plot control, its first letter where free; never Shift, Alt or Mod with a letter; digits
  are for plot tabs. Free after these: `A F H J M N O P Q R T U W X Y Z` (leave `K` free: it reads as Mod+K).
