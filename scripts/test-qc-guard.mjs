// QC's guard over the mock backend (the mock mirrors the rpc's qc_kept and its refusal; tests/py/test_qc_guard.py
// checks the rpc against sclab), in node, no DOM: filters that would leave no cells give the panel's line "No cells
// left · loosen the filters" with Run and "Run, then" off; a run is refused (nothing in History); a run that fails so
// after "Run, then" opened the next step goes back to QC (chainBack).
//
//   node scripts/test-qc-guard.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'qc-guard-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.0') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/qc-guard.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
});

globalThis.location = { protocol: 'http:', search: '?backend=mock', origin: 'http://localhost:5173', href: 'http://localhost:5173/?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const sess = new Map();
globalThis.sessionStorage = { getItem: (k) => sess.get(k) ?? null, setItem: (k, v) => sess.set(k, String(v)), removeItem: (k) => sess.delete(k) };
globalThis.document = { getElementById: () => null, createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } };
Object.defineProperty(globalThis, 'navigator', { value: { platform: 'Linux x86_64', userAgent: 'node', onLine: true }, configurable: true });

const U = await import(pathToFileURL(join(out, 'ui.js')).href);
const { render, runtime, dataset, steps, openPending, chainBack, noCellsLeft, QC_NO_CELLS, MOCK_SUMMARY, mockQcKept, StepPanel } = U;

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
  throw new Error(`timed out: ${what}`);
};
const decode = (h) => h.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const text = (h) => decode(h.replace(/<!--[^>]*-->/g, '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const html = () => decode(render(StepPanel, { props: {} }).body.replace(/<!--[^>]*-->/g, ''));
const btn = (h, attr) => {
  const m = new RegExp(`<button([^>]*${attr}[^>]*)>([\\s\\S]*?)</button>`).exec(h);
  return m ? [text(m[2]), /\sdisabled/.test(m[1])] : null;
};

// ---------------------------------------------------------------- pure: the wording, the mock's count, chainBack
eq(QC_NO_CELLS, 'No cells left · loosen the filters', 'wording: fragments joined by " · ", no trailing period');
eq(mockQcKept(1000, { min_counts: 0, min_genes: 0 }), 1000, 'mock count: no filter keeps all');
eq(mockQcKept(1000, { min_counts: 40_000 }), 0, 'mock count: Min counts at the top: none');
eq(mockQcKept(1000, { min_genes: 7000 }), 0, 'mock count: Min genes above the top: none');
eq(mockQcKept(1000, { max_rank: 1 }), 0, 'mock count: Max rank 1 keeps none (ranks start at 1)');
eq(mockQcKept(1000, { max_rank: 11 }), 10, 'mock count: Max rank 11 keeps the top 10');
const failed = { st: 'failed', error: { type: 'ValueError', message: QC_NO_CELLS } };
eq(noCellsLeft(failed), true, 'noCellsLeft: the refusal');
eq(noCellsLeft({ st: 'failed', error: { type: 'StepFailed', message: 'RuntimeError: qc failed' } }), false, 'noCellsLeft: another failure');
eq(noCellsLeft({ st: 'ok' }), false, 'noCellsLeft: a success');
eq(chainBack({ ok: false, from: 'qc', to: 'pre', sel: 'pre', run: failed }), 'qc', 'chainBack: back to QC');
eq(chainBack({ ok: false, from: 'qc', to: 'pre', sel: 'pca', run: failed }), null, 'chainBack: the user moved on: stays');
eq(chainBack({ ok: true, from: 'qc', to: 'pre', sel: 'pre', run: { st: 'ok' } }), null, 'chainBack: a success advances');
eq(chainBack({ ok: false, from: 'qc', to: 'pre', sel: 'pre', run: { st: 'failed', error: { message: 'other' } } }), null, 'chainBack: other failures keep the chain as it was');

// ---------------------------------------------------------------- the mock backend and the panel
await runtime.boot();
const mock = runtime.backend;
mock.runMs = 200;
await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
await openPending(null);
await until(() => !dataset.pending && !steps.busy && dataset.summary, 'open');
const key = (name) => steps.items.find((i) => i.step.name === name)?.key;
const [QC, PRE] = ['qc', 'preprocess'].map(key);
await until(() => steps.panels[QC], 'qc panel');

// the mock's backend calls: what the rpc answers
let p = await mock.call('step.panel_state', { step: 'qc', params: {} });
eq([p.qc_kept > 0, p.reason ?? null], [true, null], 'panel_state: defaults keep cells, no reason');
p = await mock.call('step.panel_state', { step: 'qc', params: { min_counts: 50_000 } });
eq([p.qc_kept, p.reason], [0, QC_NO_CELLS], 'panel_state: no cells left: qc_kept 0 and the reason');
let err = null;
try {
  await mock.call('step.run', { step: 'qc', params: { min_counts: 50_000 } });
} catch (e) {
  err = [e.info?.type ?? e.type, e.info?.message ?? e.message];
}
eq(err, ['ValueError', QC_NO_CELLS], 'step.run: refused with the same text');
p = await mock.call('step.panel_state', { step: 'qc', params: {} }); // back to the defaults (the mock keeps no values)

// the panel with the defaults (the mock's dataset ran QC already): Run and "Next · Preprocess" on, no line
steps.sel = QC;
let h = html();
eq(btn(h, 'data-run-btn'), ['Run', false], 'panel: Run on with filters that keep cells');
eq(btn(h, 'data-then-btn'), ['Next · Preprocess', false], 'panel: "Next · Preprocess" on');
eq(text(h).includes(QC_NO_CELLS), false, 'panel: no line');

// filters that would leave no cells: the line under Run, Run and "Run, then" off, the run refused
steps.setValue(QC, 'min_counts', 50_000);
await until(() => steps.panels[QC]?.reason === QC_NO_CELLS && !steps.refreshing[QC], 'qc panel refreshed');
eq(steps.panels[QC].qc_kept, 0, 'panel: qc_kept 0');
eq(steps.reasons(QC).blocked, QC_NO_CELLS, 'reasons: blocked by the line');
eq(steps.canRun(QC), false, 'canRun: off');
h = html();
eq(text(h).includes(QC_NO_CELLS), true, 'panel: "No cells left · loosen the filters" shown');
eq(btn(h, 'data-run-btn'), ['Run', true], 'panel: Run off');
eq(btn(h, 'data-then-btn'), ['Run, then Preprocess', true], 'panel: "Run, then Preprocess" off');
const before = dataset.summary.history.length;
eq(await steps.run(QC), false, 'run: refused');
eq([dataset.summary.history.length, MOCK_SUMMARY.n_obs > 0], [before, true], 'run: nothing in History, cells kept');

// the race: "Run, then" pressed before the panel came back (its reason not there yet). The rpc refuses the run, the
// strip shows why and the chain goes back to QC from Preprocess
steps.panels[QC] = { ...steps.panels[QC], reason: null, qc_kept: null };
eq(steps.canRun(QC), true, 'race: the stale panel lets Run go');
const run = steps.run(QC);
steps.pick(PRE);
const ok = await run;
await until(() => !steps.busy, 'run ended');
eq(ok, false, 'race: the run failed');
eq(steps.runs[QC]?.st, 'failed', 'race: QC failed');
eq(steps.runs[QC]?.error?.message, QC_NO_CELLS, 'race: its error is the line');
eq(chainBack({ ok, from: QC, to: PRE, sel: steps.sel, run: steps.runs[QC] }), QC, 'race: the chain goes back to QC');
eq(dataset.summary.history.length, before, 'race: History unchanged');

// loosened again: the line goes, Run is back
steps.setValue(QC, 'min_counts', 500);
await until(() => steps.panels[QC]?.reason !== QC_NO_CELLS && !steps.refreshing[QC], 'qc panel loosened');
steps.sel = QC;
h = html();
eq(text(h).includes(QC_NO_CELLS), false, 'loosened: no line');
eq(btn(h, 'data-run-btn')?.[1], false, 'loosened: Run on');

console.log(`ok ${n} checks`);
process.exit(0);
