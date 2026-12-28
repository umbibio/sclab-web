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
| `datasets` | list, at least one | the datasets, the first shown by default |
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
| `embed_allow` | list of site origins, optional | sites that may embed the viewer (`https://host[:port]`, no path) |
| `sclab_site_url` | http(s) address | where "Made with sclab · v<version>" links to |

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
  results, `session.code`, `citations.list`); any other call rejects with `NotInViewer`. Steps, History writes (steps,
  Keep/Drop, labels, the column editor), pinned views in the file, browser-storage copies, exports and saves, S3, Files,
  packages, notebooks: all outside the list. `dataset.stage` takes only the configuration's own addresses;
- no Jupyter kernel: `createFor` refuses one, the page's own kernel profile is ignored;
- the routes: no section but Analyze (Settings, History & tables, Log, Workflows refused in `ui`), no loader
  (`datasets.add`), view only can't be turned off, `?demo` not read.

Pin to Views keeps the views in this browser only: localStorage `sclab.viewer.views.<id>` (sclab's view specs), never
in the data. The Code is the generated script (Copy, Download .py), reading the data from `code_url` (else the address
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

## Words

Verbatim from the spec: "About", "About this dataset", "Copy citation", "Citation copied", "Data", "Figures",
"Made with sclab · v1.0.0" (the app's version), "Open full view ↗", "Controls", "Open in its own tab".

Invented (house style): "Code", "Theme", "Dataset" (the switcher), "Collapse panel" / "Expand panel", "Close", "Retry",
"Reading dataset", "No dataset named <id>", "Can't open <title> · <detail>", "Can't copy · clipboard blocked",
"Can't read viewer.json · <detail>", "Can't run inside another page", "Can't be embedded on this site", "2,700 × 1,000"
(cells × genes). A figure opened from Figures toasts its label.
