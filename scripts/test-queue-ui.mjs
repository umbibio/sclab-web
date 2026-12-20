// The step queue over the mock backend (designer spec 2026-12-17), in node: Vite bundles the stores and the components
// as a server (SSR) build; the flows run through the stores and the components render to HTML with them. No DOM, no
// Python. Checks every item of the spec: the Run / Queue button and the queued panel, the job tray (cards, reorder
// refusal, remove, Clear queue, not-run cards), promised options, the step row and catalog marks, Not run reasons, the
// drop after a reload or a Python restart, History in run order, the selection and dataset actions held; and the step
// header's Previous / Next, "Run, then <next>", and the keys.
//
//   node scripts/test-queue-ui.mjs
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'queue-ui-'));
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
// a reload: the tab's last queue held 3 steps
const sess = new Map([['sclab-web.queue.dropped', '3']]);
globalThis.sessionStorage = { getItem: (k) => sess.get(k) ?? null, setItem: (k, v) => sess.set(k, String(v)), removeItem: (k) => sess.delete(k) };
globalThis.document = { getElementById: () => null, createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } };
Object.defineProperty(globalThis, 'navigator', { value: { platform: 'Linux x86_64', userAgent: 'node', onLine: true }, configurable: true });

const U = await import(pathToFileURL(join(out, 'ui.js')).href);
const { popoverPlace, render, runtime, dataset, datasets, steps, queue, QUEUE_TEXT, keyAction, NAV_TEXT, toasts, ui, openPending, MOCK_SUMMARY, progress } = U;
const { StepPanel, TopBar, JobTray, StepChip, StepCatalog, SelectPanel } = U;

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
const decode = (h) => h.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const text = (h) => decode(h.replace(/<!--[^>]*-->/g, '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const html = (C, props = {}) => decode(render(C, { props }).body.replace(/<!--[^>]*-->/g, ''));
const toastTexts = () => toasts.msgs.map((m) => m.text);
/** the step panel's primary button: [label, disabled, title] */
const runBtn = (h) => {
  const m = /<button([^>]*data-run-btn[^>]*)>([\s\S]*?)<\/button>/.exec(h);
  if (!m) return null;
  return [text(m[2]), /\sdisabled/.test(m[1]), /title="([^"]*)"/.exec(m[1])?.[1] ?? ''];
};
const thenBtn = (h) => {
  const m = /<button([^>]*data-then-btn[^>]*)>([\s\S]*?)<\/button>/.exec(h);
  if (!m) return null;
  return [text(m[2]), /\sdisabled/.test(m[1]), /title="([^"]*)"/.exec(m[1])?.[1] ?? ''];
};
const navBtn = (h, which) => {
  const m = new RegExp(`<button([^>]*data-nav="${which}"[^>]*)>`).exec(h);
  return m ? [/title="([^"]*)"/.exec(m[1])?.[1] ?? '', /\sdisabled/.test(m[1])] : null;
};
const panelOf = (key) => {
  steps.sel = key;
  return html(StepPanel);
};

// ---------------------------------------------------------------- reload: the dropped queue's toast
ok(toastTexts().includes('3 queued steps were dropped'), 'reload: "3 queued steps were dropped"');
eq(sess.has('sclab-web.queue.dropped'), false, 'reload: shown once');

await runtime.boot();
const mock = runtime.backend;
mock.runMs = 400;
await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
await openPending(null);
await until(() => !dataset.pending && !steps.busy && dataset.summary, 'open');
const key = (name) => steps.items.find((i) => i.step.name === name)?.key;
const [QC, PRE, PCA, NB, UMAP, CL] = ['qc', 'preprocess', 'pca', 'neighbors', 'umap', 'cluster'].map(key);
console.log('row', steps.row.map((i) => i.key).join(' '));
await until(() => [PCA, NB, UMAP, CL].every((k) => steps.panels[k]), 'panels');


const OTHER = steps.items.find((i) => i.index === null && i.step.name === 'subsample_cells')?.key; // a step outside the workflow
const idleDone = () => until(() => !steps.busy && !queue.keys.length && !queue.starting, 'queue done', 60000);
const hist = () => (dataset.summary?.history ?? []).map((h) => h.step);

