// Node check of plugin discovery (sclab_web.plugins) in Pyodide, on the self-hosted bundle (public/pyodide/), booted as
// the worker boots: a fake plugin installed the way micropip leaves a package (the module and its dist-info with
// entry_points.txt in site-packages), plus one that fails on import. env.info lists both (the broken one with its
// error, the app still works); on a small synthetic dataset the plugin's step is listed under its category, its
// panel resolves, it runs and its code is in the generated script. sclab dev75: a plot-only action answers only its plot
// (no History entry), the plugin's workflow is listed with its plugin and set by its key, and its Keep / Drop slot's
// values are edited, kept, reset and run. sclab dev76: the plugin's viewer (results.views, results.table), plot presets
// (plot.presets), a resource fetched as the worker does it (resources.info, the bytes written to MEMFS, resources.get
// with `staged`: sclab's own download needs JSPI) and run, and its table reader (env.info readers). sclab dev77: its dataset
// type (env.info readers.labels), staged into MEMFS as the worker does, inspected and opened in full. Synthetic data only.
//
//   node scripts/smoke-plugins.mjs
//
// SCLAB_PYODIDE_DIR: another bundle than public/pyodide/, e.g. one built with --extra-wheel: each extra wheel is then
// checked as a plugin found and loaded.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { rpcReply } from './pyfiles.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const base = resolve(process.env.SCLAB_PYODIDE_DIR ?? join(root, 'public/pyodide')) + '/';
const manifest = JSON.parse(readFileSync(base + 'manifest.json', 'utf8'));
const check = (ok, what) => {
  if (!ok) throw new Error(`FAILED: ${what}`);
  console.log(`  ok: ${what}`);
};

const { loadPyodide } = await import(pathToFileURL(base + 'pyodide.mjs').href);
const py = await loadPyodide({ indexURL: base, lockFileURL: base + 'sclab-lock.json', packageBaseUrl: base });
await py.loadPackage(manifest.packages, { messageCallback: () => {} });
const dir = '/home/pyodide/sclab_web';
py.FS.mkdirTree(dir);
const pydir = join(root, 'src/py/sclab_web');
for (const f of readdirSync(pydir).filter((f) => f.endsWith('.py'))) py.FS.writeFile(`${dir}/${f}`, readFileSync(join(pydir, f), 'utf8'));

