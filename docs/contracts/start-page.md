# Start page reaches stored data (designer spec, 2026-12-27)

Spec: Mockups `layouts/HANDOFF.md`, "Start page reaches stored data" (option C: the rail always on, a quick list on the
start page; spec only, no mock). Strings verbatim unless marked invented; `START_TEXT` in `src/lib/startPage.ts`.

Code: `src/lib/startPage.ts` (strings, the list's rule), `src/lib/ui/picker/StoredDatasets.svelte` (the section),
`src/lib/ui/picker/StartHeader.svelte` (the start page's header), `src/lib/ui/workspace/Workspace.svelte` (the frame,
start mode), `src/lib/ui/workspace/Rail.svelte`, `src/App.svelte`, `src/lib/state/datasets.svelte.ts` (`toStartPage`,
`rowLoad`, `rowError`, `switchTo`'s `row`), `src/lib/state/datasetsPage.svelte.ts` (`load`),
`src/lib/ui/datasets/DatasetsPage.svelte`. Tests: `npm run test:start-page-ui` (`scripts/test-start-page-ui.mjs`).

## 1. The rail on the start page

- Nothing open is the start page (`ui.screen` 'picker'), drawn in the workspace's frame: the start header (logo, the
  page's label, Back to <dataset>, Startup details, Third-party notices, Report a problem, Troubleshoot) in place of the
  top bar, then the same rail. Analyze is current and shows the start page (Open data: the Backend and Browser runtime
  cards, the sources, Selected data, Stored in this browser, Example datasets).
- Datasets, Files, Genomes, Workflows and Settings work as in the workspace. The header's label is the page's rail name
  there ("Open data" on Analyze).
- History & tables is disabled, tooltip "Open a dataset first" (in the workspace too, after Close). Workflows stays
  enabled: its page already works without a dataset (the spec leaves this to the dev, per page).
- Unload or Close of the last dataset, Remove of it, a kernel change that leaves none, or a load that failed with nothing
  to go back to: once no job, open or restore is running, the root (`datasets.toStartPage`, an effect in App) returns
  to the start page with the rail on, on the page in view (History & tables: Analyze).
- A dataset becoming current (a row's Load, a kernel's dataset adopted) enters the workspace.
- From the start page, Open… / Open data… (the Datasets page) and a Load that needs the size check go to Analyze, the
  start page itself, with the full-page size check over it: the loader over the Datasets page is the workspace's only.

## 2. Stored in this browser

- Above Example datasets, the same hairline rows. Only Stored entries (a browser copy, not loaded: the Datasets page's
  Stored section); Not stored records stay on the Datasets page. Not in the embedded loader.
- Line 1: the name, then muted "18,518 × 8,799 · 120 MB" (shape, browser copy size; `.sc-num`, not on the name).
- Right: the last opened day muted, "Dec 24" (month and day; the full time in its tooltip), then "Load". The whole row
  loads too (as Example datasets' rows open).
- Up to 5 rows, most recently opened first (the same day: by name).
- Footer link "All 12 datasets →" (12: the Stored entries) when more than 5, else "Datasets →"; it opens the Datasets
  page.
- None stored: no section, no hint line; Example datasets and Open… stay the way in.
- The list reads storage as the Datasets page does on open (`datasetsPage.refresh`: copies from before records listed,
  lost copies marked).

## 3. Load

- The same path as Datasets › Load (`datasetsPage.load` → `datasets.pick`): a browser copy loads at once; a source runs
  the size check first (warn or over: the size check over the start page).
- With nothing open (the start page, the Datasets page), the load shows on its row: "Loading · 40 of 120 MB" ("Loading ·
  120 MB" before the first progress; a copy's progress is its share of the read), no job card over the page, no dim. Then
  Analyze.
- Error: on the row, "Can't load <name> · <detail>" with Retry (the same Load again); no error toast. A browser copy
  found gone or a source file not found keep their toast with the way out (the row leaves Stored then).
- On the Datasets page: the progress in the row's Status cell, the error under its name and Retry as its action.

## 4. Without a dataset

- Files, Genomes and Make gene table work; Make gene table offers "Save table" only ("Save and attach" needs an open
  dataset).
- "Use in Attach Metadata" and "Use in Attach gene info" are disabled, tooltip "Open a dataset first".
- The Datasets page's Open section: "No datasets open" + "Open…" (the spec's text; was "No open datasets" with no
  button).

## Mock switches (screenshots)

- `?backend=mock&stored=7`: 7 browser copies in storage (synthetic names, opened on the days before today); `stored=3`
  for 3, none for the empty state.
- `&hang=1`: reading a copy takes 20 s (a row stays "Loading · …").
- `&loadfail=1`: reading a copy fails halfway ("Can't load <name> · browser copy unreadable", Retry fails again).
- The disabled rail item: hover History & tables on the start page.
