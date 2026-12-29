# Kernel backends

How sclab-web runs Python outside the browser. Status: v1 in progress (setups 1, 3 and 4 below).

## Setups

| # | Setup | App served by | Python runs in | Origin | Auth |
|---|---|---|---|---|---|
| 1 | Localhost server | any static host (pages) | user's `jupyter server` | cross-origin | token header |
| 2 | Remote HTTPS server (later) | any static host | remote Jupyter Server | cross-origin, https/wss only | token header, maybe a proxy login |
| 3 | Local app | `sclab-web` command (Jupyter server extension) | the same server | same origin | Jupyter cookie + XSRF |
| 4 | JupyterHub | each user's own single-user server (the extension, as setup 3) | that server | same origin | the Hub's login (its OAuth cookie) + XSRF |

One protocol for all of them: Jupyter Server REST + kernel WebSocket, with sclab-web's RPC carried in a Jupyter comm.
The app never assumes `localhost`; everything comes from a connection profile.

## Two deliverables, same web build

- **Static assets:** `npm run build` (as today). Pyodide by default; kernel mode is chosen in Settings (setups 1, 2).
- **PyPI package `sclab-web`** (AGPL-3.0-or-later, `pyproject.toml` at the repo root, package source
  `src/py/sclab_web`):
  - `sclab_web.rpc`: the RPC layer (already shared with Pyodide).
  - `sclab_web.kernel`: registers the comm target in an IPython kernel.
  - A Jupyter server extension serving a kernel-only web build (`npm run build:kernel`, no `public/pyodide`) at
    `{base_url}sclab/`, with the connection profile injected into `index.html`.
  - `sclab-web` command: starts Jupyter Server with the extension and opens `…/sclab/` (setup 3).
  - Depends on `sclab`, `jupyter_server`, `ipykernel`.

## Setup 4: JupyterHub

Setup 3 on every user's own server (decided 2026-12-09): the `sclab-web` wheel in the single-user image; its extension
serves the app at `/user/<name>/sclab/` (named servers `/user/<name>/<server>/sclab/`), same origin, signed in through
the Hub (no token in the browser, no allowed origin, no OAuth code of ours). The deployment (image, Z2JH values) lives
in a separate repo. Checked end to end by `npm run check:hub` (scripts/check-hub.mjs: a real JupyterHub 6.2 with
configurable-http-proxy, DummyAuthenticator, SimpleLocalProcessSpawner, all on 127.0.0.1; `npm run hub:env` installs it
under `$TMPDIR`, nothing into .venv-kernel).

- **Required config**: none beyond the wheel. `c.Spawner.default_url = '/sclab/'` opens the app when the server starts
  (`/user/<name>/` redirects there; JupyterLab stays at `/lab`). Cookie-authenticated websockets must stay allowed
  (`HubOAuth.allow_websocket_cookie_auth`, default on): the kernel socket carries no token. No JupyterLab launcher entry
  (it would need jupyter-server-proxy or a lab extension).
- **Assets are public**: the build's files other than `index.html` are served without a login, as Jupyter's own
  `/static/`. A Hub server checks XSRF on every cookie-authenticated request that is not a page load (`Sec-Fetch-Mode`
  other than navigate); a module script loads in CORS mode without an XSRF header, so it was refused and sent through
  OAuth in a loop. `index.html` (the profile) still needs the login, and no other path or spelling serves it.
- **XSRF**: every REST call sends `X-XSRFToken` from the `_xsrf` cookie (path `/user/<name>/`; the most specific one first,
  as browsers order them); the Hub needs it on GETs too. The page sets it (IndexHandler touches `xsrf_token`).
- **Profile**: under `jupyterhub-singleuser` (told by its identity provider's `hub_auth`, not by `JUPYTERHUB_*` variables
  alone: a server started by hand in a Hub terminal inherits them) the injected JSON adds
  `hub: {user, server_name, hub_prefix, control_panel, login}` (the owner, '' for the default server, `/hub/`,
  `/hub/home`, `/hub/login`; absolute URLs when the Hub has its own host). Never `JUPYTERHUB_API_TOKEN` or a cookie
  value; the identity provider's `token` is not read.
- **Settings → Backend**: no segment (the build has no Pyodide, as in setup 3: there is no switch to the browser); a
  card "Jupyter kernel · your JupyterHub server" (" · <server>" for a named one), the version line, a "Hub control
  panel" link (new tab), the connection's state with its action.
