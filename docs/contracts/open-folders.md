# Open page: This computer (designer spec, 2026-12-30)

Mockups spec `layouts/specs/open-folders.md`, strings verbatim (docs/contracts/wording.md "Open page: This
computer"). Code: `src/lib/storage/localFolders.ts`, `src/lib/state/localFolders.svelte.ts`,
`src/lib/ui/picker/FoldersSource.svelte`, `Picker.svelte` (tabs), `SelectedData.svelte` (Open), `state/picker.svelte.ts`
(the tab, the selection), `storage/records.ts` (`restageLocal`), `state/datasets.svelte.ts` (`sourceBack`),
`state/datasetsPage.svelte.ts` (`reopenLocal`, `probeLocal`), `state/sessions.svelte.ts` (Resume). Storage:
docs/contracts/browser-storage.md "Folders added on the Open page". Tests: `npm run test:open-folders` (a fake File
System Access API, `src/lib/dev/fakeFolders.ts`), `npm run test:kernel` (scripts/test-kernel-load.mjs §8: an upload
from an added folder).

## Tabs

- Browser: `This computer` · `Single dataset` · `URL` · `S3`. Kernel: `Server files` · `This computer` · `Single
  dataset` · `URL` · `S3`. `Single dataset` is the old `Local file` (browser) and the old kernel `This computer`, its
  panel unchanged.
- The tab in view is the last one used on that backend (localStorage `sclab-picker-tab`). A first visit with a folder
  picker (Chrome, Edge on a computer) opens on `This computer` (its empty state); without one on `Single dataset`. A
  kernel connecting moves `This computer` / `Single dataset` to `Server files`.
- No folder picker (Firefox, Safari, phones): `This computer` stays, off (`aria-disabled`, tooltip `Browsing folders
  needs Chrome or Edge on a computer`); it never becomes the tab in view (a click keeps the selection and Selected
  data; a first visit opens on `Single dataset`). No panel for it (Mockups 2026-12-30).

## The list

- `Folders` · `Add folder…` (the browser's folder picker, read only); a row: the folder's name (`data (2)` for a second
  of that name), its state, last used, ×. × removes it at once (no confirm): `Removed <folder> from the list` + `Undo`
  (8 s; the folder comes back with its id, in its place, in view again, its row focused). A folder already in the
  list: `<folder> is already in the list`, opened. On load the folder last in view is shown at its path; none kept:
  the first in the list (listed, or its Not connected / denied / not found panel, nothing asked).
- After a browser restart: the row's tag `Not connected`; the panel (lock icon) `<folder> needs your permission again` +
  `Allow access`, the only one (asked only in that click, or a click on the row); declined:
  `Access to <folder> was denied`. Moved or deleted: `Folder not found` · `Choose folder…` (keeps the row's id) ·
  `Remove`. Unreadable: `Can't read <folder>` + `Retry`.
- The storage folder (Settings › Storage) is refused: `<folder> is the storage folder · its datasets are on the Datasets
  page`. Inside an added folder its row is off, tagged `Storage folder` (tooltip `Stored datasets are on the Datasets
  page`).

## Browsing

As Server files: breadcrumb (the folder, then the path), `Files on this computer`, the filter, `Datasets only`
(folders and the rows that open), a table of Name · Format · Size · Modified (sort headers; Size and Modified read
every size first, `Reading sizes · …` after 1 s), folders first, natural name order. Everything is listed; rows that
can't open are greyed (other files; a set's features and barcodes; `.h5ad.gz` with `Gzip files not supported`). A
virtual list, one tab stop (↑ ↓ Home End Page Up Page Down, Enter, Backspace up, → ← to Open and Browse), at most
50,000 items (`First 50,000 items shown · this folder holds more`). A remembered path that is gone: its nearest parent
with `<path> isn't found · showing <parent>`. Listed again when the window gets focus.

Row kinds: `.h5ad`, `10x h5`, a plugin's type (open); a Zarr store (`.zarr` or a marker file; `Zarr · view only`,
Open and Browse); a folder holding one 10x mtx set (`10x mtx` or `Maybe 10x mtx`, Open and Browse); a folder of
several prefixed sets (`10x mtx · 3 sets`, entered; Browse too); inside it one row per matrix file, named by its prefix.

## Open

- A row click selects it into Selected data (Source `<folder>/<path>/`; the size check's Source line too, also after
  Open source again). A row's `Open` opens at once: the size
  check, then the load (a Zarr store opens view only). A 10x mtx set that needs its roles goes to Selected data. The
  same `Open` at once on Server files and S3. One load at a time: `Open` is off with `Loading <name>` meanwhile.
- The file is read again on Open (`Can't open · <name> isn't found · moved or deleted` if gone); a Zarr store is read
  through its folder (`Reading folder · N files` after 1 s).
- Kernel: a file uploads on Open (Single dataset's upload path); Zarr and 10x mtx rows are listed, off (tooltip
  `Folders from this computer don't open on a kernel · use Server files`).

## The local reference

A dataset opened here keeps `{folder, path, roles?}` on its entry (`source.local`) and in its sessions' `local.sources`;
never exported, never synced. With it, `Open source again` (Datasets), Start over (after loading the stored copy) and
Resume (a view-only Zarr) read the source again from its folder without a dialog, asking for access in that click when
needed. Failures: `Can't load <name> · <folder> isn't allowed` + `Allow access`; `Can't load <name> · <folder> isn't
found · moved or deleted` + `Locate file…` / `Open…`; the file not at its path: `Source file not found`. A folder removed
from the list: as a picked file. On a kernel only a file reference reads again (uploaded).

## Dev stub

`?backend=mock&folders=demo` (dev server only, `src/lib/dev/demoFolders.ts`): a synthetic in-memory folder `lab-data`
(and `run-2`) behind the folder picker and the folder store; `lab-data/sclab/` is the storage folder. Other modes:
`empty`, `prompt`, `denied`, `gone`, `big` (12,000 files). Never in a production build.
