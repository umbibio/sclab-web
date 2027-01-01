# Published dataset viewer

The same app in a viewer mode: a deploy with a `viewer.json` at its root shows the datasets it lists, read only, in
the browser. The designer's spec is `url-args-viewer-ui.md` §3 (viewer) and §4 (embed). Code: `src/lib/viewer/`
(configuration, mode, frame guard, markdown, pins, state), `src/lib/ui/viewer/` (layout), `src/main.ts` (the switch).

## viewer.json

Read at startup, before the app's modules load (`src/main.ts`, `loadViewerConfig`). Its presence switches the app
into viewer mode:

- not found, an error status, or not JSON (a host that answers every path with the app's page): the full app;
- JSON that isn't a valid configuration: a page "Can't read viewer.json · <what>", never the full app.

| Key | Type | Content |
| --- | --- | --- |
| `datasets` | list, at least one (may be empty with `by_address`) | the datasets, the first shown by default |
| `datasets[].id` | string, `[A-Za-z0-9._-]`, unique | `?dataset=<id>`; the key of this browser's pinned views |
| `datasets[].title` | string | the top bar, the left column, the Boot screen |
| `datasets[].description_md` | string | the short description: markdown, rendered safely (below) |
| `datasets[].cells`, `.genes` | whole numbers | "cells × genes" in the left column |
| `datasets[].file` + `.sha256` | plain `.h5ad`/`.h5` name, 64 hex | a data file of the deploy, next to viewer.json |
| `datasets[].url` | https address | or: where the browser downloads it (the server must allow CORS) |
| `datasets[].citation` | `{short, full, doi}` | `short`: the top bar's link ("Smith et al. 2027 · Cell"); `full`: the reference; `doi` optional, without the resolver |
| `datasets[].data_links` | list of `{label, url}`, optional | "Data": download and repository links (http/https) |
| `datasets[].figures` | list of `{label, view}`, optional | "Figures": curated views; `view` is a view link's fragment (`v=1&view=…`, see view-links.md) or a whole copied link |
| `datasets[].code_url` | https address, optional | the data download address the Code's script reads; default: the address the viewer loads |
| `by_address` | boolean, optional | the viewer tier (a by_address deployment): also any public dataset by its address, `#src=<address>` (below) |
| `blocked_hosts` | list of host names, optional | hosts refused for `#src` besides the reader's own list (exact, or a parent domain) |
| `embed_allow` | list of site origins, optional | sites that may embed the viewer (`https://host[:port]`, no path) |
| `sclab_site_url` | http(s) address, optional | where "Made with sclab · v<version>" links to (left out: plain text) |

`file` or `url`, exactly one. A figure's `view` is made in the viewer itself: set the plot up, Copy link, paste.

Placeholder example:

```json
{
  "datasets": [
    {
      "id": "atlas",
      "title": "Example atlas",
      "description_md": "Cells of an example tissue · see [the lab](https://lab.example.org)",
      "cells": 12000,
      "genes": 20000,
      "file": "atlas.h5ad",
      "sha256": "<64 hex digits: sha256sum atlas.h5ad>",
      "citation": {
        "short": "Smith et al. 2027 · Journal",
        "full": "Smith J, Doe A. An example atlas. Journal 1, 1 (2027).",
        "doi": "10.1234/example.5678"
      },
      "data_links": [
        { "label": "Download .h5ad", "url": "https://data.example.org/atlas.h5ad" },
        { "label": "Repository", "url": "https://repo.example.org/record/1" }
      ],
      "figures": [{ "label": "Figure 2A · UMAP by cell type", "view": "v=1&view=<payload>" }],
      "code_url": "https://data.example.org/atlas.h5ad"
    },
    {
      "id": "subset",
      "title": "Example subset",
      "description_md": "",
      "cells": 3000,
      "genes": 20000,
      "url": "https://data.example.org/subset.h5ad",
      "citation": { "short": "Smith et al. 2027 · Journal", "full": "Smith J, Doe A. An example atlas. Journal 1, 1 (2027)." }
    }
  ],
  "embed_allow": ["https://journal.example.com"],
  "sclab_site_url": "https://sclab.example.org"
}
```

## The address

- `?dataset=<id>`: the dataset shown; kept in the address (Copy link carries it). Unknown: the first, toast "No dataset
  named <id>". None: the dataset a view link in the fragment names (its file name), else the first.
- `?embed=1`: the compact layout (§4).
- `#v=1&view=…`: a view link, applied once the dataset is open (view-links.md). A link naming another file applies to
  the dataset shown (the viewer opens nothing else).
- `?open`, `?server`, `?demo` are ignored: only the full app's root reads them.

The switcher (several datasets) loads the other dataset's page (`?dataset=<id>`): a page holds one dataset.

## What the viewer does

The dataset is read in the browser (Pyodide), staged from its address, without the size check, view only throughout.
Kept: plots and Genes, selection and its modifiers, Copy link and view links, Pin to Views, figure export (PNG/SVG),
Code, Results (read only) when the data has them. The inspector shows Plot, Select and Views (Results when present);
Select is selection only.

A `.zarr` opens with `dataset.view` (read in place, view only), in the viewer and in the full app. A gene's values
come from the store without loading when `dataset.inspect` says `gene_columns`: sclab's `write_web_zarr` stores
(`X/csc`, the gene-major copy of X) and its previews (sclab 0.5.0.dev101, root attribute
`"sclab": {"preview": true, "x": "csc" | "none"}`; no layers, varm, obsp, varp or raw, and no History or layer roles:
`uns["sclab"]` keeps only `dataset_info` and `lineage`):

- `x="csc"`: X itself is the gene-major matrix (no CSR, no `X/csc`): `gene_columns` true, gene colour, Genes and a gene
  on an axis read it (sclab's `gene_values`); Load (and a whole `dataset.open`) gives a CSR X with int32 indices, as
  every other store (sclab 0.5.0.dev102; the conversion holds X twice for a moment), later gene reads from that X;
- `x="none"`: no X. Opens view only with obs, obsm and var (the shape from obs and var: sclab's `peek_sclab` on the
  group `dataset.inspect` opened); `gene_columns` false; Layer roles pending ("Set layer roles first"), with nothing to
  choose; a gene's values (gene colour, Genes, a gene on an axis, dot plots), Load and a whole `dataset.open` are
  refused with sclab's reason, unchanged (`peek_sclab`'s `x["reason"]`, sclab 0.5.0.dev102): "No expression matrix ·
  preview written without one (write_web_zarr x='none')". A file or store with no X and no layers that is not a
  preview gets sclab's other reason, "No expression matrix · the file has no X and no layers".

`gene_columns` is sclab's `x["gene_major"]` test (X is a csc_matrix, or has `X/csc`), made on X's metadata alone.

Removed features are refused at the source, not only left out of the layout (`src/lib/viewer/mode.ts`):

- the backend: only the read-only calls of `VIEWER_CALLS` reach Python (reading the dataset, plots, genes, columns,
  results, `session.code`, `citations.list`, and the tier's `viewer.layers`, `viewer.load_method` and temporary
  analyses); any other call rejects with `NotInViewer`. Steps, History writes (steps,
  Keep/Drop, labels, the column editor), pinned views in the file, browser-storage copies, exports and saves, S3, Files,
  packages, notebooks: all outside the list. `dataset.stage` takes only the configuration's own addresses;
- no Jupyter kernel: `createFor` refuses one, the page's own kernel profile is ignored;
- the routes: no section but Analyze (Settings, History & tables, Log, Workflows refused in `ui`), no loader
  (`datasets.add`), view only can't be turned off, `?demo` not read.

Pin to Views keeps the views in this browser only: localStorage `sclab.viewer.views.<id>` (sclab's view specs), never
in the data. A dataset by address (`#src=`) uses `sclab.viewer.views.src.<hash>`, a hash of the address without its
query; the shared `sclab.viewer.views.src` of earlier versions moves to the first address opened. The Code is the generated script (Copy, Download .py), reading the data from `code_url` (else the address
loaded): `dataset.open` gets it as its `origin`.

Markdown (`description_md`): every character escaped first, so raw HTML shows as text; then paragraphs, `- ` lists,
`**bold**`, `*italic*`, `` `code` `` and `[text](address)` links (http, https, mailto only), opening in a new tab with
`rel="noopener noreferrer"`.

## Deploying a viewer

Put viewer.json and its local data files in a directory, then:

```
node scripts/deploy-pages.mjs --viewer <dir> --branch <viewer branch> [--dry-run | --push] [--host <pages host>]
```

The same build as the app; then viewer.json (checked as the app reads it) and each dataset's `file` are copied into
`dist/` after the research-data guard: only files viewer.json lists, each with the sha256 it lists (a mismatch is
refused; other files of the directory stay behind). A viewer deploys to a branch of its own (`--branch`, not `pages`),
with no examples and no version tag.

## Frame guards

| Guard | Where | Covers |
| --- | --- | --- |
| `_headers` (every deploy) | hosts that read it (Netlify, Cloudflare Pages style) | CSP `frame-ancestors`: the full app `'none'` (plus `X-Frame-Options: DENY`), a viewer `'self'` and `embed_allow`. The browser refuses the frame itself, every ancestor checked, before any script runs. Hosts that ignore the file (the git server's pages proxy) get nothing from it |
| JS guard (`src/main.ts`, `viewer/frameGuard.ts`) | every host | before anything renders or Python starts. The full app: inside any frame (same origin included), only "Can't run inside another page" and "Open in its own tab" (a link to this address in a new tab). The viewer: framed only by its own origin or a site of `embed_allow`, else "Can't be embedded on this site" with the same link. The parent's origin from `location.ancestorOrigins` (Chromium, Safari: every ancestor, not forgeable), else `document.referrer` (Firefox: the direct parent only; a parent that sends no referrer is refused) |

What the JS guard can't do: stop a page from framing the address (the frame shows the notice, which is harmless), or,
in Firefox, see a listed site that is itself framed by an unlisted one. `frame-ancestors` covers both where the host
sends it.

COOP/COEP don't prevent framing: COOP applies to top-level windows only, and the app's COEP `require-corp` limits what
the app loads, not who embeds it (only a parent that is itself cross-origin isolated would need the app to opt in). A
framed full app would run without cross-origin isolation, so the guard is needed.

## The viewer tier (`by_address`)

sclab-web-mockups/embed-viewer/SPEC.md §3.1, §3.3, §3.4, §3.10. Same build as the viewer; `viewer.json` with
`"by_address": true` turns it on (the viewer host ships `{"datasets": [], "by_address": true, "sclab_site_url": …}`).

- `#src=<address>` (the query as a fallback, bounded as the embed reads it): checked before any request with the
  app's `?open` rules (https only) and the embed's address guard (public hosts, the blocked lists). No `src`: the
  listed datasets as above. The view link rides beside it: `#src=<address>&name=<dataset name>&v=1&view=…`
  (`name`: for people, never read; `view-links.md`); `?dataset` is dropped. Once a view link is read, the address bar
  keeps `src=` (and `title=`, `roles=`), so a reload opens the same dataset.
- `title=<name>` beside `src` (`#src=<address>&title=PBMC%203k`; the embed's `title` too): the dataset's displayed
  name in place of the file name (top bar, About, the Boot screen, `Open this dataset?` with `<file name> · <host>` under it, `url-args.md`).
  Plain text as `?open`'s (`url-args.md`): trimmed, white space collapsed, control characters out, at most 120
  characters with "…"; never markup. A title the data records in its dataset info wins (read by Python once it is
  ready; the embed doesn't read it), as does `viewer.json`'s `title` for a listed dataset asked for by its `url`. The
  name only: the dataset's id, the record's name (what a view link's payload matches), the fingerprint and the pinned
  views' storage key don't change. Copy link, the address bar and the full-view and Explore links carry `title=` when
  the name differs from the address's file name (`.zarr` / `.h5ad` aside), in the order `src`, `title`, `roles`, `name`,
  `v`, `view`.
- `roles=` beside `src` (or beside `?dataset=<id>`): `?open`'s grammar ([url-args.md](url-args.md)), see Layers.
- A Zarr store opens at once in JavaScript (the embed's reader, `packages/anndata-zarr`, its limits and validation):
  no Boot screen; the layout is the final one from the first paint (top bar with `Data from <host>`, About with the
  name and address, plot tabs, the inspector with Plot, Select, Views, Results, Analyze); the plot area shows
  `Loading · <host>` until the first plot draws. The reader answers the summary, plots and colors (obs columns, genes
  under the gene cap from X or a gene-major layer), columns, categories, value counts, the Genes tab (all cells, no
  strips sample, LOESS or none), the gene table's names and symbols and the gene labels until Python is ready
  (`src/lib/viewer/jsReader.ts`). What it can't answer (another layer, a gene over the cap, a limit, a selection's
  Genes tab, a spline) goes to Python, which starts for it.
- Python (the app's Pyodide worker) is created only when it starts (`src/lib/viewer/lazyBackend.ts`,
  `python.svelte.ts`): in the background once the first plot has drawn (after the paint, in idle time;
  `START_AFTER_FIRST_PLOT`, the default), or earlier on a need (Run, a call the reader passes) or a hint (Analyze or
  the + menu opened, cells selected, the pointer resting 300 ms on or the focus reaching a control that needs Python).
  It opens the same store as the app opens a Zarr (`dataset.stage` with `format: "zarr"`, `dataset.inspect`,
  `dataset.view`). Its summary is merged in (History, layers, var columns, labels) keeping the reader's columns and
  embeddings and the same data id: nothing drawn is read again, nothing moves. Calls only Python answers (results,
  Code, citations, dataset info) wait for it without starting it.
- Status in the top bar: `Starting Python · 40%` with a ring while it starts; `Python didn't start` and `Retry` (the
  error's first line as the tooltip) when it failed. Until ready: About, Code and Results show `Waiting for Python`;
  after a failure `Python didn't start`. Run is then off (`Needs Python · it didn't start`) and the estimate drops
  `· Python starts first`.
- Analyze (`src/lib/viewer/analyze.svelte.ts`, `AnalyzePanel.svelte`): DE (selection vs rest, or a group or all
  groups vs rest or a group; wilcoxon, t-test, or pseudobulk, below) and Gene list score. Both read the Layers
  picks; the form has no layer of its own. Python's `viewer.temp_de`,
  `viewer.temp_score`, `viewer.temp_discard` (`src/py/sclab_web/viewer_temp.py`) compute on a light copy and keep
  the result in memory only; a lazily opened store is loaded first. A DE is listed first by `results.list`
  (`temporary: true`); a score's values come back to the page and color plots as a temporary column. Run before
  Python is ready queues (`Starting Python…`); a second click cancels; Python failing drops it (`Needs Python · it
  didn't start`, Retry).
- One analysis at a time. While it runs: its strip in Analyze (`Running · 1:23`, `Close`) and the job chip in the top
  bar. `Close` asks `Close this analysis?` (focus moves into it and back to the button that opened it); `Close and restart` discards Python and starts it again (the store reopens
  in the background, the plots stay), toast `Stopped · <name>`. Finished DE tables are held by Python, so a restart
  loses them (the dialog's muted line says so).
- A store over the reader's cell cap opens in Python first, staged as what it is: `format: "zarr"` and its `.zarr`
  name, read in place (never downloaded, whatever its address ends in), then `dataset.view`.
- An `.h5ad` by address: its size from one HEAD request (no cookies, no referrer); over 1 GB `Too large for the viewer
  · <size> · limit 1 GB`; else `Open this dataset?` (`<name> · <host>`, size, `From <host>`), then today's flow (Boot screen,
  Python reads it). The cap holds on the bytes the download receives, whatever the HEAD said or if it said nothing:
  past 1 GB the worker stops it (`Too large for the viewer · over 1 GB · limit 1 GB`).
- Refusals and failures by address (blocked, unsupported, not AnnData, can't reach, `Not opened`) show on a plain
  page: what happened, then muted why, and `Retry` when it can help. No Boot screen (Python's own failure to start
  keeps it). If the first plot's read fails, the loading line gives way to the plot's error.
- The fetch guard (`src/lib/viewer/fetchGuard.ts`, under the worker's fetch, installed before Pyodide loads), keyed
  on the dataset's host, not its path: every request to that host (sclab's FetchStore through pyfetch, the `.h5ad`
  download) follows a redirect only from a listed host, its final address checked against the address rules and
  `blocked_hosts` (`url-args.md`, Redirects; from any other host none: a redirect to a private host would get past the
  address check), sends no cookies
  and no referrer, and is capped per response: 256 MB for a Zarr (the reader's 64 MB per request × 4: Python reads
  whole chunks), 1 GB for the `.h5ad`. Only the dataset's own requests go out: a Zarr's keys under its address (no
  query of their own, no encoded dot segment or backslash, and its parsed path still under the address) and an
  `.h5ad`'s one address; anything else on that host is refused before it is asked (a
  bucket listing, `?list-type=2`, which FetchStore makes for a store without consolidated metadata; another path).
  The worker's own hosts (the page's, Pyodide's: the dev server's fixtures) are guarded on the address's path only,
  and no listing there. A Zarr's metadata is the reader's: the root document the JavaScript reader fetched and
  validated (`zarr.json`, or `.zmetadata` for v2, consolidated; kept as the reader reads it, `captureMeta`) is sent
  with the stage, and Python's metadata requests (the root document, an array's `zarr.json`, `.zarray`, `.zattrs`,
  `.zgroup`) are answered from it (a key it doesn't list: 404), never from the host again. A store without it is
  refused at the stage (`No consolidated metadata · the viewer reads consolidated stores only`), as is one with an
  array whose decoded chunk (a shard's inner chunk; shape × item size: variable-length strings 8 bytes an element,
  fixed-width unicode 4 per character, a v3 type's `length_bytes`, a v2 structured dtype its fields' sum; a data type
  it doesn't size is refused too) is over the reader's 64 MB (`Can't read in the browser · X: chunks of 400 MB decoded ·
  limit 64 MB`). Registered by `dataset.stage` for a source sent with `viewer`; other hosts pass as they are. What
  remains: the reader refuses one array and keeps the rest, the stage refuses the whole store; a codec's own output
  (a compressed frame that claims more than its chunk) is the codec's to refuse in Python, as in the app; Python's
  memory over a whole read is bounded by Analyze's cap and the wasm heap, not per request.
- Analyze's memory cap: an analysis is off (`Too large to analyze in the browser`, with `· Open in sclab` when the
  build has that link) and the estimate line says the same, when Python's
  memory for it would pass 1.5 GB: the matrices it loads (sclab's `bytes_to_load`, the summary's `load_bytes`: X and
  the layers of a lazily opened store) plus the working copy (DE: 1,000 genes dense at float64 per block; score: at
  float32). Before Python has opened the store a dense X counts at float32 and a sparse one isn't known: the queued
  run checks again once it is. The wasm heap is 4 GB; replies above the 2 GB mark go to JavaScript through MEMFS
  files (`worker.ts`, the Pyodide Py→JS issue), so a score's values cross safely.
- No cross-origin isolation (SPEC §3.1): `npm run build:viewer` (`SCLAB_VIEWER_TIER=1`), `deploy-pages.mjs --viewer`
  for a `viewer.json` with `by_address`, and `npm run dev:viewer` leave out `coi-serviceworker` (it would install
  and reload) and the isolation headers; the deploy refuses a build that still has it. Python runs without
  SharedArrayBuffer (`canInterrupt` false): no Cancel, only Close and restart. Nothing else in the tier needs it. The
  Boot screen (an `.h5ad`) lists no service worker phase: three phases, `of 3`.
- The tier page sends no Referer (`<meta name="referrer" content="no-referrer">`, added by the tier build; the deploy
  refuses a build without it). `npm run build:viewer` is runnable as it is: `dist/` gets a `viewer.json` with
  `by_address` (`SCLAB_VIEWER_JSON`, else `scripts/dev-viewer.json`: no listed datasets, no embedding sites, no
  `sclab_site_url`) and a `_headers` with `frame-ancestors 'self'` plus its `embed_allow`. The deploy
  (`deploy-pages.mjs --viewer <dir>`) puts its own over these: its checked `viewer.json`, the data files it lists
  (sha256-checked), `_headers` from its `embed_allow`, the live URL (`VITE_SCLAB_LIVE_URL`), and its own branch.
- Signed addresses (SPEC §3.12, `src/lib/viewer/signed.ts`): a query with `X-Amz-Signature`, `X-Amz-Credential`,
  `X-Amz-Security-Token`, `X-Goog-Signature`, `X-Goog-Credential`, `GoogleAccessId`, `sig`, `se`, `sp`, `Signature`,
  `Expires`, `Key-Pair-Id`, `Policy`, `token` or `access_token` (case ignored) is signed. It opens normally; other
  parameters (`?download=1`) pass through. A Zarr's query is kept apart: the reader and the fetch guard add it to each
  request, and Python is only given the store's address without it, so History, the Code script and Python's errors
  never carry it; an `.h5ad` is downloaded at its address in the worker and Python reads the staged file, its load
  line from the address without its query. Copy link (`Can't link · signed address`) is off (`aria-disabled`, still
  focusable) and no link is built; About shows the address without its query and the muted tag `signed`; the bug
  report cuts any signed address's query and the signature values. The page's own address bar keeps it as pasted
  (`#src=<address>` written as is: the `&`-parts after it that aren't the viewer's own names belong to it; `title`
  is one of them, `name` only when a view link's `view=` follows). Given in
  the query (`?src=`), it is moved into the fragment (`history.replaceState`) before anything is read, so it is never
  sent again (the first request for the page did carry it: the host's access log); the full-view link drops the
  query of a signed page. A Zarr with a query is staged at the address registered for it (the store's address, on
  the dev server its fixture), its query added by the guard.
- Results: `No stored results in this dataset` and `Analyze runs a temporary DE or gene list score` when there are
  none; temporary results first in their own group, `Temporary · <n>`: the DEs, then the gene list scores (a row
  `Gene list score · 5 of 6 genes`; choosing it brings its plot tab to the front). Entry points: the plot tabs' + menu has `DE`
  and `Gene list score` (with the tag), `DE vs rest` shows beside the selection chip once cells are selected; each
  opens Analyze with its form. A score's plot tab comes to the front.
- Dev: `npm run dev:viewer` serves `scripts/dev-viewer.json` as `/viewer.json` and the fixtures
  (`scripts/gen-zarr-fixtures.py`, `SCLAB_FIXTURES`) at `/@fixtures/`, which `https://data.example.org/` stands for
  (the reader's requests and Python's, the `.h5ad` download included).
- A file host that redirects (signed CDN links, release downloads) opens when it is a listed one (huggingface.co,
  figshare.com, zenodo.org, github.com and subdomains; `url-args.md`, Redirects); any other is refused.
- Open: `Embed this view` isn't built yet (its signed-address state is worded).

### Layers

`layouts/specs/viewer-first-slice.md` §1; `src/lib/viewer/layerPicks.ts` (the picks, pure), `layers.svelte.ts`
(state), `LayersRow.svelte`. A `Layers · <name>` row, first in the Plot and Analyze tabs, opens a popover with two
selects: `Plot and test with` (gene colour, Genes, a gene on an axis, dot plots, wilcoxon, t-test, the score) and
`Raw counts` (limma, edgeR, DESeq2; only a layer of whole numbers).

- The picks are the page's: never in the data, History or a link's setting. A plot's own Layer choice wins over
  them. Copy link and Pin write a plot's layer whenever the pick isn't the dataset's own default.
- Where a pick comes from, first that applies: the user; the link's `roles=` (`From the link`); the roles recorded on
  the dataset (`From the dataset`); the app's inference (`Suggested`). Before Python: the first three (of what the
  reader knows), else X.
- The kinds come from `viewer.layers` (a sample of each matrix), once Python is ready. A link role the content
  contradicts keeps the pick, says why in amber and blocks what needs that role. A link naming a layer the data lacks
  drops that pair (`Not in this dataset: …`); a value that isn't valid is dropped whole (`Ignored from the link:
  roles`).
- A gene plot with no layer it can read shows why, with a `Layers` button: no X and no pick, or (view only) a layer
  without a gene-indexed copy that Python doesn't read either.
- Until Python has said what it reads, a layer the reader can't read is waited for, not refused: `Waiting for
  Python` / `Gene plots from <layer> need Python · about 20 s`, no button, no `tests only`. Then a pick the user never
  made moves to the suggested layer; the user's pick is kept and drawn. Python didn't start: `Needs Python · it didn't
  start` with `Layers`.
- A dense matrix (X or a layer) has no gene-indexed copy; view only, Python reads a gene of it by column for the
  viewer (`dataset.view`'s `dense_genes`), up to 256 MB decoded per gene (its column of chunks). `viewer.layers` lists
  what Python reads (`by_gene`).
- View only, each layer is readable by its own layout: a gene-indexed layer (a `csc` copy, or itself a csc_matrix) is
  read whatever X is (dense, too large, absent), by the reader and by Python (`rpc._lazy_gene`; for a layer that is
  itself csc_matrix, which sclab's reader doesn't look at, the web layer reads the column).
- No X and no roles: the store stays view only until an analysis, which loads it with the layer it reads as the one
  analyzed (`viewer_temp._loaded`). Python's `Set layer roles first` is never shown here: an error says
  `Set layers first`, and no toast repeats it at the opening (`lazyBackend.ts`).

### Pseudobulk DE

§2 of the same spec; `src/lib/viewer/pseudobulk.ts`, `viewer_temp.py`. Methods limma, edgeR and DESeq2 are sclab's
Python ports (pylimma, edgepython, pydeseq2) on the Raw counts layer, with a required `Samples` column.

- The one sample-like column (by name) giving 2 samples per side is preselected, tagged `Suggested`.
- Samples per side are counted in the page as sclab aggregates them: a group under 30 cells is left out (also of the
  rest); a side's samples are its (sample, group) pairs. Only the contrasts that can run are sent; the others are
  listed with the reason, before Run and on the result.
- The method's package is loaded on first use from the build's own wheels (`viewer.load_method`, the worker's
  optional-feature loader); the estimate says its size until then, and `Can't load <package> · …` with Retry when it
  fails.
- A result's header shows the samples per side of the contrast shown. Its settings line wraps and names the method
  as the form does: `cell_type · vs rest · limma · counts`, then `donor · 4 vs 13 samples`.

### Result export and Open in sclab

- Every result has Export (CSV only: the contrast as shown, and all its rows while the table shows fewer). A
  temporary table is named `<dataset>-de-<column>-<group>-vs-<reference>-<method>-temporary.csv` (a selection:
  `<dataset>-de-selection-vs-rest-<method>-temporary.csv`).
- `Open in sclab ↗` (top bar) is built only when `VITE_SCLAB_APP_URL` (the full app's http(s) address, set at build
  time) is set. It links `<app>/?open=<address>[&title=…][&roles=…]#v=1&view=…`: the address by `#src` or the listed
  dataset's file, the listed title (by `#src` with `title=`: the title shown), the Layers picks whose kind fits (else the link's own roles), and the plot or
  Genes tab last in front, without temporary columns or results. Over 8000 characters the selection is left out,
  then the view. Off for a signed address (`Can't open in sclab · signed address`). Also offered where the viewer
  can't do it: an analysis over the memory cap, an `.h5ad` over the size cap.

## Words

Verbatim from the spec: "About", "About this dataset", "Copy citation", "Citation copied", "Data", "Figures",
"Made with sclab · v1.0.0" (the app's version), "Open full view ↗", "Controls", "Open in its own tab".

Invented (house style): "Code", "Theme", "Dataset" (the switcher), "Collapse panel" / "Expand panel", "Close", "Retry",
"Reading dataset", "No dataset named <id>", "Can't open <title> · <detail>", "Can't copy · clipboard blocked",
"Can't read viewer.json · <detail>", "Can't run inside another page", "Can't be embedded on this site", "2,700 × 1,000"
(cells × genes). A figure opened from Figures toasts its label.

The viewer tier, verbatim from SPEC §3.1, §3.3, §3.4, §3.10 (`VIEWER_TEXT` in `src/lib/viewer/text.ts`; the list is in
wording.md, "The viewer tier"; Layers, pseudobulk and Open in sclab verbatim from viewer-first-slice.md §6).
Invented: "Not opened" (Open this dataset? canceled).