- **Lapses** (`profile.ts hubLapse`, `jupyter.ts lapseOf`; any REST call of the kernel connection or the contents API,
  the reconnect attempts included). Behind the Hub's proxy, as checked against JupyterHub 6.2:
  - Signed out (the server's cookie gone or refused): 403 (a 401/403 is confirmed by `GET api/status`, so a folder
    refused for its permissions is not a lapse); the Hub's own session gone too: a redirect that ends on the Hub's login
    page (HTML). The connection is lost at once with cause `signedOut` (`KernelAuth` · "Signed out of JupyterHub"); this
    tab's kernel id is kept. Sign in = the Hub's login with `next` back to the app; the reloaded page reattaches the
    same kernel with its data.
  - The server stopped (culled, stopped from the control panel): its socket closes; the proxy hands the path to the
    Hub, which answers 424 (503 with `use_legacy_stopped_server_status_code`; 502/503 from the proxy). Lost at once with
    cause `stopped` (`KernelServerStopped` · "JupyterHub server stopped"), no five attempts; the kernel id is forgotten.
    Start server = the Hub's spawn page (`/hub/spawn/<user>[/<server>]`) with `next` back to the app; a new kernel boots,
    the data is reopened from its source.
  - A kernel culled by the server itself: as before ("The kernel no longer exists").
  - Toasts "Signed out of JupyterHub" + Sign in, "JupyterHub server stopped" + Start server; the top bar's tooltip says
    which; the boot screen's causes become the Hub's.
- **Memory meter**: the cgroup limit (in a container `/sys/fs/cgroup/memory.max`, v1 `memory.limit_in_bytes`); none
  found, the spawner's `MEM_LIMIT` (`Spawner.mem_limit`, inherited by the kernel; e.g. SystemdSpawner, whose unit cgroup
  isn't the process's root one), shown as a limit; else the host's memory.
