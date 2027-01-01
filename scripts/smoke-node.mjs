// Node smoke test of the Python RPC layer on the self-hosted bundle (public/pyodide/):
// boots like the worker does, then calls the RPC methods. Optional: a dataset to open.
//
//   node scripts/smoke-node.mjs [path/to/data.h5ad]
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { rpcReply, takeBuffers } from './pyfiles.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const base = (process.env.SMOKE_BUNDLE ? resolve(process.env.SMOKE_BUNDLE) : join(root, 'public/pyodide')) + '/';
const manifest = JSON.parse(readFileSync(base + 'manifest.json', 'utf8'));
const t0 = performance.now();
const lap = (what) => console.log(`[${((performance.now() - t0) / 1000).toFixed(1)} s] ${what}`);

const { loadPyodide } = await import(pathToFileURL(base + 'pyodide.mjs').href);
// the lock as contents, as the worker passes it (it reads the lock first, for the runtime cache)
const lock = JSON.parse(readFileSync(base + 'sclab-lock.json', 'utf8'));
const py = await loadPyodide({ indexURL: base, lockFileContents: lock, packageBaseUrl: base });
await py.loadPackage(manifest.packages, { messageCallback: () => {} });
lap('packages loaded');
const dir = '/home/pyodide/sclab_web';
py.FS.mkdirTree(dir);
const pydir = join(root, 'src/py/sclab_web');
for (const f of readdirSync(pydir).filter((f) => f.endsWith('.py'))) py.FS.writeFile(`${dir}/${f}`, readFileSync(join(pydir, f), 'utf8'));
await py.runPythonAsync('import sclab, sclab_web');
lap('import sclab');

const call = async (method, params = {}) => {
  const res = JSON.parse(await rpcReply(py, method, params));
  if (!res.ok) throw new Error(`${method}: ${res.error.type}: ${res.error.message}\n${res.error.traceback ?? ''}`);
  return res.result;
};
const mb = () => `${(py._module.HEAPU8.buffer.byteLength / 2 ** 20).toFixed(0)} MB wasm`;

await call('packages.offer', { optional: manifest.optional ?? {} });
console.log('env.info', await call('env.info'));
console.log('debug.sleep', await call('debug.sleep', { seconds: 0.2 }));
// no dataset open yet: the app reads which workflows this Python has before it sends one (a choice it lacks: Standard)
{
  const wl = await call('workflow.list');
  if (wl.active !== null || !wl.builtin.some((w) => w.key === 'standard')) throw new Error(`workflow.list without a dataset: ${JSON.stringify({ active: wl.active, keys: wl.builtin.map((w) => w.key) })}`);
  console.log('workflow.list without a dataset:', wl.builtin.map((w) => w.key).join(', '));
  // the Workflows page with no data: the installed steps (labels, params) from the registry; a built-in reads
  const ex = await call('workflow.extra', { all: true });
  const qc = ex.find((st) => st.name === 'qc');
  if (!qc || qc.label === 'qc' || !qc.params.length) throw new Error(`workflow.extra without a dataset: ${ex.map((st) => st.name).join(', ')}`);
  const dr = await call('workflow.draft', { key: 'standard' });
  if (dr.issues.some((q) => /not installed/.test(q.message))) throw new Error(`workflow.draft without a dataset: ${JSON.stringify(dr.issues)}`);
  console.log('workflow.extra without a dataset:', ex.length, 'steps');
}

