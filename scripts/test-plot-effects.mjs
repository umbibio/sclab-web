// What a finished step does to the main plot, step by step (src/lib/state/stepPlot.ts, plots.showStepPlot, called by
// steps.run): after PCA or UMAP the main plot shows the new embedding; Cluster and Doublet Detection color it by their
// output; the workflow's plot defaults (`[plot]`, a slot's `plot`: workflowPlot.ts) apply on top until the user changes the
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
// pure: per control the slot's plot, else the built-in rule, else the workflow's [plot]; the specs stop after a hand edit
const X2 = ['X_pca', 'X_2Dumap'];
const wp = (over) => W.stepPlot({ step: 'neighbors', params: {}, before: X2, now: X2, columns: ['leiden', 'stage', 'total_counts'], workflow: null, slot: null, handEdited: false, ...over });
const flat = (r) => [r.data && [r.data.value, r.data.from], r.color && [r.color.value, r.color.from]];
eq(flat(wp({})), [null, null], 'no spec, no rule: nothing');
eq(flat(wp({ workflow: { color: 'stage' } })), [null, ['stage', 'workflow']], 'workflow [plot] color: the default after a step with no rule');
eq(flat(wp({ workflow: { data_key: 'X_pca', color: 'stage' } })), [['X_pca', 'workflow'], ['stage', 'workflow']], 'workflow [plot] data_key and color');
eq(flat(wp({ step: 'umap', params: { n_components: 2 }, slot: { data_key: 'X_pca' } })), [['X_pca', 'step'], null], 'a step plot overrides the built-in embedding switch');
eq(flat(wp({ step: 'cluster', slot: { color: 'stage' } })), [null, ['stage', 'step']], 'a step plot overrides the built-in recolor');
eq(flat(wp({ step: 'umap', params: { n_components: 2 }, slot: { color: 'stage' } })), [['X_2Dumap', 'builtin'], ['stage', 'step']], 'a step plot names one control: the built-in rule keeps the other');
eq(flat(wp({ step: 'cluster', workflow: { color: 'stage' } })), [null, ['leiden', 'builtin']], 'the built-in rule beats the workflow default');
eq(flat(wp({ step: 'cluster', slot: { color: 'nope' }, workflow: { color: 'stage' } })), [null, ['leiden', 'builtin']], 'a step plot naming a column the data lacks is ignored');
eq(flat(wp({ workflow: { data_key: 'X_nope', color: 'nope' } })), [null, null], 'a workflow default naming data the data lacks is ignored');
eq(flat(wp({ workflow: { data_key: 'metadata' } })), [['metadata', 'workflow'], null], 'data_key "metadata" is allowed');
eq(flat(wp({ workflow: { color: 3, data_key: '' } })), [null, null], 'non-text plot values are ignored');
eq(flat(wp({ step: 'combine_doublets', params: {}, columns: ['leiden', 'stage', 'doublet_label'], slot: { color: 'stage' } })), [null, ['stage', 'step']], 'Combine calls: a slot plot overrides the doublet_label recolor');
eq(flat(wp({ step: 'combine_doublets', params: {}, columns: ['leiden', 'stage', 'doublet_label'], workflow: { color: 'stage' } })), [null, ['doublet_label', 'builtin']], 'Combine calls: the doublet_label rule beats the workflow default');
eq(flat(wp({ step: 'combine_doublets', params: {}, columns: ['leiden', 'doublet_label'], slot: { color: 'stage' }, handEdited: true })), [null, ['doublet_label', 'builtin']], 'Combine calls after a hand edit: doublet_label still');
eq(flat(wp({ step: 'umap', params: { n_components: 2 }, slot: { data_key: 'X_pca', color: 'stage' }, workflow: { color: 'leiden' }, handEdited: true })), [['X_2Dumap', 'builtin'], null], 'after a hand edit: the specs stop, the built-in rule stays');
eq(flat(wp({ step: 'cluster', workflow: { color: 'stage' }, handEdited: true })), [null, ['leiden', 'builtin']], 'after a hand edit: Cluster still colors by leiden');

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

