# Kernel backends

How sclab-web runs Python outside the browser. Status: v1 in progress (setups 1 and 3 below).

## Setups

| # | Setup | App served by | Python runs in | Origin | Auth |
|---|---|---|---|---|---|
| 1 | Localhost server | any static host (pages) | user's `jupyter server` | cross-origin | token header |
| 2 | Remote HTTPS server (later) | any static host | remote Jupyter Server | cross-origin, https/wss only | token header, maybe a proxy login |
| 3 | Local app | `sclab-web` command (Jupyter server extension) | the same server | same origin | Jupyter cookie + XSRF |
| 4 | Hosted multi-user (later) | JupyterHub user server, or a static host | one isolated server per user | same origin (or configured) | hub OAuth |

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

## Connection profile

```ts
interface KernelProfile {
  baseUrl: string;            // 'http://localhost:8888/' or the same-origin base_url
  auth: { kind: 'token'; token: string } | { kind: 'cookie' };  // cookie: same origin, X-XSRFToken from _xsrf
  sameOrigin: boolean;
  kernelName?: string;        // default 'python3'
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
5. One kernel per app tab. A second tab on the same kernel gets a clear refusal, not shared state.

## Differences from Pyodide (v1)

- Files: datasets are paths on the server (Jupyter contents API lists them). Upload, OPFS snapshots
  ("Keep in browser"), packages.install and S3 are not in v1: those methods fail with `Unsupported`.
- Memory meter: kernel RSS against the cgroup limit, else host memory.
- Every option the kernel's environment has installed is offered.
- If the kernel restarted, its data is gone: "The kernel was restarted and has no data", reopen from source.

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
- Kernel methods: `dataset.save_temp` → `{path, bytes, name, source, max_barcodes}` (gzip, `sclab-web-tmp/<uuid>.h5ad`
  under the server root, not hidden: the contents API refuses hidden paths); `dataset.drop_temp {path}`;
  `dataset.read_file {path, offset, length}` → `{size, offset, n}` + the binary buffer `data` (a file under the
  server root, at most 64 MB per call);
  `dataset.server_file {path}` and `dataset.fetch_url {url, name?}` stage for `dataset.open`; `source.probe {url,
  timeout}`. Both backends: `dataset.origin`, `dataset.open {…, origin}` (the moved file's generated code still reads
  the original), `selection.masks`. Kernels start with `path: ''` (cwd = server root; contents paths resolve there).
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
  refused, 4 s each; not reachable → Export… / Switch without it. S3 with credentials kept in this browser is not
  reachable from the kernel (v1); a Jupyter server file going to the browser is downloaded, size-checked, replayed.
- A replay that stops (a step fails, or sclab refuses it: "replayed with other params than recorded") lands on the
  data as it is in the destination; the failed step is a History attempt when it did not run.

## Later

- Setup 2: https/wss only (browsers block plain-http remote hosts from an https page); SSH tunnel = setup 1.
- Setup 4: JupyterHub (OAuth, per-user servers, spawn progress through the hub API), deployment image.
- S3 in kernel mode: the browser signs short-lived URLs; typed credentials never reach the kernel.
- Server-side workspace replaces "Keep in browser"; reattach after reload.
- Package installs into the kernel use the environment's own manager: `hello()` reports
  `package_manager: {kind: 'uv' | 'conda' | 'pixi' | 'pip' | 'none', exe, prefix, reason?}` (pixi env, conda-meta,
  uv's pyvenv.cfg, `python -m pip`; 'none' for an externally managed system Python). Installs then run
  `uv pip install --python <exe>`, `conda/mamba install`, `pixi add`, or `pip install` accordingly.
