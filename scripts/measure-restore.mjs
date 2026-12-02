// Restore-point timings in Pyodide (node, V8), for the Stop/restore design:
//   replay from source: read -> QC -> Preprocess -> PCA -> Neighbors (sclab.preprocess functions,
//   default params, as the dashboard's to_code calls them);
//   snapshot after PCA and after Neighbors: write_h5ad to MEMFS (uncompressed, as an OPFS copy
//   would hold it), then read_h5ad back.
// OPFS itself isn't available in node: the OPFS copy (MEMFS bytes -> sync access handle) comes
// on top, measured separately in the browser.
//
//   node scripts/measure-restore.mjs <raw.h5 | file.h5ad> [min_counts=50]
import { readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const base = join(root, 'public/pyodide') + '/';
const manifest = JSON.parse(readFileSync(base + 'manifest.json', 'utf8'));
const [file, minCounts = '50'] = process.argv.slice(2);
if (!file) throw new Error('usage: node scripts/measure-restore.mjs <file> [min_counts]');

const { loadPyodide } = await import(pathToFileURL(base + 'pyodide.mjs').href);
const py = await loadPyodide({ indexURL: base, lockFileURL: base + 'sclab-lock.json', packageBaseUrl: base });
await py.loadPackage(manifest.packages, { messageCallback: () => {} });
await py.runPythonAsync('import sclab');
const wasmMb = () => Math.round(py._module.HEAPU8.buffer.byteLength / 2 ** 20);
globalThis.wasmMb = wasmMb;

py.FS.mkdirTree('/data');
py.FS.mkdirTree('/snap');
py.FS.writeFile(`/data/${basename(file)}`, readFileSync(file));
py.globals.set('PATH', `/data/${basename(file)}`);
py.globals.set('MIN_COUNTS', Number(minCounts));
const out = { file: basename(file) };
try {
  const r = await py.runPythonAsync(`
import time, json, os, js
from anndata import read_h5ad
from sclab.io import read_adata
from sclab.preprocess import qc, preprocess, pca, neighbors
res = {"replay_s": {}, "snapshot": {}}
def lap(k, fn):
    t = time.perf_counter(); fn(); res["replay_s"][k] = round(time.perf_counter() - t, 1)
def snap(tag, adata):
    p = f"/snap/{tag}.h5ad"
    t = time.perf_counter(); adata.write_h5ad(p); w = time.perf_counter() - t
    size = os.path.getsize(p)
    t = time.perf_counter(); b = read_h5ad(p); r = time.perf_counter() - t
    del b
    os.remove(p)
    res["snapshot"][tag] = {"write_s": round(w, 1), "read_s": round(r, 1), "mb": round(size / 2**20),
                            "shape": [adata.n_obs, adata.n_vars], "wasm_mb": js.wasmMb()}
box = {}
lap("read", lambda: box.__setitem__("a", read_adata(PATH)))
a = box["a"]
lap("qc", lambda: qc(a, min_counts=MIN_COUNTS))
res["after_qc"] = [a.n_obs, a.n_vars]
lap("preprocess", lambda: preprocess(a))
lap("pca", lambda: pca(a))
snap("after_pca", a)
lap("neighbors", lambda: neighbors(a))
snap("after_neighbors", a)
res["replay_s"]["total"] = round(sum(v for k, v in res["replay_s"].items()), 1)
res["peak_wasm_mb"] = js.wasmMb()
json.dumps(res)`);
  Object.assign(out, JSON.parse(r), { ok: true });
} catch (e) {
  out.ok = false;
  out.error = String(e.message ?? e).split('\n').filter(Boolean).slice(-3).join(' | ');
  out.peak_wasm_mb = wasmMb();
}
console.log(JSON.stringify(out));
