// UMAP Dimensions (HANDOFF "UMAP 2D and 3D"): the 2D / 3D checkboxes replace N components. Both checked: one job of two
// sclab runs (n_components 2, then 3), the job card line "UMAP 2D · 1 of 2" then "UMAP 3D · 2 of 2", two History entries
// (n_components an int each) shown as a pair, the toast "UMAP done · 2D and 3D · 24 s", and the main plot on 2D (3D alone:
// on 3D). None checked: Run disabled with "Choose 2D, 3D or both". Pure rules first, then runs through the mock backend
// whose replies are changed to what the real backend sends (UMAP writes "X_{n}Dumap"; the real run is
// scripts/check-umap-dims.mjs). Vite bundles the stores with the Svelte plugin (runes compile); no DOM.
//
//   node scripts/test-umap-dims.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'umap-dims-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  plugins: [svelte()],
  resolve: { conditions: ['browser'] },
  build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/umap-dims.entry.ts'), formats: ['es'], fileName: 'state' } },
});

globalThis.location = { protocol: 'http:', search: '?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.document = { createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } };
const S = await import(pathToFileURL(join(out, 'state.js')).href);
const { U, P, fromSclab, BackendError, dataset, runtime, steps, plots, MAIN, toasts, openPending, historyRows } = S;

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
  console.log(`ok ${what}`);
};

// ================================================================ pure rules
eq(U.normDims(['3D', '2D']), ['2D', '3D'], 'dimensions run in order, 2D then 3D, whatever the order checked');
eq(U.normDims(['4D', '3D']), ['3D'], 'unknown values drop out');
eq([U.defaultDims(2), U.defaultDims(3), U.defaultDims(undefined), U.defaultDims(5)], [['2D'], ['3D'], ['2D'], ['2D']], 'default: the n_components default names, else 2D');
eq([U.dimN('2D'), U.dimN('3D')], [2, 3], 'n_components per dimension');
eq(U.UMAP_NONE, 'Choose 2D, 3D or both', 'the reason with none checked');
eq(U.umapPart('UMAP', '2D', 0, 2), 'UMAP 2D · 1 of 2', 'job line, first run');
eq(U.umapPart('UMAP', '3D', 1, 2), 'UMAP 3D · 2 of 2', 'job line, second run');
eq([U.doneTag(['2D']), U.doneTag(['3D']), U.doneTag(['2D', '3D'])], ['', ' · 3D', ' · 2D and 3D'], 'toast tail');
const e2 = { step: 'UMAP', params: { n_components: 2, zero_center: false }, status: 'success' };
const e3 = { step: 'UMAP', params: { n_components: 3, zero_center: false }, status: 'success' };
eq(U.isUmapPair(e2, e3), true, 'pair: UMAP 2D then UMAP 3D');
eq(
  [U.isUmapPair(e3, e2), U.isUmapPair(e2, e2), U.isUmapPair(e2, { ...e3, status: 'failed' }), U.isUmapPair(e2, { ...e3, slot: 'umap_int' }), U.isUmapPair({ ...e2, step: 'PCA' }, e3), U.isUmapPair(undefined, e3)],
  [false, false, false, false, false, false],
  'pair: not 3D then 2D, not twice 2D, not a failed run, another slot, another step, a first row',
);
// 2D and 3D in one job, 2D existing before: the 3D one is the only new key, the plot still goes to 2D
const X = ['X_pca', 'X_2Dumap'];
eq(P.stepEmbedding('umap', { n_components: 2 }, X, [...X, 'X_3Dumap']), 'X_2Dumap', 'both, 2D already there: the plot goes to 2D (not to the new 3D)');
eq(P.stepEmbedding('umap', { n_components: 3 }, X, [...X, 'X_3Dumap']), 'X_3Dumap', '3D alone: 3D');
eq(P.stepEmbedding('umap', { n_components: 2 }, ['X_pca'], [...X, 'X_3Dumap']), 'X_2Dumap', 'both, first time: 2D');
// the time hint doubles with two runs (shown from 60 s up)
const est = { memory_bytes: null, seconds_hint: 40 };
eq([fromSclab(est, 0)?.seconds, fromSclab(est, 0, 2)?.seconds], [null, 80], 'time hint: 40 s is under the hint; two runs of it are 80 s');

// ================================================================ the store, against the mock backend
await runtime.boot();
await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
await openPending(null);
const until = async (cond, what, ms = 60000) => {
  for (let t = 0; t < ms; t += 20) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`timed out: ${what}`);
};
await until(() => !dataset.pending && !steps.busy && dataset.summary, 'open');

// replies as the real backend sends them: X_{n}Dumap in obsm, never X_umap; the calls and the job card line are recorded
const realCall = runtime.backend.call.bind(runtime.backend);
let keys = ['X_pca'];
const calls = [];
let failSecond = false;
runtime.backend.call = async (method, params, opts) => {
  const umap = method === 'step.run' && params.step === 'umap';
  if (umap) {
    calls.push({ params: params.params, part: steps.job.part, plotAt: plots.mainControls.data_key });
    if (failSecond && calls.length === 2) throw new BackendError({ type: 'Cancelled', message: 'Cancelled' });
  }
  const res = await realCall(method, params, opts);
  if (!umap) return res;
  const k = `X_${params.params.n_components}Dumap`;
  if (!keys.includes(k)) keys = [...keys, k];
  return { ...res, summary: { ...res.summary, obsm: keys.map((key) => ({ key, width: key === 'X_pca' ? 30 : Number(key[2]) })) } };
};
const key = steps.items.find((i) => i.step.name === 'umap').key;
steps.pick(key);
await until(() => !!steps.panels[key], 'UMAP panel');
const hist = () => dataset.summary.history;
const umapRows = () =>
  historyRows({ entries: hist(), attempts: steps.attempts, load: null, label: (s) => s, duration: (i) => steps.duration(i), shapeAfter: () => undefined, restorePointAt: null, paired: (i) => steps.paired(i) }).filter((r) => r.step === 'UMAP');
