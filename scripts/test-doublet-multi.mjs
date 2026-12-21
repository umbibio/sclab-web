// Doublet detection's Methods (docs/contracts/doublet-multi.md) over the mock backend, in node: Vite bundles the stores and
// the components as a server (SSR) build; the flows run through the stores and the components render to HTML with them.
// No DOM, no Python (the real run is scripts/check-doublet-multi.mjs). Checks: the checkboxes (their notes, disabled and
// Install… for a method that can't run, scDblFinder's note by what runs here), the default and the remembered choice, none
// checked (Run disabled with its reason), the options sections (open with one method, collapsed with several, "· N changed"),
// the job lines (strip, chip, card), one History entry per method shown as a pair with the group label, the plot after the
// run, a method that fails while the others run, all failing, Cancel and Stop keeping the finished ones, the queue item,
// workflows and old single-method entries.
//
//   node scripts/test-doublet-multi.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'doublet-multi-'));
await build({
  configFile: false,
  root,
  logLevel: 'error',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.0') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/doublet-multi.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
});

globalThis.location = { protocol: 'http:', search: '?backend=mock', origin: 'http://localhost:5173', href: 'http://localhost:5173/?backend=mock' };
const mem = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
};
globalThis.localStorage = mem();
globalThis.sessionStorage = mem();
globalThis.document = { getElementById: () => null, createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } };
Object.defineProperty(globalThis, 'navigator', { value: { platform: 'Linux x86_64', userAgent: 'node', onLine: true }, configurable: true });