- **Not supported**: per-user subdomains untested (the URLs are absolute then; `next` is the whole URL); a Hub that
  disables cookie-authenticated websockets; spawn progress inside the app (Start server goes to the Hub's pages); the
  pages build talking to a Hub server cross-origin (that is setup 2 with a Hub token).

## Connection profile

```ts
interface KernelProfile {
  baseUrl: string;            // 'http://localhost:8888/' or the same-origin base_url
  auth: { kind: 'token'; token: string } | { kind: 'cookie' };  // cookie: same origin, X-XSRFToken from _xsrf
  sameOrigin: boolean;
  kernelName?: string;        // default 'python3'
  hub?: { user: string; serverName: string; hubPrefix: string; controlPanel: string; login: string };  // setup 4
}
```

- Same origin (setup 3): the extension injects `<script id="sclab-kernel" type="application/json">{"baseUrl":…}</script>`;
  the app sees it and uses the kernel backend. No token in the page; the server's cookie login covers it.
- Cross origin (setup 1): from Settings (design pending). Dev shortcut: `?backend=kernel&kernel=http://localhost:8888/`,
  token typed in a prompt, never in the URL.
- The token is a secret (it allows running any code there): never logged, never sent to Python, never in History,
  params, bug reports or the URL. Remembered on this device only if the user asks. REST calls send it in the
  `Authorization` header; the kernel WebSocket is the one request that carries it in its URL (`?token=`; a browser
  can't set headers on a WebSocket, and Jupyter redacts it in its log).
- The server must list the app's origin: `--ServerApp.allow_origin=<origin>` (never `*`).
- Telling failures apart (`src/lib/backend/kernel/diagnose.ts`; checked against jupyter_server 2.21 in Chromium, page
  cross-origin isolated). Jupyter sends CORS headers only with a successful answer: its error answers (a wrong token's
  403, a 404, a 500) have none, so to the page they fail like a refused connection; and COEP `require-corp` blocks an
  opaque no-cors probe (Jupyter sends no `Cross-Origin-Resource-Policy`). After a request that got nothing readable:
  1. `GET api` (simple CORS, no token; it needs no login and carries the allowed origin). Readable: the server allows
     this page. Then `GET api/status` with the token: unreadable → wrong token (`KernelAuth`); readable → the failed
     call's own error answer was unreadable (`KernelHTTPError`; for a lookup that may miss, e.g. this tab's stored
     kernel id, it counts as its 404).
  2. `GET api` unreadable: a no-cors probe from a worker served with `Cross-Origin-Embedder-Policy: credentialless`
     (`public/kernel-reach-worker.js`; the dev/preview servers and the pages build's service worker send that header):
     an opaque answer → origin not allowed (`KernelOrigin`), none → can't reach (`KernelUnreachable`). Where the
     worker can't run (a browser without COEP credentialless, a host that sends its own headers) the page can't tell:
     `KernelUnreachable` naming both causes.
  - Connect sends `GET api` before `POST api/kernels`: with another origin allowed, the preflight passes and the POST
    would start a kernel the page never learns about.

## Transport

1. `POST /api/kernels` (or reattach to a stored kernel id), then open `/api/kernels/<id>/channels`.
2. Bootstrap with a silent `execute_request` (`store_history: false`): `import sclab_web.kernel`; `hello` returns
   `{protocol, sclab_web, sclab, python}`. If the package is missing or its version differs from the app's, the app
   sends its own Python sources (`src/py/sclab_web/*.py`) into a private module and registers that instead.
3. Comm `target_name: "sclab_web"`. Messages (`comm_msg` data):
   - request `{id, method, params}`; reply `{id, ok, result | error}` (the same body as `rpc.dispatch`);
   - event `{id | null, event: BackendEvent}` (progress, log, memory).
   Binary payloads go in the message's `buffers`.
4. Cancel: `POST /api/kernels/<id>/interrupt` (KeyboardInterrupt, reply type `Cancelled`).
   Stop: `POST /api/kernels/<id>/restart`; pending calls reject with `Stopped`.
5. One kernel per app tab. A second tab on the same kernel gets a clear refusal, not shared state (below, "Running
   kernels and tabs").

## Differences from Pyodide (v1)

- Files: datasets are paths on the server (Jupyter contents API lists them). Upload, OPFS snapshots
  ("Keep in browser") are not in v1: those methods fail with `Unsupported`. Packages install into the kernel's own
  environment with its own manager (below, "Package installs"); which features may be installed is sclab's list, and
  `packages.offer` fails with `Unsupported`.
- S3 works, with the files moving between the bucket and the kernel machine and the credentials staying in the
  browser (below, "S3 with a kernel"). Not with a kernel: a `.zarr` in a bucket with credentials (read in place, one
  request per chunk), Save to S3 as `.zarr`, saving a browser copy (there is none).
- Saving (Export dialog, `state/serverSave.svelte.ts`): Destination "Server files | Download | S3", Server files the
  default. Server files: `dataset.save_server {path, fmt: 'h5ad' | 'zarr', replace}` writes the open dataset in place
  (gzip `.h5ad`, or a web `.zarr` folder as Save to S3 writes it); the path must resolve inside the root
  (`kernel._inside_root`); the write goes to a hidden `.part-<id>.<name>` sibling and takes the name when complete, so
  a failed or canceled write keeps the old file; a taken name needs `replace` (FileExistsError); a read-only folder is
  PermissionError, a full disk DiskFull. The dataset is then marked Saved (as after an S3 save). Download:
  `dataset.export_h5ad` is the kernel's temp `.h5ad` (`dataset.save_temp`) downloaded through the comm
  (`dataset.read_file`, 8 MB pieces; progress "Writing", then "Downloading"), dropped after; the browser holds the
  whole file before saving it (a warning above 2 GB). Excel: `result.xlsx_temp`, downloaded the same way.
- Attach Metadata's tables (`path` of the step is the absolute path the kernel opens; the History row shows it under
  the Jupyter root): picked in the Choose a table dialog's Server files (`table.server_file`, read in place), taken
  from this browser (uploaded in 8 MB chunks to the temp folder, then `table.adopt` keeps it as
  `.sclab/uploads/<name>`, "<name> (2)" when taken) or a URL / bucket (downloaded by the kernel, then adopted). Every
  table path (`table.preview` and the step's panel, run and actions) must resolve inside the root, symlinks and `..`
  included (`kernel._inside_root`); `hello` carries the `root`. Replayed in the browser, the path is not there: "Can't
  read <name> · No such file or directory".
- Memory meter: kernel RSS against the cgroup limit, else a JupyterHub spawner's `MEM_LIMIT`, else host memory.
- Every option the kernel's environment has installed is offered.
- If the kernel restarted, its data is gone: "The kernel was restarted and has no data", reopen from source.
- Several datasets stay in the kernel's memory at once (below); the browser holds one at a time, the others are
  "Not loaded" or "In browser" (an OPFS copy).

## Several datasets in the kernel

The host usually has room for more than one dataset: with a kernel, opening a dataset adds it to the kernel's memory
instead of replacing the open one, so datasets can be worked on side by side and merged without a save/restore round
trip (2026-12-10).

Registry (`sclab_web/rpc.py`): `State.datasets` maps a live id to its slot (`Live`: session, store, name, source,
max_barcodes); `State.active` is the id every other method acts on (`S.session`, `S.name`, ... delegate to it). Ids are
`<tag>-<n>`, the tag random per process, so a restarted kernel never reuses an id the page still holds. In the browser
(`environment != "kernel"`) the registry holds one slot, as before: Pyodide behaves as it did.

- `dataset.open` / `dataset.view` with a kernel add a slot and make it active (the previous one stays); `replace: true`
  (Reopen, Reopen as view) reads into the active slot, keeping its id. A failed read leaves the previous active.
  `snapshot.read` always replaces. Summaries carry `live_id` (the active id).
- `dataset.live` → `{active, datasets: [{id, name, bytes, lazy}]}`.
- `dataset.activate {id, workflow?}` → the summary; LookupError "<id> is not in memory" for an id it doesn't hold.
- `dataset.unload {ids}` → `{unloaded: [id, ...], bytes}` (gc after). `dataset.close` frees only the active one.
- Merge: an input's `key` may be a live id, read where it is (a View-only one: "<name> · Load the data into memory
  first"); `merge.stage` of a dataset that is not live stages it on the server (`merge.add_input`). `merge.create` adds
  the merge as a new live dataset; the live inputs stay.
- Merge columns (both backends, sclab `merge_datasets`, dev87): either join keeps the union of the obs columns, NA for
  the cells of an input without one (categorical stays categorical, int → `Int64`, bool → `boolean`, float keeps NaN,
  mixed types → strings). `merge.preview` → `columns_partial: {column: [value, ...]}`: the columns only some inputs
  have, each with the label values ("Value in sample") of those that have it, in input order; `{}` when none; never
  `original_barcode`. The dialog's preview, one muted line each: "cell_type · only in WT · missing for the others";
  more than 3: the first 3, then "· and N more" (expands the rest).

App (`src/lib/state/datasets.svelte.ts`, `LIVE_TEXT`): a record's `live` is its id in the kernel.

- Switcher rows in memory, the current one included: "In kernel · 1.1 GB"; a click switches at once
  (`dataset.activate`, toast "Switched to <name>"); other rows keep "Not loaded" (Load reads from the source).
- Row menu Unload ("Free kernel memory"; disabled on the current row: "Current dataset"): clean at once, toast
  "Unloaded <name> · 2.0 GB freed"; Modified asks "Unload <name>?" · "Changes since the last export are lost" (Cancel /
  Export… / Unload). Remove of a live row unloads it.
- Memory: the top bar meter's tooltip lists the datasets ("pbmc-12k 1.1 GB · Bladder 2.0 GB"); the size check counts
  the kernel's limit minus the live datasets ("In kernel" row, "Not enough kernel memory" when unloading would make
  room, Open stays enabled); an open, a load or a merge preview that needs more than is free asks "Not enough kernel
  memory" (`MemoryAskDialog.svelte`): "<name> needs about 6.2 GB · 2.4 GB free", a checklist of the other live datasets
  (size, " · Modified"; a checked Modified row: "Changes are lost · export first" with Export…), Cancel and "Unload and
  open" (merge: "Unload and preview"), enabled once the checked rows free enough: "Unload 2 and open · frees 4.1 GB".
- Merge: the live datasets are checked by default; the memory line uses the kernel's free memory.
- Kernel → browser with several live: only the current dataset moves; the confirm adds "2 other datasets stay in the
  kernel · 3.0 GB" and, per Modified one, "<name> has unsaved changes · they're lost if the kernel stops" with Export…
  (cancels the switch, that dataset becomes current, its Export dialog). The kernel is detached, not shut down
  (`KernelBackend.detach`); in the browser those rows show "In kernel", disabled ("Switch back to the kernel to
  open"). Connecting to the kernel again (the same server, the kernel id remembered in the tab) reattaches: the rows are
  live again; a dataset the kernel holds that no record knows (left by an earlier page, a reload, a restored tab, a
  kernel attached in Running kernels) is adopted: a row as the kernel has it (name, shape, its saved state), and with no
  dataset open the one used last there becomes current. A different kernel or a stop: they become "Not loaded".
- Kernel restart, Stop, or a lost kernel: every live dataset is lost, the rows "Not loaded" with the tooltip "Kernel
  data lost · Reopen the dataset".

## Switching backend with a dataset open

Default: move the dataset as a temporary `.h5ad`, not a replay (user decision 2026-12-08).

- The old backend writes the open dataset (results, History, stored selections in `uns`) to a temp `.h5ad`; a
  dataset not fully in memory is loaded first.
- Browser → kernel: the browser's existing h5ad export, uploaded through the Jupyter contents API in chunks to a
  temp folder on the server; the kernel opens it (`dataset.open` with `staged: {path, name}`).
- Kernel → browser: the kernel writes the file to a server temp folder; the browser downloads it through the comm
  (`dataset.read_file`, in pieces), size check against the browser limit first, then opens it like a local file.
- The dataset keeps its original source link, so "Reopen from source" still works afterwards.
- Temp files are deleted after the destination opened them (and on kernel shutdown); uploads count against the
  server's disk quota.
- The confirm shows the transfer size ("Move the dataset to the kernel · about X MB").
- Fallback when the transfer fails or the file is too large for the destination: reopen from source and replay
  History (`session.replay`), carrying stored selections with remapped ids; a source the destination can't reach
  means Export… first, then reopen without History.

As built (`src/lib/state/backendSwitch.svelte.ts`, `src/lib/backend/kernel/contents.ts`, `sclab_web/kernel.py`):

- `runtime.switchBackend` boots `to`, then `backendSwitch.request(from, to)` → `'switch' | 'cancel'` (the confirm,
  the move or the fallback run on `to` directly), then the takeover, then `backendSwitch.afterSwitch(to)` (summary,
  steps, results; or the dataset closed after Switch without it).
- Kernel methods: `dataset.save_temp` → `{path, bytes, name, source, max_barcodes, source_format}` (gzip, `sclab-web-tmp/<uuid>.h5ad`
  under the server root, not hidden: the contents API refuses hidden paths); `dataset.drop_temp {path}`;
  `dataset.read_file {path, offset, length}` → `{size, offset, n}` + the binary buffer `data` (a file under the
  server root, at most 64 MB per call);
  `dataset.server_file {path}` and `dataset.fetch_url {url, name?}` stage for `dataset.open`; `source.probe {url,
  timeout}`. Both backends: `dataset.origin`, `dataset.open {…, origin}` (the moved file's generated code still reads
  the original, with `format="zarr"` for a Zarr store whose name lacks .zarr: `source_format`), `selection.masks`. Kernels start with `path: ''` (cwd = server root; contents paths resolve there).
- Contents API (token in the `Authorization` header): listing `GET api/contents/<dir>?content=1`; upload `PUT` in
  8 MB base64 chunks (1, 2, …, -1; the folder made first; a failed or aborted upload deletes its partial file).
- Download (the move to the browser, a server source in the fallback): not Jupyter's `files/` (it answers no CORS
  preflight, so a cross-origin page could only reach it with the token in the URL) but the comm: `KernelBackend.download`
  calls `dataset.read_file` for 8 MB pieces in turn, so the kernel holds one piece at a time; progress after each
  ("Downloading from the server · X of Y MB"), Cancel stops before the next piece. The browser holds the whole file
  (it opens it next).
- Cross-origin, an error answer of the contents API is unreadable (no CORS headers): a full disk then reads as "the
  request failed · no readable answer", not DiskFull.
- Too large for the browser (the size verdict of the temp file against 4 GB): the verdict, then the fallback.
- URL probe: from the destination (kernel `source.probe`; the browser `fetch`), HEAD then a 1-byte GET where HEAD is
  refused, 4 s each; not reachable → Export… / Switch without it. S3 with credentials kept in this browser is probed
  and reopened from the kernel through presigned URLs (KernelBackend signs them; the new backend gets the credentials
  before the switch); its secret gone (a session-only connection after a reload) → not reachable, nothing probed. A
  Jupyter server file going to the browser is downloaded, size-checked, replayed.
- A replay that stops (a step fails, or sclab refuses it: "replayed with other params than recorded") lands on the
  data as it is in the destination; the failed step is a History attempt when it did not run.
- URLs the kernel reads (`dataset.fetch_url`, `dataset.fetch_files`, `source.probe`): checked on the first request and
  on every redirect (`kernel.py` `_open`). http(s) only, never https → http, at most 5 redirects. Without `trusted`
  only public addresses, and no `.zarr` (read in place, redirects unchecked; the refusal offers Python in this browser
  unless the app sends `browser: false`, on a page served by the Jupyter server). `trusted: true` (the user typed or
  picked the URL in the app): private addresses too, but no redirect from a public URL to a private one. A URL that
  came in a link is never `trusted`. Without `trusted` a redirect is followed only from an https URL on a listed host
  (`url-args.md` Redirects: huggingface.co, figshare.com, zenodo.org, github.com and subdomains); every hop must be a
  public host the app's reader doesn't block (`address.ts`), over https, resolving to public addresses; no hop's address
  is in any result or error. Refused: `HTTPError` "Can't download <name> · <detail>" (`wording.md`);
  the raw text ("Could not download …: <reason>") is in the traceback, so in the app's log only.

## S3 with a kernel

The browser signs short-lived URLs (SigV4 query auth); typed credentials never reach the kernel. Listing, the Connect
dialog, public buckets and every browser-side request (HEAD, listing, CreateMultipartUpload, Complete, Abort) are as in
the browser; only the bytes go through the kernel. Built in `src/lib/backend/kernel/s3.ts`, `client.ts` (stage,
s3.save / s3.resume / s3.discard, cancelUpload) and `sclab_web/kernel.py`.

- Presign: `presign(auth, url, method, KERNEL_PRESIGN_SECONDS = 3600)`, `X-Amz-Security-Token` for temporary
  credentials, UNSIGNED-PAYLOAD. A public bucket's object goes as a plain URL.
- Open: `dataset.fetch_url {url, name, key}` (one object) or `dataset.fetch_files {files: [{name, url, bytes?}],
  name, key}` (a 10x mtx folder: one presigned URL per file) stream to `sclab-web-tmp/<key>…` with progress
  "Downloading"; the size check is the usual one, against kernel memory. `key` is a browser-chosen hex id, so a
  second try continues the same file (Range) or skips the files done.
- Save: the kernel writes the open dataset (`dataset.save_temp`, progress "Writing"), then uploads it.
  Up to one part's size (16 MiB, as the browser's): `s3.put_object {path, url, content_type, base, total}`. Above:
  the browser creates the multipart upload, signs `PART_BATCH = 8` UploadPart URLs per `s3.put_parts {path,
  part_size, parts: [{n, url}], base, total}` call (the kernel's shell thread runs one call at a time, so the
  browser drives the batches), gets `{parts: [{n, etag}], failed}` back, and completes or aborts. Progress
  "Uploading". Only files under `sclab-web-tmp/` go out.
- A PUT is retried 3 times after a dropped connection or a transient 5xx; an answer sent before the body is read (an
  expired link, a refusal) is heard, not taken for a network loss. Proxies as urllib's (`*_proxy`, `no_proxy`).
- Expired link: signed again once, silently, and the transfer continues (a download from where it stopped, an upload
  from the failed part). Expired again: `LinkExpired` ("Download link expired" · "Retry to continue") or an upload
  failure of kind `link` ("Upload link expired · Retry to continue", Retry continues the same multipart upload). The
  kernel can't reach the host: `Unreachable` ("The kernel can't reach host:port" · "Check the kernel machine's
  network or proxy"; Retry, Cancel). Other failures keep the browser path's texts (credentials, missing object,
  access denied, quota, network lost → Resume).
