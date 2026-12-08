// Attach Metadata with a big table on the real Python backend (public/pyodide/, booted as smoke-node.mjs does; replies
// through MEMFS files as the worker): times and wasm memory of each call the app makes, in the app's order
// (TableField.svelte, StepPanel / steps.svelte.ts):
//   upload  the table written into uploads/ (worker table.upload)
//   preview table.preview without a key column (the field: first rows, key column guessed, match line)
//   panel   step.panel_state with path and on (the Key column and Columns checklist)
//   repanel step.panel_state again (a later refresh: a param edited)
//   run     step.run (sclab's add_metadata reads the table itself)
//   after   step.panel_state after the run
// Memory: "heap" is the wasm buffer (only grows: the high-water mark so far), "live" the bytes malloc'd after the call.
// Synthetic data only: scripts/gen-attach-big.py writes a 10x raw h5 (500,000 droplets) and a per-barcode QC
// .csv.gz (1.7 M rows x 15 columns, about 34 MB) whose barcodes include the dataset's.
//   node scripts/check-attach-big.mjs <raw.h5> <table.csv.gz> [max_barcodes=50000]
import { readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { rpcReply } from './pyfiles.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const [data, tablePath, cap = '50000'] = process.argv.slice(2);
if (!data || !tablePath) {
  console.error('usage: node scripts/check-attach-big.mjs <raw.h5> <table.csv.gz> [max_barcodes]');
  process.exit(2);
}
const base = join(root, 'public/pyodide') + '/';
const manifest = JSON.parse(readFileSync(base + 'manifest.json', 'utf8'));
const t0 = performance.now();
const lap = (w) => console.log(`[${((performance.now() - t0) / 1000).toFixed(1)} s] ${w}`);
const assert = (ok, w) => {
  if (!ok) throw new Error(`FAILED: ${w}`);
  console.log(`ok · ${w}`);
};
const { loadPyodide } = await import(pathToFileURL(base + 'pyodide.mjs').href);
const py = await loadPyodide({ indexURL: base, lockFileURL: base + 'sclab-lock.json', packageBaseUrl: base });
await py.loadPackage(manifest.packages, { messageCallback: () => {} });
const dir = '/home/pyodide/sclab_web';
py.FS.mkdirTree(dir);
for (const f of readdirSync(join(root, 'src/py/sclab_web')).filter((f) => f.endsWith('.py')))
  py.FS.writeFile(`${dir}/${f}`, readFileSync(join(root, 'src/py/sclab_web', f), 'utf8'));
await py.runPythonAsync('import sclab, sclab_web');
lap('sclab ' + py.runPython('sclab.__version__'));

const call = async (method, params = {}) => {
  const res = JSON.parse(await rpcReply(py, method, params));
  if (!res.ok) throw Object.assign(new Error(`${method}: ${res.error.type}: ${res.error.message}`), { type: res.error.type });
  return res.result;
};
const MB = (b) => `${(b / 2 ** 20).toFixed(0)} MB`;
const heap = () => py._module.HEAPU8.buffer.byteLength;
const live = () => {
  const m = py._module;
  const p = m._malloc(64);
  try {
    m._mallinfo(p);
    return (m._sbrk(0) >>> 0) - new Uint32Array(m.HEAPU8.buffer, p, 10)[8];
  } finally {
    m._free(p);
  }
};
const rows = [];
/** one phase: its time, the heap high-water mark and live bytes after it */
const phase = async (name, fn) => {
  const h0 = heap();
  const a = performance.now();
  const r = await fn();
  const s = (performance.now() - a) / 1000;
  rows.push({ name, s, heap: heap(), grew: heap() - h0, live: live() });
  lap(`${name}: ${s.toFixed(2)} s · heap ${MB(heap())}${heap() > h0 ? ` (+${MB(heap() - h0)})` : ''} · live ${MB(live())}`);
  return r;
};

await call('packages.offer', { optional: manifest.optional ?? {} });
await call('env.info');
py.FS.mkdirTree('/data');
const path = `/data/${basename(data)}`;
py.FS.writeFile(path, readFileSync(data));
const info = await call('dataset.inspect', { path });
const s = await phase('open', () => call('dataset.open', { path, name: basename(data), max_barcodes: info.can_cap_barcodes ? Number(cap) : null }));
lap(`${s.name}: ${s.n_obs} x ${s.n_vars}`);

const STEP = 'attach_metadata';
const name = basename(tablePath);
const rel = `uploads/${name}`;
const bytes = readFileSync(tablePath);
await phase('upload', async () => {
  py.FS.mkdirTree(`${py.FS.cwd()}/uploads`);
  py.FS.writeFile(`${py.FS.cwd()}/uploads/${name}`, new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
});
const pv = await phase('preview', () => call('table.preview', { path: rel, on: null, key: null, target: 'obs' }));
lap(`preview: ${pv.columns.length} columns · ${pv.n_rows} rows · on ${pv.on} · ${pv.matched} of ${pv.total} ${pv.noun} matched`);
assert(pv.on === 'barcode' && pv.matched === s.n_obs, 'key column guessed: barcode, every cell matched');
const pv2 = await phase('preview on', () => call('table.preview', { path: rel, on: pv.on, key: null, target: 'obs' }));
assert(pv2.matched === s.n_obs, 'preview with the key column');
const params = { path: rel, on: pv.on };
const st = await phase('panel', () => call('step.panel_state', { step: STEP, params }));
const cols = st.params.columns.options.map((o) => o[1]);
lap(`panel: reason ${st.reason} · ${cols.length} columns offered`);
assert(cols.length === pv.columns.length - 1, 'Columns: every column but the key');
await phase('repanel', () => call('step.panel_state', { step: STEP, params: { ...params, overwrite: false } }));
const r = await phase('run', () => call('step.run', { step: STEP, params }));
assert(r.entry.status === 'success', 'attach_metadata ran');
const added = r.summary.obs.map((o) => o.name ?? o);
assert(cols.every((c) => added.includes(c)), 'every table column is in obs');
assert(r.entry.params.path === rel, `History records the table's path (${r.entry.params.path})`);
await phase('after', () => call('step.panel_state', { step: STEP, params }));

console.log('\nphase      time      heap after  heap grew  live after');
for (const x of rows) console.log(`${x.name.padEnd(10)} ${x.s.toFixed(2).padStart(6)} s  ${MB(x.heap).padStart(9)}  ${MB(x.grew).padStart(9)}  ${MB(x.live).padStart(9)}`);
const flow = rows.filter((x) => !['open', 'upload'].includes(x.name)).reduce((a, x) => a + x.s, 0);
console.log(`table flow total ${flow.toFixed(1)} s · heap high-water ${MB(heap())}`);
// ---------- the shared parse (rpc._read_table_shared) gives sclab's read_table frames; the preview agrees with a whole read
const py1 = (code) => JSON.parse(py.runPython(`import json, sclab_web.rpc as r\n${code}`));
py.runPython(`
import pandas as pd, sclab_web.rpc as r
from sclab.preprocess._add_metadata import match_metadata
def same_read(path, on):
    """the shared frame and sclab's own read: equal (values and dtypes), or the same error"""
    try:
        a = r._read_table_shared(path, on)
    except Exception as e:
        a = ('error', type(e).__name__, str(e))
    try:
        b = r._read_table(path, on)
    except Exception as e:
        b = ('error', type(e).__name__, str(e))
    if isinstance(a, tuple) or isinstance(b, tuple):
        return a == b
    return bool(a.equals(b) and list(a.columns) == list(b.columns) and list(map(str, a.dtypes)) == list(map(str, b.dtypes)) and a.index.equals(b.index))
def whole_preview(path, on, key=None, target='obs'):
    """table.preview as before (one whole read; no rows): the reference"""
    t = r._read_table(path)
    cols = [str(c) for c in t.columns]
    if on is None or on not in cols:
        keys = r._table_keys(r.S.adata, key, target)
        hits = [int(t[c].dropna().astype(str).isin(keys).sum()) for c in t.columns]
        best = max(range(len(hits)), key=lambda i: (hits[i], -i))
        on = cols[best] if hits[best] else cols[0]
    out = {'columns': cols, 'n_rows': len(t), 'on': on, 'matched': None, 'problem': None}
    try:
        out['matched'] = int(match_metadata(r.S.adata, r._read_table(path, on), on, key, target)[2].sum())
    except (KeyError, ValueError) as e:
        out['problem'] = r._table_error(e, path)
    return out
`);
assert(py1(`json.dumps([same_read('${rel}', None), same_read('${rel}', 'barcode')])`).every(Boolean), 'big table: shared frames equal read_table(path) and read_table(path, on)');
const cells = py1('json.dumps([str(x) for x in r.S.adata.obs_names[:400]])');
const up = (file, text) => {
  py.FS.writeFile(`${py.FS.cwd()}/uploads/${file}`, typeof text === 'string' ? new TextEncoder().encode(text) : text);
  return `uploads/${file}`;
};
const filler = (n) => Array.from({ length: n }, (_, i) => `x${i},NOPE${i},${i}`).join('\n');
const gz = (await import('node:zlib')).gzipSync;
const cases = {
  zeros: up('zeros.csv', 'id,barcode,v\n' + cells.slice(0, 50).map((c, i) => `${String(i).padStart(3, '0')},${c},${i}`).join('\n') + '\n'),
  implicit: up('implicit.csv', 'barcode,v\n' + cells.slice(0, 50).map((c, i) => `r${i},${c},${i}`).join('\n') + '\n'),
  bom: up('bom.csv', '﻿barcode,v\n' + cells.slice(0, 50).map((c, i) => `${c},${i}`).join('\n') + '\n'),
  quoted: up('quoted.csv', 'barcode,note\n' + cells.slice(0, 50).map((c, i) => `${c},"line ${i}\nnext"`).join('\n') + '\n'),
  dup: up('dup.csv', 'barcode,g\n' + [...cells.slice(0, 50), cells[0], cells[1]].map((c, i) => `${c},g${i % 3}`).join('\n') + '\n'),
  late: up('late.csv.gz', gz('other,barcode,n\n' + filler(250_000) + '\n' + cells.map((c, i) => `y${i},${c},${i}`).join('\n') + '\n')),
  header: up('header.csv', 'barcode,v\n'),
  tsv: up('tab.tsv', 'v\tbarcode\n' + cells.slice(0, 50).map((c, i) => `${i}\t${c}`).join('\n') + '\n'),
  txtgz: up('tab.txt.gz', gz('barcode\tflag\n' + cells.slice(0, 50).map((c, i) => `${c}\t${i % 2 ? 'True' : 'False'}`).join('\n') + '\n')),
  blank: up('blank.csv', 'barcode,v\n' + cells.slice(0, 20).map((c, i) => `${c},${i}`).join('\n') + '\n,99\n,98\n'),
};
for (const [what, p] of Object.entries(cases)) {
  const pv = await call('table.preview', { path: p, on: null, key: null, target: 'obs' });
  const ref = py1(`json.dumps(whole_preview('${p}', None))`);
  const got = { columns: pv.columns, n_rows: pv.n_rows, on: pv.on, matched: pv.matched, problem: pv.problem };
  assert(JSON.stringify(got) === JSON.stringify(ref), `${what}: preview as a whole read ${JSON.stringify(got)}${JSON.stringify(got) === JSON.stringify(ref) ? '' : ` want ${JSON.stringify(ref)}`}`);
  const ons = [null, ...pv.columns, 'nope'];
  assert(py1(`json.dumps([same_read('${p}', o) for o in ${JSON.stringify(ons).replace(/null/g, 'None')}])`).every(Boolean), `${what}: shared frames equal read_table for on in ${JSON.stringify(ons)}`);
  for (const on of pv.columns) {
    const a = await call('table.preview', { path: p, on, key: null, target: 'obs' });
    const b = py1(`json.dumps(whole_preview('${p}', ${JSON.stringify(on)}))`);
    assert(a.matched === b.matched && a.problem === b.problem && a.n_rows === b.n_rows, `${what}: preview on ${on}: ${a.matched ?? a.problem}`);
  }
}
const miss = await call('table.preview', { path: 'uploads/none.csv', on: null }).then(() => null, (e) => e);
assert(miss && miss.type === 'ValueError' && /No such file or directory$/.test(miss.message), `no file: ${miss?.message}`);
const bad = up('bad.csv.gz', 'not gzip');
const badE = await call('table.preview', { path: bad, on: null }).then(() => null, (e) => e);
const badRef = py1(`
try:
    r._read_table('${bad}')
    out = None
except Exception as e:
    out = r._table_error(e, '${bad}')
json.dumps(out)`);
assert(badE && badE.message.endsWith(badRef), `not gzip: ${badE?.message} (read_table: ${badRef})`);

console.log('ATTACH BIG OK');
