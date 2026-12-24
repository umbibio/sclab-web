# sclab-web

A browser app for [sclab](../sclab): single-cell analysis that runs Python (Pyodide) in a Web
Worker, with no server. Desktop only.

## Setup

Needs Node >=18.3, enforced by npm (`engine-strict`); the Vite 8 toolchain itself needs 20.19+ or 22.12+.

```bash
npm install
npm run build:pyodide   # self-hosted Pyodide + sclab bundle -> public/pyodide/ (~71 MB)
npm run dev             # http://localhost:5173
```

`build:pyodide` builds the sclab wheel from the `develop` branch of `../sclab` (a clean
`git archive`, so uncommitted changes are left out), installs it with micropip under node,
and freezes the result to `public/pyodide/sclab-lock.json`. The first run needs network
(PyPI and cdn.jsdelivr.net). Options: `--ref <git ref>`, `--sclab-repo <path>`,
`--wheel <file.whl>`.

- `?backend=mock`: UI without Python (fake boot, mock dataset and step panels). Add `&batches=1` for a dataset with a
  batch column (workflow slots with `when = "has_batches"` join the row), `&hang=1` for a Cancel that never lands.
  A `.zarr` folder or URL opens in view only: a name with `big` is too large to load, any other fits (Load reads
  1.8 GB in about 6 s); `&loadfail=1` makes that load fail halfway.
- `npm run smoke [file.h5ad]`: checks the Python RPC layer on the bundle under node.
- `npm run smoke:zarr`: the Zarr view-only path (open lazily, color by gene, Cancel, load) on a synthetic store;
  `URL=1` also reads it over HTTP (needs JSPI in node).
- `npm run smoke:demo [dist]`: a built deploy's example datasets (`node scripts/deploy-pages.mjs --dry-run` first)
  served over HTTP: demo.json, each file's bytes and sha256, opened in Pyodide and through the kernel's download.
- `?demo=<id>`: opens that example dataset of the deploy at startup (docs/contracts/examples-ui.md).
- `node scripts/measure-qc.mjs <raw.h5>`: load → QC time and peak wasm memory.

## Kernel backend (PyPI package `sclab-web`)

Python can also run in a Jupyter kernel instead of Pyodide (design: docs/contracts/kernel-backends.md).

```bash
npm run kernel:env      # .venv-kernel/: sclab (from ../sclab at the pinned ref) + this package, editable
npm run build:kernel    # kernel-only web build -> src/py/sclab_web/static/ (no public/pyodide)
.venv-kernel/bin/sclab-web              # Jupyter Server + the app at /sclab/ (--port, --ip, --no-browser, --notebook-dir)
npm run test:py         # pytest: real kernel + comm round trip, server extension, package manager detection
uv build --wheel        # after build:kernel: the wheel with the web build inside
```

With JupyterLab installed (`pip install "sclab-web[lab]"`, or `node scripts/kernel-env.mjs --lab`), the same server
serves Lab at `/lab`. The app's kernel menu (top bar) then has Open in JupyterLab and Open a notebook on this kernel
(`<dataset>-live.ipynb`, `from sclab_web import live; adata = live.adata()`, sharing the app's kernel); design in
docs/contracts/kernel-backends.md ("JupyterLab and a notebook on the app's kernel"). End-to-end check:
`npm run check:kernel-lab -- --venv <venv with the lab extra>`.

### Run on JupyterHub

Install the `sclab-web` wheel into the single-user environment (the image the spawner starts). Its server extension is
enabled on install; each user's own server then serves the app at `/user/<name>/sclab/` (named servers:
`/user/<name>/<server>/sclab/`), signed in through the Hub. No token in the browser, no extra origin or proxy setup.

```python
# jupyterhub_config.py
c.Spawner.default_url = '/sclab/'   # open the app when a server starts (users can still go to /lab)
c.Spawner.mem_limit = '16G'         # optional: the memory meter uses the cgroup limit, else this
```

Settings → Backend shows "your JupyterHub server" with a link to the Hub control panel. If the Hub session ends, the
app offers Sign in (the kernel and its data are kept); if the Hub stops the server (culling, control panel), it offers
Start server (the data is gone; reopen it from its source). Leave `allow_websocket_cookie_auth` at its default (on).

```bash
npm run hub:env && npm run build:kernel && npm run check:hub   # end-to-end check against a real local JupyterHub
```

## Plugins

Third-party packages add steps through a `sclab_web.plugins` entry point; Settings → Packages lists them. Writing one:
[docs/contracts/plugins.md](docs/contracts/plugins.md); example: `examples/plugins/sclab-celltypist` (CellTypist,
kernel only).

## Layout

| Path | |
|---|---|
| `src/lib/backend/protocol.ts` | Messages between the app and Python: methods, events, errors |
| `src/lib/backend/backend.ts` | The `Backend` interface (Pyodide worker now, Jupyter kernel later) |
| `src/lib/backend/pyodide/` | Web Worker and its client: boot, requests, Cancel, Stop |
| `src/lib/backend/mock.ts` | Backend without Python, for UI work |
| `src/py/sclab_web/rpc.py` | Python side: one handler per method, calls sclab |
| `docs/contracts/` | Contracts agreed with sclab (step schema, `panel_state`) |

**Cancel** sets Pyodide's interrupt buffer (a `SharedArrayBuffer`), so the running Python raises
`KeyboardInterrupt`. It needs cross-origin isolation: the dev server sends COOP/COEP headers,
and static hosting uses `coi-serviceworker`. **Stop** terminates the worker and boots a new one;
the app then reopens the dataset.

## License

AGPL-3.0-or-later. See `LICENSE`.