- Cancel: the multipart upload is aborted and the kernel's running PUT interrupted; while the kernel still writes, the
  upload never starts. While uploading, the tab signs the parts: the job card says "Keep this tab open until the
  upload finishes" and leaving the page asks first (beforeunload).
- Presigned URLs are secrets too. They go into kernel call params and nowhere else: History and the recorded source
  keep the plain object URL (and the `s3` location); Python strips the query from every URL it puts in an error or a
  log (`scrub_urls`; error replies of every method are scrubbed, tracebacks included, exceptions raised `from None`);
  KernelBackend redacts errors of S3 transfers again; the session log (errors, events, output) and the bug report cut
  `X-Amz-*` values (`redact`). Tested by `check:kernel-s3` (grep of the log, bug report, History, source, toasts,
  console and the kernel's output for `X-Amz-`, `Signature` and the secrets, failures included) and
  `tests/py/test_kernel_s3.py`.

## JupyterLab and a notebook on the app's kernel

- Optional extra `sclab-web[lab]` (JupyterLab ≥ 4). JupyterLab's own server extension enables itself (its
  `jupyter_server_config.d` file), so `sclab-web` serves Lab at `{base_url}lab` next to `{base_url}sclab/`; `--help`
  says so. `server.lab_url()` reports it (enabled and linked) in the page's profile as `lab` (a path on the page's
  origin; `profile.ts` drops anything else).