// ================================================================ the step header and the button beside Run (idle)
let h = panelOf(QC);
eq(navBtn(h, 'prev'), ['First step', true], 'nav: first step: Previous disabled, "First step"');
eq(navBtn(h, 'next'), ['Next: Preprocess · ]', false], 'nav: Next names the target and its key');
h = panelOf(PCA);
eq(navBtn(h, 'prev'), ['Previous: Preprocess · [', false], 'nav: Previous names the target and its key');
h = panelOf(CL);
eq(navBtn(h, 'next'), ['Last step', true], 'nav: last step: Next disabled, "Last step"');
eq(thenBtn(h), null, 'then: hidden on the last step (only Run)');
eq(runBtn(h)?.[0], 'Run', 'Run: idle reads Run');
eq(runBtn(h)?.[2], 'Run · Ctrl+Enter', 'Run: "Run · Ctrl+Enter" (label · keys, from the shortcuts list)');
h = panelOf(PCA);
eq(thenBtn(h)?.[0], 'Next · Neighbors', 'then: done with unchanged settings: plain "Next · Neighbors"');
steps.setValue(PCA, 'n_comps', 40);
h = panelOf(PCA);
eq(thenBtn(h), ['Run, then Neighbors', false, 'Runs this step and opens Neighbors · Ctrl+Shift+Enter'], 'then: changed settings: "Run, then Neighbors" with its tooltip and keys');
steps.setValue(PCA, 'n_comps', 30);
await until(() => !steps.refreshing[PCA], 'pca panel');
h = panelOf(UMAP);
eq(thenBtn(h)?.[0], 'Run, then Cluster', 'then: a step not run yet: "Run, then Cluster"');
const attrs = (h, mark) => new RegExp(`<button([^>]*${mark}[^>]*)>`).exec(h)?.[1] ?? '';
ok(attrs(h, 'data-then-btn').includes('data-sc="btn-secondary"') && attrs(h, 'data-run-btn').includes('data-sc="btn-primary"'), 'then: secondary; Run stays primary');
h = panelOf(OTHER);
eq([navBtn(h, 'prev'), navBtn(h, 'next'), thenBtn(h), runBtn(h)?.[0]], [null, null, null, 'Run'], 'a step outside the workflow: no Previous / Next, no then button, only Run');

// ================================================================ keys
const k = (key, o = {}) => ({ key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...o });
eq(keyAction(k('Enter', { ctrlKey: true }), true), 'primary', 'keys: Ctrl+Enter runs or queues, also in a field');
eq(keyAction(k('Enter', { metaKey: true }), false, true), 'primary', 'keys: ⌘+Enter on a Mac');
eq(keyAction(k('Enter', { metaKey: true }), false), null, 'keys: not ⌘ (the Windows key) elsewhere');
eq(keyAction(k('Enter', { ctrlKey: true, shiftKey: true }), true), 'then', 'keys: Ctrl+Shift+Enter: run or queue, then next');
eq(keyAction(k('Enter', { shiftKey: true }), false), null, 'keys: no plain Shift+Enter');
eq(keyAction(k('Enter'), false), null, 'keys: no plain Enter');
eq([keyAction(k('['), false), keyAction(k(']'), false)], ['prev', 'next'], 'keys: [ and ] outside a field');
eq([keyAction(k('['), true), keyAction(k(']'), true)], [null, null], 'keys: [ and ] type in a field');
eq([NAV_TEXT.runKeys(true), NAV_TEXT.thenKeys(true)], ['⌘↵', '⇧⌘↵'], 'keys: the Mac form');

