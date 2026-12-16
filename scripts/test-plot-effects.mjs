// What a finished step does to the main plot, step by step (src/lib/state/stepPlot.ts, plots.showStepPlot, called by
// steps.run): after PCA or UMAP the main plot shows the new embedding; Cluster and Doublet Detection color it by their
// output; the workflow's plot defaults (`[plot]`: at open, on a workflow switch, and after a step that made its value
// usable; a slot's `plot` after its step: workflowPlot.ts) apply on top until the user changes the
// main plot's data or color by hand. Vite bundles the stores with the Svelte plugin (runes compile). First the pure rules, with the keys sclab's
// steps write (X_pca, X_{n}Dumap, {use_rep}_{flavor}, leiden, {flavor}_label; checked against the real backend by
// scripts/check-plot-effects.mjs), then the plots store, then runs through the mock backend whose replies are changed
// to what the real backend sends (UMAP writes "X_2Dumap", never "X_umap").
//
// The bug this guards: a UMAP run on data that already had its embedding ("X_2Dumap" re-run in place) matched no key
// ("X_umap" was looked for), so the main plot stayed on whatever it showed.
//
//   node scripts/test-plot-effects.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'plot-effects-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  plugins: [svelte()],
  resolve: { conditions: ['browser'] },
  build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/plot-effects.entry.ts'), formats: ['es'], fileName: 'state' } },
});

globalThis.location = { protocol: 'http:', search: '?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.document = { createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } };
const S = await import(pathToFileURL(join(out, 'state.js')).href);
const { P, W, plots, MAIN, dataset, runtime, steps, workflows, openPending } = S;

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
  console.log(`ok ${what}`);
};

// ================================================================ pure rules
const X = ['X_pca'];
eq(P.stepEmbedding('pca', {}, [], X), 'X_pca', 'PCA first run: X_pca');
eq(P.stepEmbedding('pca', {}, X, X), 'X_pca', 'PCA re-run in place: X_pca (nothing added)');
eq(P.stepEmbedding('umap', { n_components: 2 }, X, [...X, 'X_2Dumap']), 'X_2Dumap', 'UMAP first run: X_2Dumap');
eq(P.stepEmbedding('umap', { n_components: 2 }, [...X, 'X_2Dumap'], [...X, 'X_2Dumap']), 'X_2Dumap', 'UMAP re-run in place: X_2Dumap (the failing case: nothing added, the key is not "X_umap")');
eq(P.stepEmbedding('umap', {}, [...X, 'X_2Dumap'], [...X, 'X_2Dumap']), 'X_2Dumap', 'UMAP re-run, params without n_components: the default 2D');
eq(P.stepEmbedding('umap', { n_components: 3 }, [...X, 'X_2Dumap'], [...X, 'X_2Dumap', 'X_3Dumap']), 'X_3Dumap', 'UMAP 3D after a 2D: X_3Dumap');
eq(P.stepEmbedding('umap', { n_components: 2 }, [...X, 'X_2Dumap', 'X_3Dumap'], [...X, 'X_2Dumap', 'X_3Dumap']), 'X_2Dumap', 'UMAP 2D re-run with a 3D beside it: X_2Dumap');
eq(P.stepEmbedding('umap', { n_components: 3 }, [...X, 'X_2Dumap', 'X_3Dumap'], [...X, 'X_2Dumap', 'X_3Dumap']), 'X_3Dumap', 'UMAP 3D re-run in place: X_3Dumap');
eq(P.stepEmbedding('umap', {}, X, [...X, 'X_umap']), 'X_umap', 'UMAP of an older sclab / a file: X_umap');
eq(P.stepEmbedding('integration', { use_rep: 'X_pca', flavor: 'rpca' }, X, [...X, 'X_pca_rpca']), 'X_pca_rpca', 'Integration: {use_rep}_{flavor}');
eq(P.stepEmbedding('integration', { use_rep: 'X_pca', flavor: 'rpca' }, [...X, 'X_pca_rpca'], [...X, 'X_pca_rpca']), 'X_pca_rpca', 'Integration re-run in place');
eq(P.stepEmbedding('neighbors', {}, [...X, 'X_2Dumap'], [...X, 'X_2Dumap']), null, 'Neighbors: no embedding');
eq(P.stepEmbedding('cluster', {}, [...X, 'X_2Dumap'], [...X, 'X_2Dumap']), null, 'Cluster: no embedding');
eq(P.stepEmbedding('qc', {}, [], []), null, 'QC: no embedding');
eq(P.stepEmbedding('guided_pseudotime', {}, X, [...X, 'pseudotime_path']), null, 'a pseudotime path is not an X_ embedding');
eq(P.stepEmbedding('some_new_step', {}, X, [...X, 'X_other']), 'X_other', 'another step that adds an embedding: the added one');
eq(P.stepColor('cluster', {}, ['batch', 'leiden']), 'leiden', 'Cluster: leiden');
eq(P.stepColor('cluster', {}, ['batch']), null, 'Cluster without a leiden column (failed run): none');
eq(P.stepColor('doublet_detection', { flavor: 'scrublet' }, ['scrublet_label', 'scrublet_score']), 'scrublet_label', 'Doublet Detection: the flavor\'s call');
eq(P.stepColor('doublet_detection', { flavor: 'doubletdetection' }, ['doubletdetection_label']), 'doubletdetection_label', 'Doublet Detection, other flavor');
eq(P.stepColor('doublet_detection', {}, ['scrublet_label']), null, 'Doublet Detection without a flavor in its params: none');
eq(P.stepColor('combine_doublets', { rule: 'any', methods: ['scrublet'] }, ['scrublet_label', 'doublet_label']), 'doublet_label', 'Combine calls: doublet_label');
eq(P.stepColor('combine_doublets', { rule: 'any' }, ['scrublet_label']), null, 'Combine calls without a doublet_label column: none');
eq(P.stepColor('pca', { flavor: 'x' }, ['x_label', 'leiden']), null, 'PCA: no color');
eq(P.stepColor('umap', {}, ['leiden']), null, 'UMAP: no color');

