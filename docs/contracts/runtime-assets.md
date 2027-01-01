# Runtime assets from another address

Optional. A build can load the Pyodide engine and the package files from a shared asset host, so that each deployed
build carries only the app's code and the two JSON files. Without the settings, everything comes from the build's own
`pyodide/`.

## Build settings

| variable | folder holding |
|---|---|
| `VITE_SCLAB_ENGINE_URL` | `pyodide.mjs`, `pyodide.asm.mjs`, `pyodide.asm.wasm`, `python_stdlib.zip` of one Pyodide version |
| `VITE_SCLAB_PACKAGES_URL` | every file `sclab-lock.json` names (the wheels), in one flat folder |

- Each is an absolute `https://…/` folder URL (`http` for local use), without query or fragment. Anything else fails
  the build. Each is optional: an unset one means the build's own `pyodide/`.
- `manifest.json` and `sclab-lock.json` always come from the build's `pyodide/`: they differ per build.
  A manifest's `optional.<feature>` is `{packages, bytes, files}`: the download beyond boot, and its bytes per lock
  package (`files`), so that the viewer counts a package two features share once. Builds without `files` count all of
  `bytes`.
- With both set, `dist/pyodide/` holds only those two files. With one set, it holds everything.
- The kernel build (`npm run build:kernel`) ignores them.

```sh
VITE_SCLAB_ENGINE_URL=https://assets.example.test/pyodide/314.0.7/ \
VITE_SCLAB_PACKAGES_URL=https://assets.example.test/packages/ \
npm run build
```

## What the host must hold

`node scripts/engine-files.mjs [--bundle public/pyodide] [--out files.json]`, after `npm run build:pyodide`:

```json
{
  "pyodide": "314.0.7",
  "sclab": "0.5.0.dev129",
  "files": [
    { "name": "pyodide.mjs", "group": "core", "bytes": 17931, "sha256": "…" },
    { "name": "numpy-….whl", "group": "packages", "bytes": 123, "sha256": "…" }
  ]
}
```

`name` is the file in the bundle folder. `core` goes under the engine address, `packages` into the packages address.

- **Version key:** `pyodide` (also `manifest.json` `pyodide`, from `node_modules/pyodide`). The engine folder of a
  build must hold exactly that version, so put it in the path (`…/pyodide/<version>/`). The app refuses another
  version.
- **Never replace a file with other bytes:** builds already deployed still name it, and their lock's sha256 would no
  longer match. A same-named file with another sha256 is an error to stop at. Upload a build's files before the build
  itself; keep old files while old builds are served.

## Headers the host must send

The page is cross-origin isolated (COOP `same-origin` with COEP `credentialless`, or `require-corp` through the
service worker where `credentialless` is missing). The app's requests to the host are CORS requests without
credentials.

| header | value | on |
|---|---|---|
| `Access-Control-Allow-Origin` | `*` (or the requesting origin, with `Vary: Origin`) | every file |
| `Cross-Origin-Resource-Policy` | `cross-origin` | every file |
| `Content-Type` | `text/javascript` | `.mjs` (a module import is refused otherwise) |
| `Content-Type` | `application/wasm` | `.wasm` (streaming compile) |

Files never change under a name, so a long `Cache-Control` (`public, max-age=31536000, immutable`) fits. Serve them
directly, without redirects.

The app keeps the files in Cache Storage by sha256, not by URL, so builds and addresses share them. The wheels are
checked against the lock's sha256 as they are fetched. The engine's `.mjs` files are imported and cannot be checked:
the host is as trusted as the app's own.

## Checks

- `node scripts/test-runtime-bases.mjs`: which address each file comes from, the cache, the file list.
- `node scripts/smoke-assets.mjs`: a build with both settings, served from two local origins; boot, a step, an
  optional feature, run in node.
