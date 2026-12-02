# sclab-web

A browser app for [sclab](../sclab): single-cell analysis that runs Python (Pyodide) in a Web
Worker, with no server. Desktop only.

## Setup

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
- `npm run smoke [file.h5ad]`: checks the Python RPC layer on the bundle under node.
- `node scripts/measure-qc.mjs <raw.h5>`: load → QC time and peak wasm memory.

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