// ================================================================ workflow plot defaults
// pure, after a step: per control the slot's plot, else the built-in rule, else the workflow's [plot] when this step made its
// value usable (the embedding or column exists now, not before the run); the specs stop after a hand edit
const X2 = ['X_pca', 'X_2Dumap'];
const COLS = ['leiden', 'stage', 'total_counts'];
const wp = (over) => W.stepPlot({ step: 'neighbors', params: {}, before: X2, now: X2, columnsBefore: COLS, columns: COLS, workflow: null, requested: null, handEdited: false, ...over });
const flat = (r) => [r.data && [r.data.value, r.data.from], r.color && [r.color.value, r.color.from]];
eq(flat(wp({})), [null, null], 'no spec, no rule: nothing');
eq(flat(wp({ workflow: { data_key: 'X_pca', color: 'stage' } })), [null, null], 'workflow [plot] whose values already existed: a step that made nothing new leaves the plot (no flip back)');
eq(flat(wp({ workflow: { color: 'stage' }, columnsBefore: ['leiden'] })), [null, ['stage', 'workflow']], 'workflow [plot] color applies after the step that first creates the column');
eq(flat(wp({ workflow: { data_key: 'my_embedding' }, before: ['X_pca'], now: ['X_pca', 'my_embedding'] })), [['my_embedding', 'workflow'], null], 'workflow [plot] data_key applies after the step that first creates the embedding (one the built-in rule does not know)');
eq(flat(wp({ workflow: { data_key: 'X_2Dumap' }, before: ['X_pca'] })), [['X_2Dumap', 'builtin'], null], 'an X_ embedding a step adds: the built-in rule shows it anyway');
eq(flat(wp({ step: 'qc', workflow: { color: 'leiden', data_key: 'my_embedding' }, columnsBefore: ['stage'], before: ['X_pca'], now: ['X_pca', 'my_embedding'] })), [['my_embedding', 'workflow'], ['leiden', 'workflow']], 'both controls separately, a step with no rule');
eq(flat(wp({ workflow: { color: 'leiden', data_key: 'X_pca' }, columnsBefore: ['stage'] })), [null, ['leiden', 'workflow']], 'each control by itself: the data existed, the column is new');
eq(flat(wp({ workflow: { data_key: 'metadata' }, before: [], now: [] })), [null, null], 'metadata always exists: never newly usable');
eq(flat(wp({ step: 'umap', params: { n_components: 2 }, requested: { data_key: 'X_pca' } })), [['X_pca', 'step'], null], 'a step plot overrides the built-in embedding switch');
eq(flat(wp({ step: 'cluster', requested: { color: 'stage' } })), [null, ['stage', 'step']], 'a step plot overrides the built-in recolor');
eq(flat(wp({ step: 'umap', params: { n_components: 2 }, requested: { color: 'stage' } })), [['X_2Dumap', 'builtin'], ['stage', 'step']], 'a step plot names one control: the built-in rule keeps the other');
eq(flat(wp({ step: 'cluster', workflow: { color: 'stage' }, columnsBefore: [] })), [null, ['leiden', 'builtin']], 'the built-in rule beats the workflow default, even a newly usable one');
eq(flat(wp({ step: 'cluster', requested: { color: 'nope' }, workflow: { color: 'stage' }, columnsBefore: [] })), [null, ['leiden', 'builtin']], 'a step plot naming a column the data lacks is ignored');
eq(flat(wp({ workflow: { data_key: 'X_nope', color: 'nope' }, before: X2, columnsBefore: [] })), [null, null], 'a workflow default naming data the data lacks is ignored');
eq(flat(wp({ workflow: { color: 3, data_key: '' }, before: X2, columnsBefore: [] })), [null, null], 'non-text plot values are ignored');
eq(flat(wp({ step: 'combine_doublets', params: {}, columns: ['leiden', 'stage', 'doublet_label'], requested: { color: 'stage' } })), [null, ['stage', 'step']], 'Combine calls: a slot plot overrides the doublet_label recolor');
eq(flat(wp({ step: 'combine_doublets', params: {}, columns: ['leiden', 'stage', 'doublet_label'], columnsBefore: ['leiden'], workflow: { color: 'stage' } })), [null, ['doublet_label', 'builtin']], 'Combine calls: the doublet_label rule beats the workflow default');
eq(flat(wp({ step: 'combine_doublets', params: {}, columns: ['leiden', 'doublet_label'], requested: { color: 'stage' }, handEdited: true })), [null, ['doublet_label', 'builtin']], 'Combine calls after a hand edit: doublet_label still');
eq(flat(wp({ step: 'umap', params: { n_components: 2 }, requested: { data_key: 'X_pca', color: 'stage' }, workflow: { color: 'leiden' }, columnsBefore: [], handEdited: true })), [['X_2Dumap', 'builtin'], null], 'after a hand edit: the specs stop, the built-in rule stays');
eq(flat(wp({ step: 'cluster', workflow: { color: 'stage' }, columnsBefore: [], handEdited: true })), [null, ['leiden', 'builtin']], 'after a hand edit: Cluster still colors by leiden');
// at dataset open and on a workflow switch: [plot] as far as the data has it
eq(W.openPlot({ data_key: 'X_pca', color: 'stage' }, X2, COLS), { data: 'X_pca', color: 'stage' }, 'open: [plot] data_key and color the data has');
eq(W.openPlot({ data_key: 'X_3Dumap', color: 'nope' }, X2, COLS), { data: null, color: null }, 'open: values the data lacks are ignored');
eq(W.openPlot({ data_key: 'metadata', color: 'stage' }, [], COLS), { data: 'metadata', color: 'stage' }, 'open: "metadata" is allowed');
eq(W.openPlot({ color: 'leiden' }, X2, COLS), { data: null, color: 'leiden' }, 'open: one control only');
eq(W.openPlot(null, X2, COLS), { data: null, color: null }, 'open: no [plot]');

