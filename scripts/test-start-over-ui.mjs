// Start over (docs/contracts/start-over.md: state/startOver.svelte.ts, StartOverDialog, the Datasets page's and History's
// Start over…, History's "Started over" row and the group "Before start over") in node on the mock backend: an SSR build,
// so the components render to HTML with the same stores; no DOM, no Python (tests/py/test_start_over.py covers the
// re-join and dataset.start_over; scripts/smoke-start-over.mjs the browser's Python).
// Checks:
//   - Start over… on the Datasets page (the current row's details and ⋯) and as a quiet button in History's header; off with its reason for a
//     merge (no source) and in view only;
//   - the dialog: title, body with the name and the shape at open, Cell columns Keep some (default) | Clear all, the groups
//     Yours (checked) and From steps (not), All / None per group, the filter above 12 columns, "Keeps 3 columns", the
//     dropped-cells line (cells dropped and a column kept only), the muted note, Cancel and the primary Start over;
//   - the run: the job, dataset.start_over's params, History "Started over" with "kept …" / "cleared all columns", the
//     toast, Modified, only the new History in the summary (what is saved); the earlier History in the collapsed group
//     "Before start over" (its tooltip), Restore on its rows: the start over undone, the group gone;
//   - errors: the source gone ("Can't reopen … · the original file isn't available", Open… opens the loader), another
//     failure ("Can't start over · <detail>"); the dataset as it was either way.
//
//   node scripts/test-start-over-ui.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'start-over-ui-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.0') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/start-over-ui.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
});

const ORIGIN = 'http://localhost:5173';
globalThis.location = { protocol: 'http:', origin: ORIGIN, pathname: '/', search: '?backend=mock', hash: '', href: `${ORIGIN}/?backend=mock` };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.document = {
  baseURI: `${ORIGIN}/`,
  getElementById: () => null,
  createElement: () => ({ click() {}, remove() {}, set download(v) {} }),
  body: { appendChild() {} },
  documentElement: {},
  addEventListener() {},
  removeEventListener() {},
};

const U = await import(pathToFileURL(join(out, 'ui.js')).href);
const { render, runtime, steps, toasts, dataset, datasets, ui, openPending, startOver, StartOverForm, SO_TEXT: T, SO_FILTER_ABOVE, STARTED_OVER, startOverText, MOCK_SUMMARY, StartOverDialog, datasetsPage, DatasetsPage, HistoryTab, DataPage } = U;

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (c, what) => eq(!!c, true, what);
const has = (html, s, what) => {
  n++;
  if (!html.includes(s)) throw new Error(`FAILED: ${what}: no ${JSON.stringify(s)} in\n${html.slice(0, 5000)}`);
};
const hasnt = (html, s, what) => {
  n++;
  if (html.includes(s)) throw new Error(`FAILED: ${what}: ${JSON.stringify(s)} found`);
};
const count = (html, s) => html.split(s).length - 1;
const section = (s) => console.log(`ok ${s}`);
const html = (C, props) => render(C, props ? { props } : undefined).body.replace(/ class="svelte-[a-z0-9]+"/g, '').replace(/ svelte-[a-z0-9]+/g, '');
const dialog = () => html(StartOverDialog, { form: startOver.form });
const last = () => toasts.msgs[toasts.msgs.length - 1];
const until = async (cond, what, ms = 30000) => {
  for (let t = 0; t < ms; t += 20) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`timed out: ${what} · ${JSON.stringify(toasts.msgs.slice(-3).map((m) => m.text))}`);
};
const NB = '\u00a0';
const copy = (v) => JSON.parse(JSON.stringify(v));

// the backend: the mock, with what a test needs in its place (the columns, failures, Python's History on a reopen and a
// replay); every call recorded
const calls = [];
const realCall = runtime.backend.call.bind(runtime.backend);
const fake = { columns: null, stage: null, startOver: null };
let fileHist = [];
let pyHist = [];
runtime.backend.call = async (method, params, opts) => {
  calls.push({ method, params });
  if (method === 'start_over.columns' && fake.columns) return { columns: fake.columns };
  if (method === 'dataset.stage' && fake.stage) throw fake.stage;
  if (method === 'dataset.start_over' && fake.startOver) throw fake.startOver;
  const r = await realCall(method, params, opts);
  // Python: a reopen of the source gives the file's History; a replay adds the entries
  if (method === 'dataset.open' && params.replace) return { ...r, history: (pyHist = copy(fileHist)) };
  if (method === 'session.replay') return { ...r, history: (pyHist = [...pyHist, ...copy(params.entries)]) };
  return r;
};
const callsOf = (m) => calls.filter((c) => c.method === m);

