// Node Pyodide check of Doublet Detection's "Combine calls" area through the rpc, as the worker calls it (replies through
// MEMFS files): steps.list carries the hidden combine_doublets schema as the owner's `sub`; its panel before any
// detection (reason, no options), a scrublet run (auto-combine, history), the panel after (options, n_doublets,
// combined), Combine with another rule through step.run, Drop doublets as filter_rows on doublet_label (the app's
// shared Drop path) and through step.action, then replay of the history on the reopened file.
//   node scripts/check-doublets.mjs <sclab-web root> <synthetic.h5ad>
import { readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { rpcReply } from './pyfiles.mjs';

const [root, data] = process.argv.slice(2);
if (!root || !data) {
  console.error('usage: node scripts/check-doublets.mjs <sclab-web root> <synthetic.h5ad>');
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
  if (!res.ok) throw new Error(`${method}: ${res.error.type}: ${res.error.message}`);
  return res.result;
};

await call('packages.offer', { optional: manifest.optional });
await call('env.info');
py.FS.mkdirTree('/data');
const path = `/data/${basename(data)}`;
py.FS.writeFile(path, readFileSync(data));
await call('dataset.open', { path, name: basename(data) });
for (const step of ['qc', 'preprocess', 'pca']) assert((await call('step.run', { step, params: {} })).entry.status === 'success', step);

// the hidden step's schema rides with Doublet Detection's
const list = await call('steps.list');
assert(!list.some((s) => s.name === 'combine_doublets'), 'combine_doublets is not a step of the row');
const dd = list.find((s) => s.name === 'doublet_detection');
const sub = dd?.sub?.find((s) => s.name === 'combine_doublets');
assert(!!sub && sub.hidden === true, 'doublet_detection.sub holds the hidden combine_doublets schema');
assert(sub.description === 'Combine Doublet Calls', `description ${sub.description}`);
assert(JSON.stringify(sub.params.map((p) => p.name)) === '["rule","methods"]', 'params rule, methods');
assert(sub.actions.length === 1 && sub.actions[0].name === 'drop_doublets' && sub.actions[0].style === 'danger', 'action drop_doublets (danger)');

// before any detection
let ps = await call('step.panel_state', { step: 'combine_doublets', params: {} });
assert(ps.reason === 'Run a detection method first', `reason before detection: ${ps.reason}`);
assert(ps.n_doublets === 0 && ps.combined === null, 'no doublets, nothing combined yet');
assert(ps.params.methods.options.length === 0, 'no methods with calls yet');

// scrublet (an optional package, installed as the worker does)
await py.loadPackage(manifest.optional.scrublet.packages, { messageCallback: () => {} });
await call('packages.installed', { feature: 'scrublet' });
const flavors = (await call('step.panel_state', { step: 'doublet_detection', params: {} })).params.flavor.options.map((o) => o[1]);
assert(['doubletdetection', 'scDblFinder', 'scrublet'].every((f) => flavors.includes(f)), `flavor options list every method: ${flavors}`);
const run = await call('step.run', { step: 'doublet_detection', params: { flavor: 'scrublet' } });
assert(run.entry.status === 'success', 'doublet_detection (scrublet)');
assert(run.entry.step === 'Doublet Detection' && run.entry.params.flavor === 'scrublet', `step.run answers with the detection's own entry, not the auto-combine's (got ${run.entry.step})`);
const hist = run.summary.history.map((h) => h.step);
lap(`history ${JSON.stringify(hist)}`);
assert(hist.at(-1) === 'Combine Doublet Calls', 'the detection run auto-combined: a "Combine Doublet Calls" entry follows');
assert(run.summary.obs.some((o) => o.name === 'doublet_label'), 'doublet_label in obs');

ps = await call('step.panel_state', { step: 'combine_doublets', params: {} });
assert(ps.reason === null, `no reason after detection: ${ps.reason}`);
assert(JSON.stringify(ps.params.methods.options.map((o) => o[1])) === '["scrublet"]', `methods with calls: ${JSON.stringify(ps.params.methods.options)}`);
assert(JSON.stringify(ps.params.methods.value) === '["scrublet"]' && ps.params.rule.value === 'any', 'defaults: scrublet, any');
assert(ps.combined?.rule === 'any' && JSON.stringify(ps.combined.methods) === '["scrublet"]', `combined ${JSON.stringify(ps.combined)}`);
assert(ps.n_doublets === 0 && ps.actions.drop_doublets?.enabled === false, `scrublet called ${ps.n_doublets} doublets on this data: Drop doublets disabled`);
lap(`tooltip with none: ${ps.actions.drop_doublets?.tooltip}`);

// the synthetic data has no real doublets: call 12 cells so Combine and Drop have something to do
py.runPython(`
import pandas as pd, sclab_web.rpc as r
o = r.S.adata.obs
lab = o["scrublet_label"].astype(str).to_numpy().copy()
lab[:12] = "doublet"
o["scrublet_label"] = pd.Categorical(lab, categories=["singlet", "doublet"])
`);
const first = await call('step.run', { step: 'combine_doublets', params: { rule: 'any', methods: ['scrublet'] } });
assert(first.entry.status === 'success', 'Combine (any)');
ps = await call('step.panel_state', { step: 'combine_doublets', params: {} });
const nAny = ps.n_doublets;
assert(nAny === 12, `${nAny} cells called doublet`);
assert(ps.actions.drop_doublets?.enabled === true, 'Drop doublets enabled');
lap(`tooltip: ${ps.actions.drop_doublets?.tooltip}`);

// Combine through step.run with another rule
const comb = await call('step.run', { step: 'combine_doublets', params: { rule: 'all', methods: ['scrublet'] } });
assert(comb.entry.status === 'success' && comb.entry.step === 'Combine Doublet Calls', 'Combine (all): history entry');
ps = await call('step.panel_state', { step: 'combine_doublets', params: { rule: 'all', methods: ['scrublet'] } });
assert(ps.combined.rule === 'all' && ps.n_doublets === nAny, 'one method: all = any');
ps = await call('step.panel_state', { step: 'combine_doublets', params: { rule: 'any', methods: [] } });
assert(ps.reason === 'Choose at least one method', `no methods: ${ps.reason}`);

// Drop doublets as the app does (filter_rows on doublet_label, the shared Keep/Drop path)
const before = (await call('dataset.summary')).n_obs;
const c = await call('selection.count', { filters: { doublet_label: { isin: ['doublet'] } }, drop: true });
assert(c.selected === nAny && c.kept === before - nAny && c.reason === null, `dry run: ${c.selected} selected, ${c.kept} kept`);
const drop = await call('step.run', { step: 'filter_rows', params: { filters: { doublet_label: { isin: ['doublet'] } }, n: c.selected, drop: true } });
assert(drop.entry.status === 'success' && drop.summary.n_obs === before - nAny, `Drop: ${before} -> ${drop.summary.n_obs} cells`);
ps = await call('step.panel_state', { step: 'combine_doublets', params: {} });
assert(ps.n_doublets === 0 && ps.actions.drop_doublets?.enabled === false, 'no doublets left: Drop doublets disabled');

// sclab's own action runs the same filter_rows: call 5 more cells, combine, then step.action
py.runPython(`
import pandas as pd, sclab_web.rpc as r
o = r.S.adata.obs
lab = o["scrublet_label"].astype(str).to_numpy().copy()
lab[:5] = "doublet"
o["scrublet_label"] = pd.Categorical(lab, categories=["singlet", "doublet"])
`);
await call('step.run', { step: 'combine_doublets', params: { rule: 'any', methods: ['scrublet'] } });
ps = await call('step.panel_state', { step: 'combine_doublets', params: {} });
assert(ps.n_doublets === 5, `${ps.n_doublets} cells called doublet`);
const n0 = (await call('dataset.summary')).n_obs;
const act = await call('step.action', { step: 'combine_doublets', action: 'drop_doublets' });
assert(act.summary.n_obs === n0 - 5, `step.action drop_doublets: ${n0} -> ${act.summary.n_obs}`);

// the history up to the auto-combine replays on the reopened file (the hidden step replays too; the calls
// injected above are not in the history)
await call('dataset.open', { path, name: basename(data) });
await call('session.replay', { entries: run.summary.history });
const re = await call('dataset.summary');
assert(re.history.map((h) => h.step).join() === hist.join(), `replay: ${re.history.map((h) => h.step).join(' > ')}`);
assert(re.obs.some((o) => o.name === 'doublet_label'), 'replay: doublet_label in obs');
const code = (await call('session.code')).code;
assert(code.includes('combine_doublets'), 'generated code has combine_doublets');
lap('done');
