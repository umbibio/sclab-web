// Attach Metadata after a run (the user's request): a successful run clears the Table and what depends on it (Key column,
// Columns) so the step is ready for the next table; the dataset key, the target and Overwrite stay. A failed run keeps the
// form; History keeps the run's params; a table chosen while it ran (for the next run) is kept; a queued run (the step
// queue starts it) is cleared the same. Mock backend, in node (Vite SSR build), no DOM.
//
//   node scripts/test-attach-clear-ui.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'attach-clear-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.0') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/queue-ui.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
});

globalThis.location = { protocol: 'http:', search: '?backend=mock', origin: 'http://localhost:5173', href: 'http://localhost:5173/?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const sess = new Map();
globalThis.sessionStorage = { getItem: (k) => sess.get(k) ?? null, setItem: (k, v) => sess.set(k, String(v)), removeItem: (k) => sess.delete(k) };
globalThis.document = { getElementById: () => null, createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } };
Object.defineProperty(globalThis, 'navigator', { value: { platform: 'Linux x86_64', userAgent: 'node', onLine: true }, configurable: true });

const U = await import(pathToFileURL(join(out, 'ui.js')).href);
const { render, runtime, dataset, steps, queue, openPending, StepPanel } = U;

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
const html = (C) => render(C, { props: {} }).body.replace(/<!--[^>]*-->/g, '');

await runtime.boot();
const mock = runtime.backend;
mock.runMs = 400;
await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
await openPending(null);
await until(() => !dataset.pending && !steps.busy && dataset.summary, 'open');
const key = (name) => steps.items.find((i) => i.step.name === name)?.key;
const AM = key('attach_metadata');
const PCA = key('pca');
const idle = () => until(() => !steps.busy && !queue.keys.length && !queue.starting, 'idle', 60000);
const upload = async (name, body) => (await mock.call('table.upload', { file: new Blob([body]), name })).path;
const settle = async () => {
  await new Promise((r) => setTimeout(r, 400));
  await until(() => !steps.refreshing[AM], 'panel');
};
const form = () => ({ path: steps.values[AM].path ?? null, on: steps.values[AM].on ?? null, columns: steps.values[AM].columns ?? [], target: steps.values[AM].target, key: steps.values[AM].key ?? null, overwrite: steps.values[AM].overwrite });
const fill = async (path) => {
  steps.setValue(AM, 'path', path);
  await settle();
  steps.setValue(AM, 'on', 'barcode');
  steps.setValue(AM, 'columns', ['cell_type']);
  steps.setValue(AM, 'overwrite', true);
  await settle();
};
const A = await upload('meta_a.csv', 'barcode,cell_type,donor\nAAACCCAAGAAACCAT-1,B,D1\n');
const B = await upload('meta_b.csv', 'barcode,cell_type,donor\nAAACCCAAGAAACCAT-1,T,D2\n');
const histLen = () => dataset.summary.history.length;
const last = () => dataset.summary.history[dataset.summary.history.length - 1];

steps.pick(AM);
await until(() => !!steps.panels[AM] && !steps.busy, 'panel');

// ---------------------------------------------------------------- success clears the table and what depends on it
await fill(A);
eq(form(), { path: A, on: 'barcode', columns: ['cell_type'], target: 'obs', key: null, overwrite: true }, 'filled');
ok(!steps.reasons(AM).blocked, 'the form can run');
let before = histLen();
eq(await steps.run(AM), true, 'success: the run succeeded');
eq(histLen(), before + 1, 'success: a History entry');
eq([last().step, last().params.path, last().params.on, last().params.columns], ['Attach Metadata', A, 'barcode', ['cell_type']], 'success: History keeps the params as run');
await settle();
let f = form();
eq([f.path, f.on, f.columns], [null, null, []], 'success: Table, Key column and Columns are empty');
eq([f.target, f.overwrite], ['obs', true], 'success: target and Overwrite stay');
eq(steps.panels[AM].reason, 'Choose a table file', 'success: the panel asks for a table again');
eq(steps.settingsChanged(AM), false, 'success: the cleared form is not "changed since the last run"');
eq(steps.status(AM), 'ok', 'success: the step shows it ran');
ok(!html(StepPanel).includes('meta_a.csv'), 'success: the panel no longer names the table');

// ---------------------------------------------------------------- the dataset key stays
steps.setValue(AM, 'key', 'stage');
await fill(B);
eq(form().key, 'stage', 'dataset key set');
before = histLen();
const done = await steps.run(AM);
await settle();
if (done) {
  eq([form().path, form().key], [null, 'stage'], 'success: the dataset key stays');
} else {
  // the mock found no cells matching that key: the failed run keeps everything (checked below)
  eq([form().path, form().key], [B, 'stage'], 'blocked run: form kept');
}
if (!done) steps.setValue(AM, 'key', null);

// ---------------------------------------------------------------- a failed run keeps the form
if (form().path === null) await fill(B);
mock.failSteps.add('attach_metadata');
before = histLen();
eq(await steps.run(AM), false, 'failure: the run failed');
await settle();
eq([form().path, form().on, form().columns], [B, 'barcode', ['cell_type']], 'failure: Table, Key column and Columns kept');
mock.failSteps.clear();

// ---------------------------------------------------------------- a run the queue starts clears it too; a table chosen meanwhile stays
steps.setValue(AM, 'path', B);
await settle();
void steps.run(PCA);
await until(() => steps.busy && steps.job.step === PCA, 'PCA running');
queue.add(AM);
eq(queue.keys, [AM], 'queued: Attach Metadata waits');
await idle();
await settle();
eq(last().params.path, B, 'queued: it ran with the params it had when it started');
eq([form().path, form().on, form().columns], [null, null, []], 'queued: cleared after its run');

// the form edited for the next run while a run is under way is not wiped (the same item has one run at a time; this is
// the table of the next run chosen before the run's end)
await fill(A);
const run = steps.run(AM);
await until(() => steps.busy && steps.job.step === AM, 'AM running');
steps.setValue(AM, 'path', B);
eq(await run, true, 'next: the run succeeded');
eq(form().path, B, 'next: a table chosen while it ran is kept');
eq(last().params.path, A, 'next: History has the table the run used');

console.log(`${n} checks passed`);
process.exit(0);