await runtime.boot();
await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc-12k.h5ad' });
await openPending(null);
await until(() => !dataset.pending && !steps.busy, 'open');
ui.screen = 'workspace';
fileHist = copy(dataset.summary.history);
const OPEN = [dataset.summary.n_obs, dataset.summary.n_vars];
eq([datasets.current?.name, dataset.openHistLen, dataset.openShape], ['pbmc-12k', fileHist.length, OPEN], 'pbmc-12k open, its History and shape at open');
ok(Array.isArray(dataset.openObs) && dataset.openObs.includes('leiden'), 'the obs columns at open are kept');

// steps since open: a cluster, a label, an edit; a Keep / Drop dropped 1,240 cells
const ran = [
  { step: 'Cluster', params: { resolution: 1 }, status: 'success' },
  { step: 'apply_label', params: { column: 'leiden_named', label: 'T cells' }, status: 'success' },
  { step: 'filter_rows', params: { filters: { leiden: { isin: ['3'] } }, drop: true, n: 1240 }, status: 'success' },
  { step: 'add_column', params: { axis: 'obs', column: 'notes', dtype: 'string', value: null }, status: 'success' },
];
dataset.summary = { ...dataset.summary, n_obs: OPEN[0] - 1240, history: [...fileHist, ...ran] };
const COLS = [
  { name: 'leiden_named', group: 'yours' },
  { name: 'condition', group: 'yours' },
  { name: 'notes', group: 'yours' },
  { name: 'leiden', group: 'steps' },
  { name: 'doublet_score', group: 'steps' },
];
fake.columns = COLS;
// the mock's dataset has them (a label, attached metadata, an edit, a score)
for (const c of COLS) if (!MOCK_SUMMARY.obs.some((o) => o.name === c.name)) MOCK_SUMMARY.obs.push({ ...MOCK_SUMMARY.obs[0], name: c.name });

// ================================================================ where: the Datasets page, History's header
{
  // the Datasets page (docs/contracts/dataset-switcher.md §2, §6): the current row's details and ⋯
  datasetsPage.select(datasets.currentId);
  const m = html(DatasetsPage);
  eq(datasetsPage.details(datasets.current).menu.filter((a) => a !== 'sep').map((a) => a.label).includes(T.menu), true, 'the Datasets page: Start over… is in the details panel\'s ⋯, on');
  datasetsPage.toggleMenu(`panel:${datasets.currentId}`);
  ok(html(DatasetsPage).includes(`role="menuitem">${T.menu}</button>`), 'the ⋯ shows it');
  datasetsPage.menu = null;
  eq(datasetsPage.menuItems(datasets.current).filter((a) => a !== 'sep').map((a) => a.label).slice(5, 6), [T.menu], 'and in its ⋯ menu');
  eq(T.menu, 'Start over…', 'verbatim');
  ui.secTab = 'history';
  const p = html(DataPage);
  ok(new RegExp(`<button type="button" class="btn so" data-sc="btn-ghost" data-so="history"[^>]*>${T.menu}</button>`).test(p), "History's header: a quiet text button");
  eq(startOver.block, '', 'on');
  // a merge has no source; a Zarr in view only must load first
  const src = dataset.source;
  dataset.source = null;
  eq(startOver.block, T.noSource, 'a merge: off, no source to reopen');
  dataset.source = src;
  dataset.lazy = { bytes: 1, tooLarge: false, seconds: 1 };
  eq(startOver.block, 'Load into memory first', 'view only: off');
  dataset.lazy = null;
  section('where: the Datasets page and History');
}

