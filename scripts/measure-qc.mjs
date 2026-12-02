// Measure load -> QC in Pyodide (node, V8) on one raw 10x h5 file: time and peak wasm
// memory (the wasm heap never shrinks, so its size is the high-water mark). One file per
// process so peaks don't mix. Uses the self-hosted bundle (public/pyodide/).
//
//   node scripts/measure-qc.mjs <file.h5> [min_counts=50] [max_barcodes]
import { readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const base = join(root, 'public/pyodide') + '/';
const manifest = JSON.parse(readFileSync(base + 'manifest.json', 'utf8'));
const [file, minCounts = '50', maxBarcodes = ''] = process.argv.slice(2);
if (!file) throw new Error('usage: node scripts/measure-qc.mjs <file.h5> [min_counts] [max_barcodes]');

const { loadPyodide } = await import(pathToFileURL(base + 'pyodide.mjs').href);
const py = await loadPyodide({ indexURL: base, lockFileURL: base + 'sclab-lock.json', packageBaseUrl: base });
await py.loadPackage(manifest.packages, { messageCallback: () => {} });
await py.runPythonAsync('import sclab');
const wasm = () => py._module.HEAPU8.buffer.byteLength;
const rss = () => process.memoryUsage().rss;
const out = { file: basename(file), file_mb: 0, wasm_after_import_mb: wasm() / 2 ** 20 };

const bytes = readFileSync(file);
out.file_mb = bytes.byteLength / 2 ** 20;
py.FS.mkdirTree('/data');
py.FS.writeFile(`/data/${basename(file)}`, bytes);
py.globals.set('PATH', `/data/${basename(file)}`);
py.globals.set('MIN_COUNTS', Number(minCounts));
py.globals.set('MAX_BARCODES', maxBarcodes ? Number(maxBarcodes) : null);
out.max_barcodes = maxBarcodes ? Number(maxBarcodes) : null;
try {
  const r = await py.runPythonAsync(`
import time, json, h5py
from sclab.io import read_adata
from sclab.preprocess import qc
res = {}
with h5py.File(PATH, "r") as f:
    res["shape_in_file"] = [int(x) for x in f["matrix/shape"][()]]  # genes x barcodes
t = time.perf_counter(); adata = read_adata(PATH, **({'max_barcodes': MAX_BARCODES} if MAX_BARCODES else {})); res["read_s"] = round(time.perf_counter() - t, 1)
res["after_read"] = {"n_obs": adata.n_obs, "n_vars": adata.n_vars, "nnz": int(adata.X.nnz)}
t = time.perf_counter(); qc(adata, min_counts=MIN_COUNTS); res["qc_s"] = round(time.perf_counter() - t, 1)
res["after_qc"] = {"n_obs": adata.n_obs, "n_vars": adata.n_vars, "nnz": int(adata.X.nnz)}
json.dumps(res)`);
  Object.assign(out, JSON.parse(r), { ok: true });
} catch (e) {
  out.ok = false;
  out.error = String(e.message ?? e).split('\n').filter(Boolean).slice(-2).join(' | ');
  if (process.env.TRACE) console.error(String(e.message ?? e));
}
out.peak_wasm_mb = Math.round(wasm() / 2 ** 20);
out.node_rss_mb = Math.round(rss() / 2 ** 20);
out.file_mb = +out.file_mb.toFixed(1);
console.log(JSON.stringify(out));
