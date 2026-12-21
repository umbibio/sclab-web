// Node Pyodide check of Doublet detection's Methods (src/lib/state/steps.svelte.ts run, detMethods.svelte.ts, doubletMulti.ts):
// QC, Preprocess, PCA, then the job the app runs for several methods through the rpc as the worker calls it (replies through
// MEMFS files): each method's panel (step.panel_state with flavor = the method, the options it didn't set unset) says whether
// it can run here (scrublet and scDblFinder-py offered for install, doubletdetection kernel-only), the installs as the worker
// does them, then one step.run per checked method (scrublet, scDblFinder), the options of one never carried into the other, a
// method that fails (doubletdetection: refused) while the next one runs, the History entries (flavor a string each, the Combine
// call after each), the pair and group rules and the plot rule on the real entries, and the replay of them on the reopened file.
//   node scripts/check-doublet-multi.mjs <sclab-web root> <synthetic.h5ad>
import { readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { rpcReply } from './pyfiles.mjs';

const [root, data] = process.argv.slice(2);
if (!root || !data) {
  console.error('usage: node scripts/check-doublet-multi.mjs <sclab-web root> <synthetic.h5ad>');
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
  if (!res.ok) throw Object.assign(new Error(`${method}: ${res.error.type}: ${res.error.message}`), { type: res.error.type });
  return res.result;
};

const D = await import(pathToFileURL(join(root, 'src/lib/state/doubletMulti.ts')).href);
const { stepColor } = await import(pathToFileURL(join(root, 'src/lib/state/stepPlot.ts')).href);
let bad = 0;
const expect = (what, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) bad++;
  console.log(`${ok ? 'ok' : 'FAILED'} · ${what}: ${JSON.stringify(got)}${ok ? '' : ` (want ${JSON.stringify(want)})`}`);
};

await call('packages.offer', { optional: manifest.optional });
await call('env.info');
py.FS.mkdirTree('/data');
const path = `/data/${basename(data)}`;
py.FS.writeFile(path, readFileSync(data));
await call('dataset.open', { path, name: basename(data) });
for (const step of ['qc', 'preprocess', 'pca']) await call('step.run', { step, params: {} });

// what the panel does for a method: its own panel, the options it didn't set dropped from sclab's memory first
const OPTIONS = ['backend', 'n_iters', 'override_layer', 'layer'];
const ask = (params) => call('step.panel_state', { step: 'doublet_detection', params, unset: OPTIONS.filter((n) => !(n in params)) });
const can = (p) => !p.unavailable && !p.install;

// ---- before any install: what can run here
let panels = Object.fromEntries(await Promise.all(D.DET_METHODS.map(async (m) => [m, await ask({ flavor: m })])));
expect('before install: availability', D.DET_METHODS.map((m) => can(panels[m])), [false, false, false]);
expect('before install: scrublet offers its feature', panels.scrublet.install?.feature, 'scrublet');
expect('before install: scDblFinder offers scDblFinder-py (Python)', panels.scDblFinder.install?.feature, 'scDblFinder-py');
expect('doubletdetection: no offer (needs a kernel), sclab\'s reason', [panels.doubletdetection.install, /doubletdetection/.test(panels.doubletdetection.unavailable ?? '')], [null, true]);
expect('default with nothing available: none checked', D.defaultMethods(Object.fromEntries(D.DET_METHODS.map((m) => [m, can(panels[m])]))), []);

// ---- the installs, as the worker does them
for (const feature of ['scrublet', 'scDblFinder-py']) {
  await py.loadPackage(manifest.optional[feature].packages, { messageCallback: () => {} });
  await call('packages.installed', { feature });
}
panels = Object.fromEntries(await Promise.all(D.DET_METHODS.map(async (m) => [m, await ask({ flavor: m })])));
expect('after install: availability', D.DET_METHODS.map((m) => can(panels[m])), [true, false, true]);
expect('scDblFinder runs in Python here (backend)', panels.scDblFinder.params.backend.value, 'python');
expect('the note: scDblFinder in Python', D.methodNote('scDblFinder', panels.scDblFinder.params.backend.value), 'Python');
expect('default: scrublet', D.defaultMethods(Object.fromEntries(D.DET_METHODS.map((m) => [m, can(panels[m])]))), ['scrublet']);
expect('scrublet panel shows override_layer, not n_iters or backend', ['override_layer', 'n_iters', 'backend'].map((k) => panels.scrublet.params[k]?.visible), [true, false, false]);
expect('scDblFinder panel shows its backend', panels.scDblFinder.params.backend?.visible, true);
expect('each method\'s outputs: its own columns', panels.scDblFinder.outputs?.[0]?.location?.obs, ['scDblFinder_label', 'scDblFinder_score', 'scDblFinder_cluster']);