// ================================================================ the dialog: groups, defaults, summary, dropped cells
{
  await startOver.open();
  const f = startOver.form;
  ok(f, 'Start over… opens the dialog');
  eq(callsOf('start_over.columns').at(-1).params, { since: fileHist.length, open_obs: dataset.openObs }, 'start_over.columns: since open, the obs columns at open');
  const h = dialog();
  has(h, `<h2 id="sc-so-title">${T.title}</h2>`, 'the title');
  eq(T.title, 'Start over from the original file?', 'verbatim');
  eq(f.body, `pbmc-12k reopens as first opened · ${OPEN[0].toLocaleString('en-US')} × ${OPEN[1].toLocaleString('en-US')}`, 'the body: the name and the shape at open');
  has(h, `data-so="body">${f.body}</p>`, 'the body shows');
  has(h, `aria-label="${T.columns}"`, 'Cell columns');
  ok(/role="radio" data-sc="seg" aria-checked="true"[^>]*>Keep some<\/button>/.test(h), 'Keep some by default');
  ok(/role="radio" data-sc="seg" aria-checked="false"[^>]*>Clear all<\/button>/.test(h), 'Clear all not');
  has(h, `>${T.clearAll}</button>`, 'Clear all');
  has(h, `<span class="gname">Yours</span>`, 'the group Yours');
  has(h, `<span class="gname">From steps</span>`, 'the group From steps');
  eq(count(h, `>${T.all}</button>`), 2, 'All per group');
  eq(count(h, `>${T.none}</button>`), 2, 'None per group');
  eq(f.checked, ['leiden_named', 'condition', 'notes'], 'Yours checked, From steps not');
  ok(/name="so-col-yours" value="leiden_named" checked=""/.test(h), 'a checked Yours row');
  ok(/name="so-col-steps" value="leiden"\/>/.test(h), 'an unchecked From steps row');
  eq(f.summary, `Keeps 3${NB}columns`, 'the summary');
  has(h, `data-so="summary">Keeps 3${NB}columns</p>`, 'under the list');
  hasnt(h, 'name="so-filter"', '5 columns: no filter');
  eq(f.droppedLine, `1,240 dropped cells come back · kept columns are empty for them`, 'the dropped cells line');
  has(h, `data-so="dropped">${f.droppedLine}</p>`, 'it shows');
  has(h, `<p class="hint note" data-so="note">${T.note}</p>`, 'the muted note');
  eq(T.note, 'You can go back from History until you unload the dataset', 'verbatim');
  ok(/data-sc="btn-secondary"[^>]*>Cancel<\/button> <button type="button" class="btn" data-sc="btn-primary"[^>]*>Start over<\/button>/.test(h), 'Cancel, then the primary Start over (not danger)');
  hasnt(h, 'btn-danger', 'no danger button');

  f.toggle('leiden', true);
  f.toggle('notes', false);
  eq([f.kept, f.summary], [['leiden_named', 'condition', 'leiden'], `Keeps 3${NB}columns`], 'checking and unchecking: in list order');
  f.setGroup('yours', false);
  eq(f.kept, ['leiden'], 'None of Yours');
  f.setGroup('steps', false);
  eq([f.kept, f.summary, f.droppedLine], [[], `Keeps 0${NB}columns`, ''], 'nothing kept: no dropped cells line');
  f.setGroup('steps', true);
  eq(f.kept, ['leiden', 'doublet_score'], 'All of From steps');
  f.toggle('notes', true);
  eq(f.summary, `Keeps 3${NB}columns`, 'one of each');
  eq(f.kept, ['notes', 'leiden', 'doublet_score'], 'Yours first');
  eq(new StartOverForm({ name: 'x', shape: [1, 1], dropped: 0, columns: [{ name: 'a', group: 'yours' }] }).summary, `Keeps 1${NB}column`, 'singular');
  eq(new StartOverForm({ name: 'x', shape: [1, 1], dropped: 1, columns: [{ name: 'a', group: 'yours' }] }).droppedLine, '1 dropped cell comes back · kept columns are empty for them', 'one cell');
  eq(new StartOverForm({ name: 'x', shape: [1, 1], dropped: 0, columns: [{ name: 'a', group: 'yours' }] }).droppedLine, '', 'no Keep / Drop: no line');

  f.mode = 'clear';
  const c = dialog();
  eq(f.kept, [], 'Clear all keeps nothing');
  hasnt(c, 'name="so-col-', 'Clear all: no list');
  hasnt(c, 'data-so="summary"', 'no summary');
  hasnt(c, 'data-so="dropped"', 'no dropped cells line');
  f.mode = 'keep';
  eq(f.kept.length, 3, 'back to Keep some: the checks as they were');
  startOver.close();
  eq(startOver.form, null, 'Cancel closes');
  // no columns since open: no Cell columns section
  const none = new StartOverForm({ name: 'x', shape: [5, 5], dropped: 0, columns: [] });
  hasnt(html(StartOverDialog, { form: none }), `aria-label="${T.columns}"`, 'no columns: no Cell columns section');
  section('the dialog: groups, defaults, summary, dropped cells, Clear all');
}