// ================================================================ queue PCA → Neighbors (on the promised X_pca) → UMAP → Cluster
mock.runMs = 2500;
const xpca = MOCK_SUMMARY.obsm.find((o) => o.key === 'X_pca');
MOCK_SUMMARY.obsm = MOCK_SUMMARY.obsm.filter((o) => o.key !== 'X_pca'); // PCA will write it
await steps.refreshPanel(NB);
eq(steps.values[NB].use_rep, null, 'promise: no X_pca yet');
const h0 = hist().length;
const pcaRun = steps.run(PCA);
await until(() => steps.busy && steps.job.step === PCA && steps.job.phase === 'running', 'PCA running');
h = panelOf(PCA);
ok(/Running/.test(runBtn(h)?.[0] ?? '') || /btn running/.test(h), 'PCA: its panel shows Running');
ok(h.includes('Locked while running'), 'PCA: the running step\'s settings are locked');
h = panelOf(NB);
eq(runBtn(h), ['Queue', false, 'Runs after PCA · Ctrl+Enter'], 'Queue: while a step runs, "Queue" with "Runs after PCA"');
ok(!h.includes('Locked while'), 'Queue: no lock line on another step');
ok(/<select id="p-neighbors-use_rep"(?![^>]*disabled)/.test(h), 'Queue: another step\'s settings stay editable');
ok(h.includes('◷ X_pca · after PCA'), 'promise: X_pca in Use representation, "◷ X_pca · after PCA"');
eq(thenBtn(h), ['Queue, then UMAP', false, 'Queues this step and opens UMAP · Ctrl+Shift+Enter'], 'then: busy: "Queue, then UMAP"');
steps.setValue(NB, 'use_rep', 'X_pca');
await until(() => !steps.refreshing[NB] && steps.panels[NB].params.use_rep.value === 'X_pca', 'NB on promised X_pca');
eq([steps.values[NB].use_rep, steps.panels[NB].params.use_rep.reason ?? null, steps.panels[NB].reason], ['X_pca', null, null], 'promise: chosen like any other, kept, no reason');
queue.add(NB);
queue.add(UMAP);
queue.add(CL);
h = panelOf(NB);
ok(text(h).includes('Queued · 2nd · after PCA') && h.includes('>Remove from queue</button>'), 'queued panel: "Queued · 2nd · after PCA" with "Remove from queue"');
ok(text(h).includes('Changes apply when it starts'), 'queued panel: "Changes apply when it starts"');
eq(runBtn(h)?.slice(0, 2), ['Queued', true], 'queued panel: its button reads Queued, disabled');
ok(/<select id="p-neighbors-use_rep"(?![^>]*disabled)/.test(h), 'queued panel: settings editable until it starts');
ok(text(panelOf(UMAP)).includes('Queued · 3rd · after Neighbors'), 'queued panel: UMAP 3rd after Neighbors');
eq(runBtn(panelOf(QC))[2], 'Runs after Cluster · Ctrl+Enter', 'Queue: its tooltip names the last step in the queue');
// the tray
h = html(TopBar);
ok(/data-tray-btn[^>]*>[\s\S]*PCA · \d:\d\d · 3 queued/.test(h), 'chip: "PCA · 0:02 · 3 queued"');
h = html(JobTray);
const t = text(h);
ok(t.includes('Clear queue'), 'tray: header "Clear queue"');
ok(/^Clear queue PCA (running|Saving restore point)/.test(t) && t.indexOf('Cancel') < t.indexOf('2 · Neighbors'), 'tray: the running card on top (its Cancel / Stop)');
ok(t.includes('2 · Neighbors after PCA') && t.includes('3 · UMAP after Neighbors') && t.includes('4 · Cluster after UMAP'), 'tray: queued cards numbered, "after <previous>"');
eq((h.match(/draggable="true"/g) ?? []).length, 3, 'tray: each queued card is draggable');
eq((h.match(/aria-label="Reorder /g) ?? []).length, 3, 'tray: a drag handle on each');
eq((h.match(/aria-label="Remove from queue"/g) ?? []).length, 3, 'tray: × on each');
eq((h.match(/aria-label="More"/g) ?? []).length, 3, 'tray: ⋯ on each');
eq(queue.move(1, 0), 'UMAP needs Neighbors first', 'tray: a drop before what it needs is refused, with the reason');
eq(queue.keys, [NB, UMAP, CL], 'tray: the card snaps back');
eq(queue.move(0, 2), 'UMAP needs Neighbors first', 'tray: Neighbors after UMAP is refused too');
eq([queue.move(2, 1), queue.keys], ['', [NB, CL, UMAP]], 'tray: Cluster before UMAP (both need Neighbors) moves');
queue.move(2, 1);
eq(queue.keys, [NB, UMAP, CL], 'tray: and back');
// the keyboard reorder on a handle (util/reorder; replaces plain ↑↓): Space picks up, ↑↓ move, Space / Enter drops,
// Esc cancels; each step said in the tray's live region
{
  const K = (key, o = {}) => ({ key, ...o });
  eq(queue.reorderKey(CL, K('ArrowUp')), false, 'keys: ↑ alone does nothing any more (focus, Space first)');
  eq(queue.keys, [NB, UMAP, CL], 'keys: unchanged');
  eq([queue.reorderKey(CL, K(' ')), queue.kbd.live, queue.kbd.grab], [true, 'Picked up · Cluster, position 3 of 3', { from: 2, to: 2 }], 'keys: Space picks Cluster up');
  eq([queue.reorderKey(CL, K('ArrowUp')), queue.kbd.live], [true, 'Cluster, position 2 of 3'], 'keys: ↑ "Cluster, position 2 of 3"');
  h = html(JobTray);
  ok(/class="qcard[^"]*\bover\b[^"]*"[^>]*data-queued="[^"]*umap/.test(h) && /class="qcard[^"]*\bdragging\b[^"]*"[^>]*data-queued="[^"]*cluster/.test(h), 'keys: the tray marks where it lands (as a drag)');
  ok(h.includes('data-reorder-live') && text(h).includes('Cluster, position 2 of 3'), 'keys: the tray\'s live region says it');
  eq(queue.keys, [NB, UMAP, CL], 'keys: nothing moved before the drop');
  eq([queue.reorderKey(CL, K('Enter')), queue.keys, queue.kbd.live, queue.kbd.grab], [true, [NB, CL, UMAP], 'Dropped · Cluster, position 2 of 3', null], 'keys: Enter drops');
  queue.reorderKey(CL, K(' '));
  queue.reorderKey(CL, K('ArrowDown'));
  eq([queue.reorderKey(CL, K('Escape')), queue.keys, queue.kbd.live], [true, [NB, CL, UMAP], 'Move cancelled · Cluster, position 2 of 3'], 'keys: Esc cancels, the order as it was');
  queue.reorderKey(UMAP, K(' '));
  queue.reorderKey(UMAP, K('ArrowUp'));
  queue.reorderKey(UMAP, K('ArrowUp'));
  eq([queue.reorderKey(UMAP, K(' ')), queue.keys, queue.kbd.live], [true, [NB, CL, UMAP], 'UMAP needs Neighbors first'], 'keys: a refused drop says why, nothing moves');
  queue.reorderKey(UMAP, K(' '));
  queue.reorderKey(UMAP, K('ArrowUp'));
  queue.kbd.blur(UMAP, { count: 3, label: 'UMAP' });
  eq([queue.kbd.grab, queue.kbd.live], [null, 'Move cancelled · UMAP, position 3 of 3'], 'keys: focus leaving the handle cancels');
  queue.reorderKey(UMAP, K(' '));
  queue.reorderKey(UMAP, K('ArrowUp'));
  queue.reorderKey(UMAP, K(' '));
  eq(queue.keys, [NB, UMAP, CL], 'keys: and back');
}
// the ⋯ menu is a popover outside the tray's scroll area: portaled, fixed to the button, flips above, closes on scroll
{
  const src = readFileSync(join(root, 'src/lib/ui/workspace/JobTray.svelte'), 'utf8');
  ok(/class="menu"[^>]*data-tray-menu[^>]*use:portal/.test(src), 'tray menu: rendered through the portal action, outside the scroller');
  ok(!src.includes('more-wrap') && /\.menu \{[^}]*position: fixed/.test(src), 'tray menu: fixed, not in the tray flow');
  ok(src.includes('closeOnScroll') && src.includes('onpointerdown={docDown}'), 'tray menu: closes on scroll and on a click outside');
  ok(readFileSync(join(root, 'src/lib/ui/workspace/TopBar.svelte'), 'utf8').includes('[data-tray-menu]'), 'tray menu: a click in it does not close the tray');
  const btn = (top) => ({ left: 700, right: 722, top, bottom: top + 22 });
  eq(popoverPlace(btn(100), 1400, 900, 220, 56), 'left:502px;max-height:766px;top:126px;', 'popover: below the button when there is room, right edges aligned');
  eq(popoverPlace(btn(860), 1400, 900, 220, 56), 'left:502px;max-height:848px;bottom:44px;', 'popover: above the button when there is no room below');
  eq(popoverPlace({ left: 0, right: 10, top: 100, bottom: 122 }, 1400, 900, 220, 56).startsWith('left:8px;'), true, 'popover: kept 8 px inside the viewport');
}
// marks
h = html(StepChip, { item: steps.item(UMAP), num: '5' });
ok(/title="UMAP · Queued · 3rd"/.test(h), 'row: a queued chip\'s tooltip "Queued · 3rd"');
ok(/color:var\(--sc-chip-ico, var\(--sc-muted\)\)"><circle cx="12" cy="12" r="10" \/>\s*<polyline points="12 6 12 12 16 14"/.test(h), 'row: a muted clock icon');
h = html(StepChip, { item: steps.item(PCA), num: '3' });
ok(/sc-chip-ico-run/.test(h), 'row: the running chip keeps its spinner');
h = html(StepCatalog, { focusOnMount: false, onenter() {}, onleave() {}, onpin() {} });
ok(h.includes('title="Cluster · Queued · 4th"'), 'catalog: a queued row\'s tooltip');
// held while queued
ok(!steps.canRunBasic && text(html(SelectPanel)).includes('Wait for the queue to finish'), 'Keep / Drop / Label: "Wait for the queue to finish"');
eq(datasets.block, 'Unavailable while a step runs · stop it or wait', 'Close / Open: unavailable while the queue runs');
// a step that declares no outputs can be queued; nothing is promised for it
ok(queue.canQueue(OTHER) && queue.qstep(OTHER).outputs.length === 0, 'plugin-like: queueable without outputs, promising nothing');
await pcaRun;
await idleDone();
eq(hist().slice(h0), ['PCA', 'Neighbors', 'UMAP', 'Cluster'], 'History: the four in run order, linear');
eq(dataset.summary.history.at(-3).params.use_rep, 'X_pca', 'Neighbors ran on the promised X_pca');
eq(queue.notRun, [], 'nothing left out');
ok(MOCK_SUMMARY.obsm.some((o) => o.key === 'X_pca'), 'PCA wrote X_pca');
eq(runBtn(panelOf(NB))[0], 'Run', 'idle again: Run');

// ================================================================ failure: dependents not run, an independent step goes on
mock.failSteps.add('pca');
const h1 = hist().length;
const failRun = steps.run(PCA);
await until(() => steps.busy && steps.job.step === PCA, 'PCA running (to fail)');
queue.add(NB);
queue.add(UMAP);
queue.add(QC);
queue.add(CL);
await failRun;
await idleDone();
mock.failSteps.clear();
eq(queue.notRun.map((x) => [x.label, x.why]), [['Neighbors', 'PCA failed'], ['UMAP', 'PCA failed'], ['Cluster', 'PCA failed']], 'failure: its dependents (transitively) not run');
eq(hist().slice(h1), ['QC'], 'failure: the independent QC ran; History has no not-run step');
h = panelOf(NB);
ok(/class="strip tone-warn[^"]*" data-strip="notrun"/.test(h) && text(h).includes('Not run · PCA failed'), 'not run: the strip\'s amber "Not run · PCA failed"');
eq(runBtn(h).slice(0, 2), ['Run', false], 'not run: the button back to Run');
eq(steps.values[NB].use_rep, 'X_pca', 'not run: settings kept');
steps.sel = QC;
h = html(StepChip, { item: steps.item(NB), num: '4' });
ok(/title="Neighbors · Not run · PCA failed"/.test(h) && /var\(--sc-chip-ico-warn, var\(--sc-warn\)\)"><path d="M5 12h14"/.test(h), 'row: not run: amber dash, the reason as tooltip');
h = html(TopBar);
ok(/data-chip="failed"[^>]*>[\s\S]*PCA failed/.test(h), 'chip after the failure: "PCA failed" until the tray is opened');
progress.openTray();
progress.closeTray();
h = html(TopBar);
ok(/data-tray-btn[^>]*>[\s\S]*3 not run/.test(h), 'tray button when idle: "3 not run"');
progress.dismissFailure();
h = html(JobTray);
eq((h.match(/data-notrun-card/g) ?? []).length, 3, 'tray: not-run cards stay');
ok(text(h).includes('Neighbors Not run · PCA failed Run again'), 'tray: dimmed card, reason, "Run again"');
ok(!text(h).includes('Clear queue'), 'tray: no Clear queue without queued steps');
queue.dismiss(CL);
eq(queue.notRun.length, 2, 'tray: × dismisses a not-run card');
// Run again: runs it (idle)
const h2 = hist().length;
queue.dismiss(UMAP);
queue.add(NB);
await until(() => steps.busy || hist().length > h2, 'Run again starts');
await idleDone();
eq([hist().slice(h2), queue.notRunOf(NB)], [['Neighbors'], ''], 'Run again: queued and ran; not run cleared');

// ================================================================ Stop: dependents not run (was stopped), independent steps go on
mock.runMs = 3000;
const h3 = hist().length;
const stopRun = steps.run(PCA);
await until(() => steps.busy && steps.job.step === PCA && steps.job.phase === 'running', 'PCA running (to stop)');
queue.add(NB);
queue.add(QC);
await new Promise((r) => setTimeout(r, 300));
await steps.stop();
await stopRun;
mock.runMs = 300;
await idleDone();
eq(queue.notRun.map((x) => [x.label, x.why]), [['Neighbors', 'PCA was stopped']], 'Stop: dependents "Not run · PCA was stopped"');
eq(hist().slice(h3).filter((s) => s !== 'PCA'), ['QC'], 'Stop: the independent step went on');
queue.dismiss(NB);

// ================================================================ removing a step others use: the toast; Not run · X_pca missing
mock.runMs = 1500;
MOCK_SUMMARY.obsm = MOCK_SUMMARY.obsm.filter((o) => o.key !== 'X_pca');
const qcRun = steps.run(QC);
await until(() => steps.busy && steps.job.step === QC, 'QC running');
queue.add(PCA);
queue.add(NB);
queue.add(UMAP);
steps.setValue(NB, 'use_rep', 'X_pca');
await until(() => !steps.refreshing[NB], 'NB refreshed');
queue.remove(PCA);
const rm = toasts.msgs.find((m) => m.text.startsWith('Removed PCA'));
eq([rm?.text, rm?.act?.label], ['Removed PCA · 2 queued steps use its output', 'Remove them too'], 'remove: the toast and its action');
eq(queue.keys, [NB, UMAP], 'remove: by default they stay queued');
await qcRun;
await idleDone();
eq(queue.notRunOf(NB), 'X_pca missing', 'not run: "X_pca missing" from the re-check at start');
ok(text(panelOf(NB)).includes('Not run · X_pca missing'), 'not run: its panel line');
eq(steps.values[NB].use_rep, 'X_pca', 'not run: the choice is kept');
MOCK_SUMMARY.obsm.push(xpca ? { ...xpca } : { key: 'X_pca', width: 30 });
queue.dismiss(NB);
// Remove them too; Remove this and later steps; Clear queue
mock.runMs = 2000;
const qcRun2 = steps.run(QC);
await until(() => steps.busy && steps.job.step === QC, 'QC running (2)');
queue.add(PCA);
queue.add(NB);
queue.add(UMAP);
queue.add(CL);
queue.remove(PCA);
toasts.msgs.filter((m) => m.text.startsWith('Removed PCA')).at(-1).act.run();
eq(queue.keys, [], 'Remove them too: Neighbors, UMAP and Cluster go as well');
queue.add(NB);
queue.add(UMAP);
queue.add(CL);
queue.removeFrom(UMAP);
eq(queue.keys, [NB], '⋯ Remove this and later steps');
queue.add(UMAP);
queue.clear();
eq([queue.keys, steps.values[NB].use_rep], [[], 'X_pca'], 'Clear queue: empty, the settings stay');
await qcRun2;
await idleDone();

// ================================================================ Not run · X_pca has 30 PCs · 50 asked
mock.runMs = 1500;
const qcRun3 = steps.run(QC);
await until(() => steps.busy && steps.job.step === QC, 'QC running (3)');
steps.setValue(NB, 'dims', [1, 50]);
queue.add(NB);
await until(() => !steps.refreshing[NB], 'NB dims');
eq(steps.values[NB].dims, [1, 50], 'queued: a range above what the data has now is kept');
await qcRun3;
await idleDone();
eq(queue.notRunOf(NB), 'X_pca has 30 PCs · 50 asked', 'not run: "X_pca has 30 PCs · 50 asked"');
queue.dismiss(NB);
steps.setValue(NB, 'dims', [1, 10]);
await until(() => !steps.refreshing[NB], 'NB dims back');

// ================================================================ a Python restart (not Stop) drops the queue, settings kept
mock.runMs = 4000;
void steps.run(QC);
await until(() => steps.busy && steps.job.step === QC, 'QC running (4)');
queue.add(PCA);
queue.add(UMAP);
await runtime.restart();
eq(queue.keys, [], 'restart: the queue is dropped');
ok(toastTexts().includes('2 queued steps were dropped · their settings are kept'), 'restart: "2 queued steps were dropped · their settings are kept"');

console.log(`${n} checks passed`);
process.exit(0);
