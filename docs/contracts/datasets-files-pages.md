# Datasets and Files pages (designer spec, 2026-12-19)

**SPEC (strings verbatim)**

0) Navigation
- Page nav order: Analyze · Datasets · Files · History & tables · Workflows · Settings. Page titles: "Datasets", "Files".
- ~~Each left panel section header gets a small expand icon button "Open Datasets page" / "Open Files page"; the Files section ends with "All files →"; the left panel stays the quick switcher.~~ Superseded, see the as-built note.
- **As built (order changed by the user 2026-12-20: analysis first; left panel removed):** the left rail is page buttons only, no expand button. Order: Analyze · History & tables · Workflows, a thin divider, Datasets · Files, then Settings and the version at the bottom. The collapsible left panel (its Datasets and Files sections, the expand icons, "All files →") is gone. What lived only there moved to the pages: the copy progress rows (Uploading … · x of y MB, ×, "Can't copy …" with Retry) sit under the Files toolbar; a server file's Folder select in the details moves it between server folders; "Show in Files" (file pickers) opens the Files page with that file selected and scrolled to; the Datasets page header has "Open…" and refreshes the open dataset's guessed genome. The Genomes dialog was already on the Files page (Set genome…, the details' Genomes…).
- **Start page (2026-12-27, docs/contracts/start-page.md):** the same rail on the start page with nothing open; History & tables is off there and after Close, tooltip "Open a dataset first" (was "History & tables · no dataset loaded").

1) Datasets page
- **As built (2026-12-30, open-folders spec):** a dataset opened from a folder added on the Open page's This computer tab shows that folder's path as its source and reads it again from there (Open source again, Start over, Resume); docs/contracts/datasets-page.md, docs/contracts/open-folders.md.
- Top line: the memory bar summary, "2.1 of 4.0 GB", with the link "Memory settings". Per-dataset memory shows in the table. Settings › Memory keeps the full breakdown. No duplicated actions except Close.
- Table, one row per dataset held. Columns:
  - Name, with an accent tag "Open" on the current one
  - Cells × genes
  - Memory
  - Genome (tags)
  - Steps (the History count)
  - Restore points
  - Saved: "2 h ago", or amber "Unsaved changes", or "Never"
  - Location (browser or server icon)
- Clicking a row selects it and shows a details panel on the right (320 px):
  - Source file name and "Fingerprint 3f2a…9c1d"
  - Opened time
  - Genome(s), editable like file tags
  - The last 3 History entries, with "Open History"
  - Actions: "Open" (switch), "Rename", "Save…", "Export…", "Duplicate", "Start over…", "Close"
- The same actions are in each row's ⋯ menu.
- Duplicate: makes "pbmc-12k copy" in memory, with History and restore points. If it would push memory over 80%, it confirms first: "Duplicate pbmc-12k? · uses about 1.4 GB · 3.5 of 4.0 GB after". Toast "Duplicated as pbmc-12k copy".
- Empty: "No datasets open", with an "Open…" button.

2) Files page
- Toolbar:
  - a filter field "Filter files" (matches name, notes, tags);
  - "Group by" select: What it's for (default), Kind, Genome, Organism, Step, Location, None;
  - filter chips with menus: "Genome", "Kind", "Location", "Used by". An active chip shows its value, e.g. "Genome: ME49 ×";
  - "Add files" (primary). With a server connected it's a menu: "To this browser" / "To server".
- Table, sticky header, sortable columns, virtualized rows so hundreds of files scroll smoothly. Group headers are collapsible section rows with counts.
  - Columns: checkbox, Name (kind icon, middle-truncated), Kind, Genome (tags), Size, Location (icons), Used by ("Attach Metadata +1"), Modified.
  - Column menu adds: Organism, Made from, License, Fingerprint, Notes.
  - Kind names: "Dataset (.h5ad)", "10x matrix", "Gene annotation (GFF/GTF)", "Table", "Gene table", "Gene set", "Markers", "Model", "Workflow", "Other".
- Bulk: with rows checked, the toolbar is replaced by "3 selected", then "Set genome…", "Copy to server", "Copy to this browser", "Download", "Delete", "Clear selection".
  - Copy, not move, as decided for drag. To move, the user copies, then deletes.
  - Delete, per location (Delete in the bulk bar and in the details panel):
    - Undo (no confirm): this browser's library, and a server's files (a kernel's) unless its store sets `canUndoDelete: false`. Toast "Deleted markers.csv" with Undo, "Deleted 3 files" for several, 8 s. The files leave every list at once (`filesPanel.hidden`); the delete itself is held back until the toast is gone, so Undo deletes nothing (nothing to restore).
    - The delete runs when the toast closes for any reason: time up (8 s), x, replaced by newer toasts, another delete (the one before runs first), leaving the Files page, `pagehide` (best effort: the requests are sent, but the page may be gone before they finish, and a kernel connection closes on `pagehide`, so a server delete then may not arrive; the file is back after a reload. A browser-library delete may also be cut off). If one fails: "Can't delete x · reason" and the file shows again.
    - Confirm, no Undo: a location that can't hold a delete back (a server store with `canUndoDelete: false`, e.g. a remote store with no way to take a delete back). "Delete 3 files? · they're removed from this browser and the server", naming only the locations involved; a list touching such a location confirms as a whole.
    - Today: browser library and kernel server files take Undo. The Files page has no other location (no S3 or remote store files), so no confirm shows with the current stores.
- Details panel (right, 320 px) when exactly one row is selected:
  - The name, editable in place.
  - Kind.
  - Genome tags (the chips editor). Organism is shown read-only, derived from the genome.
  - "Notes": a textarea, placeholder "What this file is for".
  - "Made from toxo.gff · Make gene table", with a link to the source file.
  - License and citation (resources).
  - Fingerprint.
  - Locations, each with its size.
  - "Used by": a list of History entries, each linking to History.
  - Actions by kind:
    - "Download".
    - "Make gene table…" for GFF/GTF.
    - "Use in Attach Metadata" (tables) / "Use in Attach gene info" (gene tables), which open the step with the file picked.
    - "Delete".
  - After a successful Attach Metadata run the form is ready for the next table: Table, Key column and Columns empty (dataset key, target and Overwrite stay; a failed, canceled or stopped run keeps all); the file stays in Files and History keeps the run's params (`steps.clearTable`, `test:attach-clear`).
- Several rows checked: the panel shows "3 files" with Genome editable for all, and the total size.
- Empty: "No files yet · drop them here or use Add files". Dropping files anywhere on the page adds them (to this browser, or asks which when a server is connected).
- No match: "No files match · Clear filters".
- The page's Group by and filters are remembered per browser (the old left panel's view settings are gone).

3) Glossary additions
- "restore point": "A saved copy of the data before a step · lets you go back to it".
- "fingerprint": "A short code computed from a file's contents · tells copies and changed files apart".

**Notes**
- Notes and renames persist wherever file metadata lives today; reuse it.
- Rename on server files goes through serverfiles.

**Selected-row token**
- `--sc-row-selected` (src/styles/tokens.css, per theme in src/lib/theme/themes.ts) is the background of a selected table row; default `var(--sc-accent-4)`. A theme whose accent 4 is under 1.15:1 against `--sc-surface` overrides it with accent 5 (none do today; `npm run test:row-selected` lists the ratios).
- Use --sc-row-selected for every selectable table (Datasets, Files, Info > Samples cells, Genomes tree), with a 2 px inset accent bar on the left (`box-shadow: inset 2px 0 0 var(--sc-accent)`). Row hover stays `--sc-surface-2`. The bulk bar keeps `--sc-accent-soft`.
