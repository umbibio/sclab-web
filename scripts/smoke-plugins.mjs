// Node check of plugin discovery (sclab_web.plugins) in Pyodide, on the self-hosted bundle (public/pyodide/), booted as
// the worker boots: a fake plugin installed the way micropip leaves a package (the module and its dist-info with
// entry_points.txt in site-packages), plus one that fails on import. env.info lists both (the broken one with its
// error, the app still works); on a small synthetic dataset the plugin's step is listed under its category, its
// panel resolves, it runs and its code is in the generated script. sclab dev75: a plot-only action answers only its plot
// (no History entry), the plugin's workflow is listed with its plugin and set by its key, and its Keep / Drop slot's
// values are edited, kept, reset and run. Synthetic data only.
//
//   node scripts/smoke-plugins.mjs
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { rpcReply } from './pyfiles.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const base = join(root, 'public/pyodide') + '/';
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
plugin(
  'wasm-plug',
  'wasmplug',
  `
import pandas as pd
from sclab.dataset.processor import schema
from sclab.dataset.processor.step import ProcessorStepBase
from sclab.methods import register_step, register_workflow
from sclab.workflows import Workflow


@register_step("Annotation")
class Upper(ProcessorStepBase):
    name = "upper_label"
    description = "Upper Label"
    params = [schema.Choice("column", "Column", schema.ObsColumns())]

    def validate(self, params):
        return None if params.get("column") else "Choose a column"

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
check(JSON.stringify(byName.wasmplug.steps) === JSON.stringify([{ name: 'upper_label', title: 'Upper Label', category: 'annotation' }, { name: 'upper_bins', title: 'Upper Bins', category: 'annotation' }]), 'its steps');
check(byName.brokenplug?.error === "ModuleNotFoundError: No module named 'not_a_module_anywhere'", 'broken plugin reported');
check((await call('packages.list')).plugins.length === 2, 'packages.list lists them');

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
console.log('smoke-plugins: all ok');