// ================================================================ the main plot, from the step's result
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
const base = dataset.summary;
const withData = (obsm, extraObs = []) => {
  dataset.summary = { ...base, obsm: obsm.map(([key, width]) => ({ key, width })), obs: [...base.obs.filter((c) => c.name !== 'leiden'), ...extraObs.map((name) => ({ name, kind: 'categorical', dtype: 'category', n_categories: 2 }))] };
};
const reset = () => {
  plots.reset();
};
/** the main plot, as it shows: [data, color, gene, current tab] */
const shown = () => {
  const c = plots.mainControls;
  return [c.data_key, c.color, c.gene?.gene ?? null, plots.current];
};
const PCA_UMAP = [['X_pca', 30], ['X_2Dumap', 2]];

// PCA re-run: the plot on UMAP (the dataset's pick) goes to PCA
reset();
withData(PCA_UMAP, ['leiden']);
eq(shown().slice(0, 1), ['X_2Dumap'], 'start: the dataset\'s own pick, UMAP');
plots.showStepPlot(['X_pca', 'X_2Dumap'], 'pca', { n_comps: 30 });
eq([shown()[0], plots.followData], ['X_pca', false], 'PCA re-run: the main plot shows PCA and holds it');

// UMAP re-run in place with the plot on PCA (the failing scenario), in another tab
reset();
withData(PCA_UMAP, ['leiden']);
plots.update({ data_key: 'X_pca' });
const tab = plots.pickGene('CD3E', true);
plots.focus(tab.id);
eq([plots.mainControls.data_key, plots.current !== MAIN], ['X_pca', true], 'start: the main plot on PCA, another tab in view');
plots.showStepPlot(['X_pca', 'X_2Dumap'], 'umap', { n_components: 2 });
eq([shown()[0], plots.current, plots.followData], ['X_2Dumap', MAIN, true], 'UMAP re-run in place: the main plot shows UMAP, in view, following the data again');