// the plugins, where micropip installs packages
const site = py.runPython('import site; site.getsitepackages()[0]');
const plugin = (dist, module, source, value) => {
  py.FS.writeFile(`${site}/${module}.py`, source);
  const info = `${site}/${dist.replaceAll('-', '_')}-0.2.0.dist-info`; // a wheel's escaped name, as micropip leaves it
  py.FS.mkdirTree(info);
  py.FS.writeFile(`${info}/METADATA`, `Metadata-Version: 2.1\nName: ${dist}\nVersion: 0.2.0\n`);
  py.FS.writeFile(`${info}/entry_points.txt`, `[sclab_web.plugins]\n${module} = ${value}\n`);
  py.FS.writeFile(`${info}/RECORD`, `${module}.py,,\n`);
};
// a resource's bytes (sclab dev76): the worker's download of it, as fetch would give them
const RES_BYTES = new TextEncoder().encode('v\n1\n2\n');
const RES_SHA = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', RES_BYTES)), (b) => b.toString(16).padStart(2, '0')).join('');
plugin(
  'wasm-plug',
  'wasmplug',
  `
import pandas as pd
from sclab.dataset.processor import schema
from sclab.dataset.processor.step import ProcessorStepBase
from sclab.methods import register_step, register_viewer, register_workflow
from sclab.workflows import Workflow
from sclab import plot_presets, resources
from sclab.dataset.processor import viewers
from sclab.io import register_reader


@register_step("Annotation")
class Upper(ProcessorStepBase):
    name = "upper_label"
    description = "Upper Label"
    params = [schema.Choice("column", "Column", schema.ObsColumns())]

    def validate(self, params):
        return None if params.get("column") else "Choose a column"

    @staticmethod
    def outputs(params, adata):
        return [{"kind": "obs_columns", "location": {"obs": ["upper"]}, "title": "Upper"}]

    def to_code(self, params):
        return f'adata.obs["upper"] = adata.obs[{params["column"]!r}].astype(str).str.upper().astype("category")'

    def function(self, column=None):
        obs = self.parent.dataset.adata.obs
        obs["upper"] = pd.Categorical(obs[column].astype(str).str.upper())


@register_step("Annotation")
class Bins(ProcessorStepBase):
    """A plot-only step: its action asks for violins (as scBAMqc's) and records nothing."""

    name = "upper_bins"
    description = "Upper Bins"
    plot_only = True
    params = []
    actions = [schema.Action("show_bins", "Show bins")]

    def function(self):
        pass

    def show_bins(self):
        self.broker.publish("ctrl_value_change_request", data_key="metadata", selected_axes_1="upper")
        self.broker.publish("ctrl_value_change_request", selected_axes_2="score")


def _upper_view(adata, result):
    df = adata.obs[["upper", "score"]]
    return viewers.Group([viewers.Table(df, title="Upper", download_name="upper"), viewers.Markdown("**upper**")],
                         title="Upper")


register_viewer("upper_label", _upper_view, label="Upper table", plugin="wasm-plug")
plot_presets.register("by_upper", "By upper", plot={"data_key": "metadata", "color": "upper"}, when="obs:upper",
                      plugin="wasm-plug")
register_reader(".uppertab", lambda path, **kw: pd.read_csv(path), kind="table", plugin="wasm-plug")


def read_fakecsv(path):
    """sclab dev77: a dataset type: a CSV of counts, a row per cell (its name first), a column per gene."""
    import anndata as ad, numpy as np

    df = pd.read_csv(path, index_col=0)
    return ad.AnnData(df.to_numpy(np.float32), obs=pd.DataFrame(index=df.index.astype(str)),
                      var=pd.DataFrame(index=df.columns.astype(str)))


register_reader(".fakecsv", read_fakecsv, label="Fake CSV", plugin="wasm-plug")
resources.register("upper_meta", "https://example.invalid/upper_meta.csv", "${RES_SHA}", kind="upper_table",
                   license="CC BY 4.0", description="Upper metadata", plugin="wasm-plug")


@register_step("Annotation")
class UpperMeta(ProcessorStepBase):
    name = "upper_meta"
    description = "Upper Meta"
    params = [schema.File("path", "Table", ("table",), kind="upper_table")]

    def function(self, path):
        t = pd.read_csv(path)
        self.parent.dataset.adata.obs["upper_v"] = float(t["v"].sum())


register_workflow(Workflow.from_dict({
    "name": "Upper QC",
    "description": "Label, then keep the T cells",
    "steps": [
        {"step": "upper_label", "defaults": {"column": "kind"}},
        {"step": "filter_rows", "id": "keep_t", "label": "Keep T", "defaults": {"filters": {"upper": {"isin": ["T"]}, "score": {"between": [0.1, 0.9]}}}},
    ],
}), name="upper_qc")
`,
  'wasmplug',
);
plugin('broken-plug', 'brokenplug', 'import not_a_module_anywhere\n', 'brokenplug');

await py.runPythonAsync('import sclab, sclab_web');
const call = async (method, params = {}) => {
  const res = JSON.parse(await rpcReply(py, method, params));
  if (!res.ok) throw new Error(`${method}: ${res.error.type}: ${res.error.message}\n${res.error.traceback ?? ''}`);
  return res.result;
};

