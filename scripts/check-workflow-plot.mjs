// Node Pyodide check that a workflow's plot defaults reach the app through the real rpc (src/py/sclab_web/rpc.py): `[plot]`
// as WorkflowInfo.plot (workflow.list / workflow.set), each slot's `plot` in steps.list (WorkflowSlot.plot), and the hidden
// combine_doublets step's slot (with its plot) in Doublet Detection's `sub`; step.run's `plot` (sclab dev75: the step's
// requests and its slot's plot); then what the app's rules (workflowPlot.ts) make of them on this dataset.
//   node scripts/check-workflow-plot.mjs <sclab-web root> <synthetic.h5ad>
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { rpcReply } from './pyfiles.mjs';

const [root, data] = process.argv.slice(2);
if (!root || !data) {
  console.error('usage: node scripts/check-workflow-plot.mjs <sclab-web root> <synthetic.h5ad>');
  process.exit(2);
}
const base = join(root, 'public/pyodide') + '/';
const manifest = JSON.parse(readFileSync(base + 'manifest.json', 'utf8'));
const { loadPyodide } = await import(pathToFileURL(base + 'pyodide.mjs').href);
const py = await loadPyodide({ indexURL: base, lockFileURL: base + 'sclab-lock.json', packageBaseUrl: base });
await py.loadPackage(manifest.packages, { messageCallback: () => {} });
const dir = '/home/pyodide/sclab_web';
py.FS.mkdirTree(dir);
for (const f of readdirSync(join(root, 'src/py/sclab_web')).filter((f) => f.endsWith('.py')))
  py.FS.writeFile(`${dir}/${f}`, readFileSync(join(root, 'src/py/sclab_web', f), 'utf8'));
await py.runPythonAsync('import sclab, sclab_web');
console.log('sclab ' + py.runPython('sclab.__version__'));
const call = async (method, params = {}) => {
  const res = JSON.parse(await rpcReply(py, method, params));
  if (!res.ok) throw new Error(`${method}: ${res.error.type}: ${res.error.message}`);
  return res.result;
};

let bad = 0;
const expect = (what, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) bad++;
  console.log(`${ok ? 'ok' : 'FAILED'} · ${what}: ${JSON.stringify(got)}${ok ? '' : ` (want ${JSON.stringify(want)})`}`);
};

const TOML = `sclab_workflow = 1
name = "Plot defaults"

[plot]
color = "leiden"
data_key = "X_2Dumap"

[[steps]]
step = "qc"

[[steps]]
step = "preprocess"

[[steps]]
step = "pca"
plot = { data_key = "X_pca", color = "total_counts" }

[[steps]]
step = "neighbors"

[[steps]]
step = "umap"

[[steps]]
step = "cluster"
plot = { color = "leiden" }

[[steps]]
step = "doublet_detection"

[[steps]]
step = "combine_doublets"
plot = { color = "leiden" }
`;

py.FS.mkdirTree('/data');
const path = `/data/${basename(data)}`;
py.FS.writeFile(path, readFileSync(data));
const summary = await call('dataset.open', { path, name: basename(data), workflow: TOML });
console.log('open', JSON.stringify({ obsm: summary.obsm.map((o) => o.key), obs: summary.obs.map((c) => c.name) }));

// WorkflowInfo.plot: the active workflow, as workflow.list and workflow.set return it
const list = await call('workflow.list');
expect('workflow.list active: name', list.active.name, 'Plot defaults');
expect('workflow.list active: [plot]', list.active.plot, { color: 'leiden', data_key: 'X_2Dumap' });
expect('workflow.list builtins carry a plot table (Standard: none)', list.builtin.find((w) => w.key === 'standard').plot, {});
const set = await call('workflow.set', { toml: TOML });
expect('workflow.set: [plot]', set.workflow.plot, { color: 'leiden', data_key: 'X_2Dumap' });
const sub0 = await call('workflow.set', { key: 'standard' });
expect('workflow.set standard: no [plot]', sub0.workflow.plot, {});
await call('workflow.set', { toml: TOML });