// UMAP first run: from PCA only
reset();
withData([['X_pca', 30]], ['leiden']);
eq(shown()[0], 'X_pca', 'start: PCA only');
withData(PCA_UMAP, ['leiden']);
plots.showStepPlot(['X_pca'], 'umap', { n_components: 2 });
eq(shown()[0], 'X_2Dumap', 'UMAP first run: the main plot shows UMAP');

// UMAP 3D beside a 2D: the main plot on the 3D embedding (2D axes of it), held
reset();
withData(PCA_UMAP, ['leiden']);
withData([...PCA_UMAP, ['X_3Dumap', 3]], ['leiden']);
plots.showStepPlot(['X_pca', 'X_2Dumap'], 'umap', { n_components: 3 });
eq([shown()[0], plots.followData], ['X_3Dumap', false], 'UMAP 3D after 2D: the main plot shows X_3Dumap');

// Cluster: colors by leiden; from a gene, from another column, with the user's color held (followColor off)
reset();
withData(PCA_UMAP, ['leiden']);
plots.pickGene('CD3E');
eq(shown()[2], 'CD3E', 'start: colored by a gene');
plots.showStepPlot(['X_pca', 'X_2Dumap'], 'cluster', { resolution: 1 });
eq(shown().slice(1, 3), ['leiden', null], 'Cluster: the gene gives way to leiden');
plots.pickColumn('batch');
eq(shown()[1], 'batch', 'start: colored by batch (followColor off)');
plots.showStepPlot(['X_pca', 'X_2Dumap'], 'cluster', { resolution: 1 });
eq([shown()[1], plots.followColor], ['leiden', true], 'Cluster re-run: leiden again, following the data');
plots.focus(plots.pickGene('CD3E', true).id);
plots.showStepPlot(['X_pca', 'X_2Dumap'], 'cluster', {});
eq(plots.current, MAIN, 'Cluster: the main plot in view');
// Cluster first run on data without leiden before: the summary has it after
reset();
withData(PCA_UMAP);
eq(shown()[1], null, 'start: no leiden yet, no color');
withData(PCA_UMAP, ['leiden']);
plots.showStepPlot(['X_pca', 'X_2Dumap'], 'cluster', {});
eq(shown()[1], 'leiden', 'Cluster first run: colored by leiden');

// Doublet Detection: the flavor's call, whatever the plot was colored by (also leiden, followColor on)
reset();
withData(PCA_UMAP, ['leiden', 'scrublet_label', 'scrublet_score']);
eq(shown()[1], 'leiden', 'start: colored by leiden');
plots.showStepPlot(['X_pca', 'X_2Dumap'], 'doublet_detection', { flavor: 'scrublet' });
eq([shown()[0], shown()[1], plots.followColor], ['X_2Dumap', 'scrublet_label', false], 'Doublet Detection: colored by scrublet_label, the embedding kept');
plots.showStepPlot(['X_pca', 'X_2Dumap'], 'cluster', {});
eq(shown()[1], 'leiden', 'then Cluster: back to leiden');
// a flavor that wrote nothing (not run, unavailable): no change
reset();
withData(PCA_UMAP, ['leiden']);
plots.showStepPlot(['X_pca', 'X_2Dumap'], 'doublet_detection', { flavor: 'scDblFinder' });
eq(shown()[1], 'leiden', 'Doublet Detection that wrote no column: the color stays');

// steps that change no plot leave it alone
reset();
withData(PCA_UMAP, ['leiden']);
plots.update({ data_key: 'X_pca' });
plots.pickColumn('batch');
for (const step of ['qc', 'preprocess', 'neighbors', 'transfer_metadata', 'differential_expression']) plots.showStepPlot(['X_pca', 'X_2Dumap'], step, {});
eq(shown().slice(0, 2), ['X_pca', 'batch'], 'QC, Preprocess, Neighbors, Transfer metadata, DE: the plot is left as the user set it');

