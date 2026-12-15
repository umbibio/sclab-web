// Node check of plugin discovery (sclab_web.plugins) in Pyodide, on the self-hosted bundle (public/pyodide/), booted as
// the worker boots: a fake plugin installed the way micropip leaves a package (the module and its dist-info with
// entry_points.txt in site-packages), plus one that fails on import. env.info lists both (the broken one with its
// error, the app still works); on a small synthetic dataset the plugin's step is listed under its category, its
// panel resolves, it runs and its code is in the generated script. Synthetic data only.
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
from sclab.methods import register_step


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
check(JSON.stringify(byName.wasmplug.steps) === JSON.stringify([{ name: 'upper_label', title: 'Upper Label', category: 'Annotation' }]), 'its step');
check(byName.brokenplug?.error === "ModuleNotFoundError: No module named 'not_a_module_anywhere'", 'broken plugin reported');
check((await call('packages.list')).plugins.length === 2, 'packages.list lists them');

py.runPython(`
import anndata as ad, numpy as np, pandas as pd
rng = np.random.default_rng(0)
obs = pd.DataFrame({"kind": pd.Categorical(rng.choice(["t", "b"], 50))}, index=[f"c{i}" for i in range(50)])
ad.AnnData(rng.poisson(1.0, (50, 20)).astype("float32"), obs=obs).write_h5ad("/tmp/plug.h5ad")
`);
await call('dataset.open', { path: '/tmp/plug.h5ad' });
const st = (await call('steps.list')).find((s) => s.name === 'upper_label');
check(st?.available && st.category === 'Annotation' && st.params[0].type === 'Choice', 'listed with its schema');
check((await call('step.panel_state', { step: 'upper_label', params: {} })).reason === 'Choose a column', 'panel reason');
const out = await call('step.run', { step: 'upper_label', params: { column: 'kind' } });
check(out.entry.step === 'Upper Label' && out.summary.obs.some((o) => o.name === 'upper' && o.kind === 'categorical'), 'ran: a categorical column');
check(JSON.stringify(out.entry.step_versions) === JSON.stringify({ 'wasm-plug': '0.2.0' }), "History: the plugin's version (step_versions)");
const code = (await call('session.code')).code;
check(code.includes('# Upper Label\nadata.obs["upper"]'), 'its code in the script');
check(code.split('\n')[1].includes('wasm-plug 0.2.0'), "the script header: the plugin's version");
console.log('smoke-plugins: all ok');