const shown = () => plots.mainControls.data_key;
const toast = () => toasts.msgs[toasts.msgs.length - 1].text;

// ---- the panel: 2D by default; none checked blocks Run with the reason
eq([steps.isUmap(key), steps.dims(key)], [true, ['2D']], 'UMAP panel: Dimensions, 2D checked by default');
eq(steps.panels[key].params.n_components != null, true, "the panel still carries sclab's n_components (the form hides it)");
steps.setDims(key, []);
eq([steps.reasons(key).blocked, steps.canRun(key), steps.statusText(key, 0)], [U.UMAP_NONE, false, U.UMAP_NONE], 'none checked: Run disabled, the chip says why');
eq(await steps.run(key), false, 'none checked: run refuses');
eq(calls.length, 0, 'none checked: nothing sent');
steps.setDims(key, ['3D', '2D']);
eq([steps.dims(key), steps.reasons(key).blocked, steps.canRun(key)], [['2D', '3D'], null, true], 'both checked: run order 2D, 3D; Run enabled');

// ---- both: one job, two runs on the same graph, two entries as a pair, the plot on 2D
plots.reset();
const h0 = hist().length;
const parts = [];
const watch = setInterval(() => {
  if (steps.job.part && parts[parts.length - 1] !== steps.job.part) parts.push(steps.job.part);
}, 20);
const ok = await steps.run(key);
clearInterval(watch);
eq(ok, true, 'both: ran');
eq(calls.map((c) => c.params.n_components), [2, 3], 'both: two sclab runs, n_components 2 then 3, ints');
eq(calls.map((c) => c.part), ['UMAP 2D · 1 of 2', 'UMAP 3D · 2 of 2'], 'both: the job card line names the run in progress');
eq(parts, ['UMAP 2D · 1 of 2', 'UMAP 3D · 2 of 2'], 'both: the line followed the job');
eq(steps.job.part, '', 'both: the line is gone with the job');
eq(hist().slice(h0).map((e) => [e.step, e.params.n_components]), [['UMAP', 2], ['UMAP', 3]], 'both: two History entries, n_components 2 and 3');
eq(hist().slice(h0).every((e) => typeof e.params.n_components === 'number'), true, 'both: each an int, never a list');
eq([steps.paired(h0), steps.paired(h0 + 1)], [false, true], 'both: the second entry is the pair of the first');
const rows = umapRows().slice(-2);
eq(rows.map((r) => r.pair), [false, true], 'History rows: the second one is drawn as a pair');
eq(rows.every((r) => r.status === 'success' && r.time !== '—'), true, 'History rows: each has its own time');
eq(shown(), 'X_2Dumap', 'both: the plot goes to 2D');
eq(plots.current, MAIN, 'both: the main plot is in view');
eq(/^UMAP done · 2D and 3D · \d+(\.\d)? s$/.test(toast()), true, `both: toast "${toast()}"`);
eq(steps.runs[key].st, 'ok', 'both: the step shows done');

// a rerun of 2D alone later is no pair
calls.length = 0;
steps.setDims(key, ['2D']);
eq(await steps.run(key), true, '2D alone: ran');
eq(calls.map((c) => [c.params.n_components, c.part]), [[2, '']], '2D alone: one run, no job line part');
eq(umapRows().slice(-1)[0].pair, false, '2D alone: its row is no pair');
eq(toast().startsWith('UMAP done · ') && !toast().includes('2D'), true, `2D alone: the toast as any step's: "${toast()}"`);
eq([steps.paired(hist().length - 1), umapRows().filter((r) => r.pair).length], [false, 1], 'the earlier pair stays a pair');

// ---- 3D only: the plot goes to 3D
calls.length = 0;
keys = ['X_pca'];
plots.reset();
steps.setDims(key, ['3D']);
eq(await steps.run(key), true, '3D alone: ran');
eq(calls.map((c) => c.params.n_components), [3], '3D alone: one run, n_components 3');
eq(shown(), 'X_3Dumap', '3D alone: the plot goes to 3D');
eq(umapRows().slice(-1)[0].pair, false, '3D alone: its row is no pair');
eq(/^UMAP done · 3D · /.test(toast()), true, `3D alone: toast "${toast()}"`);

// ---- both, the second run is canceled: 2D stays, the plot follows it, the attempt sits after it
calls.length = 0;
keys = ['X_pca'];
plots.reset();
failSecond = true;
steps.setDims(key, ['2D', '3D']);
const hc = hist().length;
const na = steps.attempts.length;
eq(await steps.run(key), false, '3D canceled after 2D: run reports false');
failSecond = false;
eq(hist().slice(hc).map((e) => e.params.n_components), [2], '3D canceled: the 2D entry stays');
eq(shown(), 'X_2Dumap', '3D canceled: the plot shows the 2D that landed');
eq(toast(), 'UMAP 3D canceled · 2D kept', 'toast: what happened · what stays');
eq(steps.attempts.slice(na).map((a) => [a.status, a.at, a.params.n_components]), [['cancelled', hc + 1, 3]], 'the canceled 3D is an attempt after the 2D entry');
eq(steps.busy, false, 'the job is over');
eq(umapRows().slice(-2).map((r) => [r.params.includes('n_components=2') ? '2D' : 'other', r.status, r.pair]), [['2D', 'success', false], ['other', 'cancelled', false]], 'History: the 2D row, then the canceled 3D, no pair');

console.log(`${n} checks passed`);
process.exit(0);