// ---------------- the plots store: showStepPlot with the specs, applyWorkflowPlot, and what counts as a hand edit
const WF = { color: 'stage' };
reset();
withData(PCA_UMAP, ['leiden', 'stage']);
eq(plots.handEdited, false, 'start: nothing changed by hand');
plots.showStepPlot(['X_pca', 'X_2Dumap'], 'neighbors', {}, { workflow: WF });
eq([shown()[1], plots.handEdited], ['leiden', false], 'the step made nothing new: [plot] does not apply');
plots.showStepPlot(['X_pca', 'X_2Dumap'], 'neighbors', {}, { workflow: WF, columnsBefore: ['leiden'] });
eq([shown()[1], plots.handEdited, plots.followColor], ['stage', false, false], 'the step made the column: [plot] colors the plot; that is not a hand edit');
plots.focus(plots.pickGene('CD3E', true).id);
plots.showStepPlot(['X_pca', 'X_2Dumap'], 'neighbors', {}, { workflow: WF, columnsBefore: ['leiden'] });
eq(plots.current !== MAIN, true, 'the default already shown: the view stays where it is');
plots.focus(MAIN);
plots.pickColumn('leiden');
eq([shown()[1], plots.handEdited], ['leiden', true], 'a click on a column is a hand edit');
plots.showStepPlot(['X_pca', 'X_2Dumap'], 'neighbors', {}, { workflow: WF, columnsBefore: ['leiden'] });
eq(shown()[1], 'leiden', 'after it the workflow default no longer applies');
plots.showStepPlot(['X_pca'], 'pca', {}, { workflow: WF, requested: { color: 'stage' }, columnsBefore: [] });
eq([shown()[0], shown()[1]], ['X_pca', 'leiden'], 'nor does a step plot; the built-in embedding switch still does');
reset();
eq(plots.handEdited, false, 'a new dataset (reset): the defaults apply again');
withData(PCA_UMAP, ['leiden', 'stage']);
plots.update({ data_key: 'X_pca' });
eq([shown()[0], plots.handEdited], ['X_pca', true], 'changing the data in the plot controls is a hand edit');
reset();
withData(PCA_UMAP, ['leiden', 'stage']);
plots.update({ color: 'stage' });
eq(plots.handEdited, true, 'changing the color in the plot controls is a hand edit');
reset();
withData(PCA_UMAP, ['leiden', 'stage']);
plots.update({ marker_size: 2 });
plots.focus(plots.pickColumn('leiden', true).id); // a colored tab (a gene with Cmd/Ctrl opens a Genes tab)
plots.pickColumn('stage'); // a colored tab, not the main plot
eq(plots.handEdited, false, 'a display control or another tab is not');
// dataset open / workflow switch: [plot] as far as the data has it
reset();
withData(PCA_UMAP, ['leiden', 'stage']);
plots.applyWorkflowPlot({ data_key: 'X_pca', color: 'stage' });
eq([shown()[0], shown()[1], plots.handEdited, plots.followData], ['X_pca', 'stage', false, false], 'open: [plot] data and color applied; not a hand edit, the data held');
reset();
withData(PCA_UMAP, ['leiden', 'stage']);
plots.applyWorkflowPlot({ data_key: 'X_3Dumap', color: 'nope' });
eq(shown().slice(0, 2), ['X_2Dumap', 'leiden'], 'open: values the data lacks change nothing');
reset();
withData(PCA_UMAP, ['leiden', 'stage']);
plots.applyWorkflowPlot({ color: 'stage' });
plots.focus(plots.pickGene('CD3E', true).id);
plots.applyWorkflowPlot({ color: 'stage' });
eq(plots.current !== MAIN, true, 'open: a plot that already shows it stays where it is');
reset();
withData(PCA_UMAP, ['leiden', 'stage']);
plots.pickColumn('leiden');
plots.update({ data_key: 'X_pca' });
eq(plots.handEdited, true, 'start: edited by hand');
plots.applyWorkflowPlot({ color: 'stage', data_key: 'X_2Dumap' }, true);
eq([shown()[0], shown()[1], plots.handEdited], ['X_2Dumap', 'stage', false], 'a workflow switch: the hand edit is forgotten, the new [plot] applies');
plots.applyWorkflowPlot(null, true);
eq([shown()[0], shown()[1]], ['X_2Dumap', 'stage'], 'a workflow switch to one with no [plot]: the plot stays');

