# URL arguments: `?open=` and `?server=`

Phase 2 of the URL arguments (phase 1: [view links](view-links.md); `?demo=`: [examples](examples-ui.md)). The UI and its
words: [url-args-viewer-ui.md](url-args-viewer-ui.md) §1a, §1b. Code: `src/lib/urlArgs.ts` (parsing, allowlist,
precedence; pure), `src/lib/state/urlArgs.svelte.ts` (the app's side), `src/lib/ui/workspace/UrlArgsDialog.svelte`.
Tests: `npm run test:url-args`, `npm run test:url-args-ui`; Zarr addresses in Pyodide: `URL=1 npm run smoke:zarr`.

Both are read once at startup (App.svelte, before the `?demo=` and view-link readers) and removed from the address bar
(`history.replaceState`; the rest of the query and the fragment stay). Nothing runs by itself: every argument ends in a
dialog or a filled-in form that waits for the user.

## `?open=<https URL>`

The URL is URL-encoded in the query. Refused (Close only) when it isn't https. What it is comes from its path:

| Address | Kind | Before "Open this dataset?" | After Open |
| --- | --- | --- | --- |
| ends in `.h5ad` or `.h5` | file | one HEAD request, as the URL tab checks a URL (size from Content-Length) | the URL tab's open path, then the size check |
| ends in `.zarr` (or `.zarr/`) | Zarr store | nothing fetched | the check below, then the URL tab's Zarr path |
| any other https address | maybe a Zarr store | nothing fetched | the check below |

A file keeps its whole address (a download link's query too). A Zarr store is its origin and path only (the query and
fragment are dropped: every key is read under the path), named by the path's last segment (`atlas.zarr`; the host for a
bare host). Its dialog says "Size unknown".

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
| a v3 store with consolidated metadata, or a v2 store's `.zmetadata`, at a `.zarr` address | the URL tab's Zarr path: read in place, opened view only (no size check; Load checks the size), as the URL tab opens a `.zarr` URL |
| the same at another address | refused: "Zarr store found · the app opens Zarr addresses ending in .zarr only" (sclab.io reads a Zarr URL by that suffix) |
| a v3 store without consolidated metadata | refused: "No consolidated metadata · write with sclab.io.write_web_zarr" |
| neither key (or not Zarr JSON) | refused: "Not a Zarr store · no zarr.json or .zmetadata at this address" |
| another HTTP status, blocked, no answer in 8 s | refused: "Can't reach <host> · <status>", "… · Blocked or no answer · server must allow this site (CORS)", "… · No answer" |

The source is marked `linked`: a Jupyter kernel reads it without `trusted` (public addresses only, redirects included;
`kernel-backends.md`). The address appears where any `?open` address does (the URL tab, the dataset's source); nothing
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
