// The progress strip and the job chip (docs/contracts/progress-strip.md) over the mock backend, in node: Vite bundles the
// stores and the components as a server (SSR) build; the flows run through the stores and the components render to HTML
// with them. No DOM, no Python. Checks: each strip state (Not run yet, Ran, settings changed, Queued, Running with bar
// and Cancel, needs attention "see jobs", Failed with Details, Not run, Stopped, a step's file upload); another step
// running leaves a strip with its own state only; the chip ("PCA · 0:01 · 1 queued", its 2 px bar, the danger dot and
// "PCA failed" until the tray is opened, "Opening pbmc-12k"); the tray holding the card; no card in the step panel or
// the inspector; no scrim card on a dataset switch.
//
//   node scripts/test-progress-strip-ui.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'strip-ui-'));
await build({
  configFile: false,
  root,
  logLevel: 'error',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.0') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/progress-strip-ui.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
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
const { render, runtime, dataset, steps, queue, progress, stripView, fmtClock, openPending } = U;
const { StepPanel, StepStrip, TopBar, JobTray, Inspector, Workspace } = U;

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

/** a step's strip: its state, tone, text, and which controls it has */
const strip = (key) => {
  const h = html(StepStrip, { key });
  const m = /class="strip tone-(\w+)[^"]*" data-strip="(\w+)"/.exec(h);
  const left = /<span class="left[^"]*"[^>]*>([\s\S]*?)<\/span>\s*<span class="right/.exec(h)?.[1] ?? '';
  return {
    state: m?.[2],
    tone: m?.[1],
    text: text(left),
    cancel: h.includes('data-strip-cancel'),
    cancelOff: /data-strip-cancel[^>]*\sdisabled/.test(h),
    seeJobs: h.includes('data-see-jobs'),
    remove: h.includes('data-strip-remove'),
    details: h.includes('data-strip-details'),
    bar: /class="fill[^"]*" style="width:(\d+)%"/.exec(h)?.[1] ?? (h.includes('class="slide') ? 'slide' : null),
    title: /<span class="left[^"]*"[^>]*title="([^"]*)"/.exec(h)?.[1] ?? '',
  };
};
/** the chip: [state, text, has bar, has dot] */
const chip = () => {
  const h = html(TopBar);
  const m = /<button([^>]*data-tray-btn[^>]*)>([\s\S]*?)<\/button>/.exec(h);
  if (!m) return null;
  return [/data-chip="(\w+)"/.exec(m[1])?.[1], text(/<span class="job-text[^"]*"[^>]*>([\s\S]*?)<\/span>/.exec(m[2])?.[1] ?? ''), m[2].includes('chipbar'), m[2].includes('data-chip-dot')];
};

// ================================================================ the pure model
{
  const base = { running: null, file: null, queued: null, notRun: '', run: null, changed: false, now: 1_000_000 };
  eq(fmtClock(83), '1:23', 'clock: 1:23');
  eq(fmtClock(3723), '1:02:03', 'clock: over an hour');
  eq(stripView(base).text, 'Not run yet', 'model: never run');
  eq(stripView({ ...base, run: { st: 'ok', time: 12, at: 1_000_000 - 4 * 60_000 } }).text, 'Ran 4\u00a0min ago · 12\u00a0s', 'model: "Ran 4 min ago · 12 s"');
  eq(stripView({ ...base, run: { st: 'ok', time: 12, at: 1_000_000 - 4 * 60_000 }, changed: true }).text, 'Ran 4\u00a0min ago · settings changed', 'model: "Ran 4 min ago · settings changed"');
  eq(stripView({ ...base, queued: { pos: 2, after: 'PCA' } }).text, 'Queued · 2nd · after PCA', 'model: queued');
  const run = { phase: 'running', secs: 83, stage: 'Computing neighbors', progress: null, interrupt: true };
  eq(stripView({ ...base, running: run }).text, 'Running · computing neighbors · 1:23', 'model: a phase from sclab');
  eq(stripView({ ...base, running: { ...run, phase: 'native', secs: 190 } }).text, 'Running · 3:10', 'model: needs attention ("see jobs" after it)');
  eq(stripView({ ...base, running: { ...run, phase: 'native' } }).seeJobs, true, 'model: needs attention: "see jobs"');
  eq(stripView({ ...base, running: { ...run, interrupt: false } }).cancel, false, 'model: no interrupt here: no Cancel (Stop is in the tray)');
  eq(stripView({ ...base, notRun: 'PCA failed' }).text, 'Not run · PCA failed', 'model: not run by the queue');
  eq(stripView({ ...base, run: { st: 'cancelled', time: 42 } }).text, 'Stopped · 0:42', 'model: stopped (Cancel and Stop: one word)');
  const f = stripView({ ...base, run: { st: 'failed', error: { type: 'ValueError', message: 'bad n_comps\nmore', traceback: 'Traceback …' } } });
  eq([f.text, f.tone], ['Failed · ValueError: bad n_comps', 'danger'], 'model: failed, its first line');
  eq(f.details, 'ValueError: bad n_comps\nmore\n\nTraceback …', 'model: Details holds the full message and the traceback');
  // its own run wins over everything else it has
  eq(stripView({ ...base, running: run, queued: { pos: 2, after: 'PCA' }, run: { st: 'failed', error: { type: 'E', message: 'x' } } }).state, 'running', 'model: its run first');
}

// ================================================================ the app
await runtime.boot();
const mock = runtime.backend;
mock.runMs = 300;
await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
await openPending(null);
await until(() => !dataset.pending && !steps.busy && dataset.summary, 'open');
const key = (name) => steps.items.find((i) => i.step.name === name)?.key;
const [QC, PCA, NB, UMAP, CL] = ['qc', 'pca', 'neighbors', 'umap', 'cluster'].map(key);
await until(() => [QC, PCA, NB, UMAP, CL].every((k) => steps.panels[k]), 'panels');
const idle = () => until(() => !steps.busy && !queue.keys.length && !queue.starting, 'idle', 60000);

// never run, and a run from the dataset's History (no time recorded: "Ran")
eq(strip(UMAP).state, 'never', 'strip: never run');
eq([strip(UMAP).text, strip(UMAP).tone, strip(UMAP).bar], ['Not run yet', 'muted', null], 'strip: muted "Not run yet", no bar');
eq([strip(PCA).state, strip(PCA).text], ['done', 'Ran'], 'strip: a History run: "Ran"');
// always present: in the step panel, under the title row; the panel has no job card
steps.sel = UMAP;
let h = html(StepPanel);
ok(/class="hrow[\s\S]*?<\/div>\s*<div class="strip/.test(h), 'panel: the strip right under the title row');

// ---------------------------------------------------------------- QC running; Neighbors queued
mock.runMs = 2500;
const qcRun = steps.run(QC);
await until(() => steps.busy && steps.job.step === QC && steps.job.phase === 'running' && steps.job.progress != null, 'QC running');
queue.add(NB);
let s = strip(QC);
eq([s.state, s.tone], ['running', 'ink'], 'running: its strip');
ok(/^Running · \d:\d\d$/.test(s.text), `running: "Running · 0:01" (${s.text})`);
ok(s.cancel && !s.cancelOff && !s.seeJobs, 'running: Cancel, no "see jobs"');
ok(/^\d+$/.test(s.bar ?? ''), 'running: a determinate bar with progress');
// another step running: this strip shows its own state only
for (const [k, st, txt] of [
  [PCA, 'done', 'Ran'],
  [UMAP, 'never', 'Not run yet'],
]) {
  s = strip(k);
  eq([s.state, s.text, s.cancel, s.seeJobs, s.bar], [st, txt, false, false, null], `another step running: ${k} keeps "${txt}", no bar, no Cancel, no see jobs`);
}
s = strip(NB);
eq([s.state, s.text, s.remove, s.cancel, s.bar], ['queued', 'Queued · 2nd · after QC', true, false, null], 'queued: "Queued · 2nd · after QC" with "Remove from queue"');
eq(s.title, 'Changes apply when it starts', 'queued: the strip\'s tooltip');
// the panel and the inspector have no job card
steps.sel = QC;
h = html(StepPanel);
ok(!h.includes('class="card') && !h.includes('Next Python instruction'), 'panel: no job card');
h = html(Inspector);
ok(h.includes('data-strip="running"') && !h.includes('Next Python instruction'), 'inspector: the strip, no job card');
// the chip and the tray
let c = chip();
eq(c[0], 'busy', 'chip: busy');
ok(/^QC · \d:\d\d · 1 queued$/.test(c[1]), `chip: "QC · 0:01 · 1 queued" (${c[1]})`);
ok(c[2] && !c[3], 'chip: a 2 px bar, no dot');
h = html(JobTray);
ok(text(h).includes('QC running') && text(h).includes('Next Python instruction · restores to before QC'), 'tray: the full card with Cancel and its line');
ok(text(h).includes('2 · Neighbors after QC'), 'tray: the queued step under it');
// needs attention: can't interrupt → amber "see jobs", the tray has Stop and restore and Keep waiting
steps.job.phase = 'native';
s = strip(QC);
eq([s.state, s.tone, s.seeJobs, s.cancel, s.cancelOff], ['attention', 'warn', true, true, true], 'attention: amber, "see jobs", Cancel off');
ok(/^Running · \d:\d\d · see jobs$/.test(s.text), `attention: "Running · 0:02 · see jobs" (${s.text})`);
h = html(JobTray);
ok(text(h).includes("can't be interrupted") && text(h).includes('Stop and restore') && text(h).includes('Keep waiting'), 'tray: "can\'t be interrupted" with Stop and restore and Keep waiting');
eq(strip(PCA).state, 'done', 'attention: another strip stays its own');
steps.wait();
eq(strip(QC).state, 'running', 'Keep waiting: back to running');
// "see jobs" opens the tray
progress.openTray();
ok(html(TopBar).includes('data-tray'), 'see jobs / chip: the tray opens');
progress.closeTray();
await qcRun;
await idle();
s = strip(QC);
eq(s.state, 'done', 'done: its strip');
ok(/^Ran just now · \d(\.\d)?\ss$/.test(s.text), `done: "Ran just now · 2.5 s" (${s.text})`);
eq(strip(NB).state, 'done', 'the queued step ran');

// settings changed since its run
steps.setValue(NB, 'n_neighbors', 31);
await until(() => !steps.refreshing[NB], 'NB refreshed');
ok(/^Ran just now · settings changed$/.test(strip(NB).text), `settings changed (${strip(NB).text})`);

// ---------------------------------------------------------------- failure: Failed · <line>, Details; Not run; the chip's dot
mock.failSteps.add('pca');
mock.runMs = 600;
const pcaRun = steps.run(PCA);
await until(() => steps.busy && steps.job.step === PCA, 'PCA running (to fail)');
queue.add(NB);
await pcaRun;
await idle();
mock.failSteps.clear();
s = strip(PCA);
eq([s.state, s.tone, s.details], ['failed', 'danger', true], 'failed: danger, Details');
ok(s.text.startsWith('Failed · ') && s.text.includes('pca failed (mock)'), `failed: its first line (${s.text})`);
s = strip(NB);
eq([s.state, s.tone, s.text], ['notrun', 'warn', 'Not run · PCA failed'], 'not run: amber "Not run · PCA failed"');
c = chip();
eq([c[0], c[1], c[2], c[3]], ['failed', 'PCA failed', false, true], 'chip: a danger dot and "PCA failed"');
progress.openTray();
h = html(JobTray);
ok(h.includes(`data-tray-failed="${PCA}"`) && text(h).includes('PCA failed'), 'tray: the failure row');
eq(chip()[1], 'PCA failed', 'chip: still "PCA failed" while the tray is open');
progress.closeTray();
eq(chip()[1], '1 not run', 'chip: once the tray was opened, the failure goes ("1 not run" stays)');
queue.dismiss(NB);
progress.dismissFailure();

// ---------------------------------------------------------------- Cancel: "Stopped · 0:01"
mock.runMs = 4000;
const clRun = steps.run(CL);
await until(() => steps.busy && steps.job.step === CL && steps.job.phase === 'running', 'Cluster running');
await new Promise((r) => setTimeout(r, 1100));
steps.cancel();
s = strip(CL);
eq([s.state, s.cancelOff], ['stopping', true], 'cancel pressed: "Stopping", Cancel off');
await clRun;
await idle();
s = strip(CL);
eq([s.state, s.tone], ['stopped', 'muted'], 'stopped: muted');
ok(/^Stopped · 0:0[1-9]$/.test(s.text), `stopped: "Stopped · 0:01" (${s.text})`);

// ---------------------------------------------------------------- a step's file upload (Attach Metadata) in its strip
const AM = key('attach_metadata') ?? UMAP;
let cancelled = 0;
progress.setFile(AM, { text: 'Downloading table · 12 of 34 MB', progress: 12 / 34, cancel: true, onCancel: () => cancelled++ });
s = strip(AM);
eq([s.state, s.text, s.cancel, s.bar], ['file', 'Downloading table · 12 of 34 MB', true, '35'], 'upload: its line, Cancel and bar in the strip');
eq(strip(PCA).state, 'failed', 'upload: other strips keep their own');
progress.setFile(AM, null);
eq(strip(AM).state === 'file', false, 'upload done: the strip back to its state');

// ---------------------------------------------------------------- restoring: needs attention in its own strip
const was = steps.job;
steps.job = { ...was, phase: 'restoring', step: QC, startedAt: Date.now() - 5000, restore: { stop: true, kind: 'replay', stage: 'boot', to: 'QC', replay: '' } };
s = strip(QC);
eq([s.state, s.seeJobs, s.cancel], ['attention', true, false], 'restoring: amber "see jobs", no Cancel');
ok(text(html(JobTray)).includes('Restarting Python'), 'tray: the restoring card with its stages');
steps.job = was;

// ---------------------------------------------------------------- the .h5ad export: the chip names the file
{
  const prev = steps.job;
  steps.job = { ...prev, phase: 'running', step: '', startedAt: Date.now() - 12000, export: { id: 99, kind: 'h5ad', key: '', name: 'pbmc-12k.h5ad', contrasts: 0 } };
  ok(/^Exporting pbmc-12k\.h5ad · \d+:\d\d$/.test(chip()[1]), `export: the chip names the file (${chip()[1]})`);
  steps.job = { ...prev, phase: 'running', step: '', startedAt: Date.now() - 12000, export: { id: 99, kind: 'excel', key: 'de', name: 'DE', contrasts: 2 } };
  ok(/^Exporting Excel · \d+:\d\d$/.test(chip()[1]), `export: an Excel export keeps "Exporting Excel" (${chip()[1]})`);
  steps.job = prev;
}
// "View results" sits in the strip's done state, never "Last run succeeded" in the run area
steps.sel = NB;
h = html(StepPanel);
ok(!text(h).includes('Last run succeeded'), 'panel: no "Last run succeeded"');
ok(!/data-views-link="step"/.test(h.replace(/<div class="strip[\s\S]*?<\/div>/, '')), 'panel: "View results" only in the strip');

// ---------------------------------------------------------------- a dataset switch: chip "Opening pbmc-12k", no scrim card
const t = steps.beginDatasetJob({ kind: 'switch', title: 'Switching dataset', cancel: false, name: 'pbmc-12k' }, 'Loading pbmc-12k · 0.4 GB');
c = chip();
eq([c[0], c[1]], ['busy', 'Opening pbmc-12k'], 'switch: the chip reads "Opening pbmc-12k"');
for (const k of [QC, PCA, UMAP]) ok(strip(k).state !== 'running' && !strip(k).bar, `switch: ${k}'s strip shows no job`);
h = html(Workspace);
ok(!h.includes('scrim-card') && /class="main[^"]*soft[^"]*"[^>]*inert/.test(h), 'switch: no scrim card; a light dim, no input');
ok(text(html(JobTray)).includes('Switching dataset'), 'switch: the tray holds the card');
ok(steps.datasetJobIs(t), 'switch: running');
steps.endDatasetJob();
ok(!html(Workspace).includes('data-covered'), 'switch done: no dim');

console.log(`${n} checks passed`);
process.exit(0);