// ================================================================ runs through steps.run (mock backend, real-shaped replies)
// the mock's UMAP result lists "X_umap" and no doublet columns: reply as the real backend does
const realCall = runtime.backend.call.bind(runtime.backend);
let reply = null; // (method, params, res) => res
runtime.backend.call = async (method, params, opts) => {
  const res = await realCall(method, params, opts);
  return reply && method === 'step.run' ? reply(params, res) : res;
};
const keyOf = (step) => steps.items.find((i) => i.step.name === step).key;
const run = async (step) => {
  const key = keyOf(step);
  steps.pick(key);
  await until(() => !!steps.panels[key], `${step} panel`);
  const ok = await steps.run(key);
  eq(ok, true, `${step} ran`);
};
const realShaped = (extraObs = [], umapN = 2) => (params, res) => {
  const obsm = res.summary.obsm.filter((o) => o.key !== 'X_umap').concat([{ key: `X_${umapN}Dumap`, width: umapN }]);
  const obs = res.summary.obs.concat(extraObs.filter((c) => !res.summary.obs.some((o) => o.name === c)).map((name) => ({ name, kind: 'categorical', dtype: 'category', n_categories: 2 })));
  const entry = params.step === 'umap' ? { ...res.entry, params: { n_components: umapN, zero_center: false, random_state: 0 } } : params.step === 'doublet_detection' ? { ...res.entry, params: { flavor: 'scrublet' } } : res.entry;
  return { ...res, summary: { ...res.summary, obsm, obs }, entry };
};

reply = realShaped(['scrublet_label', 'scrublet_score']);
reset();
plots.update({ data_key: 'X_pca' }); // the user's pick: PCA (X_2Dumap is not in the mock's summary yet, so the pick holds)
await run('umap');
eq([shown()[0], plots.current], ['X_2Dumap', MAIN], 'run UMAP (first, X_2Dumap new): the main plot shows it');
plots.update({ data_key: 'X_pca' });
plots.focus(plots.pickGene('CD3E', true).id);
await run('umap');
eq([shown()[0], plots.current], ['X_2Dumap', MAIN], 'run UMAP again (X_2Dumap already there, plot on PCA, another tab in view): the main plot shows it');
await run('pca');
eq([shown()[0], plots.current], ['X_pca', MAIN], 'run PCA: the main plot shows it');
plots.pickGene('CD3E');
await run('cluster');
eq(shown().slice(1, 3), ['leiden', null], 'run Cluster: colored by leiden');
await run('doublet_detection');
eq(shown()[1], 'scrublet_label', 'run Doublet Detection: colored by scrublet_label');
reply = realShaped([], 3);
await run('umap');
eq(shown()[0], 'X_3Dumap', 'run UMAP with 3 components: X_3Dumap');

// ---------------- the workflow's plot after real runs: [plot] stage, umap's slot plot = X_pca, imported as a custom workflow
// (a reply that changes the embeddings only for UMAP: it writes X_2Dumap, the other steps leave the obsm alone)
reply = (params, res) => (params.step === 'umap' ? realShaped()(params, res) : res);
const TOML = `sclab_workflow = 1
name = "Plot defaults"

[plot]
color = "stage"
data_key = "X_2Dumap"

[[steps]]
step = "pca"

[[steps]]
step = "neighbors"

[[steps]]
step = "umap"
plot = { data_key = "X_pca" }

[[steps]]
step = "cluster"
`;
await workflows.importFile({ name: 'plot_defaults.toml', text: async () => TOML });
await until(() => !workflows.switching && workflows.active?.name === 'Plot defaults', 'workflow imported');
eq([workflows.active.plot.color, steps.items.find((i) => i.step.name === 'umap').step.slots[0].plot.data_key], ['stage', 'X_pca'], 'the workflow carries its [plot] and the slot\'s plot to the app');
const reopen = async () => {
  await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
  await openPending(null);
  await until(() => !dataset.pending && !steps.busy && dataset.summary, 'reopen');
};
await reopen();
eq([shown().slice(0, 2), plots.handEdited], [['X_umap', 'stage'], false], 'open: [plot] color applies (stage exists); data_key X_2Dumap does not exist yet: ignored');
await run('neighbors');
eq(shown().slice(0, 2), ['X_umap', 'stage'], 'run Neighbors: nothing new, the plot stays');
await run('cluster');
eq(shown().slice(0, 2), ['X_umap', 'leiden'], 'run Cluster: the built-in leiden');
await run('neighbors');
eq(shown()[1], 'leiden', 'run Neighbors again: the plot stays (no flip back to the [plot] color)');
await run('umap');
eq(shown().slice(0, 2), ['X_pca', 'leiden'], 'run UMAP: its slot plot (X_pca) overrides the built-in switch to X_2Dumap, though [plot] data_key X_2Dumap just became usable');
plots.pickColumn('total_counts');
eq(plots.handEdited, true, 'a manual color');
await run('umap');
eq(shown()[0], 'X_2Dumap', 'after a manual color: UMAP\'s slot plot no longer applies, the built-in switch does');
await run('cluster');
eq(shown()[1], 'leiden', 'after a manual color: Cluster still colors by leiden');
await run('pca');
eq(shown()[0], 'X_pca', 'after a manual color: PCA still switches to X_pca');