// ================================================================ the filter field, All / None on what it shows
{
  const many = [
    ...Array.from({ length: 7 }, (_, i) => ({ name: i % 2 ? `label_${i}` : `meta_${i}`, group: 'yours' })),
    ...Array.from({ length: 6 }, (_, i) => ({ name: i % 2 ? `score_${i}` : `label_score_${i}`, group: 'steps' })),
  ];
  ok(many.length === SO_FILTER_ABOVE + 1, '13 columns');
  const f = new StartOverForm({ name: 'x', shape: [5, 5], dropped: 0, columns: many });
  ok(f.showFilter, 'above 12: the filter');
  has(html(StartOverDialog, { form: f }), 'name="so-filter" type="search"', 'the filter field');
  ok(!new StartOverForm({ name: 'x', shape: [5, 5], dropped: 0, columns: many.slice(0, 12) }).showFilter, '12: none');
  f.filter = 'LABEL';
  eq(f.shown('yours'), ['label_1', 'label_3', 'label_5'], 'Yours filtered, case-insensitive');
  eq(f.shown('steps'), ['label_score_0', 'label_score_2', 'label_score_4'], 'From steps filtered');
  f.setGroup('yours', false);
  eq(f.checked, ['meta_0', 'meta_2', 'meta_4', 'meta_6'], 'None of Yours: the shown ones only');
  f.setGroup('steps', true);
  eq(f.checked, ['meta_0', 'meta_2', 'meta_4', 'meta_6', 'label_score_0', 'label_score_2', 'label_score_4'], 'All of From steps: the shown ones only');
  f.filter = 'zzz';
  has(html(StartOverDialog, { form: f }), T.noMatch, 'no match');
  section('the filter field and All / None');
}

// ================================================================ errors: the dataset stays as it was
{
  const before = copy(dataset.summary);
  fake.stage = Object.assign(new Error('Failed to fetch'), { type: 'OSError' });
  await startOver.open();
  await startOver.run();
  await until(() => !steps.busy, 'source gone');
  eq(last().text, "Can't reopen pbmc-12k.h5ad · the original file isn't available", 'the source gone');
  eq(last().kind, 'error', 'an error');
  eq(last().act?.label, 'Open…', 'with Open…');
  eq(callsOf('dataset.start_over').length, 0, 'nothing read');
  eq(dataset.summary, before, 'the dataset as it was');
  last().act.run();
  eq(datasets.loaderOpen, true, 'Open… opens the open dialog');
  datasets.back();
  fake.stage = null;

  fake.startOver = Object.assign(new Error('Unable to read X: disk full\nTraceback …'), { type: 'OSError' });
  await startOver.open();
  await startOver.run();
  await until(() => !steps.busy, 'start over fails');
  eq(last().text, "Can't start over · Unable to read X: disk full", 'another failure');
  eq(dataset.summary, before, 'the dataset as it was');
  eq(steps.beforeOf(datasets.currentId), null, 'no earlier History group');
  fake.startOver = null;
  section('errors');
}