await call('packages.offer', { optional: manifest.optional ?? {} });
const env = await call('env.info');
const byName = Object.fromEntries(env.plugins.map((p) => [p.name, p]));
check(byName.wasmplug?.package === 'wasm-plug' && byName.wasmplug.version === '0.2.0' && byName.wasmplug.error === null, 'plugin found by its entry point');
check(JSON.stringify(byName.wasmplug.steps.slice(0, 2)) === JSON.stringify([{ name: 'upper_label', title: 'Upper Label', category: 'annotation' }, { name: 'upper_bins', title: 'Upper Bins', category: 'annotation' }]), 'its steps');
check(env.readers?.table.includes('.uppertab') && env.readers.table.includes('.csv') && env.readers.adata.includes('.h5ad'), "env.info readers: sclab's and the plugin's table type");
check(env.readers.adata.at(-1) === '.fakecsv' && JSON.stringify(env.readers.labels) === JSON.stringify({ '.fakecsv': 'Fake CSV .fakecsv · wasm-plug' }), "env.info readers: the plugin's dataset type, named");
check(byName.brokenplug?.error === "ModuleNotFoundError: No module named 'not_a_module_anywhere'", 'broken plugin reported');
const extra = manifest.extra_wheels ?? [];
for (const w of extra) {
  const p = env.plugins.find((q) => q.package?.toLowerCase().replace(/[-_.]+/g, '-') === w.name);
  check(p && p.error === null && p.version === w.version && p.steps.length > 0, `the extra wheel ${w.file_name}: a plugin, loaded (${p?.steps.map((s) => s.title).join(', ')})`);
}
check((await call('packages.list')).plugins.length === 2 + extra.length, 'packages.list lists them');
const browserReload = JSON.parse(await rpcReply(py, 'plugins.reload', {}));
check(!browserReload.ok && browserReload.error.type === 'KernelOnly' && env.custom_installs === undefined, 'plugins.reload in the browser: kernel only');

py.runPython(`
import anndata as ad, numpy as np, pandas as pd
rng = np.random.default_rng(0)
obs = pd.DataFrame({"kind": pd.Categorical(rng.choice(["t", "b"], 50)), "score": np.linspace(0, 1, 50)}, index=[f"c{i}" for i in range(50)])
ad.AnnData(rng.poisson(1.0, (50, 20)).astype("float32"), obs=obs).write_h5ad("/tmp/plug.h5ad")
`);
await call('dataset.open', { path: '/tmp/plug.h5ad' });
const st = (await call('steps.list')).find((s) => s.name === 'upper_label');
check(st?.available && st.category === 'annotation' && st.params[0].type === 'Choice', 'listed with its schema');
check((await call('step.panel_state', { step: 'upper_label', params: {} })).reason === 'Choose a column', 'panel reason');
const out = await call('step.run', { step: 'upper_label', params: { column: 'kind' } });
check(out.entry.step === 'Upper Label' && out.summary.obs.some((o) => o.name === 'upper' && o.kind === 'categorical'), 'ran: a categorical column');
check(JSON.stringify(out.entry.step_versions) === JSON.stringify({ 'wasm-plug': '0.2.0' }), "History: the plugin's version (step_versions)");
const code = (await call('session.code')).code;
check(code.includes('# Upper Label\nadata.obs["upper"]'), 'its code in the script');
check(code.split('\n')[1].includes('wasm-plug 0.2.0'), "the script header: the plugin's version");

// sclab dev75: a plot-only action answers only its plot (Session.run_action -> {"plot": ...}): no entry, nothing recorded
const n0 = out.summary.history.length;
const shown = await call('step.action', { step: 'upper_bins', action: 'show_bins' });
check(shown.entry === null && JSON.stringify(shown.plot) === JSON.stringify({ data_key: 'metadata', selected_axes_1: 'upper', selected_axes_2: 'score' }), 'a plot-only action: only its plot');
check(shown.summary.history.length === n0, 'no History entry for it');
check(out.plot === null && !('plot' in out.entry), "a run's entry without plot; plot null when none asked for");

// the plugin's workflow: listed with its plugin, set by its key
const wl = await call('workflow.list');
const uq = wl.builtin.find((w) => w.key === 'upper_qc');
check(uq?.plugin === 'wasmplug' && wl.builtin.find((w) => w.key === 'standard')?.plugin === null, "workflow.list: the plugin's workflow, with its plugin");
const set = await call('workflow.set', { key: 'upper_qc' });
check(set.workflow.plugin === 'wasmplug' && set.steps.some((s) => s.name === 'filter_rows'), 'set by its key');

