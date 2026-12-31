// The dataset switcher's state (datasets.svelte.ts) in node against the mock backend: Vite bundles it with the Svelte
// plugin (runes compile), then two datasets open, merge, and the switcher's flows run through the objects the
// components use. No DOM, no Python. Checks: a merge's parents are the app's own record (dataset ids and names, not
// the label values), Remove of a merge's parent says so, loading a not-loaded dataset (a click: the size check
// passes) is the "Loading dataset" job (chip "Loading pbmc-12k") with Cancel and Stop back to the dataset left, Export… of a dataset in browser storage is the .h5ad export job on its copy (snapshot.export), Stop is off for a
// merged dataset only without a restore point. A workflow chosen that a backend lacks (a plugin's): Standard is sent
// there and said once per backend switch, the choice kept (stored with its name and plugin) and sent again where the
// plugin is back.
//
//   node scripts/test-datasets-state.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'datasets-state-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  plugins: [svelte()],
  resolve: { conditions: ['browser'] },
  build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/datasets-state.entry.ts'), formats: ['es'], fileName: 'state' } },
});

// what the modules expect from a browser
globalThis.location = { protocol: 'http:', search: '?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const saved = [];
globalThis.document = {
  createElement: () => ({ click() {}, remove() {}, set download(v) { saved.push(v); } }),
  body: { appendChild() {} },
};
const { datasets, dataset, runtime, steps, toasts, openPending, records, workflows } = await import(pathToFileURL(join(out, 'state.js')).href);

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const until = async (cond, what, ms = 30000) => {
  for (let t = 0; t < ms; t += 20) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  console.log('DEBUG', JSON.stringify(toasts.msgs.slice(-3).map((m) => m.text)), JSON.stringify({ cur: datasets.current?.name, busy: steps.busy, merge: datasets.merge && { error: datasets.merge.error, mem: datasets.merge.mem, can: datasets.canCreate } }));
  throw new Error(`timed out: ${what}`);
};
const lastToast = () => toasts.msgs[toasts.msgs.length - 1]?.text;
const calls = [];
const realCall = runtime.backend.call.bind(runtime.backend);
const mergeCalls = [];
runtime.backend.call = (method, params, opts) => (calls.push(method), method === 'merge.create' && mergeCalls.push(JSON.parse(JSON.stringify(params))), realCall(method, params, opts));
let storage = true;
const statusCall = runtime.backend.call;
runtime.backend.call = (method, params, opts) =>
  method === 'snapshot.status' && !storage ? Promise.resolve({ available: false, quota_bytes: null, usage_bytes: null, reason: 'off' }) : statusCall(method, params, opts);

async function open(url) {
  await dataset.prepare({ kind: 'url', url });
  await openPending(null);
  await until(() => !dataset.pending && !steps.busy, `open ${url}`);
}

await runtime.boot();
await open('http://example.test/pbmc.h5ad');
await open('http://example.test/bladder.h5ad');
const [a, b] = datasets.list;
eq(datasets.list.map((d) => d.name), ['pbmc', 'bladder'], 'two datasets');
eq([a.copy, datasets.currentId], [null, b.id], 'pbmc left unchanged: not loaded, bladder current');

// ---------- merge: parents are the app's record, not the label values ----------
datasets.openMerge();
a.bytes = 0.2e9; // the mock's 1.1 GB per dataset would be too large to merge
datasets.setMerge({ sel: { [a.id]: true, [b.id]: true }, vals: { [a.id]: 'A', [b.id]: 'B' }, name: 'merged' });
await datasets.previewMerge();
eq([datasets.merge.error, !!datasets.mergeShown?.preview], ['', true], 'preview shown');
await datasets.createMerge();
await until(() => !steps.busy, 'merge job');
const m = datasets.current;
eq(m.name, 'merged', 'merged is current');
eq(m.parents, [{ id: a.id, name: 'pbmc' }, { id: b.id, name: 'bladder' }], 'parents: dataset ids and names, not label values');
eq(dataset.summary.history[0].params.parents.map((p) => p.name), ['A', 'B'], "sclab's entry keeps the label values");
// sclab dev97 merge_datasets(lineage_ids=): each merge_input names its input's entry (pbmc was read again from its file
// for the merge: a fresh id of its own there), by its value in the label column
await records.idle();
const mergeIds = mergeCalls.at(-1)?.lineage_ids;
eq(mergeIds, { A: { id: records.of(a).id, name: 'pbmc' }, B: { id: records.of(b).id, name: 'bladder' } }, 'merge.create sends lineage_ids: the inputs\' entries');
eq(records.of(m).lineage.derived_from.map((p) => [p.id, p.name, p.relation, p.cells.value]), [[records.of(a).id, 'pbmc', 'merge_input', 'A'], [records.of(b).id, 'bladder', 'merge_input', 'B']], "the merge's record names the inputs' entries");
eq(datasets.kids(a.id).map((d) => d.name), ['merged'], 'remove check finds the merge');
datasets.startRename(a.id);
datasets.rename.text = 'pbmc-12k';
await datasets.commitRename();
eq(datasets.kids(a.id).map((d) => d.name), ['merged'], 'remove check after a rename of the parent');
eq(datasets.mergedFrom(m), 'Merged from pbmc-12k, bladder', 'tooltip: parents by their names now');
datasets.remove(a.id);
eq(datasets.dialog, { kind: 'remove', ids: [a.id] }, 'Remove asks');
eq(datasets.askView.note, "“merged” uses this dataset · its history can't replay without it", 'removing a parent says so');
datasets.closeDialog();

// ---------- Stop for a merged dataset: its browser copy is the restore point ----------
eq([m.copy != null, steps.restorePointAt], [true, dataset.summary.history.length], 'merged copy written and seeded as restore point');

// ---------- Not loaded: the Loading dataset job; Stop and Cancel go back ----------
eq(datasets.rec(a.id).copy, null, 'pbmc not loaded');
eq(datasets.sizeLevel(datasets.rec(a.id)), 'ok', 'the size check passes');
datasets.pick(a.id);
eq(datasets.dialog, null, 'no ask: it loads at once');
await until(() => steps.job.dataset?.kind === 'load', 'loading job (merged saved first)', 15000);
eq([steps.job.dataset.title, steps.job.dataset.cancel, steps.job.dataset.back, steps.job.dataset.chip], ['Loading dataset', true, 'merged', 'Loading pbmc-12k'], 'Loading dataset job, Cancel, back to merged, chip');
eq(steps.stopBlock, '', 'Stop available while loading');
await new Promise((r) => setTimeout(r, 200));
await steps.stop();
await until(() => !steps.busy, 'stop done', 15000);
eq([datasets.current?.name, lastToast()], ['merged', 'Loading stopped · back to merged'], 'Stop: back to merged');

datasets.pick(a.id);
await until(() => steps.job.dataset?.kind === 'load' && steps.job.phase === 'running', 'loading job again');
await new Promise((r) => setTimeout(r, 200));
steps.cancel();
await until(() => !steps.busy, 'cancel done', 15000);
eq([datasets.current?.name, lastToast()], ['merged', 'Loading canceled · back to merged'], 'Cancel: back to merged');

datasets.pick(a.id);
await until(() => !steps.busy && datasets.current?.id === a.id, 'load pbmc', 15000);
eq(lastToast(), 'Switched to pbmc-12k', 'loaded');

// ---------- Export… of a dataset in browser storage: the .h5ad export job on its copy ----------
eq(m.copy != null, true, 'merged kept in browser storage');
calls.length = 0;
const exp = datasets.exportRow(m.id);
await until(() => !!steps.job.export, 'export job starts');
eq([steps.job.export.kind, steps.job.export.name], ['h5ad', 'merged.h5ad'], 'export job: merged.h5ad');
await exp;
eq(calls.includes('snapshot.export'), true, 'export goes through snapshot.export (compressed by Python)');
eq([saved.at(-1), lastToast(), datasets.editOf(m)], ['merged.h5ad', 'Export ready: merged.h5ad', 'Saved'], 'file saved, merged Saved');

// a switch between datasets in browser storage stays the no-Cancel switch job
const sw = datasets.switchTo(m.id, false);
eq([steps.job.dataset?.kind, steps.job.dataset?.cancel], ['switch', false], 'cached switch: Switching dataset, no Cancel');
await sw;
eq(datasets.current?.name, 'merged', 'back on merged');

// ---------- no browser storage: a new merge has no restore point, Stop is off ----------
// (from pbmc: a merged dataset can't leave memory without browser storage)
await datasets.switchTo(a.id, true);
eq(datasets.current?.name, 'pbmc-12k', 'on pbmc again');
storage = false;
datasets.openMerge();
m.bytes = 0.2e9; // pbmc (current) is measured at 1.1 GB
datasets.setMerge({ sel: { [a.id]: true, [m.id]: true }, vals: { [a.id]: 'P', [m.id]: 'M' }, name: 'merged two' });
await datasets.previewMerge();
await datasets.createMerge();
await until(() => !steps.busy && datasets.current?.name === 'merged two', 'second merge');
eq([datasets.current.copy, steps.restorePointAt], [null, null], 'no copy, no restore point');
storage = true;
const exp2 = datasets.exportRow(m.id);
await until(() => !!steps.job.export, 'export job on the second merge');
eq(steps.stopBlock, 'No source · export to keep it', 'Stop off: no source, no restore point');
await exp2;

// ---------- a workflow this backend lacks: Standard sent, said once per backend switch; the choice kept, used again where it is ----------
// a plugin's workflow picked where the plugin is installed (a kernel), then a backend without it (the browser's Python).
// A backend switch, as the mock plays it: `wfGone` (its list lacks the key) and runtime.gen (the list is read again).
const REF = 'sclab-web.workflows.ref';
const MISSING = 'Droplet\u00a0QC needs scbamqc · using\u00a0Standard'; // no-break spaces: kept on one line
let nSaid = 0;
const push = toasts.push.bind(toasts);
toasts.push = (kind, text, ...rest) => (kind === 'warning' && /needs|isn't installed here/.test(text) && (eq(text, MISSING, 'the toast names the workflow and its plugin'), nSaid++), push(kind, text, ...rest));
const said = () => nSaid;
const mock = runtime.backend;
// what each open, restore or activation sent as the workflow
const sent = [];
const call0 = mock.call.bind(mock);
mock.call = (m, p, o) => {
  if (p && typeof p === 'object' && 'workflow' in p && /^(dataset\.(open|view|activate|load)|snapshot\.restore)$/.test(m)) sent.push(p.workflow);
  return call0(m, p, o);
};
const sentSince = (k) => [...new Set(sent.slice(k))];
const switchBackend = (gone) => {
  mock.wfGone = gone;
  runtime.gen++;
};
const stored = () => JSON.parse(store.get(REF));
await steps.load();
await workflows.pick(workflows.builtin.find((w) => w.key === 'droplet_qc'));
eq([workflows.ref, workflows.choice.ref], ['droplet_qc', 'droplet_qc'], "the plugin's workflow chosen");
eq([stored().key, stored().name, stored().plugin], ['droplet_qc', 'Droplet QC', 'scbamqc'], 'stored with its name and plugin');

switchBackend('droplet_qc');
let k = sent.length;
await datasets.switchTo(b.id, false);
eq([datasets.current?.name, said()], ['bladder', 1], 'a switch opens it: no failure, the toast says Standard');
eq(sentSince(k), ['standard'], 'Standard sent to the backend lacking it, never the plugin\'s key');
eq([workflows.choice.ref, stored().key, workflows.ref, workflows.active?.key], ['droplet_qc', 'droplet_qc', 'standard', 'standard'], 'the choice kept (stored); Standard in use');
k = sent.length;
await datasets.switchTo(a.id, false);
eq([datasets.current?.name, said()], ['pbmc-12k', 1], 'the next switch: said once only');
eq(sentSince(k), ['standard'], 'Standard sent again');

// back on a backend that has it: the plugin's workflow again, nothing said
switchBackend(null);
k = sent.length;
await datasets.switchTo(b.id, false);
eq(sentSince(k), ['droplet_qc'], 'the plugin is back: its workflow sent');
eq([datasets.current?.name, workflows.active?.key, workflows.ref, said()], ['bladder', 'droplet_qc', 'droplet_qc', 1], 'in use again');

// lacking again after another switch: said again (once); the dataset removed, its file opened again: Standard, not said
switchBackend('droplet_qc');
await datasets.switchTo(a.id, false);
eq([said(), workflows.active?.key], [2, 'standard'], 'another switch: said once more');
await datasets.doRemove([b.id]);
eq(datasets.list.some((d) => d.name === 'bladder'), false, 'bladder removed');
k = sent.length;
await open('http://example.test/bladder.h5ad');
eq([datasets.current?.name, dataset.pending, said()], ['bladder', null, 2], 'its file opens again: Standard, not said again');
eq(sentSince(k), ['standard'], 'Standard sent for the file');
eq(workflows.choice.ref, 'droplet_qc', 'the choice still kept');
switchBackend(null);
mock.call = call0;

console.log(`ok · ${n} checks on the dataset switcher state (mock backend)`);
process.exit(0);