// WorkflowSlot.plot: steps.list
const steps = await call('steps.list');
const slotPlot = (name) => steps.find((s) => s.name === name)?.slots?.map((x) => x.plot);
expect('steps.list pca slot plot', slotPlot('pca'), [{ data_key: 'X_pca', color: 'total_counts' }]);
expect('steps.list cluster slot plot', slotPlot('cluster'), [{ color: 'leiden' }]);
expect('steps.list umap slot plot (none: empty table)', slotPlot('umap'), [{}]);

// the hidden combine_doublets step's slots ride in Doublet Detection's `sub`
const dd = steps.find((s) => s.name === 'doublet_detection');
const sub = dd?.sub?.find((s) => s.name === 'combine_doublets');
if (!sub) console.log('skip · this sclab has no combine_doublets (Doublet Detection has no `sub`)');
else expect('doublet_detection sub: combine_doublets slot plot', sub.slots.map((x) => x.plot), [{ color: 'leiden' }]);
expect('no "Not installed" placeholder for the hidden step', steps.some((s) => s.name === 'combine_doublets' && s.unavailable), false);

// what the app makes of it on this dataset
// (node needs the .ts extension on the relative import: a copy with it rewritten)
const tmp = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'workflow-plot-'));
for (const f of ['stepPlot.ts', 'workflowPlot.ts']) writeFileSync(join(tmp, f), readFileSync(join(root, 'src/lib/state', f), 'utf8').replace("from './stepPlot'", "from './stepPlot.ts'"));
const { openPlot, stepPlot } = await import(pathToFileURL(join(tmp, 'workflowPlot.ts')).href);
const embs = (s) => s.obsm.filter((o) => o.width >= 2).map((o) => o.key);
const cols = (s) => s.obs.map((c) => c.name);
expect('open: [plot] as far as the data has it', openPlot(set.workflow.plot, embs(summary), cols(summary)), {
  data: embs(summary).includes('X_2Dumap') ? 'X_2Dumap' : null,
  color: cols(summary).includes('leiden') ? 'leiden' : null,
});
let prev = summary;
for (const step of ['qc', 'preprocess', 'pca', 'neighbors', 'umap', 'cluster']) {
  const r = await call('step.run', { step, params: {} });
  // sclab dev75: the run's plot, the step's own requests (QC, Preprocess: their metadata views) and its slot's plot
  // merged in (the slot's wins); the app takes it as it is (StepResult.plot)
  const slot = steps.find((s) => s.name === step).slots[0].plot;
  for (const [k, v] of Object.entries(slot)) expect(`${step}: the run's plot has its slot's ${k}`, r.plot?.[k], v);
  if (step === 'qc') expect("qc: the run's plot is QC's metadata view", [r.plot?.data_key, r.plot?.selected_axes_1], ['metadata', 'barcode_rank']);
  if (step === 'neighbors') expect('neighbors: no plot', r.plot, null);
  const c = stepPlot({
    step, params: r.entry.params, before: embs(prev), now: embs(r.summary), columnsBefore: cols(prev), columns: cols(r.summary),
    workflow: set.workflow.plot, requested: r.plot, handEdited: false,
  });
  console.log(`${step} · data ${JSON.stringify(c.data)} · color ${JSON.stringify(c.color)}`);
  if (step === 'pca') expect('pca: the slot plot (X_pca, total_counts) wins', [c.data?.value, c.data?.from, c.color?.value, c.color?.from], ['X_pca', 'step', 'total_counts', 'step']);
  if (step === 'umap') expect('umap: no slot plot; X_2Dumap by the built-in rule', [c.data?.value, c.data?.from], ['X_2Dumap', 'builtin']);
  if (step === 'cluster') expect('cluster: leiden (slot plot)', [c.color?.value, c.color?.from], ['leiden', 'step']);
  if (step === 'neighbors') expect('neighbors: nothing', [c.data, c.color], [null, null]);
  prev = r.summary;
}

if (bad) {
  console.error(`${bad} checks failed`);
  process.exit(1);
}
console.log('all checks passed');