// its Keep / Drop slot: the columns, an edit kept and counted, the run with it, Reset
const kd = (params = {}) => call('step.panel_state', { step: 'filter_rows', slot: 'keep_t', ...params });
const k0 = await kd();
check(JSON.stringify(k0.columns.map((c) => [c.column, c.op, c.value, c.default])) === JSON.stringify([['upper', 'isin', ['T'], ['T']], ['score', 'between', [0.1, 0.9], [0.1, 0.9]]]), 'the slot\'s columns');
check(JSON.stringify(k0.columns[0].options) === JSON.stringify(['B', 'T']) && k0.columns[1].min === 0 && k0.columns[1].max === 1, 'options and range');
const filters = { upper: { isin: ['T', 'B'] }, score: { between: [0, 0.5] } };
const k1 = await kd({ params: { filters } });
check(k1.selected === 25 && JSON.stringify(k1.columns[0].value) === JSON.stringify(['T', 'B']), 'an edit: kept and counted');
check((await kd()).selected === 25, 'kept for the next refresh');
const k2 = await kd({ unset: ['filters'] });
check(k2.selected === k0.selected && JSON.stringify(k2.columns[0].value) === JSON.stringify(['T']), 'Reset: the workflow\'s values');
await kd({ params: { filters } });
const ran = await call('step.run', { step: 'filter_rows', params: {}, slot: 'keep_t' });
check(JSON.stringify(ran.entry.params.filters) === JSON.stringify(filters) && ran.summary.n_obs === 25, 'the run takes the edited values');

// ---------------------------------------------------------------- sclab dev76
// results viewers: the plugin's viewer for its step's run (table cut at max_rows, the full table as CSV)
const views = await call('results.views', { max_rows: 10 });
const uv = views.find((v) => v.step === 'Upper Label');
check(uv?.label === 'Upper table' && uv.plugin === 'wasm-plug' && uv.entry_index === 0 && uv.view.type === 'group', "results.views: the plugin's viewer, by History entry");
const t0 = uv.view.views[0];
check(t0.type === 'table' && t0.rows.length === 10 && t0.total_rows === 25 && t0.download_name === 'upper', 'results.views: the table cut at max_rows');
const csv = await call('results.table', { result: uv.result, viewer: uv.viewer, path: [0], format: 'csv' });
check(csv.rows === 25 && csv.filename === 'upper.csv' && csv.text.split('\n').length === 27, 'results.table: the full table as CSV');
// the Results tab draws it: every view a type the viewers know; its markdown through the app's renderer
const kinds = (v) => (v.type === 'group' ? ['group', ...v.views.flatMap(kinds)] : [v.type]);
check(kinds(uv.view).every((k) => ['group', 'table', 'figure', 'markdown'].includes(k)), 'results.views: only view types the Results tab draws');
const { renderMarkdown } = await import(pathToFileURL(join(root, 'src/lib/ui/results/views/markdown.ts')).href);
check(renderMarkdown(uv.view.views[1].text) === '<p><strong>upper</strong></p>', "results.views: the plugin's markdown as the Results tab renders it");
// plot presets: the plugin's, while its condition holds
const presets = await call('plot.presets');
check(JSON.stringify(presets.map((x) => [x.name, x.label, x.plugin, x.plot])) === JSON.stringify([['by_upper', 'By upper', 'wasm-plug', { data_key: 'metadata', color: 'upper' }]]), 'plot.presets: the plugin\'s preset');
// resources: the worker's path (worker.ts resourceGet): info, the bytes into MEMFS beside the cache path, get with staged
const [bytes, sha] = [RES_BYTES, RES_SHA];
const ps = await call('step.panel_state', { step: 'upper_meta', params: {} });
check(JSON.stringify(ps.params.path.resources.map((r) => [r.name, r.cached, r.license])) === JSON.stringify([['upper_meta', false, 'CC BY 4.0']]), "the File param offers the resource, not cached");
const notYet = JSON.parse(await rpcReply(py, 'resources.get', { name: 'upper_meta' }));
check(!notYet.ok && notYet.error.message.includes('not downloaded yet'), 'resources.get in Pyodide without the worker\'s download: refused (no JSPI needed)');
const info = await call('resources.info', { name: 'upper_meta' });
const cacheDir = info.path.slice(0, info.path.lastIndexOf('/'));
py.FS.mkdirTree(cacheDir);
py.FS.writeFile(`${cacheDir}/.download-bad`, new TextEncoder().encode('tampered'));
const bad = JSON.parse(await rpcReply(py, 'resources.get', { name: 'upper_meta', staged: `${cacheDir}/.download-bad` }));
check(!bad.ok && bad.error.message.includes('sha256') && !py.FS.analyzePath(info.path).exists && !py.FS.analyzePath(`${cacheDir}/.download-bad`).exists, 'a download with another sha256: refused, nothing kept');
py.FS.writeFile(`${cacheDir}/.download-1`, bytes);
const got = await call('resources.get', { name: 'upper_meta', staged: `${cacheDir}/.download-1` });
check(got.downloaded && got.path === info.path && got.bytes === bytes.length && !py.FS.analyzePath(`${cacheDir}/.download-1`).exists, 'resources.get with staged: checked and moved into the cache');
check((await call('resources.get', { name: 'upper_meta' })).downloaded === false, 'then cached');
const rm = await call('step.run', { step: 'upper_meta', params: { path: got.path } });
check(rm.entry.params.path_resource === 'upper_meta' && rm.entry.params.path_sha256 === sha, 'a run on it records path_resource');