const U = await import(pathToFileURL(join(out, 'ui.js')).href);
const { render, D, P, BackendError, dataset, runtime, steps, detMethods, queue, plots, toasts, lastRun, openPending, historyRows, StepPanel, StepStrip, TopBar, HistoryTab } = U;

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (cond, what) => eq(!!cond, true, what);
const until = async (cond, what, ms = 30000) => {
  for (let t = 0; t < ms; t += 20) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`timed out: ${what}`);
};
const decode = (h) => h.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, '\u00a0');
const text = (h) => decode(h.replace(/<!--[^>]*-->/g, '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const html = (C, props = {}) => decode(render(C, { props }).body.replace(/<!--[^>]*-->/g, ''));

// ================================================================ pure rules
eq(D.DET_METHODS, ['scrublet', 'doubletdetection', 'scDblFinder'], 'methods in the panel order');
eq(D.normMethods(['scDblFinder', 'x', 'scrublet']), ['scrublet', 'scDblFinder'], 'checked methods run in order, whatever the order checked; unknown ones drop out');
eq([D.methodNote('scrublet'), D.methodNote('doubletdetection')], ['fast, Python', 'slower, Python'], 'notes');
eq([D.methodNote('scDblFinder', 'python'), D.methodNote('scDblFinder', 'r'), D.methodNote('scDblFinder', null)], ['Python', 'R', 'Python or R'], 'scDblFinder: the note follows what runs here');
eq(D.defaultMethods({ scrublet: true, doubletdetection: true, scDblFinder: true }), ['scrublet'], 'default: scrublet when available');
eq(D.defaultMethods({ scrublet: false, doubletdetection: true, scDblFinder: true }), ['doubletdetection'], 'default: else the first available (list order)');
eq(D.defaultMethods({ scrublet: false, doubletdetection: false, scDblFinder: false }), [], 'default: none available, none checked');
eq(D.defaultMethods({ scrublet: true, scDblFinder: true }, 'scDblFinder'), ['scDblFinder'], "default: a workflow slot's method when it is available");
eq(D.defaultMethods({ scrublet: true, scDblFinder: false }, 'scDblFinder'), ['scrublet'], "default: a slot's method that can't run: scrublet");
eq([D.DET_TEXT.none, D.DET_TEXT.options('scrublet'), D.DET_TEXT.changed(2), D.DET_TEXT.changed(0)], ['Choose at least one method', 'scrublet options', ' · 2 changed', ''], 'strings');
eq([D.DET_TEXT.part('scrublet', 0, 2), D.DET_TEXT.chipPart(0, 2), D.DET_TEXT.failed('doubletdetection', 'ValueError: x')], ['scrublet · 1 of 2', '1 of 2', 'doubletdetection · ValueError: x'], 'job lines');
eq(D.changedCount({ n_iters: 20, layer: 'counts' }, { n_iters: { value: 10 }, layer: { value: 'counts' }, other: { value: 1 } }), 1, 'changed: only options that differ from the defaults');
{
  const dd = (flavor, extra = {}) => ({ step: 'Doublet Detection', params: { flavor }, status: 'success', ...extra });
  const cb = { step: 'Combine Doublet Calls', params: { rule: 'any', methods: ['scrublet'] }, status: 'success' };
  const h = [{ step: 'PCA' }, dd('scrublet'), cb, dd('scDblFinder'), cb, dd('doubletdetection'), cb];
  const marked = (set) => (i) => set.includes(i);
  eq([1, 3, 5].map((i) => D.isDetPair(h, i, marked([3, 5]))), [false, true, true], 'pair: a later run of the job, past the Combine call');
  eq([D.isDetPair(h, 3, marked([])), D.isDetPair([dd('scrublet'), cb, dd('scrublet')], 2, marked([2])), D.isDetPair([dd('scrublet', { status: 'failed' }), dd('scDblFinder')], 1, marked([1])), D.isDetPair([{ step: 'QC' }, dd('scDblFinder')], 1, marked([1]))], [false, false, false, false], 'pair: not unmarked, not the same method, not after a failed run, not after another step');
  eq([1, 3, 5].map((i) => D.detGroup(h, i, marked([3, 5]))), Array(3).fill(['scrublet', 'scDblFinder', 'doubletdetection']), 'group: the trio, from any of its rows');
  eq(D.detGroup(h, 3, marked([3])), ['scrublet', 'scDblFinder'], 'group: a pair');
  eq(D.detGroup(h, 1, marked([])), [], 'group: a lone run is no group');
  eq([D.rowStep('Doublet detection', 'Doublet Detection', { flavor: 'scrublet' }), D.rowStep('Doublet detection', 'Doublet Detection', {}), D.rowStep('PCA', 'PCA', { flavor: 'x' })], ['Doublet detection · scrublet', 'Doublet detection', 'PCA'], 'row label: "Doublet detection · scrublet"; an entry without a method keeps the step');
  eq(D.DET_TEXT.group('Doublet detection', ['scrublet', 'doubletdetection']), 'Doublet detection · scrublet, doubletdetection', 'group label');
  eq(D.swapMethod('scrublet_label', 'scDblFinder'), 'scDblFinder_label', 'the queue: a method\'s columns for another');
}

// ================================================================ the app (mock backend)
await runtime.boot();
const mock = runtime.backend;
mock.runMs = 120;
await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
await openPending(null);
await until(() => !dataset.pending && !steps.busy && dataset.summary, 'open');
const dd = steps.items.find((i) => i.step.name === 'doublet_detection').key;
steps.pick(dd);
await until(() => !!steps.panels[dd] && detMethods.loaded(dd), 'panels');
const views = () => detMethods.views(dd);
const box = (m) => new RegExp(`<input[^>]*name="det-${dd}-${m}"[^>]*>`).exec(html(StepPanel))?.[0] ?? '';
const notes = () => Object.fromEntries(views().map((v) => [v.method, v.note]));
const hist = () => dataset.summary.history;
const strip = () => text(/<span class="left[^"]*"[^>]*>([\s\S]*?)<\/span>\s*<span class="right/.exec(html(StepStrip, { key: dd }))?.[1] ?? '');
const chip = () => text(/<span class="job-text[^"]*"[^>]*>([\s\S]*?)<\/span>/.exec(html(TopBar))?.[1] ?? '');
const toast = () => toasts.msgs[toasts.msgs.length - 1]?.text;
const ddRows = () =>
  historyRows({ entries: hist(), attempts: steps.attempts, load: null, label: (s, sl, sll) => steps.historyLabel(s, sl, sll), duration: (i) => steps.duration(i), shapeAfter: () => undefined, restorePointAt: null, paired: (i) => steps.paired(i), group: (i) => steps.groupOf(i) }).filter(
    (r) => r.step.startsWith('Doublet detection'),
  );

// ---- the panel: label, three stacked checkboxes with notes; what can't run is disabled with its offer
{
  const h = html(StepPanel);
  ok(h.includes('data-det-methods') && text(h).includes('Methods'), 'panel: the label "Methods"');
  ok(!h.includes('>Flavor<'), 'panel: no Flavor select');
  eq(views().map((v) => v.method), ['scrublet', 'doubletdetection', 'scDblFinder'], 'panel: three methods, scrublet first');
  eq(notes(), { scrublet: 'scrublet · fast, Python', doubletdetection: 'doubletdetection · needs a Jupyter kernel', scDblFinder: 'scDblFinder · Python' }, "notes: scrublet's, the kernel-only reason (sclab's words), scDblFinder in Python");
  eq(views().map((v) => v.available), [false, false, true], 'availability: scrublet not installed, doubletdetection needs a kernel, scDblFinder in Python');
  ok(/disabled/.test(box('scrublet')) && /disabled/.test(box('doubletdetection')) && !/disabled/.test(box('scDblFinder')), 'checkboxes: the two that can not run are disabled');
  ok(h.includes('data-det-install="scrublet"') && text(h).includes('Install…'), 'scrublet: "Install…" inline');
  ok(!h.includes('data-det-install="doubletdetection"') && !h.includes('data-det-install="scDblFinder"'), 'no Install… for the kernel-only method or the one that runs');
  ok(!/Install and run/.test(text(h)), 'no step-wide "Install and run"');
  eq(steps.detChecked(dd), ['scDblFinder'], 'default: scrublet is not available, so the first available method');
  ok(/checked/.test(box('scDblFinder')), 'its checkbox is checked');
}
// scDblFinder's note by what runs here
mock.detPy = false;
await steps.loadMethods(dd);
eq([notes().scDblFinder, views()[2].available, views()[2].install?.feature], ['scDblFinder · Python or R', false, 'scDblFinder-py'], 'scDblFinder with no backend: "Python or R", Install… offers scDblFinder-py');
eq(steps.detChecked(dd), [], 'default: nothing available, nothing checked');
eq([steps.reasons(dd).blocked, steps.canRun(dd)], [D.DET_TEXT.none, false], 'nothing available: Run off with "Choose at least one method"');
mock.detPy = true;
await steps.loadMethods(dd);

// ---- Install… then the method is checked; scrublet is the default once it is installed
mock.runMs = 120;
ok(await steps.installMethod(dd, 'scrublet'), 'Install… installs scrublet');
await until(() => !steps.busy && views()[0].available, 'scrublet available');
eq(steps.detChecked(dd), ['scDblFinder', 'scrublet'].sort((a, b) => D.DET_METHODS.indexOf(a) - D.DET_METHODS.indexOf(b)), 'after Install…: the method is checked too');
steps.setDetChecked(dd, ['scrublet']);

// ---- remembered per dataset
steps.setDetChecked(dd, ['scrublet', 'scDblFinder']);
detMethods.reset();
await steps.loadMethods(dd);
eq(steps.detChecked(dd), ['scrublet', 'scDblFinder'], 'the last choice is remembered for the dataset (after the panel is rebuilt)');
steps.setDetChecked(dd, ['scDblFinder']);
detMethods.reset();
await steps.loadMethods(dd);
eq(steps.detChecked(dd), ['scDblFinder'], 'and the latest one wins');
steps.setDetChecked(dd, ['scrublet']);
detMethods.reset();
await steps.loadMethods(dd);
eq(steps.detChecked(dd), ['scrublet'], 'scrublet again');

// ---- none checked: Run disabled with the reason
steps.setDetChecked(dd, []);
eq([steps.reasons(dd).blocked, steps.canRun(dd), steps.statusText(dd, 0)], ['Choose at least one method', false, 'Choose at least one method'], 'none checked: Run off, the chip says why');
{
  const h = html(StepPanel);
  ok(text(h).includes('Choose at least one method'), 'none checked: the reason under Run');
  ok(/<button[^>]*data-run-btn[^>]*disabled/.test(h), 'none checked: the Run button is disabled');
  eq(await steps.run(dd), false, 'none checked: run refuses');
  eq(hist().filter((e) => e.step === 'Doublet Detection').length, 0, 'none checked: nothing ran');
}

// ---- options sections: open with one method, collapsed with several; "· N changed"
const sect = (m) => new RegExp(`<div class="sect[^"]*"[^>]*data-det-section="${m}"[^>]*>([\\s\\S]*?)</div>\\s*(?=<div class="sect|<div class="runarea|$)`).exec(html(StepPanel))?.[0] ?? '';
const head = (m) => text(/<button[^>]*class="morebtn[^"]*"[^>]*>([\s\S]*?)<\/button>/.exec(sect(m))?.[1] ?? '');
steps.setDetChecked(dd, ['scrublet']);
eq(head('scrublet'), 'scrublet options', 'one method: its section "scrublet options"');
ok(/aria-expanded="true"/.test(sect('scrublet')) && sect('scrublet').includes('Override layer'), 'one method: the section is open, with its options');
eq(sect('scDblFinder'), '', 'unchecked: no section');
steps.setDetChecked(dd, ['scrublet', 'scDblFinder']);
ok(/aria-expanded="false"/.test(sect('scrublet')) && !sect('scrublet').includes('Override layer'), 'several: sections are collapsed');
eq([head('scrublet'), head('scDblFinder')], ['scrublet options', 'scDblFinder options'], 'several: one section per checked method');
detMethods.toggle(dd, 'scDblFinder', 2);
ok(/aria-expanded="true"/.test(sect('scDblFinder')) && sect('scDblFinder').includes('Backend'), 'a collapsed section opens on click (scDblFinder shows its Backend)');
detMethods.toggle(dd, 'scDblFinder', 2);
steps.setDetOption(dd, 'scrublet', 'override_layer', true);
steps.setDetOption(dd, 'scrublet', 'layer', 'counts');
await until(() => detMethods.panel(dd, 'scrublet')?.params.layer?.enabled === true, 'scrublet panel with the options');
eq(detMethods.changed(dd, 'scrublet'), 1, 'changed: an option set to its default does not count (layer counts)');
steps.setDetOption(dd, 'scrublet', 'layer', 'logcounts');
eq(head('scrublet'), 'scrublet options · 2 changed', 'the header: "· 2 changed" when some options differ from the defaults');
eq(head('scDblFinder'), 'scDblFinder options', 'another method: no tail');
ok(steps.settingsChanged(dd), 'settings changed: the options count');
detMethods.resetOptions(dd, 'scrublet', (k, p) => steps.askDetection(k, p));
eq(head('scrublet'), 'scrublet options', 'options reset: no tail');

// ================================================================ a run of two methods
const calls = [];
const watch = [];
const realCall = runtime.backend.call.bind(runtime.backend);
let intercept = null;
runtime.backend.call = async (method, params, opts) => {
  if (method === 'step.run' && params.step === 'doublet_detection') {
    calls.push({ params: params.params, part: steps.job.part, chip: steps.job.chipPart });
    watch.push({ strip: strip(), chip: chip() });
    if (intercept) await intercept(params.params.flavor, calls.length);
  }
  return realCall(method, params, opts);
};
steps.setDetChecked(dd, ['scDblFinder', 'scrublet']);
steps.setDetOption(dd, 'scrublet', 'override_layer', true);
await until(() => !steps.refreshing[dd] && detMethods.panel(dd, 'scrublet')?.params.layer?.enabled, 'options asked');
plots.reset();
const h0 = hist().length;
mock.runMs = 600;
const running = steps.run(dd);
await until(() => steps.job.part !== '', 'part');
await running;
eq(calls.map((c) => c.params.flavor), ['scrublet', 'scDblFinder'], 'run: scrublet, then scDblFinder, one sclab run each');
eq(calls.map((c) => c.params.override_layer), [true, undefined], "run: each run carries its own method's options only");
eq(calls.map((c) => c.part), ['scrublet · 1 of 2', 'scDblFinder · 2 of 2'], 'job card line per method');
ok(/^Running · scrublet · 1 of 2 · \d:\d\d$/.test(watch[0].strip), `strip: "${watch[0].strip}"`);
ok(/^Running · scDblFinder · 2 of 2 · \d:\d\d$/.test(watch[1].strip), `strip: "${watch[1].strip}"`);
ok(/^Doublet detection · 1 of 2 · \d:\d\d$/.test(watch[0].chip), `chip: "${watch[0].chip}"`);
eq(calls.map((c) => c.chip), ['1 of 2', '2 of 2'], 'chip part');
eq([steps.job.part, steps.job.chipPart], ['', ''], 'the lines are gone with the job');
const added = hist().slice(h0);
eq(added.map((e) => e.step), ['Doublet Detection', 'Combine Doublet Calls', 'Doublet Detection', 'Combine Doublet Calls'], 'History: each method\'s entry with the Combine call sclab makes after it');
eq(added.filter((e) => e.step === 'Doublet Detection').map((e) => e.params.flavor), ['scrublet', 'scDblFinder'], 'History: flavor a string in each, a normal single-method entry');
eq([steps.paired(h0), steps.paired(h0 + 2)], [false, true], 'the second method\'s entry is the pair of the first');
const rows = ddRows();
eq(rows.map((r) => r.step), ['Doublet detection · scrublet', 'Doublet detection · scDblFinder'], 'rows: "Doublet detection · scrublet"');
eq(rows.map((r) => r.pair), [false, true], 'rows: the second is drawn as a pair');
eq(rows.map((r) => r.group), ['Doublet detection · scrublet, scDblFinder', 'Doublet detection · scrublet, scDblFinder'], 'rows: the group label');
ok(rows.every((r) => r.status === 'success' && r.time !== '—'), 'rows: each has its own time');
{
  const h = html(HistoryTab);
  ok(h.includes('title="Doublet detection · scrublet, scDblFinder"'), 'History tab: the group label on the pair');
  ok(text(h).includes('Doublet detection · scrublet') && text(h).includes('Doublet detection · scDblFinder'), 'History tab: one row per method');
}
eq(plots.colorBy?.column, 'scDblFinder_label', 'the plot is colored by the label column of the last method that finished');
ok(/^Doublet detection done · scrublet and scDblFinder · \d+(\.\d)?\ss$/.test(toast()), `toast: "${toast()}"`);
eq(steps.runs[dd].st, 'ok', 'the step shows done');
eq(lastRun(hist(), (e) => (e.step === 'Doublet Detection' ? 'dd' : undefined))?.key, 'dd', 'last run marker: Doublet detection, past the Combine calls');
eq(steps.groupOf(h0 + 1), '', 'the Combine row has no group');

// ---- one method alone: an ordinary single-method run, no pair
calls.length = 0;
steps.setDetChecked(dd, ['scrublet']);
const h1 = hist().length;
eq(await steps.run(dd), true, 'one method: ran');
eq(calls.map((c) => [c.params.flavor, c.part, c.chip]), [['scrublet', '', '']], 'one method: no job line part');
eq(ddRows().slice(-1)[0].pair, false, 'one method: its row is no pair');
eq([ddRows().slice(-1)[0].group, ddRows().slice(-1)[0].step], [undefined, 'Doublet detection · scrublet'], 'one method: no group label');
ok(/^Doublet detection done · \d/.test(toast()), `one method: the toast as any step's: "${toast()}"`);
eq(hist().slice(h1).filter((e) => e.step === 'Doublet Detection').length, 1, 'one method: one entry');
eq(plots.colorBy?.column, 'scrublet_label', 'one method: the plot on its label');

// ================================================================ one fails, the others run
mock.runMs = 120;
steps.setDetChecked(dd, ['scrublet', 'scDblFinder']);
mock.failFlavors.add('scrublet');
calls.length = 0;
plots.reset();
{
  const h2 = hist().length;
  const na = steps.attempts.length;
  eq(await steps.run(dd), false, 'first fails: the run reports it');
  eq(calls.map((c) => c.params.flavor), ['scrublet', 'scDblFinder'], 'first fails: the second still runs');
  const landed = hist().slice(h2).filter((e) => e.step === 'Doublet Detection');
  eq(landed.map((e) => [e.params.flavor, e.status ?? 'success']), [['scDblFinder', 'success']], 'first fails: the other method landed (the mock records no entry for a failed run; sclab does, and the attempt then shows as it)');
  eq(steps.runs[dd].method, 'scrublet', 'first fails: the run record names the method');
  eq(strip(), 'Failed · scrublet · StepFailed: RuntimeError: scrublet failed (mock)', 'first fails: "Failed · scrublet · <first line>"');
  ok(html(StepStrip, { key: dd }).includes('data-strip-details'), 'first fails: Details');
  eq(plots.colorBy?.column, 'scDblFinder_label', 'first fails: the plot colors by the method that finished');
  eq(toast(), 'Doublet detection · scrublet failed · scDblFinder kept', 'first fails: toast');
  const at = steps.attempts.slice(na);
  eq(at.map((a) => [a.status, a.params.flavor]), [['failed', 'scrublet']], 'first fails: the failure is an attempt in History');
  eq(ddRows().slice(-2).map((r) => [r.step, r.status, r.pair]), [['Doublet detection · scrublet', 'failed', false], ['Doublet detection · scDblFinder', 'success', false]], 'first fails: History rows: the failed one, then the one that ran (no pair with a failed one)');
  eq(steps.busy, false, 'the job is over');
}
// the second fails after the first finished
mock.failFlavors.clear();
mock.failFlavors.add('scDblFinder');
calls.length = 0;
plots.reset();
{
  const h2 = hist().length;
  eq(await steps.run(dd), false, 'second fails: the run reports it');
  eq(hist().slice(h2).filter((e) => e.step === 'Doublet Detection').map((e) => [e.params.flavor, e.status ?? 'success']), [['scrublet', 'success']], 'second fails: scrublet landed');
  eq(strip(), 'Failed · scDblFinder · StepFailed: RuntimeError: scDblFinder failed (mock)', 'second fails: the strip names the method');
  eq(plots.colorBy?.column, 'scrublet_label', 'second fails: the plot colors by scrublet, the last that finished');
  eq(toast(), 'Doublet detection · scDblFinder failed · scrublet kept', 'second fails: toast');
}
// all fail: the usual failed state
mock.failFlavors.add('scrublet');
calls.length = 0;
{
  const h2 = hist().length;
  const na = steps.attempts.length;
  eq(await steps.run(dd), false, 'all fail: run reports it');
  eq(calls.length, 2, 'all fail: both were tried');
  eq(strip(), 'Failed · StepFailed: RuntimeError: scDblFinder failed (mock)', 'all fail: the usual failed strip (no method named)');
  eq(steps.runs[dd].method, undefined, 'all fail: no partial record');
  eq(steps.attempts.slice(na).map((a) => [a.status, a.params.flavor]).sort(), [['failed', 'scDblFinder'], ['failed', 'scrublet']], 'all fail: an attempt for each');
  ok(/^Doublet detection failed · data unchanged · StepFailed/.test(toast()), `all fail: toast "${toast()}"`);
  eq(hist().slice(h2).filter((e) => (e.status ?? 'success') === 'success').length, 0, 'all fail: nothing landed');
}
mock.failFlavors.clear();

// ================================================================ Cancel and Stop keep the finished methods, the rest don't run
{
  calls.length = 0;
  intercept = async (flavor) => {
    if (flavor === 'scDblFinder') throw new BackendError({ type: 'Cancelled', message: 'Cancelled' });
  };
  const h2 = hist().length;
  const na = steps.attempts.length;
  eq(await steps.run(dd), false, 'cancel in the second: false');
  eq(hist().slice(h2).filter((e) => e.step === 'Doublet Detection').map((e) => e.params.flavor), ['scrublet'], 'cancel in the second: scrublet stays');
  eq(toast(), 'Doublet detection · scDblFinder canceled · scrublet kept', 'cancel: toast');
  eq(steps.attempts.slice(na).map((a) => [a.status, a.params.flavor]), [['cancelled', 'scDblFinder']], 'cancel: the canceled one is an attempt');
  eq(steps.runs[dd].st, 'cancelled', 'cancel: the step shows canceled');
  eq(plots.colorBy?.column, 'scrublet_label', 'cancel: the plot on what finished');

  // cancel in the first: nothing ran after it
  calls.length = 0;
  intercept = async () => {
    throw new BackendError({ type: 'Cancelled', message: 'Cancelled' });
  };
  const h3 = hist().length;
  eq(await steps.run(dd), false, 'cancel in the first: false');
  eq(calls.map((c) => c.params.flavor), ['scrublet'], 'cancel in the first: the second does not run');
  eq(hist().length, h3, 'cancel in the first: data unchanged');
  eq(toast(), 'Doublet detection canceled · data unchanged', 'cancel in the first: toast');

  // Stop: the restore replays what finished (ctx.before), and says before which method it returns
  calls.length = 0;
  let seen = null;
  intercept = async (flavor) => {
    if (flavor === 'scDblFinder') {
      seen = { before: steps.ctx.before.map((e) => e.step), label: steps.ctx.label };
      throw new BackendError({ type: 'Cancelled', message: 'Cancelled' });
    }
  };
  await steps.run(dd);
  eq(seen, { before: [...hist().slice(0, hist().length).map((e) => e.step)].slice(0, seen.before.length), label: 'Doublet detection · scDblFinder' }, 'Stop: the restore point of the job holds the methods that finished, and the label names the next one');
  ok(seen.before.slice(-2).join() === 'Doublet Detection,Combine Doublet Calls', 'Stop: scrublet and its Combine call are in what a restore replays');
  intercept = null;
}

// ================================================================ the queue: one item
{
  mock.runMs = 400;
  const pca = steps.items.find((i) => i.step.name === 'pca').key;
  steps.setDetChecked(dd, ['scrublet', 'scDblFinder']);
  calls.length = 0;
  const first = steps.run(pca);
  await until(() => steps.busy && steps.job.step === pca, 'PCA running');
  eq(queue.canQueue(dd), true, 'queue: Doublet detection can be queued while a step runs');
  queue.add(dd);
  eq(queue.keys, [dd], 'queue: several methods are one queue item');
  const outs = queue.qstep(dd).outputs.map((o) => o.location.obs);
  eq(outs.flat().sort(), ['scDblFinder_cluster', 'scDblFinder_label', 'scDblFinder_score', 'scrublet_cluster', 'scrublet_label', 'scrublet_score'], 'queue: the columns of every checked method are promised');
  await first;
  await until(() => !steps.busy && !queue.keys.length && !queue.starting && calls.length === 2, 'queue done', 60000);
  eq(calls.map((c) => c.params.flavor), ['scrublet', 'scDblFinder'], 'queue: the item ran both methods');
  mock.runMs = 120;
}

// ================================================================ workflows and old entries
{
  // a workflow slot that sets `flavor`: that method is checked (one method)
  await steps.setWorkflow({ toml: 'sclab_workflow = 1\nname = "Det"\n\n[[steps]]\nstep = "doublet_detection"\ndefaults = { flavor = "scDblFinder" }\n' });
  const k = steps.items.find((i) => i.step.name === 'doublet_detection').key;
  await until(() => detMethods.loaded(k), 'slot panels');
  detMethods.reset();
  await steps.loadMethods(k);
  eq(steps.detChecked(k), ['scrublet', 'scDblFinder'], "a remembered choice for the dataset wins over a workflow's default");
  steps.forgetDetChecked();
  detMethods.reset();
  await steps.loadMethods(k);
  eq(steps.detChecked(k), ['scDblFinder'], "a workflow's `flavor` is the one checked method");
  eq(steps.changedBySlot(), {}, 'Save as workflow: nothing changed, nothing saved');
  steps.setDetChecked(k, ['scrublet']);
  steps.setDetOption(k, 'scrublet', 'override_layer', true);
  const saved = steps.changedBySlot();
  eq(Object.values(saved), [{ flavor: 'scrublet', override_layer: true }], 'Save as workflow: one method (flavor) with its options');
  calls.length = 0;
  eq(await steps.run(k), true, 'the slot runs as a single-method run');
  eq(calls.map((c) => [c.params.flavor, c.params.override_layer]), [['scrublet', true]], 'its run: flavor and options');
  await steps.setWorkflow({ key: 'standard' });
}
{
  // an old history: single-method entries (no pair marks) are rows of their own and replay as ordinary runs
  const old = [
    { step: 'Doublet Detection', params: { flavor: 'scrublet', override_layer: false, layer: 'counts', random_state: 0 }, status: 'success' },
    { step: 'Combine Doublet Calls', params: { rule: 'any', methods: ['scrublet'] }, status: 'success' },
    { step: 'Doublet Detection', params: { flavor: 'scDblFinder', backend: 'python', clusters: true }, status: 'success' },
    { step: 'Combine Doublet Calls', params: { rule: 'any', methods: ['scrublet', 'scDblFinder'] }, status: 'success' },
  ];
  const r = historyRows({ entries: old, attempts: [], load: null, label: (s) => s, duration: () => undefined, shapeAfter: () => undefined, restorePointAt: null, paired: () => false, group: () => '' });
  eq(r.filter((x) => x.step.startsWith('Doublet')).map((x) => [x.step, x.pair, x.group]), [['Doublet Detection · scrublet', false, undefined], ['Doublet Detection · scDblFinder', false, undefined]], 'old entries: one row per method, no pair');
  // (the mock's replay appends nothing; scripts/check-doublet-multi.mjs replays them on the real backend)
  const res = await runtime.backend.call('session.replay', { entries: old });
  ok(res, 'old entries: replay answers, as single-method runs');
  eq(steps.groupOf(hist().length - 1), '', 'old entries: no group without the app\'s marks');
}

console.log(`${n} checks passed`);
process.exit(0);