// a workflow switch forgets the hand edit and applies the new workflow's [plot]
const COMBINE_TOML = `sclab_workflow = 1
name = "Combine plot"

[[steps]]
step = "doublet_detection"

[[steps]]
step = "combine_doublets"
plot = { color = "stage" }
`;
await workflows.importFile({ name: 'combine_plot.toml', text: async () => COMBINE_TOML });
await until(() => !workflows.switching && workflows.active?.name === 'Combine plot', 'combine workflow imported');
eq([plots.handEdited, shown()[1]], [false, 'leiden'], 'switch to a workflow with no [plot]: the hand edit is forgotten, the plot stays');
await run('umap'); // writes X_2Dumap (the mock keeps none of it after other steps)
plots.pickColumn('leiden');
plots.update({ data_key: 'X_pca' });
eq(plots.handEdited, true, 'start: edited by hand again');
await workflows.pick(workflows.custom.find((w) => w.name === 'Plot defaults'));
eq([plots.handEdited, shown().slice(0, 2)], [false, ['X_2Dumap', 'stage']], 'switch to Plot defaults after another hand edit: [plot] applies (X_2Dumap exists now), the stop is cleared');

// another dataset: the hand edit does not carry over
plots.pickColumn('total_counts');
await reopen();
eq([plots.handEdited, shown()[1]], [false, 'stage'], 'another dataset: the stop is reset, [plot] applies at open');

// a manual data change stops them too
plots.update({ data_key: 'X_pca' });
eq(plots.handEdited, true, 'a manual data change');
await run('umap');
eq(shown()[0], 'X_2Dumap', 'after a manual data change: the built-in UMAP switch still happens, UMAP\'s slot plot does not');

// Combine calls: the hidden step's slot plot reaches the app (steps.list: Doublet Detection's `sub`), and showStepPlot takes it
await workflows.pick(workflows.custom.find((w) => w.name === 'Combine plot'));
await until(() => !workflows.switching && workflows.active?.name === 'Combine plot', 'combine workflow active');
const sub = steps.list.find((x) => x.name === 'doublet_detection').sub.find((x) => x.name === 'combine_doublets');
eq(sub.slots.map((x) => x.plot), [{ color: 'stage' }], 'the hidden combine_doublets step carries its slot\'s plot to the app');
reset();
withData(PCA_UMAP, ['leiden', 'stage', 'doublet_label']);
plots.showStepPlot(['X_pca', 'X_2Dumap'], 'combine_doublets', {}, { requested: sub.slots[0].plot, columnsBefore: ['leiden', 'stage'] });
eq(shown()[1], 'stage', 'Combine calls with a slot plot: colored by it, not doublet_label');
reset();
withData(PCA_UMAP, ['leiden', 'stage', 'doublet_label']);
plots.showStepPlot(['X_pca', 'X_2Dumap'], 'combine_doublets', {}, {});
eq(shown()[1], 'doublet_label', 'Combine calls without one: doublet_label');

