# View links

A view link opens a plot tab or a Genes tab as someone else saw it, on their own copy of the dataset. Phase 1 of the
URL arguments. Code: `src/lib/state/viewLink.ts` (format), `src/lib/state/viewLinks.svelte.ts` (copy, open).

## The link

The app's current address (a pinned address stays pinned), with the query parameters `kernel` and `token` removed,
then a fragment. The fragment is never sent to a server; the app never puts the view in the query (`?`).

```
https://<app address>/#v=1&name=<dataset name>&view=<payload>
```

- `name`: the dataset's name as shown (a title when it has one), URL-encoded, at most 60 characters (a longer one cut
  with "…"), so a person can tell what a link is. For information only: it is never read, the payload is what counts,
  and a link without it (as older ones are) reads the same. Left out when the name holds `://`.
- `v`: the format version, an integer. This document describes versions 1 and 2
  (2: a selection with a `not`).
- `view`: the payload, UTF-8 JSON in base64url (RFC 4648 §5, no padding).

### Payload (v1)

| Key | Type | Content |
| --- | --- | --- |
| `k` | `"plot"` \| `"genes"` | the tab kind |
| `d.n` | string | the dataset's display name (no folder, no " (2)" the switcher adds to a second copy) |
| `d.f` | string, optional | the first 8 hex characters of the dataset's fingerprint (below) |
| `s` | object | the tab's state (below) |
| `sel` | object, optional | the selection, only when it is a rule (below) |

`s` for `plot`: the plot controls (`PlotControls`, sclab's pinned-view names) that differ from a fresh plot's:
`data_key` (the basis: an obsm key or `metadata`), `selected_axes_1`–`_3`, `scale_1`, `scale_2`, `n_dimensions` (`1D`,
`2D`, `3D`), `dist` (the 1D settings: variable, layer, histogram or density, bins, Group by, violin or strip, scale,
strip color, Split by), `color`, `gene` (`{gene, layer, colorscale}`), `colorscale`, `scale_color`, `marker_size`,
`marker_opacity`, `aspect_equal`, `enable_hover_info`, `emphasize_values`, `labels_on_plot` ("Labels on plot"; off when
missing), `high_on_top` ("Draw high values on top"; on when missing). The zoom and the camera are not included.

`s` for `genes`: `gene`, `layer` (null: the default), `x` ('' : X to choose), `split` ('' : none), `cells` (`all` or
`selection`), `o` (the display options that differ from the defaults; `fit` and `period` always).

`sel`: sclab's filter language, as Keep / Drop records a selection made as code. `f`: one filter per obs column
(`isin`, `not_in`, `between`, `ge`, `le`, `isna`, `notna`; `"na": true` beside `isin` for the missing values too); `sh`: at most one box or lasso (`basis` and component indices, or two obs
columns as `dims`; vertices and bounds in data units, 7 significant digits); `not`: cells left out, itself a selection
of the same kind (`f`, `sh`, `not`; at most 16 deep), as an inverted selection is written. A link says `v=2` only when
its `sel` has a `not`, so that an app without it refuses the link instead of selecting other cells; else `v=1`. A selection that is a cell mask is never
in a link: the copy says "Link copied · selection left out (cell mask)". A fragment over 32,000 characters leaves the
selection out ("Link copied · selection left out (too long)").

Example: a UMAP colored by leiden, a lasso on it, `leiden` 0–3:

```json
{"k":"plot","d":{"n":"pbmc3k","f":"3f2a9c1d"},"s":{"data_key":"X_umap","selected_axes_1":"X_UMAP 1","selected_axes_2":"X_UMAP 2","color":"leiden"},"sel":{"f":{"leiden":{"isin":["0","1","2","3"]}},"sh":{"type":"lasso","basis":"X_umap","dims":[0,1],"polygon":[[1.2,3.4],[5.6,7.8],[2.1,9.9]]}}}
```

Sizes (test:view-links): a typical plot link is under 300 characters; a 500-vertex lasso and 200 long category names
stay under 32,000 (about 24,000).

### The fingerprint

The app has no hash of a dataset file (Files' sha256 covers the library's tables only), and hashing a file of gigabytes
would mean reading it. The fingerprint is the SHA-256 of
`{"bytes": <file size>, "shape": [cells, genes when opened], "history": [[step, time], …]}` with the History the file
was opened with: the same file gives the same fingerprint in any browser or kernel. A merged dataset, or one adopted
from a kernel's memory, has none (`d.f` left out, no check).

## Never in a link

- a path, a URL, a server address (the dataset is named by its display name only; a payload name with `://` is
  refused; the viewer tier's `src` is the one address, beside the payload: `viewer.md`);
- the query's `kernel` address and `token`;
- a cell mask, cell indices or barcodes;
- the zoom, the 3D camera, pinned views, History, results.

## Opening a link

The fragment is read once at startup and on `hashchange`; the address bar is then cleaned with
`history.replaceState` (path and query kept). Nothing runs steps or opens data by itself.

- A dataset of that name is open: a new plot tab (or Genes tab) opens with the state, in view; existing tabs are not
  changed. Toast "Opened linked view".
- The link has a selection and one was there: it is replaced, "Opened linked view · selection replaced" with Undo.
- Same name, other fingerprint: it applies, "· file differs from the linked one" added.
- Fields the dataset lacks (a column, a basis, a gene, a layer) are left out (a fresh plot's value instead); one
  toast names them: "Opened linked view · not in this dataset: CD3E, X_tsne". A selection column or basis the data
  lacks drops the selection and is named the same way.
- No dataset open: a banner at the top of the main area, "Link to a view of <name> · open it to apply", with Open…
  and Dismiss. It applies as soon as a dataset of that name opens.
- Another dataset open: "Link to a view of <name> · a different dataset is open", with Apply here, Open… and Dismiss.
- The banner lasts until the link applies, is dismissed, or the tab closes (it is not stored).
- `v` above 2: "This link needs a newer sclab-web · reload to update". Anything unreadable: "Can't read this link".

## Versioning

`v` changes when a reader of version N would misread the payload (a key changes meaning or type). Adding an optional
key does not change it: a v1 reader ignores keys it doesn't know and checks every key it reads (a state key of the
wrong type is ignored; a payload without a valid `k`, `d.n` and `s`, or with a malformed `sel`, is unreadable). A reader
shows the newer-version message for any `v` above its own, before reading the payload.