// ---------------- the plots store: showStepPlot with the specs, and what counts as a hand edit
const WF = { color: 'stage' };
reset();
withData(PCA_UMAP, ['leiden', 'stage']);
eq(plots.handEdited, false, 'start: nothing changed by hand');
plots.showStepPlot(['X_pca', 'X_2Dumap'], 'neighbors', {}, { workflow: WF });
eq([shown()[1], plots.handEdited, plots.followColor], ['stage', false, false], 'the workflow default colors the plot; that is not a hand edit');
plots.focus(plots.pickGene('CD3E', true).id);
plots.showStepPlot(['X_pca', 'X_2Dumap'], 'neighbors', {}, { workflow: WF });
eq(plots.current !== MAIN, true, 'the default already shown: the view stays where it is');
plots.focus(MAIN);
plots.pickColumn('leiden');
eq([shown()[1], plots.handEdited], ['leiden', true], 'a click on a column is a hand edit');
plots.showStepPlot(['X_pca', 'X_2Dumap'], 'neighbors', {}, { workflow: WF });
eq(shown()[1], 'leiden', 'after it the workflow default no longer applies');
plots.showStepPlot(['X_pca'], 'pca', {}, { workflow: WF, slot: { color: 'stage' } });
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
plots.focus(plots.pickGene('CD3E', true).id);
plots.pickColumn('stage'); // a colored tab, not the main plot
eq(plots.handEdited, false, 'a display control or another tab is not');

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
reply = realShaped();
const TOML = `sclab_workflow = 1
name = "Plot defaults"

[plot]
color = "stage"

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
await run('neighbors');
eq([shown()[1], plots.handEdited], ['stage', false], 'run Neighbors: the workflow [plot] color applies');
await run('umap');
eq([shown()[0], shown()[1]], ['X_pca', 'stage'], 'run UMAP: its slot plot (X_pca) overrides the built-in switch to X_2Dumap');
await run('cluster');
eq([shown()[0], shown()[1]], ['X_pca', 'leiden'], 'run Cluster: the built-in leiden beats the workflow default');
await run('neighbors');
eq(shown()[1], 'stage', 'run Neighbors again: the workflow default comes back');
plots.pickColumn('total_counts');
await run('neighbors');
eq([shown()[1], plots.handEdited], ['total_counts', true], 'after a manual color: Neighbors leaves it');
await run('umap');
eq(shown()[0], 'X_2Dumap', 'after a manual color: UMAP\'s slot plot no longer applies, the built-in switch does');
await run('cluster');
eq(shown()[1], 'leiden', 'after a manual color: Cluster still colors by leiden');
await run('pca');
eq(shown()[0], 'X_pca', 'after a manual color: PCA still switches to X_pca');

// another dataset: the hand edit does not carry over
await reopen();
eq(plots.handEdited, false, 'another dataset: the stop is reset');
await run('neighbors');
eq(shown()[1], 'stage', 'another dataset: the workflow default applies again');

// a manual data change stops them too (a dataset with no color change by hand)
await reopen();
plots.update({ data_key: 'X_pca' });
eq(plots.handEdited, true, 'a manual data change');
await run('neighbors');
eq(shown()[1], 'leiden', 'after a manual data change: Neighbors leaves the color (the dataset\'s own, leiden)'); // (the data: the mock reply adds X_2Dumap, which the built-in rule shows)
await run('umap');
eq(shown()[0], 'X_2Dumap', 'after a manual data change: the built-in UMAP switch still happens, UMAP\'s slot plot does not');

// Combine calls: the hidden step's slot plot reaches the app (steps.list: Doublet Detection's `sub`), and showStepPlot takes it
const TOML2 = `sclab_workflow = 1
name = "Combine plot"

[[steps]]
step = "doublet_detection"

[[steps]]
step = "combine_doublets"
plot = { color = "stage" }
`;
await workflows.importFile({ name: 'combine_plot.toml', text: async () => TOML2 });
await until(() => !workflows.switching && workflows.active?.name === 'Combine plot', 'combine workflow imported');
const sub = steps.list.find((x) => x.name === 'doublet_detection').sub.find((x) => x.name === 'combine_doublets');
eq(sub.slots.map((x) => x.plot), [{ color: 'stage' }], 'the hidden combine_doublets step carries its slot\'s plot to the app');
reset();
withData(PCA_UMAP, ['leiden', 'stage', 'doublet_label']);
plots.showStepPlot(['X_pca', 'X_2Dumap'], 'combine_doublets', {}, { slot: sub.slots[0].plot });
eq(shown()[1], 'stage', 'Combine calls with a slot plot: colored by it, not doublet_label');
reset();
withData(PCA_UMAP, ['leiden', 'stage', 'doublet_label']);
plots.showStepPlot(['X_pca', 'X_2Dumap'], 'combine_doublets', {}, {});
eq(shown()[1], 'doublet_label', 'Combine calls without one: doublet_label');

console.log(`\n${n} checks passed`);
process.exit(0);
