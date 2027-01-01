# URL arguments: `?open=` and `?server=`

Phase 2 of the URL arguments (phase 1: [view links](view-links.md); `?demo=`: [examples](examples-ui.md)). The UI and its
words: [url-args-viewer-ui.md](url-args-viewer-ui.md) §1a, §1b. Code: `src/lib/urlArgs.ts` (parsing, allowlist,
precedence; pure), `src/lib/state/urlArgs.svelte.ts` (the app's side), `src/lib/ui/workspace/UrlArgsDialog.svelte`.
Tests: `npm run test:url-args`, `npm run test:url-args-ui`; Zarr addresses in Pyodide: `URL=1 npm run smoke:zarr`.

Both (and `?open`'s `roles`, `title`, `basis`, `color`, `then`) are read once at startup (App.svelte, before the
`?demo=` and view-link readers) and removed from the address bar
(`history.replaceState`; the rest of the query and the fragment stay). Nothing runs by itself: every argument ends in a
dialog or a filled-in form that waits for the user (a link whose roles all fit opens after its one dialog).

## `?open=<https URL>`

The URL is URL-encoded in the query. Refused (Close only) when it isn't https, or when the reader would refuse its
host (the embed's check, `packages/anndata-zarr/src/address.ts` `checkAddress`, before any request: an IP literal,
`localhost`, a private-network suffix, a wildcard DNS service, the deploy's blocked hosts, a user name or password):
`Can't show data from <host> · this host is blocked` (the viewer's words). What it is comes from its path:

| Address | Kind | Before "Open this dataset?" | After Open |
| --- | --- | --- | --- |
| ends in `.h5ad` or `.h5` | file | one HEAD request, as the URL tab checks a URL (size from Content-Length) | the URL tab's open path, then the size check |
| ends in `.zarr` (or `.zarr/`) | Zarr store | nothing fetched | the check below, then the URL tab's Zarr path |
| any other https address | maybe a Zarr store | nothing fetched | the check below; no store there: read as a file |

A file keeps its whole address (a download link's query too). A Zarr store is its origin and path only (the query and
fragment are dropped: every key is read under the path), named by the path's last segment (`atlas.zarr`; the host for a
bare host; decoded, `/` and `\` in it made `_`); an address without `.zarr` with a serving word in its path (below)
whose last segment has no file type is named as a file (`abc.h5ad`). Its dialog says "Size unknown".

Every request for a link's address (the checks, the download, a Zarr's reads) goes without cookies or a referrer, past
the cache, and follows no redirect (`LINK_GET`: a redirect to a private host would get past the host check), except
from the hosts below. The file's check (HEAD, then a GET of its first byte) gives up after
8 s per request (`HEAD_CHECK_MS`, as the Zarr check). In Pyodide the worker's fetch takes the same options for anything
under a link's address (`backend/pyodide/linkFetch.ts`): the `.h5ad` download and Python's Zarr reads (no Referer on a
chunk); the download stops past 4 GiB (`LINK_MAX_BYTES`: "Too large · over 4.3 GB · limit 4.3 GB"). A download that
fails (a redirect refused, no CORS, no answer, an HTTP error) is shown in the check's words, the host only, never the
address: "Can't reach <host> · Blocked or no answer · server must allow this site (CORS)", "Can't reach <host> · HTTP 404"
(`linkDownloadError`, type `LinkUnreachable`). A Jupyter kernel reads with its own client (below).

### Redirects

A redirect is followed only when the link's address is https on one of these hosts, the host itself or a subdomain
(`REDIRECT_HOSTS` in `urlArgs.ts`; `kernel.py` has the same list, compared by `tests/py/test_url_redirects.py`):

- `huggingface.co`
- `figshare.com` (`ndownloader.figshare.com`, …)
- `zenodo.org`
- `github.com`

Their file addresses answer with a redirect to a signed CDN address. A look-alike (`evilhuggingface.co`,
`huggingface.co.evil.example`) or `http` is not listed.

- Listed: `redirect: 'follow'`, still without cookies or a referrer, the same caps and time limits. The final address
  (`response.url`) must be https and pass the host check (`checkAddress`), else the body is canceled unread:
  "Can't reach <host> · Redirects to a blocked address". The browser shows only the final address: a hop in between is
  requested without being checked.
- The final address (a signed query) is used by the browser only: the answer is given to the app and to Python under the
  address asked (`followedResponse`), so History, the script, params, logs, errors and exports have the link.
- Any other host: `redirect: 'error'`. The browser says only that the request failed; the check then asks once more with
  `redirect: 'manual'` (nothing followed) to tell a redirect: "Can't reach <host> · Redirects elsewhere · use the direct
  address".
- Behind the COOP/COEP service worker (static hosts), an anonymous cross-origin CORS answer is passed to the page as it
  is: rewrapped, it would read as not redirected, at the address asked (`public/coi-serviceworker.min.js`). A listed
  host's answer that isn't of type `cors` (an older worker still in control right after an update) is refused unread:
  "Can't reach <host> · Blocked or no answer · server must allow this site (CORS)".
- Each hop must still allow this site (CORS), as any address the browser reads.

A file whose check fails is refused with "Can't reach <host> · <why>". A reachable one asks "Open this dataset?"
(name, size, host). Open puts the URL in the URL tab and goes through its open path: the dataset is staged, then the
usual size check decides (too big for the browser: the size check says so). Cancel and Close put the URL tab back as it
was.

A Zarr store's check, after Open only: `GET <address>/zarr.json` (v3), and when that key is missing (404, 410, or 403,
anonymous S3's answer) `GET <address>/.zmetadata` (v2 consolidated); `credentials: 'omit'`, `referrerPolicy:
'no-referrer'`, not cached, 8 s per request (`ZARR_CHECK_MS`, the embed's). The dialog stays up meanwhile with Open off;
Cancel drops it (nothing opens). Then:

| Found | What happens |
| --- | --- |
| a v3 store with consolidated metadata, or a v2 store's `.zmetadata`, at any address | the URL tab's Zarr path: read in place, opened view only (no size check; Load checks the size), as the URL tab opens a `.zarr` URL; an address without `.zarr` is read with sclab's `format="zarr"` (sclab 0.5.0.dev103) |
| a v3 store without consolidated metadata | refused: "No consolidated metadata · write with sclab.io.write_web_zarr" |
| neither key (or not Zarr JSON) | an address without `.zarr`: checked as a file (below); refused when it isn't one either: "Not a Zarr store · no zarr.json or .zmetadata at this address" |
| another HTTP status, blocked, no answer in 8 s | the same check as a file for an address without `.zarr`; refused when it isn't one either: "Can't reach <host> · <status>", "… · Blocked or no answer · server must allow this site (CORS)", "… · No answer" |

### `roles=` on the viewer's `#src=`

The viewer's tier takes `roles=` beside `#src=` (the query as a fallback; also beside `?dataset=<id>`), with the
grammar and checks of `?open`'s `roles` (below; `parseRoles`): `#src=<address>&roles=X:lognorm,counts:counts`. It is
not removed from the address: it stays, and Copy link keeps it as written in the fragment. It sets the viewer's
Layers picks for the page ([viewer.md](viewer.md), Layers), at once, before Python; nothing is written to the data.

### The same rule for `#src=` (the embed and the viewer)

A `#src=` dataset (`embed.html`, and the viewer's tier, [viewer.md](viewer.md)) follows redirects by the same rule,
through the same functions (`urlArgs.ts` `linkRequest`, `redirectFetch`, `followedResponse`):

| Request | Where it goes through the rule |
| --- | --- |
| the reader's: metadata, chunk, shard index and Range reads, its HEAD for a shard's size (the embed, and the viewer's JavaScript reader) | `src/embed/session.ts` `openDataset` (`readerFetch`) |
| the viewer's `.h5ad` size check (HEAD, or a one-byte Range) | `src/lib/viewer/source.ts` `headSize` |
| the viewer's `.h5ad` download and Python's Zarr reads (worker) | `src/lib/viewer/fetchGuard.ts` `guardedFetch` |

- The final address must also pass the deploy's blocked hosts (`VITE_SCLAB_EMBED_BLOCKED`, `viewer.json`
  `blocked_hosts`), for every request: each chunk that redirects is checked.
- A listed host's failed HEAD (a refusal or no answer) is asked again as a one-byte Range: a signed CDN address may take
  GET only.
- An unlisted host's failed request is asked once more with `redirect: 'manual'` (nothing followed) to tell a redirect.
- Messages: `Can't reach <host> · Redirects elsewhere · use the direct address` or `… · Redirects to a blocked address`,
  `<host>` the link's. The embed shows them as its reach state (no Retry; `error` posts `unreachable`), and in its band
  after the first plot `Can't load <name> · <why>` (no Retry). The viewer shows them on its plain page (no Retry).
- The final address is in nothing the app shows or records (Copy link, Explore, History, Code, errors, the bug report):
  only the link is, and a signed link without its query. The browser's own developer console may name it.
- The browser itself may stop a redirect first (`http` from an https page, the embed's CSP `connect-src https:`): then
  the message is the plain "no answer" one.
- Neither tier ships the COOP/COEP service worker, so `response.url` and `redirected` are the browser's own; the
  `cors` type check above holds all the same.

### An address without a file type (an API's download link)

Zenodo's `https://zenodo.org/api/records/<id>/files/<name>/content` and the like: maybe a Zarr store, and when the
check finds none (and not a v3 store without consolidated metadata), the whole address (its query kept) is checked as
a file, as the URL tab checks one: `HEAD`, and when that fails (not 2xx) or throws, a `GET` with `Range: bytes=0-0`
(its size from `Content-Range`; a server that ignores the range sends its headers and the body is dropped unread).
Both without cookies or a referrer, redirects as above. When it answers, it opens as an `.h5ad` file through the URL tab's open
path and the size check; the worker downloads it the same way (`LINK_GET`). An address typed in the URL tab is
downloaded with `PUBLIC_GET` (`credentials: 'omit'`, `referrerPolicy: 'no-referrer'`, `cache: 'no-store'`; redirects
followed); the deploy's own files (same origin: the examples) and a signed bucket object with the defaults. Its name: the last path segment naming an `.h5ad` or `.h5`, else the last that isn't a serving word
(`content`, `download`, `raw`, `files`, `api`, …), else the host; `.h5ad` added when it has no file type. The dialog
shows that name too, wherever the serving word sits (`/abc/download` and `/download/abc` both `abc.h5ad`); a last
segment with a file type keeps its name (`a.csv`), and a path without a serving word keeps its last segment (a store's:
`/stores/atlas` is `atlas`); the dataset is then named as any file is, without `.h5ad`. The download itself is the URL tab's.

## Roles, title, basis, color: `?open=<url>&roles=…&title=…&basis=…&color=…`

```
?open=<url>&roles=X:lognorm,raw:counts&title=<title>&basis=X_umap&color=cell_type
```

All optional, URL-encoded, removed from the address with `?open` (and dropped with it when `?demo` wins). The words of
the dialog and the notes: the designer's spec (HANDOFF "?open= with roles, title, basis, color"), in `URL_ARGS_TEXT`.

| Parameter | Value | Checked |
| --- | --- | --- |
| `roles` | `layer:role` pairs, comma-separated; `X` is X, `raw` adata.raw (its row in Layer roles); the layer name is what comes before the last colon | roles from the app's list (`counts`, `lognorm`, `scaled`, `ignore`; case ignored); layer names plain text, at most 256 characters; at most 64 pairs; a layer once; one `counts`. Otherwise the whole `roles` is dropped |
| `title` | the dataset's display name | plain text (format characters dropped: bidi overrides and isolates, zero-width, BOM; control characters and runs of white space made one space; trimmed), at most 120 characters, a longer one cut with "…"; never markup. It wins over a title the data records in its dataset info |
| `basis` | an `obsm` key of 2 or more components (`X_umap`; the same name without `X_` matches) | plain name, at most 256 characters |
| `color` | an obs column | plain name, at most 256 characters |

The whole link is at most 8,000 characters (`LINK_MAX`); a longer one is refused, Close only ("Link too long · at most
8,000 characters"). A `roles`, `basis` or `color` that isn't valid is dropped (the details logged) and named, once the
dataset is open, in one warning toast as "Not in this dataset" is: `Ignored from the link: roles, color` (in the order
roles, basis, color; `roles` before any `open` counts too; a `title` is never invalid, only cut).

**Several datasets (later).** The parser reads the query in order: each `open` gathers the `roles` and `title` that
follow it, up to the next `open` (`roles` or `title` before any `open` are dropped; a second `roles` or `title` for the
same `open` too). `then` (e.g. `then=merge`) is read for later. For now only the first `open` opens, with its own
`roles` and `title`; the dialog says so in one muted line, `Only the first of 3 datasets opens for now` (the count of
`open`s).

**The dialog** (the viewer's `.h5ad` ask shows the same first lines). With a title: the title first (body text, one
line, cut with "…" by the layout, the whole in its tooltip), under it `<file name> · <host>`, muted and in monospace;
without one, that line alone. The title is whatever the link's writer chose, so the host is never cut (a long file
name is cut in its middle) and the line is always there. Then the size and `From <host>`, and with
roles one muted line: `Layer roles · X: log-normalized · raw: raw counts` (layer names in monospace, the step's role
names in lower case; the link's codes stay out of the page). Basis and color aren't shown.

**After Open: the roles.** They are checked against the file's matrices as the size check's Layer roles section sees
them (`dataset.inspect`'s `expression`): a role fits the content as Layer roles' rules say (rpc `_fits`: Raw counts
non-negative integers, Log-normalized a log-normalized kind, Scaled negative values, Ignore anything). The section is
prefilled: the link's accepted roles over the inferred ones (a link's Raw counts replaces an inferred one), a refused row
unset with its note in the warning style (`counts doesn't fit X · not whole numbers`), Analyze with its default.

- Every role accepted, Analyze with chosen by the rules, and the size check says it fits: the file opens at once with
  them (no second confirmation); toast `Layer roles set from the link` with `Change` (the step Layer roles). The step
  Layer roles shows done ("Ran"), as for any open with roles applied (`summary.expression.open`).
- Every role accepted but the size check warns: the size check shows prefilled; the same toast after Open, when the
  roles were left as the link set them.
- A role refused, a layer the file lacks, or nothing to analyze: the size check shows prefilled with the notes; no
  toast.
- A Zarr store (view only, no size check): once open, the roles are checked against the step Layer roles' matrices (a
  store at an address: inspect reads none, the step reads a sample); the step is picked and prefilled the same way,
  the refused rows' notes in it, a layer the store lacks in `Not in this dataset`; running it loads the store.
- X alone as raw counts (no section): roles that all fit (`X:counts`) are sent as the section's would be: it opens at
  once when the size check fits, with the toast, the step done. A role that doesn't fit: the size check as usual, the
  roles not used, no toast.
- A file saved by sclab (its roles recorded), a 10x `.h5`: the roles are not used.

**After Open: the rest**, once the dataset is open: `basis` and `color` set the first plot (the main plot); each one the
data lacks keeps the default and is named, with link layers the file lacks, in one warning toast `Not in this dataset:
X_tsne, celltype` (the view links' note; at most 5 names, each cut to 40 characters, then `and 2 more`). A `basis`
naming the embedding the first plot shows anyway (the default) is held there too. `title` becomes the dataset's name (the record's, as a rename: the switcher,
the Datasets list, the stored record; `/` and `\` made `-`); a view link in the same address applies first, under the file's
name. The link's title is the name whatever title the data records in its dataset info. The dataset's id, its
fingerprint and where it is stored don't depend on the name. For a file this browser already knows, the link's title
wins over the name its record has, and the record takes it; without `title=` the record's name stands.

The app writes no `?open` links of its own: Copy link gives the app's address with the view (`view-links.md`), whose
readable `name=` carries the title.

The source is marked `linked`: a Jupyter kernel reads it without `trusted` (public addresses only; redirects followed
only from the listed hosts, every hop checked; `kernel-backends.md`). The address appears where any `?open` address does (the URL tab, the dataset's source); nothing
else keeps it.

## `?server=<address>`

A Jupyter server address, URL-encoded. Its base URL is kept: the printed page (`lab`, `tree`), the query and the
fragment are dropped. A `token` never comes from the address: one inside `?server` is dropped with its query, and a
top-level `token` beside `?server` is removed from the address unread. Without a scheme: `http` for this machine, else
`https`.

| Host | What happens |
| --- | --- |
| this machine (`127.0.0.0/8`, `localhost`, `::1`), http or https | the Kernel connect panel, the address filled in, the focus in the token field |
| on the deploy's list, https | the same |
| any other host, https | "Connect to this server?" first; Continue: the same panel |
| any host not on this machine, http | refused: "Use an https address for remote servers" (even when listed) |
| not an http(s) address, or with a user name or password | ignored |

The panel is the picker's Backend card (Jupyter kernel chosen), or Settings → Backend in the workspace. Its token field
takes the token or the whole line the server printed (parsed as the server setup's Connect field parses it, the address
taken from it too). On the local app (served by Jupyter) `?server` is ignored: it has its own kernel.

### The deploy's list

`VITE_SCLAB_SERVER_HOSTS` at build time, comma- or space-separated; empty by default (only this machine is listed).
Entries:

- `kernel.example.org`: that host name, any port (case ignored);
- `kernel.example.org:8443`: that port only (an address without a port has its scheme's default, 443 for https);
- `*.example.org`: any name under it, not `example.org` itself;
- `[2001:db8::1]`, `2001:db8::1`, `[2001:db8::1]:8888`: an IPv6 address;
- `https://kernel.example.org/`: an address, its host.

A subdomain of a plain entry is not listed. Never put a real host in the code: the list belongs to the deploy.

## Precedence

1. `?demo=` wins over `?open=`: one dataset per address. With both, `?open` is removed from the address unread.
2. `?server=` is independent of the dataset arguments. Its dialog (asked or refused) comes before `?open`'s; a listed
   host fills the panel at once, and `?open`'s dialog shows over the picker.
3. A view link (`#v=1&view=…`) waits for the `?open` dataset (no banner while its dialog, a Zarr store's check, staging
   or size check is up) and applies once it is open; when `?open` is refused, canceled or fails, the link goes on as
   usual (its banner). A link names the dataset as the app does (`atlas`, without `.zarr` or `.h5ad`).

## From the embed

The embed's links (`Explore in viewer ↗`, the `view` message) carry `v=1&view=<payload>` with the store's name as the
app names it, so `?open=<store>#v=1&view=<payload>` lands on the matching view: Embedding (by a column or a gene),
Scatter, Histogram, Density, Violin and Strip as the cell plot (2D or 1D); Violins by group and Trend as the Genes tab.
A Dot plot of chosen genes has no link kind in v1 (embed SPEC §7): it lands as its first gene by the same group, in the
Genes tab. `Explore in viewer ↗` itself opens `VITE_SCLAB_VIEWER_URL#src=<address>…` (the viewer tier), not `?open=`.