- The kernel menu (top bar, kernel mode, same-origin profile only): Open in JupyterLab (`<lab>/tree/<dataset folder>`,
  a new tab) and Open a notebook on this kernel. Without Lab both are disabled ("JupyterLab isn't installed on the
  server"). Hidden in the browser and for a cross-origin kernel: there Lab's URL would need the token (the token never
  goes in a URL).
- Binding: the app writes `<dataset>-live.ipynb` next to the dataset (`-live-2`, `-live-3` when taken; never
  overwrites; `PUT api/contents`, nbformat 4, first cell `from sclab_web import live` / `adata = live.adata()`), then
  `POST api/sessions {path, type: notebook, kernel: {id: <the app's kernel>}}`. Lab finds the session by path and
  joins that kernel. The tab is opened blank first (popup blockers), then pointed at the notebook.
- `sclab_web.live` (kernel side; reads only the rpc state of the package the app registered last): `adata(id=None)`
  (the active dataset's AnnData, the app's own object; "Set layer roles first" while roles are pending),
  `session(id)`, `datasets()`, `note(text)` (a sclab History entry "Changed outside the app" through
  `Processor.append_to_step_history`, so it is in the dataset's own history, not a web-side row), `check()`.
- Other clients: the app's socket sees their iopub. A `status: busy` whose parent is another session's
  `execute_request` → "Kernel busy · notebook running"; the app's calls are held (not sent; "Waiting for the
  notebook") until idle (or `GET api/kernels/<id>` says idle, polled every 2 s while held). Cancel while held asks
  "Cancel <step>? · This also interrupts the notebook's running cell" (Keep running / Cancel both: held calls rejected
  unsent, kernel interrupted). A restart by another client (the old kernel's `shutdown_reply` with `restart`, or a
  parentless `status: starting`) → "The notebook restarted the kernel", then the data-lost path.
- Changed outside the app: IPython `pre_run_cell` / `post_run_cell` hooks (the app's own code runs silent and skips
  them). Fingerprints of each dataset (shape; obs/var columns: dtype + hash of head/tail values; obsm/layers/X:
  identity, shape, dtype, nnz, a sample digest; obsp/uns keys) are taken before a cell when an app call ran since
  (a flag set per app call: no cost per call), compared after it. A difference adds the History entry (params:
  `changes` "obs +2 columns (cluster2, score) · obsm +X_new · X unchanged", `notebook`), clears the app's caches for
  the dataset and sends the `outside` event; the app re-reads the summary and steps and toasts "<dataset> changed in
  the notebook · refreshed". The app also calls `live.check` when the notebook goes idle. History shows the row with
  an amber icon and "Not reproducible · the notebook's code isn't recorded"; the generated code has
  `# Changed outside the app (<notebook>) · not recorded`; replay stops there.
- Tests: `tests/py/test_live_notebook.py`, `tests/py/test_lab.py`, `test:kernel-lab` (fake Jupyter),
  `check:kernel-lab` (a real server with Lab: `node scripts/kernel-env.mjs --lab --venv $TMPDIR/lab-venv`).

## Later

- Setup 2: https/wss only (browsers block plain-http remote hosts from an https page); SSH tunnel = setup 1.
- Setup 4 leftovers: the deployment repo (image with the wheel and sclab; Z2JH values: default_url, mem_limit,
  culling); spawn progress inside the app; per-user subdomains checked.
- Server-side workspace replaces "Keep in browser" (a reattached kernel's datasets are adopted with name, shape and
  saved state; their source, plot and views are not recorded).
- Package installs: conda packages (`conda/mamba install`; pip into the conda env today), pixi's non-default
  environments (`pixi add` writes the default feature), upgrades from the UI (`upgrade` is in the protocol, no button).

## Running kernels and tabs

A tab keeps its kernel id in sessionStorage. The kernel's comm has one owner (`sclab_web.kernel._Bridge`, check and
change under one lock: of two tabs opening at once the first wins, the second gets `refused`).
- Reload: reattaches and takes the comm over (its own page left it). Restored tab (reopen closed tab, back/forward: the
  same id, navigation `back_forward` or `navigate`): reattaches; it takes the comm over when no socket is open on the
  kernel (`connections` 0 in `GET api/kernels/<id>`: the comm left open belongs to a page that is gone). A page restored
  from the back/forward cache reloads. A duplicated tab while the first is connected: refused, it forgets the id and
  starts its own kernel (or attaches a free one), never takes silently.
