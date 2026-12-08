// Attach Metadata with a big table on the real Python backend (public/pyodide/, booted as smoke-node.mjs does; replies
// through MEMFS files as the worker): times and wasm memory of each call the app makes, in the app's order
// (TableField.svelte, StepPanel / steps.svelte.ts):
//   download   the table fetched from a local http server and written into uploads/ as the worker's table.upload does
//              (streamed, progress per chunk, then one buffer into MEMFS)
//   preview    table.preview without a key column (the field: key column guessed, match line)
//   panel      step.panel_state with path and on (the Key column and Columns checklist: sclab's own read)
//   repanel    step.panel_state again (a param edited)
//   key change table.preview with another key column, then back (the Key column select)
//   run        step.run (sclab's add_metadata)
//   after      step.panel_state after the run
// Then: table.preview's progress events and Cancel (the interrupt set from the progress hook, as the worker's buffer),
// sclab's frames vs the shared parse, and the preview vs a whole read on small edge tables (key column with zeros,
// index column, BOM, quoted newlines, duplicates, matches only far down, header only, .tsv, .txt.gz, blank keys).
// Memory: "heap" is the wasm buffer (only grows: the high-water mark so far), "live" the bytes malloc'd after the call.
// Synthetic data only: scripts/gen-attach-big.py writes a 10x raw h5 (500,000 droplets) and a per-barcode QC .csv.gz
// (1.7 M rows x 15 columns, about 34 MB) whose barcodes include the dataset's.
//   python scripts/gen-attach-big.py <dir> [rows=1700000] [droplets=500000]     (numpy, pandas, h5py)
//   node scripts/check-attach-big.mjs <dir>/synthetic_raw_feature_bc_matrix.h5 <dir>/bam_qc_per_barcode.csv.gz [max_barcodes=50000]
import { createReadStream, readdirSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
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
const server = createServer((req, res) => {
  res.writeHead(200, { 'Content-Length': statSync(tablePath).size, 'Content-Type': 'application/gzip' });
  createReadStream(tablePath).pipe(res);
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const url = `http://127.0.0.1:${server.address().port}/${name}`;
let events = 0;
await phase('download', async () => {
  // worker.ts uploadTable: fetch, chunks with progress, one buffer, MEMFS
  const res = await fetch(url);
  const total = Number(res.headers.get('Content-Length'));
  const chunks = [];
  let done = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done: end, value } = await reader.read();
    if (end) break;
    chunks.push(value);
    done += value.byteLength;
    events++;
  }
  assert(done === total, `downloaded ${MB(done)} (${events} chunks)`);
  const bytes = new Uint8Array(done);
  let at = 0;
  for (const c of chunks) {
    bytes.set(c, at);
    at += c.byteLength;
  }
  py.FS.mkdirTree(`${py.FS.cwd()}/uploads`);
  py.FS.writeFile(`${py.FS.cwd()}/uploads/${name}`, bytes);
});
server.close();
// table.preview's progress: the worker's hook (rpc.set_progress), here counted
const progress = [];
const rpc = py.pyimport('sclab_web.rpc');
rpc.set_progress((label, done, total) => progress.push([label, Number(done), Number(total)]));
const pv = await phase('preview', () => call('table.preview', { path: rel, on: null, key: null, target: 'obs' }));
lap(`preview: ${pv.columns.length} columns · ${pv.n_rows} rows · on ${pv.on} · ${pv.matched} of ${pv.total} ${pv.noun} matched`);
const lines = (await import('node:zlib')).gunzipSync(readFileSync(tablePath)).reduce((n, b) => n + (b === 10), 0) - 1; // no quoted newlines in the synthetic table
assert(pv.on === 'barcode' && pv.matched === s.n_obs && pv.n_rows === lines && !('rows' in pv), `key column guessed: barcode, every cell matched, ${lines} rows, no first rows`);
const reading = progress.filter((p) => p[0] === 'Reading table');
assert(reading.length > 3 && reading.every((p) => p[2] === statSync(tablePath).size && p[1] <= p[2]), `progress "Reading table": ${reading.length} events in bytes of the file`);
const params = { path: rel, on: pv.on };
const st = await phase('panel', () => call('step.panel_state', { step: STEP, params }));
const cols = st.params.columns.options.map((o) => o[1]);
lap(`panel: reason ${st.reason} · ${cols.length} columns offered`);
assert(cols.length === pv.columns.length - 1, 'Columns: every column but the key');
await phase('repanel', () => call('step.panel_state', { step: STEP, params: { ...params, overwrite: false } }));
await phase('key change', async () => {
  const a = await call('table.preview', { path: rel, on: 'cell_call', key: null, target: 'obs' });
  assert(a.matched === null && /keys appear more than once in table column 'cell_call'/.test(a.problem), `key cell_call: ${a.problem}`);
  const b = await call('table.preview', { path: rel, on: 'barcode', key: null, target: 'obs' });
  assert(b.matched === s.n_obs, 'key barcode again: every cell matched');
});
const r = await phase('run', () => call('step.run', { step: STEP, params }));
assert(r.entry.status === 'success', 'attach_metadata ran');
const added = r.summary.obs.map((o) => o.name ?? o);
assert(cols.every((c) => added.includes(c)), 'every table column is in obs');
assert(r.entry.params.path === rel, `History records the table's path (${r.entry.params.path})`);
await phase('after', () => call('step.panel_state', { step: STEP, params }));
const cached = () => py.runPython("import sclab_web.rpc as r\nnext(s for s in r.S.session.processor.steps.values() if hasattr(s, 'clear_cache'))._cache[1] is not None");
assert(cached() === true, 'the run does not free the parsed table (sclab keeps it for the panel)');
const live0 = live();
await phase('release', () => call('table.release'));
assert(cached() === false && live() < live0 - 20 * 2 ** 20, `table.release frees it (live ${MB(live0)} -> ${MB(live())})`);
await phase('repanel after release', () => call('step.panel_state', { step: STEP, params }));
assert(cached() === true, 'the next panel refresh reads it again');
await call('table.release');

console.log('\nphase      time      heap after  heap grew  live after');
for (const x of rows) console.log(`${x.name.padEnd(10)} ${x.s.toFixed(2).padStart(6)} s  ${MB(x.heap).padStart(9)}  ${MB(x.grew).padStart(9)}  ${MB(x.live).padStart(9)}`);
const at = (n) => rows.find((x) => x.name === n).s;
console.log('shim (dev58) for reference: preview 4.9 s · panel 4.5 s · repanel 1.75 s · run 4.2 s · heap high-water 858 MB');
console.log(`match line after ${(at('download') + at('preview')).toFixed(1)} s · Columns list after ${(at('download') + at('preview') + at('panel')).toFixed(1)} s · heap high-water ${MB(heap())}`);

// ---------- Cancel: the interrupt lands between chunks of the preview's read; the next call works
const buf = new Uint8Array(new SharedArrayBuffer(1));
py.setInterruptBuffer(buf);
rpc.set_progress((label) => {
  if (label === 'Reading table') buf[0] = 2; // SIGINT, as the client's cancel
});
const c0 = performance.now();
const cancelled = await call('table.preview', { path: rel, on: null, key: null, target: 'obs' }).then(() => null, (e) => e);
assert(cancelled?.type === 'Cancelled', `Cancel during the read: ${cancelled?.type} after ${((performance.now() - c0) / 1000).toFixed(2)} s`);
buf[0] = 0;
rpc.set_progress(undefined);
const again = await call('table.preview', { path: rel, on: 'barcode', key: null, target: 'obs' });
assert(again.matched === s.n_obs, 'after Cancel: the preview works');
rpc.destroy();
// ---------- the step's parse (sclab 0.5.0.dev59+ AttachMetadata._table) gives read_table's frames; the preview agrees with a whole read
const py1 = (code) => JSON.parse(py.runPython(`import json, sclab_web.rpc as r\n${code}`));
py.runPython(`
import pandas as pd, sclab_web.rpc as r
from sclab.preprocess._add_metadata import match_metadata, read_table
_read_table = read_table
step = next(s for s in r.S.session.processor.steps.values() if hasattr(s, 'clear_cache'))
def same_read(path, on):
    """the step's parsed table and read_table: equal (values and dtypes), or the same error"""
    try:
        a = step._table(path, on)
    except Exception as e:
        a = ('error', type(e).__name__, str(e))
    try:
        b = _read_table(path, on)
    except Exception as e:
        b = ('error', type(e).__name__, str(e))
    if isinstance(a, tuple) or isinstance(b, tuple):
        return a == b
    return bool(a.equals(b) and list(a.columns) == list(b.columns) and list(map(str, a.dtypes)) == list(map(str, b.dtypes)) and a.index.equals(b.index))
def whole_preview(path, on, key=None, target='obs'):
    """table.preview as before (one whole read; no rows): the reference"""
    t = _read_table(path)
    cols = [str(c) for c in t.columns]
    if on is None or on not in cols:
        keys = r._table_keys(r.S.adata, key, target)
        hits = [int(t[c].dropna().astype(str).isin(keys).sum()) for c in t.columns]
        best = max(range(len(hits)), key=lambda i: (hits[i], -i))
        on = cols[best] if hits[best] else cols[0]
    out = {'columns': cols, 'n_rows': len(t), 'on': on, 'matched': None, 'problem': None}
    try:
        out['matched'] = int(match_metadata(r.S.adata, _read_table(path, on), on, key, target)[2].sum())
    except (KeyError, ValueError) as e:
        out['problem'] = r._table_error(e, path)
    return out
`);
assert(py1(`json.dumps([same_read('${rel}', None), same_read('${rel}', 'barcode')])`).every(Boolean), 'big table: the step\'s table equals read_table(path) and read_table(path, on)');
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
  assert(py1(`json.dumps([same_read('${p}', o) for o in ${JSON.stringify(ons).replace(/null/g, 'None')}])`).every(Boolean), `${what}: the step\'s table equals read_table for on in ${JSON.stringify(ons)}`);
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
from sclab.preprocess._add_metadata import read_table
try:
    read_table('${bad}')
    out = None
except Exception as e:
    out = r._table_error(e, '${bad}')
json.dumps(out)`);
assert(badE && badE.message.endsWith(badRef), `not gzip: ${badE?.message} (read_table: ${badRef})`);

console.log('ATTACH BIG OK');