// ================================================================ the run: History, the toast, Modified, what is saved
const OLD = copy(dataset.summary.history);
{
  datasets.current.savedHist = OLD.length; // exported just now: "Saved"
  eq(datasets.editOf(datasets.current), 'Saved', 'exported before');
  await startOver.open();
  const f = startOver.form;
  const p = startOver.run();
  eq([steps.job.dataset?.kind, steps.job.dataset?.title, steps.job.lastLine], ['startover', 'Starting over', 'Reopening pbmc-12k.h5ad'], 'the job');
  await p;
  await until(() => !steps.busy, 'start over');
  const call = callsOf('dataset.start_over').at(-1).params;
  eq([call.keep, call.max_barcodes, typeof call.path], [['leiden_named', 'condition', 'notes'], null, 'string'], 'dataset.start_over: the kept columns, the cap, the staged path');
  ok(callsOf('dataset.stage').length >= 1, 'the source copied again first');
  eq(last().text, `Started over · 3${NB}columns kept`, 'the toast');
  eq(last().kind, 'success', 'success');
  const hist = dataset.summary.history;
  eq(hist.map((e) => e.step), [...fileHist.map((e) => e.step), STARTED_OVER], "History: the file's own, then one entry, Started over");
  const so = hist.at(-1);
  eq(startOverText(so.step, so.params), 'kept leiden_named, condition, notes', 'its params');
  eq(startOverText(STARTED_OVER, { kept: [] }), 'cleared all columns', 'cleared');
  eq(dataset.summary.n_obs, OPEN[0], 'the dropped cells are back');
  eq(datasets.editOf(datasets.current), 'Modified', 'Modified (the close confirm asks)');
  eq(steps.ranSinceOpen, false, 'steps not run');
  // saved and exported: the summary's History is the new one only
  ok(!dataset.summary.history.some((e) => e.step === 'apply_label'), 'the earlier History is not in the dataset');
  const g = steps.beforeOf(datasets.currentId);
  eq(g.entries.map((e) => e.step), OLD.map((e) => e.step), 'the earlier History kept for this session');
  ui.secTab = 'history';
  const h = html(HistoryTab);
  has(h, '>Started over</td>'.replace('</td>', ''), 'the Started over row');
  has(h, 'kept leiden_named, condition, notes', 'its params');
  ok(new RegExp(`<button type="button" class="gtoggle" data-sc="row" aria-expanded="false" title="${T.beforeTip}">.*${T.before}</button>`).test(h), 'the group "Before start over", collapsed, its tooltip');
  eq([T.before, T.beforeTip], ['Before start over', 'Not saved with the dataset'], 'verbatim');
  hasnt(h, 'data-so="restore"', 'collapsed: no rows');
  ok(h.indexOf('data-so="before"') > h.indexOf('kept leiden_named'), 'at the bottom');
  startOver.beforeOpen = true;
  const o = html(HistoryTab);
  ok(/aria-expanded="true"/.test(o), 'expanded');
  has(o, 'T cells', 'its rows: the earlier History');
  const after = OLD.slice(fileHist.length).filter((e) => e.status === 'success').length;
  eq(count(o, 'data-so="restore"'), after, "Restore on each successful row after the file's own");
  ok(o.indexOf('data-so="restore"') > o.indexOf('data-so="before"'), 'in the group only');
  section('the run: History, toast, Modified, the earlier History kept');
}

// ================================================================ Restore from "Before start over" undoes the start over
{
  const g = steps.beforeOf(datasets.currentId);
  const i = OLD.findIndex((e) => e.step === 'apply_label');
  ok(i >= fileHist.length, 'a row after the file’s own');
  calls.length = 0;
  startOver.restore(i);
  await until(() => !steps.busy && !steps.beforeOf(datasets.currentId), 'restore');
  eq(dataset.summary.history.map((e) => e.step), OLD.slice(0, i + 1).map((e) => e.step), 'back to that row');
  ok(callsOf('dataset.open').some((c) => c.params.replace), 'by reopening the source (no restore point)');
  eq(callsOf('session.replay').map((c) => c.params.entries[0].step), OLD.slice(fileHist.length, i + 1).map((e) => e.step), 'and replaying the rows after the file’s own');
  eq(last().text, 'Start over undone', 'the toast');
  eq(steps.beforeOf(datasets.currentId), null, 'the group is gone');
  hasnt(html(HistoryTab), 'data-so="before"', 'History without it');
  ok(g, 'it was there');
  section('Restore from Before start over');
}

// ================================================================ Clear all; closing drops the group
{
  fake.columns = [];
  await startOver.open();
  ok(!startOver.form.hasColumns, 'no columns now');
  await startOver.run();
  await until(() => !steps.busy, 'start over, nothing kept');
  eq(last().text, `Started over · 0${NB}columns kept`, 'the toast');
  has(html(HistoryTab), 'cleared all columns', 'History: cleared all columns');
  ok(steps.beforeOf(datasets.currentId), 'a group again');
  const id = datasets.currentId;
  await datasets.discard(id, true);
  await until(() => !steps.busy, 'closed');
  eq(steps.beforeOf(id), null, 'closing the dataset drops it');
  section('Clear all; closing drops the group');
}

console.log(`test-start-over-ui: ${n} checks passed`);
process.exit(0);