- Datasets: the app adopts what a reattached kernel holds (`dataset.live` carries `n_obs`, `n_vars`, `done`,
  `base_hist`, `saved_hist`, `unsaved`; the app's export calls `dataset.mark_saved`).
- Settings → Backend → Running kernels (`ui/settings/RunningKernels.svelte`, `state/kernels.svelte.ts`, words in
  `state/kernelsText.ts`): `GET api/kernels`; each idle kernel is asked what it holds by a silent `execute_request` on a
  socket and session of its own, no code, one user expression (`status_json()`: owner, datasets, memory, culling), the
  parent's username `sclab-web-probe` (the owning tab ignores it as a notebook's code). Busy kernels are not asked. A
  kernel without sclab_web answers None: counted ("2 other kernels on this server"), not listed. An answer is reused
  while the kernel's `last_activity` stays where the probe left it (a probe moves Jupyter's idle clock once).
- Attach (free): the tab's comm closes (its kernel keeps running), the new kernel's datasets are adopted. Take over:
  `comm_open` with `takeover`; the kernel closes the old comm with `{reason: "moved"}`: that tab dims, "This kernel
  moved to another tab", Take it back / Start new kernel, and forgets the stored id. Shut down another tab's kernel:
  `release_json('shutdown')` first (its comm closes with `{reason: "shutdown"}`: "Kernel shut down from another tab"),
  then `DELETE api/kernels/<id>`.