const data = process.argv[2];
if (data) {
  py.FS.mkdirTree('/data');
  const path = `/data/${basename(data)}`;
  py.FS.writeFile(path, readFileSync(data));
  const info = await call('dataset.inspect', { path });
  console.log('inspect', JSON.stringify(info));
  const s = await call('dataset.open', { path, name: basename(data), max_barcodes: info.can_cap_barcodes ? 50_000 : null });
  lap(`dataset.open (${mb()})`);
  console.log(`${s.name}: ${s.n_obs} x ${s.n_vars}, X ${s.x_dtype}${s.x_sparse ? ' sparse' : ''} (${s.x_name ?? 'X'})`);
  console.log(`layers: ${s.layers.join(', ')} | obsm: ${s.obsm.map((o) => `${o.key}(${o.width})`).join(', ')}`);
  console.log(`obs: ${s.obs.length} columns | history: ${s.history.map((h) => h.step).join(' → ') || '(none)'}`);
  // the lineage record (sclab.lineage; docs/contracts/datasets-page.md): read_adata made it with the file's sha256 and the
  // name sent; an entry's record written back; save as. Then a table's columns (the column picker)
  const lin = (await call('lineage.read', { refresh: true })).record;
  const sha = createHash('sha256').update(readFileSync(data)).digest('hex');
  if (!/^cs1:[0-9a-f]{64}$/.test(lin?.content_signature) || lin.sources[0]?.file_sha256 !== sha || lin.sources[0]?.file_name !== basename(data) || !['counts', 'X'].includes(lin.signature_layer)) throw new Error(`lineage.read: ${JSON.stringify(lin)}`);
  const entryId = 'urn:uuid:00000000-0000-4000-8000-0000000000aa';
  const w = (await call('lineage.write', { record: { ...lin, id: entryId } })).record;
  if (w.id !== entryId || w.content_signature !== lin.content_signature) throw new Error(`lineage.write: ${JSON.stringify(w)}`);
  const sa = (await call('lineage.save_as', { name: 'smoke' })).record;
  // sclab dev97: save_as fills steps, the History entries since the record was made (null: none)
  const hist = (await call('dataset.summary')).history;
  const saSteps = sa.derived_from[0]?.steps;
  const madeAt = lin.content_history[0]?.step;
  const from = madeAt == null ? 0 : madeAt + 1;
  const wantSteps = from <= hist.length - 1 ? JSON.stringify([from, hist.length - 1]) : 'null';
  if (sa.id === entryId || sa.derived_from[0]?.id !== entryId || sa.activity.type !== 'save_as' || JSON.stringify(saSteps && [saSteps.from, saSteps.to]) !== wantSteps) throw new Error(`lineage.save_as: ${JSON.stringify(sa)}`);
  const sig = lin;
  py.FS.mkdirTree('/tables');
  await py.runPythonAsync("from sclab_web import rpc as _r\nimport pandas as _pd\n_a = _r._adata()\n_n = min(50, _a.n_obs)\n_pd.DataFrame({'barcode': list(_a.obs_names[:_n]), 'smoke_label': ['T'] * _n}).to_csv('/tables/t.csv', index=False)");
  const tc = await call('table.columns', { path: '/tables/t.csv' });
  if (tc.matched !== Math.min(50, s.n_obs) || tc.columns.map((c) => c.name).join() !== 'smoke_label' || tc.columns[0].in_dataset) throw new Error(`table.columns: ${JSON.stringify(tc)}`);
  lap(`lineage ${sig.content_signature.slice(0, 16)}… (${sig.signature_layer}), file ${sha.slice(0, 12)}…, written, saved as; table.columns ${tc.matched}/${tc.total}`);
  const steps = await call('steps.list');
  console.log('steps', steps.map((x) => `${x.order}:${x.name}[${x.category}]${x.available ? '' : ' (unavailable)'}`).join(' '));
  const de = await call('step.panel_state', { step: 'differential_expression', params: { method: 'pseudobulk_deseq2' } });
  console.log('panel DE deseq2: needs', JSON.stringify(de.needs), '| install', JSON.stringify(de.install), '| reason', de.reason);
  const ps = await call('step.panel_state', { step: 'qc' });
  console.log('panel qc', JSON.stringify(Object.fromEntries(Object.entries(ps.params).map(([k, v]) => [k, v.value]))), '| unavailable:', ps.unavailable, '| reason:', ps.reason, '| estimate:', JSON.stringify(ps.estimate));
  if (process.env.RUN !== '0' && !s.history.length) {
    // live = allocated bytes (dlmalloc mallinfo, as worker.ts liveBytes); the wasm buffer only grows (high-water mark)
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
    const MBs = (b) => `${(b / 2 ** 20).toFixed(0)} MB`;
    for (const step of ['qc', 'preprocess', 'pca']) {
      if (step === 'preprocess') {
        const est = (await call('step.panel_state', { step })).estimate;
        const hvg = (await call('step.panel_state', { step, params: { subset_hvg: true } })).estimate;
        await call('step.panel_state', { step, params: { subset_hvg: false } });
        console.log(`preprocess estimate: ${MBs(est.memory_bytes)} extra (${est.basis}) | subset_hvg: ${MBs(hvg.memory_bytes)} (${hvg.basis})`);
      }
      const l0 = live();
      const b0 = py._module.HEAPU8.buffer.byteLength;
      const r = await call('step.run', { step, params: {} });
      const b1 = py._module.HEAPU8.buffer.byteLength;
      lap(`${step}: ${r.summary.n_obs} x ${r.summary.n_vars} (${mb()}) | live before ${MBs(l0)}, buffer ${MBs(b0)} -> ${MBs(b1)}${b1 > b0 ? `, peak extra >= ${MBs(b1 - l0)}` : ' (no growth: peak under the old high-water mark)'}`);
    }
    const nb = await call('step.panel_state', { step: 'neighbors' });
    console.log('panel neighbors: unavailable', nb.unavailable, '| reason', nb.reason, '| estimate', JSON.stringify(nb.estimate));
    const sizes = (b) => Object.entries(b).map(([k, v]) => `${k}:${v.length}`).join(' ');
    await call('plot.coords', { data_key: 'X_pca', x: 0, y: 1 });
    console.log('plot.coords buffers', sizes(takeBuffers(py)));
    // 3D: a third component (the 3D plot); 1D: one component on both axes (the 1D plot's variable)
    const c3 = await call('plot.coords', { data_key: 'X_pca', x: 0, y: 1, z: 2 });
    const b3 = takeBuffers(py);
    if (!b3.z || b3.z.length !== c3.n || !c3.z_range) throw new Error(`plot.coords z: ${sizes(b3)} ${JSON.stringify(c3)}`);
    console.log('plot.coords 3D buffers', sizes(b3), 'z_range', JSON.stringify(c3.z_range));
    await call('plot.coords', { data_key: 'X_pca', x: 3, y: 3 });
    const b1 = takeBuffers(py);
    if (b1.x.length !== c3.n || b1.x.some((v, i) => v !== b1.y[i])) throw new Error('plot.coords 1D: x and y differ');
    console.log('plot.coords 1D buffers', sizes(b1));
    try {
      await call('plot.coords', { data_key: 'metadata', x: 'total_counts', y: 'n_genes_by_counts', z: 0 });
      throw new Error('plot.coords: z on metadata should fail');
    } catch (e) {
      if (!/A third axis needs an embedding/.test(String(e))) throw e;
    }
    takeBuffers(py);
    const pe = await call('estimate.pipeline', { after: 'qc' });
    console.log('pipeline after qc: peak', pe.peak_bytes, 'at', pe.peak_step, '| heap', pe.heap_bytes, '|', pe.steps.map((x) => `${x.step}:${x.memory_bytes}`).join(' '));
    py.FS.mkdirTree('/snap');
    await call('snapshot.write', { path: '/snap/p.h5ad' });
    const back = await call('snapshot.read', { path: '/snap/p.h5ad' });
    console.log(`snapshot round trip: ${back.n_obs} x ${back.n_vars}, history ${back.history.map((h) => h.step).join(' → ')}`);
    // a stored copy in a folder on this computer (mirrors the worker's folder path, storage/place.ts): snapshot.write's
    // MEMFS file read a slice at a time into a createWritable (never one buffer), then back from the File a slice at a
    // time into MEMFS and read by Python
    {
      const { mkdtempSync } = await import('node:fs');
      const { tmpdir } = await import('node:os');
      const { build } = await import('vite');
      const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'folder-smoke-'));
      await build({ configFile: false, root, logLevel: 'warn', build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/folder-smoke.entry.ts'), formats: ['es'], fileName: 'mods' } } });
      const FC = await import(pathToFileURL(join(out, 'mods.js')).href);
      let slices = 0;
      /** a folder's file handle as the worker uses it: getFile, createWritable (the data replaced on close) */
      const fileHandle = (name) => ({
        kind: 'file',
        name,
        data: new Uint8Array(),
        mtime: 1,
        async getFile() {
          return new File([this.data], this.name, { lastModified: this.mtime });
        },
        async createWritable() {
          const parts = [];
          return {
            write: async (b) => (slices++, parts.push(new Uint8Array(b))),
            close: async () => ((this.data = new Uint8Array(Buffer.concat(parts))), this.mtime++),
            abort: async () => {},
          };
        },
      });
      const dirH = {
        kind: 'directory',
        kids: new Map(),
        async getFileHandle(n, o = {}) {
          if (!this.kids.has(n) && !o.create) throw Object.assign(new Error('not found'), { name: 'NotFoundError' });
          if (!this.kids.has(n)) this.kids.set(n, fileHandle(n));
          return this.kids.get(n);
        },
        async removeEntry(n) {
          this.kids.delete(n);
        },
        async *entries() {
          yield* this.kids.entries();
        },
        async *keys() {
          yield* this.kids.keys();
        },
      };
      const w = await FC.writeFolderCopy(dirH, 'ds-smoke-d1', FC.memfsSource(py.FS, '/snap/p.h5ad'), { name: 'smoke: copy', n_obs: back.n_obs, n_vars: back.n_vars, source: null });
      const copy = await FC.folderCopyFile(dirH, 'ds-smoke-d1');
      const want = createHash('sha256').update(py.FS.readFile('/snap/p.h5ad')).digest('hex');
      const got = createHash('sha256').update(new Uint8Array(await copy.arrayBuffer())).digest('hex');
      if (got !== want || w.file !== 'smoke- copy (d1).h5ad') throw new Error(`folder copy differs: ${w.file} ${got} ${want}`);
      const listed = await FC.listFolderCopies(dirH);
      if (listed.length !== 1 || listed[0].name !== 'smoke: copy' || listed[0].changed) throw new Error(`folder listing: ${JSON.stringify(listed)}`);
      await FC.blobToMemfs(py.FS, copy, '/snap/from-folder.h5ad', 64 * 1024);
      const fromFolder = await call('snapshot.read', { path: '/snap/from-folder.h5ad' });
      py.FS.unlink('/snap/from-folder.h5ad');
      if (fromFolder.n_obs !== back.n_obs || fromFolder.history.length !== back.history.length) throw new Error('folder round trip differs');
      console.log(`folder copy round trip ok: ${w.file}, ${(copy.size / 2 ** 20).toFixed(2)} MB in ${slices} write(s), read back in 64 KB slices: ${fromFolder.n_obs} x ${fromFolder.n_vars}`);
    }
    // .h5ad export (mirrors the worker's datasetExportH5ad): MEMFS file -> bytes -> unlink; then the bytes reopen as the same dataset
    const keys = () =>
      JSON.parse(
        py.runPython(`
import json, sclab_web.rpc as r
a = r.S.adata
json.dumps({"shape": list(a.shape), "obs": sorted(map(str, a.obs.columns)), "var": sorted(map(str, a.var.columns)), "obsm": sorted(map(str, a.obsm.keys())), "layers": sorted(map(str, a.layers.keys())), "uns": sorted(map(str, a.uns.keys()))})`),
      );
    const keysBefore = keys();
    py.FS.mkdirTree('/export');
    await call('dataset.export_h5ad', { path: '/export/dataset.h5ad' });
    const exported = py.FS.readFile('/export/dataset.h5ad');
    py.FS.unlink('/export/dataset.h5ad');
    if (py.FS.analyzePath('/export/dataset.h5ad').exists) throw new Error('export file not freed');
    lap(`export_h5ad: ${(exported.byteLength / 2 ** 20).toFixed(2)} MB, obsm ${keysBefore.obsm.join(',')}, uns ${keysBefore.uns.join(',')}`);
    if (process.env.SMOKE_EXPORT_OUT) writeFileSync(process.env.SMOKE_EXPORT_OUT, exported);
    py.FS.writeFile('/snap/exported.h5ad', exported);
    const reopened = await call('snapshot.read', { path: '/snap/exported.h5ad' });
    const keysAfter = keys();
    if (JSON.stringify(keysBefore) !== JSON.stringify(keysAfter)) throw new Error(`export round trip differs:\n${JSON.stringify(keysBefore)}\n${JSON.stringify(keysAfter)}`);
    if (reopened.history.length !== back.history.length) throw new Error('export round trip lost history');
    console.log(`export round trip ok: ${reopened.n_obs} x ${reopened.n_vars}, history ${reopened.history.map((h) => h.step).join(' → ')}, keys equal`);
    // Settings › Memory (mirrors the worker's memoryReport: Python's report, the allocated bytes as the total, 4 GiB):
    // sane sizes, restore points in MEMFS (the two above plus three more) and Keep latest only, Clear caches
    {
      const rep = await call('memory.report');
      const used = live();
      const ds = rep.datasets;
      if (rep.environment !== 'browser' || rep.used !== null || rep.limit !== null) throw new Error(`memory.report: the worker fills used/limit: ${JSON.stringify(rep)}`);
      if (ds.length !== 1 || !ds[0].active || !(ds[0].bytes > 0) || !(ds[0].bytes < used)) throw new Error(`memory.report datasets: ${JSON.stringify(ds)} (allocated ${used})`);
      if (!(used < 4 * 2 ** 30)) throw new Error(`allocated ${used} over the limit`);
      if (rep.restore.count !== 2) throw new Error(`restore points before: ${JSON.stringify(rep.restore)}`);
      for (const i of [1, 2, 3]) {
        await new Promise((r) => setTimeout(r, 20));
        await call('snapshot.write', { path: `/snap/before-${i}.h5ad` });
      }
      const r5 = (await call('memory.report')).restore;
      if (r5.count !== 5 || !(r5.bytes > 0)) throw new Error(`restore points: ${JSON.stringify(r5)}`);
      const drop = await call('memory.drop_restore_points', { keep_latest: true });
      const r1 = (await call('memory.report')).restore;
      if (drop.dropped !== 4 || !(drop.freed > 0) || r1.count !== 1 || r1.items[0].id !== 'before-3' || drop.freed + r1.bytes !== r5.bytes)
        throw new Error(`Keep latest only: ${JSON.stringify(drop)} then ${JSON.stringify(r1)}`);
      await call('obs.table', { query: 'a', limit: 10 });
      const c = (await call('memory.report')).caches.bytes;
      const cleared = await call('memory.clear_caches');
      const c0 = (await call('memory.report')).caches.bytes;
      if (!(c > 0) || cleared.freed !== c || c0 !== 0) throw new Error(`caches: ${c} -> clear ${JSON.stringify(cleared)} -> ${c0}`);
      const other = used - ds[0].bytes - c;
      lap(`memory.report: allocated ${MBs(used)} of 4096 MB · ${ds[0].name} ${MBs(ds[0].bytes)} · caches ${MBs(c)} · other ${MBs(other)} · restore points 5 -> 1 (freed ${MBs(drop.freed)})`);
      py.FS.unlink('/snap/before-3.h5ad');
    }
    // replay: reopen the source, replay the history recorded so far
    const hist = back.history;
    await call('dataset.open', { path, name: basename(data), max_barcodes: info.can_cap_barcodes ? 50_000 : null });
    const rep = await call('session.replay', { entries: hist });
    lap(`replay ${hist.length} steps: ${rep.n_obs} x ${rep.n_vars}, history ${rep.history.map((h) => h.step).join(' → ')}`);
    const code = (await call('session.code')).code;
    console.log(`code: ${code.split('\n').length} lines, read_adata: ${/read_adata\([^)]*\)/.exec(code)?.[0]}`);
    // on-demand install: a step offering one becomes available after packages.install
    const offer = (await call('steps.list')).find((x) => x.install);
    if (offer) {
      const { feature, bytes } = offer.install;
      console.log(`install offer: ${offer.name} needs ${feature} (${(bytes / 2 ** 20).toFixed(1)} MB)`);
      const errors = [];
      await py.loadPackage(manifest.optional[feature].packages, { messageCallback: () => {}, errorCallback: (m) => errors.push(m) });
      await call('packages.installed', { feature, errors });
      const after = (await call('steps.list')).find((x) => x.name === offer.name);
      lap(`installed ${feature}: ${offer.name} available=${after.available}, history kept ${(await call('dataset.summary')).history.length}`);
      if (!after.available) throw new Error(`${offer.name} still unavailable: ${after.unavailable}`);
      const r = await call('step.run', { step: offer.name, params: {} });
      lap(`${offer.name}: ${r.entry.status}, obs ${r.summary.obs.map((o) => o.name).filter((n) => /scrublet|doublet/i.test(n)).join(', ')} (${mb()})`);
    }
  }
  // Attach Metadata: a table of the cells (barcodes in its 2nd column, the first 10 cells left out), written as the
  // worker's table.upload does (uploads/ under the working directory), then previewed, run and replayed
  {
    const cells = (await call('obs.table', { limit: 100_000, columns: [] })).rows.map((r) => String(r[0]));
    const text = ['group,barcode,label', ...cells.slice(10).map((c, i) => `g${i % 3},${c},L${i % 4}`)].join('\n') + '\n';
    py.FS.mkdirTree(`${py.FS.cwd()}/uploads`);
    py.FS.writeFile(`${py.FS.cwd()}/uploads/smoke_meta.csv`, new TextEncoder().encode(text));
    const tpath = 'uploads/smoke_meta.csv';
    const pv = await call('table.preview', { path: tpath });
    console.log(`table.preview: key column ${pv.on}, ${pv.matched} of ${pv.total} ${pv.noun} matched`);
    if (pv.on !== 'barcode' || pv.matched !== cells.length - 10) throw new Error('table.preview: wrong key column or match');
    const dup = await call('step.panel_state', { step: 'attach_metadata', params: { path: tpath, on: 'group' } });
    console.log(`attach panel on a repeated column: ${dup.reason}`);
    const am = await call('step.run', { step: 'attach_metadata', params: { path: tpath, on: pv.on } });
    console.log(`attach_metadata: ${am.entry.status}, obs + ${am.summary.obs.map((o) => o.name).filter((n) => /^(group|label)/.test(n)).join(', ')}`);
    // Export table (Genes, a search): the table's own search and sort, in Python, the reply through the MEMFS file
    {
      // the last 3 characters of a gene in the middle: found in some genes, not all
      const mid = (await call('var.table', { offset: 100, limit: 1, columns: [] })).rows[0][0];
      const q = mid.slice(-3).toLowerCase();
      const want = (await call('var.table', { query: q, sort: 'gene', desc: true, limit: 5, columns: [] }));
      const inf = await call('table.export_info', { table: 'var', query: q, scope: null });
      const ex = await call('table.export_csv', { table: 'var', rows: 'shown', query: q, sort: 'gene', desc: true, scope: null, samples: null, columns: [], barcodes: 'merged' });
      const all = await call('table.export_csv', { table: 'var', rows: 'all', query: q, sort: 'gene', desc: true, scope: null, samples: null, columns: [], barcodes: 'merged' });
      const lines = ex.text.trimEnd().split('\n');
      if (inf.shown !== want.total || ex.rows !== want.total || lines.length !== want.total + 1 || lines[0] !== 'gene') throw new Error(`genes export: ${JSON.stringify({ q, total: want.total, shown: inf.shown, rows: ex.rows, head: lines[0] })}`);
      if (lines.slice(1, 6).join() !== want.rows.map((r) => r[0]).join()) throw new Error(`genes export order: ${lines.slice(1, 6)} vs ${want.rows.map((r) => r[0])}`);
      if (all.rows !== inf.rows || !(all.rows > ex.rows)) throw new Error(`genes export all: ${all.rows} of ${inf.rows}`);
      console.log(`genes export, search "${q}": ${ex.rows} of ${inf.rows} rows, sorted, header "${lines[0]}"`);
    }
    // Gene Expression: plot only (history, no data change), then the "<gene> vs <column>" plot's coordinates
    const gp = await call('step.panel_state', { step: 'gene_expression' });
    const gene = (await call('var.table', { limit: 1, columns: [] })).rows[0][0];
    const layer = gp.params.layer.value ?? gp.params.layer.options[0][1];
    const ge = await call('step.run', { step: 'gene_expression', params: { gene_input: gene, layer } });
    console.log(`gene_expression: ${ge.entry.status}, ${JSON.stringify(ge.entry.params)}, horizontal axis ${gp.params.time_key.options.map((o) => o[0]).join(', ')}`);
    const xcol = am.summary.obs.find((o) => o.kind === 'numeric')?.name;
    if (xcol) {
      const pc = await call('plot.coords', { data_key: 'metadata', x: xcol, y: gene, gene_y: true, layer });
      console.log(`plot.coords ${gene} vs ${xcol}: n ${pc.n}, y ${JSON.stringify(pc.y_range)}`);
    }
    const hist = (await call('dataset.summary')).history;
    await call('dataset.open', { path, name: basename(data), max_barcodes: info.can_cap_barcodes ? 50_000 : null });
    const rep = await call('session.replay', { entries: hist });
    lap(`replay with the table: ${rep.history.map((h) => h.step).join(' → ')}`);
    // sclab dev74 (schema.File): the run recorded the table's name, sha256 and size; a changed table refuses the replay
    // up front with sclab's words (the app shows them as "File smoke_meta.csv is missing or changed · choose it again")
    const rec = am.entry.params;
    if (rec.path_file !== 'smoke_meta.csv' || rec.path_sha256?.length !== 64 || rec.path_size !== text.length) throw new Error(`attach_metadata: no file record ${JSON.stringify(rec)}`);
    console.log(`attach_metadata recorded ${rec.path_file} (${rec.path_sha256.slice(0, 8)}) · ${rec.path_size} B`);
    py.FS.writeFile(`${py.FS.cwd()}/uploads/smoke_meta.csv`, new TextEncoder().encode(text + 'g0,changed,L0\n'));
    await call('dataset.open', { path, name: basename(data), max_barcodes: info.can_cap_barcodes ? 50_000 : null });
    const refused = JSON.parse(await rpcReply(py, 'session.replay', { entries: hist }));
    if (refused.ok || !refused.error.message.includes("File 'smoke_meta.csv' is missing or changed (sha256 differs)")) throw new Error(`replay of a changed table: ${JSON.stringify(refused)}`);
    const after = (await call('dataset.summary')).history.length;
    if (after !== 0) throw new Error(`replay of a changed table applied ${after} steps`);
    console.log(`replay with the table changed: refused · ${refused.error.message.split('\n').at(-1)}`);
  }
  // Gene Set Scores, then Enrichment (ORA of a gene list) with its collection staged once (gene_sets.stage); the
  // synthetic data's genes are gene0, gene1, ...
  {
    const set = (name, kind, genes) => ({ id: `gene_set:${name}`, name, kind, component: null, genes: genes.map((i) => `gene${i}`), source: { kind: 'custom' } });
    await call('dataset.open', { path, name: basename(data), max_barcodes: info.can_cap_barcodes ? 50_000 : null });
    const sc = await call('step.run', { step: 'gene_set_scores', params: { sets: [set('Smoke', 'qc', [1, 2, 3])] } });
    if (sc.done !== 'Gene sets · 1 column added' || sc.summary.gene_set_columns?.pct_counts_gene_set_Smoke !== 'gene_set:Smoke' || !sc.summary.obs.some((o) => o.name === 'pct_counts_gene_set_Smoke'))
      throw new Error(`gene_set_scores: ${JSON.stringify([sc.done, sc.summary.gene_set_columns])}`);
    const stat = (await call('qc.filter_stats', { columns: ['pct_counts_gene_set_Smoke'], max: { pct_counts_gene_set_Smoke: 1 } })).columns[0];
    console.log(`gene_set_scores: ${sc.done} · axis 0–${stat.top}, ${stat.over} cells over 1 %`);
    const collection = { id: 'collection:smoke', name: 'Smoke sets', component: null, source: { kind: 'custom' }, sets: [set('A', 'enrichment', [1, 2, 3, 4, 5]), set('B', 'enrichment', [10, 11, 12, 13, 14]), set('C', 'enrichment', [20, 21, 22, 23, 24])] };
    await call('gene_sets.stage', { key: 'smoke@1', item: collection });
    const params = { collections: [{ $staged: 'smoke@1' }], gene_lists: { smoke: ['gene1', 'gene2', 'gene3', 'gene4', 'gene10'] } };
    const panel = await call('step.panel_state', { step: 'enrichment', params });
    if (JSON.stringify(panel.params.collections.value) !== JSON.stringify(params.collections)) throw new Error('enrichment panel: stubs not answered as sent');
    const en = await call('step.run', { step: 'enrichment', params });
    const res = (await call('results.list')).find((r) => r.kind === 'enrichment');
    if (res?.name !== 'Enrichment · ORA · Smoke sets') throw new Error(`results.list: ${JSON.stringify(res)}`);
    const view = await call('enrichment.view', { key: res.key });
    if (view.total !== 3 || view.rows[0].set_id !== 'gene_set:A' || view.rows[0].k !== 4) throw new Error(`enrichment.view: ${JSON.stringify(view.rows)}`);
    lap(`${en.done} · ${view.total} rows, best ${view.rows[0].set_name} (${view.rows[0].k} of ${view.rows[0].K} genes) (${mb()})`);
  }
}
// Periodic genes (docs/contracts/periodic-genes.md) on made-up counts: a periodic pseudotime and 6 genes that follow a
// cosine along it, run as the panel runs it, then its result
{
  py.FS.mkdirTree('/data');
  await py.runPythonAsync(`
import anndata as ad, numpy as np, pandas as pd, scipy.sparse as sp
rng = np.random.default_rng(0)
t = rng.uniform(0, 1, 900)
mu = np.tile(rng.uniform(3, 8, 60), (900, 1))
for g in range(6):
    mu[:, g] *= 1 + 0.8 * np.cos(2 * np.pi * (t - (g + 0.5) / 6))
counts = sp.csr_matrix(rng.poisson(mu).astype(np.float32))
a = ad.AnnData(X=counts.copy(), obs=pd.DataFrame({"pseudotime": t}, index=[f"c{i}" for i in range(900)]),
               var=pd.DataFrame(index=[f"g{i}" for i in range(60)]))
a.layers["counts"] = counts
a.uns["pseudotime"] = {"t_range": [0.0, 1.0], "periodic": True}
a.write_h5ad("/data/periodic.h5ad")
`);
  await call('dataset.open', { path: '/data/periodic.h5ad', name: 'periodic.h5ad' });
  const ps = await call('step.panel_state', { step: 'periodic_genes' });
  if (ps.reason || ps.periodic?.bins !== 10) throw new Error(`periodic_genes panel: ${JSON.stringify([ps.reason, ps.periodic])}`);
  const r = await call('step.run', { step: 'periodic_genes', params: {} });
  const res = (await call('results.list')).find((x) => x.kind === 'periodic_genes');
  const rows = await call('result.table', { key: res.key, group: 'periodic' });
  const planted = Array.from({ length: 6 }, (_, i) => `g${i}`).filter((g) => rows.rows.some((row) => row[0] === g));
  if (planted.length !== 6 || rows.total > 8) throw new Error(`periodic_genes: ${planted.length} planted of ${rows.total} found`);
  const profile = await call('periodic.profile', { gene: 'g0' });
  const peaks = await call('periodic.peaks', { group: 'periodic' });
  const tagged = await call('var.table', { tag: 'periodic', limit: 100, columns: ['periodic'] });
  if (profile.values.length !== 10 || profile.fit.length !== 101 || peaks.counts.reduce((s, x) => s + x, 0) !== rows.total || tagged.total !== rows.total)
    throw new Error(`periodic_genes result: ${JSON.stringify([profile.values.length, profile.fit.length, peaks.counts, tagged.total])}`);
  lap(`${r.done} · g0 peaks at ${profile.peak_time.toFixed(2)} (${mb()})`);
}
// PCA tools (docs/contracts/pca-tools.md) on made-up values with planted loadings: PCA, the view's numbers, a saved PC
// subset, Neighbors and UMAP on it, and Delete refused while Neighbors uses it
{
  await py.runPythonAsync(`
import anndata as ad, numpy as np, pandas as pd
rng = np.random.default_rng(0)
f1 = np.repeat([-1.0, 1.0], 150)
f2 = rng.uniform(-1, 1, 300)
v1, v2 = np.zeros(40), np.zeros(40)
v1[:5], v1[5:10], v2[10:15], v2[15:20] = 1, -1, 1, -1
X = 10 + 3 * np.outer(f1, v1) + 2 * np.outer(f2, v2) + 0.2 * rng.standard_normal((300, 40))
a = ad.AnnData(X.astype(np.float32), obs=pd.DataFrame({"group": pd.Categorical(np.where(f1 > 0, "b", "a")), "depth": f2}, index=[f"c{i}" for i in range(300)]),
               var=pd.DataFrame(index=[f"g{i}" for i in range(40)]))
a.write_h5ad("/data/pca.h5ad")
`);
  await call('dataset.open', { path: '/data/pca.h5ad', name: 'pca.h5ad' });
  await call('step.run', { step: 'pca', params: { n_comps: 8 } });
  const res = (await call('results.list')).find((x) => x.kind === 'pca');
  const s = await call('pca.summary');
  const loads = await call('pca.loadings', { pc: 1, n: 5 });
  const programs = [loads.plus, loads.minus].map((pole) => pole.map(([g]) => Number(g.slice(1))).sort((a, b) => a - b).join()).sort();
  const group = s.columns.find((c) => c.key === 'group');
  if (res?.n_rows !== 8 || s.ratio.length !== 8 || programs.join(' | ') !== '0,1,2,3,4 | 5,6,7,8,9' || group.values[0] < 0.99)
    throw new Error(`pca view: ${JSON.stringify([res?.name, s.ratio.length, programs, group.values[0]])}`);
  const saved = await call('step.run', { step: 'pc_subset', params: { pcs: [1, 2, 4] } });
  const key = saved.summary.pc_subsets[0].key;
  const nb = await call('step.run', { step: 'neighbors', params: { use_rep: key } });
  await call('step.run', { step: 'umap', params: {} });
  const after = await call('dataset.summary');
  if (key !== 'X_pca_pcs_1-2_4' || after.graph_rep !== key || after.pc_subsets[0].used_by.join() !== 'Neighbors')
    throw new Error(`pc subset: ${JSON.stringify([key, after.graph_rep, after.pc_subsets])}`);
  const code = (await call('session.code')).code;
  if (!code.includes('select_pcs') || !code.includes(key)) throw new Error('pc subset: not in the code');
  lap(`${res.name} · ${nb.entry.step} on ${key} (${mb()})`);
  // a plugin's workflow chosen on a kernel, not installed here (a restore, as the worker reads one): Standard, named
  // missing, History as it was
  py.FS.mkdirTree('/snap');
  await call('snapshot.write', { path: '/snap/wf.h5ad' });
  const noPlugin = await call('snapshot.read', { path: '/snap/wf.h5ad', workflow: 'fakeplugin_review' });
  const wl = await call('workflow.list');
  if (wl.missing !== 'fakeplugin_review' || wl.active?.key !== 'standard' || noPlugin.history.length !== after.history.length)
    throw new Error(`missing workflow: ${JSON.stringify({ missing: wl.missing, active: wl.active?.key, n: noPlugin.history.length })}`);
  console.log('workflow not installed here: opened with', wl.active.name);
}
// an .h5ad written by anndata < 0.7 (here 0.6's compound obs/var/obsm) can't be read
// lazily: view only all the same, read whole; a gene's values, then Layer roles and Preprocess
{
  await py.runPythonAsync(`
import h5py, numpy as np
rng = np.random.default_rng(0)
counts = rng.poisson(1.0, (200, 60)).astype(np.float32)
counts[:, 0] += 1
x = ((counts - counts.mean(0)) / (counts.std(0) + 1e-6)).astype(np.float32)
var = np.zeros(60, dtype=[("index", "S8")])
var["index"] = [f"g{i}".encode() for i in range(60)]
obs = np.zeros(200, dtype=[("index", "S8")])
obs["index"] = [f"c{i}".encode() for i in range(200)]
obsm = np.zeros(200, dtype=[("X_umap", "f4", (2,))])
obsm["X_umap"] = rng.normal(size=(200, 2))
with h5py.File("/data/old.h5ad", "w") as f:
    for key, value in (("X", x), ("obs", obs), ("var", var), ("obsm", obsm), ("raw.X", counts), ("raw.var", var)):
        f.create_dataset(key, data=value)
`);
  const info = await call('dataset.inspect', { path: '/data/old.h5ad' });
  const s = await call('dataset.open', { path: '/data/old.h5ad', name: 'old.h5ad', roles: {}, analyze: null });
  const c = await call('plot.color', { gene: 'g1' });
  if (info.n_obs !== 200 || info.obsm.join() !== 'X_umap' || !s.roles_pending || s.lazy || c.kind !== 'numeric')
    throw new Error(`old h5ad view only: ${JSON.stringify([info.n_obs, info.obsm, s.roles_pending, s.lazy, c.kind])}`);
  await call('step.run', { step: 'set_layer_roles', params: { roles: { X: 'scaled', raw: 'counts' }, analyze: 'raw' } });
  await call('step.run', { step: 'preprocess', params: {} });
  const after = await call('dataset.summary');
  if (after.roles_pending || after.history.map((h) => h.step).join() !== 'set_layer_roles,Preprocess')
    throw new Error(`old h5ad after Layer roles: ${JSON.stringify([after.roles_pending, after.history.map((h) => h.step)])}`);
  lap(`anndata < 0.7: view only, then ${after.expression.text} (${mb()})`);
  // keys with "/" (a Visium library id, an obsm key): anndata refuses them; the copy writes them renamed and reads them back
  await py.runPythonAsync(`
from sclab_web import rpc as _r
_a = _r.S.adata
_a.uns["spatial"] = {"lib/1": {"spot": 1.5}}
_a.obsm["X/spatial"] = _a.obsm["X_umap"].copy()
`);
  await call('snapshot.write', { path: '/snap/slash.h5ad' });
  const back = await call('snapshot.read', { path: '/snap/slash.h5ad' });
  const lib = py.runPython('list(_r.S.adata.uns["spatial"])[0]');
  if (lib !== 'lib/1' || !back.obsm.some((o) => o.key === 'X/spatial')) throw new Error(`keys with "/": ${JSON.stringify([lib, back.obsm])}`);
  console.log('keys with "/": saved and read back');
}
// an .h5ad written by anndata 0.7 (no encoding-type on its root or on dense arrays) is read lazily, view only until
// the layer roles, as a newer one
{
  await py.runPythonAsync(`
import h5py, numpy as np
counts = np.random.default_rng(0).poisson(1.0, (200, 60)).astype(np.float32)
counts[:, 0] += 1
x = ((counts - counts.mean(0)) / (counts.std(0) + 1e-6)).astype(np.float32)
with h5py.File("/data/old07.h5ad", "w") as f:
    f.create_dataset("X", data=x)
    for key, names in (("obs", [f"c{i}" for i in range(200)]), ("var", [f"g{i}" for i in range(60)])):
        g = f.create_group(key)
        g.attrs.update({"encoding-type": "dataframe", "encoding-version": "0.1.0", "_index": "_index"})
        g.attrs.create("column-order", [], shape=(0,), dtype=h5py.string_dtype())
        g.create_dataset("_index", data=np.array(names, dtype=object), dtype=h5py.string_dtype())
    f.create_dataset("layers/counts", data=counts)
`);
  const info = await call('dataset.inspect', { path: '/data/old07.h5ad' });
  const s = await call('dataset.open', { path: '/data/old07.h5ad', name: 'old07.h5ad', roles: {}, analyze: null });
  const lazy = py.runPython('from sclab_web import rpc as _r; _r.S.store is not None and _r.S.adata.X is None');
  if (info.n_obs !== 200 || !s.roles_pending || !lazy) throw new Error(`0.7 h5ad view only: ${JSON.stringify([info.n_obs, s.roles_pending, lazy])}`);
  await call('step.run', { step: 'set_layer_roles', params: { roles: { X: 'scaled', counts: 'counts' }, analyze: 'counts' } });
  await call('step.run', { step: 'preprocess', params: {} });
  const after = await call('dataset.summary');
  if (after.roles_pending || after.n_obs !== 200) throw new Error(`0.7 h5ad after Layer roles: ${JSON.stringify([after.roles_pending, after.n_obs])}`);
  lap(`anndata 0.7: view only with the file left open, then ${after.expression.text} (${mb()})`);
}
console.log('SMOKE OK');