// ================================================================ run results (sclab dev75): the plot a run or an action asked for
// pure: the controls beyond data and color, on the data the plot shows
const RI = { dataKey: 'metadata', numeric: ['total_counts', 'n_genes', 'mean_clip_frac'], groups: ['stage', 'rank_bin'], axisOk: () => false };
eq(W.requestedControls({ data_key: 'metadata', selected_axes_1: 'rank_bin', selected_axes_2: 'mean_clip_frac' }, RI), { violin: { v: 'obs:mean_clip_frac', group: 'rank_bin' } }, 'metadata, a categorical and a numeric column: violins (scBAMqc)');
eq(W.requestedControls({ data_key: 'metadata', selected_axes_1: 'barcode_rank', selected_axes_2: 'total_counts', log_axes_2: true }, { ...RI, numeric: [...RI.numeric, 'barcode_rank'] }), { axes: ['barcode_rank', 'total_counts'], scales: ['linear', 'log'] }, 'metadata, two numeric columns: the axes, log_axes as Log');
eq(W.requestedControls({ data_key: 'X_pca', selected_axes_1: 'rank_bin' }, RI), null, 'data the plot does not show: no axes');
eq(W.requestedControls({ selected_axes_1: 'X_PCA 2', selected_axes_2: 'X_PCA 3' }, { ...RI, dataKey: 'X_pca', axisOk: (a) => /^X_PCA \d+$/.test(a) }), { axes: ['X_PCA 2', 'X_PCA 3'] }, 'an embedding: its components');
eq(W.requestedControls({ marker_size: 2, emphasize_values: false, marker_opacity: 9, plot_width: 300 }, RI), { marker_size: 2, emphasize_values: false }, 'marker settings in range; the others ignored');
eq(W.requestedControls(null, RI), null, 'no plot');

// through steps.run: an action that recorded nothing (only {"plot"}), and a run's plot
const realCall2 = runtime.backend.call;
let actionReply = null;
runtime.backend.call = async (method, params, opts) => (method === 'step.action' && actionReply ? actionReply(params) : realCall2(method, params, opts));
reply = null;
reset();
await reopen();
const qcKey = keyOf('qc');
steps.pick(qcKey);
await until(() => !!steps.panels[qcKey], 'qc panel');
steps.panels[qcKey] = { ...steps.panels[qcKey], actions: { show_bins: { enabled: true, tooltip: '' } } };
plots.update({ data_key: 'X_pca' });
eq(plots.handEdited, true, 'start: edited by hand');
const hist0 = dataset.summary.history.length;
const status0 = steps.status(qcKey);
const last0 = JSON.stringify(steps.lastEntry(qcKey));
actionReply = async () => ({ summary: dataset.summary, entry: null, plot: { data_key: 'metadata', selected_axes_1: 'stage', selected_axes_2: 'total_counts' } });
eq(await steps.run(qcKey, 'show_bins'), true, 'a plot-only action ran');
const c1 = plots.mainControls;
eq([c1.data_key, c1.n_dimensions, c1.dist?.v, c1.dist?.group, c1.dist?.gkind], ['metadata', '1D', 'obs:total_counts', 'stage', 'violin'], 'its plot applies after a hand edit: violins of total_counts by stage');
eq([dataset.summary.history.length, steps.status(qcKey), JSON.stringify(steps.lastEntry(qcKey))], [hist0, status0, last0], 'no History entry, the run status as it was');
actionReply = async () => ({ summary: dataset.summary, entry: null, plot: null });
plots.update({ data_key: 'X_pca' });
steps.panels[qcKey] = { ...steps.panels[qcKey], actions: { show_bins: { enabled: true, tooltip: '' } } }; // refreshed after the run
eq(await steps.run(qcKey, 'show_bins'), true, 'an action asking for no plot');
eq(plots.mainControls.data_key, 'X_pca', 'the plot stays');
actionReply = null;
// a run's plot (the step's request and its slot's, merged by sclab): applies, unless the user edited the plot by hand
reply = (params, res) => (params.step === 'qc' ? { ...res, plot: { data_key: 'metadata', selected_axes_1: 'total_counts', selected_axes_2: 'n_genes', log_axes_2: true } } : res);
await run('qc');
eq(plots.mainControls.data_key, 'X_pca', 'after a hand edit: a run\'s plot does not apply');
reset();
await reopen();
await run('qc');
const c2 = plots.mainControls;
eq([c2.data_key, c2.n_dimensions, c2.selected_axes_1, c2.selected_axes_2, c2.scale_1, c2.scale_2, plots.handEdited], ['metadata', '2D', 'total_counts', 'n_genes', 'linear', 'log', false], 'QC\'s plot: metadata, its axes and Log; not a hand edit');
eq(dataset.summary.history.at(-1).step, 'QC', 'the run\'s History entry as usual');
reply = null;

console.log(`\n${n} checks passed`);
process.exit(0);