- On start without a kernel, free sclab kernels are offered ("Attach to a running kernel?") before a new one starts.
- Culling: `MappingKernelManager.cull_idle_timeout` (sclab-env `start.sh --cull HOURS`, `cull_connected=False`); the
  server extension passes it to kernels as `SCLAB_WEB_CULL_IDLE` / `SCLAB_WEB_CULL_INTERVAL`, `hello` and the status
  report it: the list's header, the amber countdown of a free kernel, and "Kernel shut down after 2 h idle" when this
  tab's kernel is gone after that long without a message.
- Tests: `tests/py/test_kernel_attach.py`, `test:kernel-attach` (fake Jupyter), `check:kernel-attach` (a real server).

## Package installs

Settings → Packages and a step's "Install and run" install sclab's optional features into the kernel's own environment
with that environment's manager. Built in `sclab_web/pkginstall.py` (registered by `kernel.register()`),
`state/packages.svelte.ts`, `state/kernelRestart.svelte.ts`, `ui/settings/{InstallDialog,KernelInstallCard,RestartDialog}`.

- Detection (`pkgmgr.detect_package_manager`, `hello().package_manager`: `{kind, exe, prefix, reason?}`) picks the
  route; the target is always the kernel's interpreter (`sys.executable`, `sys.prefix`):

  | kind | runs | notes |
  |---|---|---|
  | uv (uv's pyvenv.cfg, uv on PATH) | `uv pip install --python <python> …` | |
  | conda (conda-meta) | `<python> -m pip install …` | pip into the conda env, as the copyable command always said |
  | pixi (`<project>/.pixi/envs/<env>`) | `pixi add --pypi --manifest-path <project>/pixi.toml …` | edits the manifest (the confirm says so); pyproject.toml when there is no pixi.toml |
  | pip (a venv with pip) | `<python> -m pip install …` | |
  | user (read-only env, pip's user site on) | `<python> -m pip install --user …` | only after "Install for my user" |

- `packages.plan {feature | packages: [requirement], upgrade?, user?}` → `{ok, custom, packages, kind, route, refusal,
  reason, command, tool, target: {path, how}, manifest?, project?, user?}`: nothing runs. `command` is the exact command as a shell line (paths under
  home as `~/…`), shown and copyable in every case. Refusals: `external` (PEP 668 EXTERNALLY-MANAGED: "This Python is
  managed by the system · use a virtual environment or ask the administrator"), `readonly-user` (site-packages or the
  scripts folder not writable by the server's user, pip's user site on: "The environment is read-only · install into
  your home folder instead" + "Install for my user"), `readonly` ("… · ask the administrator to add it to the image";
  a venv has no user site), `none` (no manager found: "Can't install from the app · <reason>"), and for a custom
  requirement `disabled` (`SCLAB_WEB_NO_CUSTOM_INSTALLS`: "Plugin installs turned off on this server") and
  `unsupported` (pixi can't tell the name).
- `packages.install {feature | packages: [requirement], upgrade?, user?}`: the same plan, then the manager as a subprocess
  (argv, never a shell; its own process group; stdin closed; PIP_NO_INPUT, no progress bars, no colour; Jupyter/Hub
  tokens removed from its environment; git limited to `https`). Each output line is a `log` event of the call (in
  URLs, credentials and query strings replaced: `https://***@host/…?***`, plugins.md §8). `packages` holds one custom requirement (plugins.md §8: a name or spec, `git+https:`, an https
  wheel or archive, a path, `-e` folder); anything else (another option, several, `http:`) fails with
  `BadRequirement` before anything runs. Exit code ≠ 0: `InstallFailed` with the manager's last error line. Timeouts:
  30 min in all, 10 min without output. Cancel = the kernel's interrupt (KernelBackend.cancelInstall, only while the
  install is the call the kernel runs): SIGTERM then SIGKILL to the manager's process group, `Cancelled`.
- After an install: a user install's site folder is added to `sys.path`; for a feature, the session is rebuilt
  (`rpc.packages_installed`) so step options flip from "not installed"; the app reads `packages.list` again. For a
  custom requirement the plugins are reloaded (`plugins.reload`, plugins.md §8), which rebuilds the steps too; the
  result adds `custom: true`, `dist` and `reload`.
  `{installed, version, changed: {dist: version}, restart: [dist]}`: `restart` lists changed distributions whose
  modules the kernel had imported already: "Installed · restart the kernel to use it" + Restart kernel.
- Restart kernel asks first: no dataset → Restart; a source the kernel can read again (a server file, a URL, S3 while
  this browser has the credentials) → "Restart and replay" (restart, reopen, replay History: the Stop restore job) or
  "Restart only"; no source → "Save…" (the Save dialog) or "Restart anyway". Restart only / anyway: "Kernel data lost ·
  Reopen the dataset" + Reopen, locked as after a restart on its own.
- Which features: sclab's optional features (`sclab.features()`) whose pip packages work alone (not rpy2 /
  anndata2ri: R); `rpc.S.installable` in the kernel, so step options and steps offer "Install and run" there too
  (the confirm first). Tests: `tests/py/test_pkginstall.py` (uv and pip venvs under $TMPDIR, local wheels, no
  network: success, failure, PEP 508, not writable, already imported, cancel), `test:kernel-ui`, `check:kernel` §10 (a
  real kernel on a throwaway uv venv installs a local wheel).