// ---------------------------------------------------------------- sclab dev77: a plugin's dataset type
// the worker's path (worker.ts stageDataset): the file's bytes into MEMFS under /data by its name, then inspect and open
const fcsv = `cell,${Array.from({ length: 8 }, (_, j) => `g${j}`).join(',')}\n${Array.from({ length: 40 }, (_, i) => `c${i},${Array.from({ length: 8 }, (_, j) => (i * j) % 5).join(',')}`).join('\n')}\n`;
py.FS.mkdirTree('/data');
py.FS.writeFile('/data/cells.fakecsv', new TextEncoder().encode(fcsv));
const finfo = await call('dataset.inspect', { path: '/data/cells.fakecsv' });
check(finfo.format === 'plugin' && finfo.format_label === 'Fake CSV .fakecsv · wasm-plug' && finfo.n_obs === null && !finfo.can_cap_barcodes, "dataset.inspect: the plugin's type, named (the size check's Format)");
const fopen = await call('dataset.open', { path: '/data/cells.fakecsv', name: 'cells.fakecsv', workflow: 'standard' });
check(fopen.n_obs === 40 && fopen.n_vars === 8 && fopen.lazy === false && fopen.name === 'cells.fakecsv', 'dataset.open: read in full by its reader (not view only)');
// (8 genes: QC's defaults would leave no cell. Cells 0, 5, … have no counts, so 32 of the 40 are kept)
const fqc = await call('step.run', { step: 'qc', params: { min_counts: 1, min_genes: 1 } });
check(fqc.entry.status === 'success' && fqc.summary.n_obs === 32, 'a step runs on it');
check((await call('session.code')).code.includes('cells.fakecsv'), 'the generated code reads it by its name');
py.FS.writeFile('/data/cells.unknowncsv', new TextEncoder().encode(fcsv));
const unk = JSON.parse(await rpcReply(py, 'dataset.open', { path: '/data/cells.unknowncsv', name: 'cells.unknowncsv' }));
check(!unk.ok && unk.error.type === 'ValueError' && unk.error.message.includes('.fakecsv'), 'a type no plugin reads: refused by read_adata');
console.log('smoke-plugins: all ok');
