# URL arguments: `?open=` and `?server=`

Phase 2 of the URL arguments (phase 1: [view links](view-links.md); `?demo=`: [examples](examples-ui.md)). The UI and its
words: [url-args-viewer-ui.md](url-args-viewer-ui.md) §1a, §1b. Code: `src/lib/urlArgs.ts` (parsing, allowlist,
precedence; pure), `src/lib/state/urlArgs.svelte.ts` (the app's side), `src/lib/ui/workspace/UrlArgsDialog.svelte`.
Tests: `npm run test:url-args`, `npm run test:url-args-ui`.

Both are read once at startup (App.svelte, before the `?demo=` and view-link readers) and removed from the address bar
(`history.replaceState`; the rest of the query and the fragment stay). Nothing runs by itself: every argument ends in a
dialog or a filled-in form that waits for the user.

## `?open=<https URL>`

The URL is URL-encoded in the query. Refused (Close only) when it isn't https, or isn't a `.h5ad` or 10x `.h5` file.
Otherwise it is checked as the URL tab checks a URL (one HEAD request, without Python); a failed check is refused with
"Can't reach <host> · <why>". A reachable one asks "Open this dataset?" (name, size from Content-Length, host). Open puts
the URL in the URL tab and goes through its open path: the dataset is staged, then the usual size check decides (too big
for the browser: the size check says so). Cancel and Close put the URL tab back as it was.
The source is marked `linked`: a Jupyter kernel reads it without `trusted` (public addresses only, redirects included;
`kernel-backends.md`).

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
3. A view link (`#v=1&view=…`) waits for the `?open` dataset (no banner while its dialog, staging or size check is up)
   and applies once it is open; when `?open` is refused, canceled or fails, the link goes on as usual (its banner).