// ---- the job: scrublet with an option set, then scDblFinder with none; one step.run each
const h0 = (await call('dataset.summary')).history.length;
const plan = [
  ['scrublet', { override_layer: true, layer: 'counts' }],
  ['scDblFinder', {}],
];
const runs = [];
for (const [m, opts] of plan) {
  const params = { flavor: m, ...opts };
  await ask(params); // sclab's values for this method are its own
  runs.push(await call('step.run', { step: 'doublet_detection', params }));
}
const sum = runs[runs.length - 1].summary;
const added = sum.history.slice(h0);
expect('History: each method then its Combine call', added.map((e) => e.step), ['Doublet Detection', 'Combine Doublet Calls', 'Doublet Detection', 'Combine Doublet Calls']);
expect('History: flavor a string in each, a single-method entry', added.filter((e) => e.step === 'Doublet Detection').map((e) => e.params.flavor), ['scrublet', 'scDblFinder']);
expect('step.run answers with the detection\'s own entry each time', runs.map((r) => r.entry.params.flavor), ['scrublet', 'scDblFinder']);
expect('scrublet\'s option recorded', added[0].params.override_layer, true);
expect('scrublet\'s entry carries no scDblFinder / doubletdetection options', ['backend', 'n_iters', 'clusters'].map((k) => k in added[0].params), [false, false, false]);
expect('scDblFinder: its option did not carry over from scrublet', added[2].params.override_layer, false);
expect('scDblFinder: backend python recorded, not default-dependent', added[2].params.backend, 'python');
expect('obs: both methods\' columns', ['scrublet_label', 'scDblFinder_label', 'doublet_label'].map((c) => sum.obs.some((o) => o.name === c)), [true, true, true]);
expect('plot: the label of the last method that finished', stepColor('doublet_detection', runs[1].entry.params, sum.obs.map((o) => o.name)), 'scDblFinder_label');
expect('plot after one method alone: its own', stepColor('doublet_detection', runs[0].entry.params, sum.obs.map((o) => o.name)), 'scrublet_label');
const marked = (i) => i === h0 + 2;
expect('pair rule: the second method\'s entry, past the Combine call', [h0, h0 + 2].map((i) => D.isDetPair(sum.history, i, marked)), [false, true]);
expect('group: both rows', [h0, h0 + 2].map((i) => D.detGroup(sum.history, i, marked)), [['scrublet', 'scDblFinder'], ['scrublet', 'scDblFinder']]);
expect('History rows\' labels', added.filter((e) => e.step === 'Doublet Detection').map((e) => D.rowStep('Doublet detection', e.step, e.params)), ['Doublet detection · scrublet', 'Doublet detection · scDblFinder']);

// ---- a method that can't run fails (the real refusal); the next one still runs
let failed = null;
try {
  await ask({ flavor: 'doubletdetection' });
  await call('step.run', { step: 'doublet_detection', params: { flavor: 'doubletdetection' } });
} catch (e) {
  failed = e;
}
expect('doubletdetection: refused before anything is recorded', [failed?.type, /doubletdetection/.test(failed?.message ?? '')], ['ValueError', true]);
const afterFail = await call('dataset.summary');
expect('a refused run adds no History entry', afterFail.history.length, sum.history.length);
await ask({ flavor: 'scrublet' });
const again = await call('step.run', { step: 'doublet_detection', params: { flavor: 'scrublet' } });
expect('the next method runs after the refusal', [again.entry.status ?? 'success', again.entry.params.flavor], ['success', 'scrublet']);
expect('a rerun of scrublet on its own (not marked by the app): not a pair', D.isDetPair(again.summary.history, again.summary.history.length - 2, () => false), false);

// ---- every entry replays as a normal single-method run on the reopened file
await call('dataset.open', { path, name: basename(data) });
const entries = again.summary.history.filter((e) => (e.status ?? 'success') === 'success');
await call('session.replay', { entries });
const re = await call('dataset.summary');
expect('replay: the same steps', re.history.map((e) => e.step), entries.map((e) => e.step));
expect('replay: each detection with its flavor', re.history.filter((e) => e.step === 'Doublet Detection').map((e) => e.params.flavor), ['scrublet', 'scDblFinder', 'scrublet']);
expect('replay: both columns back', ['scrublet_label', 'scDblFinder_label'].map((c) => re.obs.some((o) => o.name === c)), [true, true]);
// an entry from before the Methods (single method, no marks) is no group
expect('old entry: no group', D.detGroup(re.history, re.history.findIndex((e) => e.step === 'Doublet Detection'), () => false), []);

if (bad) {
  console.error(`${bad} checks failed`);
  process.exit(1);
}
console.log('ok');
