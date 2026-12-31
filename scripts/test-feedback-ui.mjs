// The 2026-12-17 feedback batch's UI (docs/contracts/feedback-2026-12-17-ui.md) in node on the mock backend: an SSR
// build, so the components render to HTML with the same stores; no DOM (the hint host's timer and placement, and the
// tooltip's hover, are driven through their stores). Checks:
//   1a New workflow: the Workflows page's primary "New workflow" right of the title (the list's old New gone, Import…
//      stays); the picker's first item "New workflow…" above a divider; openNew: the page on a new workflow; no
//      workflows: "No workflows yet" with the button;
//   1b first-visit hints: pickTip (order, dismissed, one per page per visit, the page, the target present); tips.idle
//      (busy, one at a time, Got it kept in browser storage, Hide all tips, Show tips, Reset tips with its toast, the
//      viewer/embed hook); the card (text, Got it secondary small, Hide all tips); Settings › General (first in the nav,
//      Show tips switch, Reset tips);
//   1c glossary: splitTerms (whole words, plurals, no match inside other words), the tooltip line; in a step panel the
//      first appearance underlined and focusable, the next plain; outside a panel plain; the title (PCA); the tooltip
//      after 500 ms of hover, at once on focus, gone on leave; its markup;
//   4  Preprocess: Group by hidden with 0 or 1 batch, shown above 1 (or when set); the regress-out switches behind a
//      collapsed "More options", "More options · 1 set" once one is on.
//
//   node scripts/test-feedback-ui.mjs
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'feedback-ui-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.0') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/feedback-ui.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
});

globalThis.location = { protocol: 'http:', search: '?backend=mock', origin: 'http://localhost:5173', href: 'http://localhost:5173/?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.document = { getElementById: () => null, createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } };

const U = await import(pathToFileURL(join(out, 'ui.js')).href);
const { render, runtime, dataset, steps, toasts, ui, SET_SECS, openPending, workflows, NEW_WF_TEXT, editor } = U;
const { createIdleWatcher, POLL_MS, IDLE_MS } = U;
const { tips, TIP_TEXT, TIPS, pickTip, pageKey, tipText, SEEN_KEY, OFF_KEY } = U;
const { GLOSSARY, splitTerms, glossaryLine, glossaryTitle, firstTerm, glossaryEntry, glossaryTip, GlossaryScope, HOVER_MS, LEAVE_MS, TIP_ID } = U;
const { PREPROCESS_TEXT, moreLabel, isMoreOption, moreIsSet } = U;
const { DataGrid, WorkflowsPage, WorkflowPicker, StepPanel, SettingsPage, GeneralSection, Hint, GlossaryText, GlossaryTip } = U;

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (c, what) => eq(!!c, true, what);
const until = async (cond, what, ms = 30000) => {
  for (let t = 0; t < ms; t += 20) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`timed out: ${what}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// markup without comments and scoped class names
const html = (C, props) =>
  render(C, props ? { props } : undefined)
    .body.replace(/<!--[^>]*-->/g, '')
    .replace(/ class="svelte-[a-z0-9]+"/g, '')
    .replace(/ svelte-[a-z0-9]+/g, '');
const text = (h) => h.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const count = (h, s) => h.split(s).length - 1;
const last = () => toasts.msgs[toasts.msgs.length - 1];
const section = (s) => console.log(`ok ${s}`);

await runtime.boot();
const mock = runtime.backend;
await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
await openPending(null);
await until(() => !dataset.pending && !steps.busy && dataset.summary, 'open');
ui.screen = 'workspace';

// ================================================================ 1a. New workflow
{
  await workflows.load();
  ok(editor.rows.length > 0, 'workflows listed');
  let h = html(WorkflowsPage);
  const head = h.match(/<div class="lhead">([\s\S]*?)<\/div>/)?.[1] ?? '';
  ok(/<h2>Workflows<\/h2>/.test(head), 'the list header: the title');
  ok(!/<button/.test(head), 'nothing right of the title');
  eq(NEW_WF_TEXT, { button: 'New workflow', short: 'New', item: 'New workflow…', none: 'No workflows yet' }, 'the strings');
  const custom = h.match(/<div class="ghead grow[^"]*">([\s\S]*?)<\/div>/)?.[1] ?? '';
  ok(/<span>Custom<\/span>/.test(custom), 'the Custom header is shown');
  ok(/<button[^>]*class="gnew[^"]*"[^>]*data-sc="btn-ghost"[^>]*>[\s\S]*New\s*<\/button>/.test(custom), 'a quiet "+ New" right of the Custom header');
  ok(!/data-sc="btn-primary"[^>]*>[\s\S]{0,200}New workflow/.test(h), 'no accent button');
  ok(text(h).includes('Import…'), 'Import… stays');

  h = html(WorkflowPicker, { open: true });
  const menu = h.match(/<div class="menu" role="menu" aria-label="Workflows">([\s\S]*)<\/div>/)?.[1] ?? '';
  const first = menu.match(/<button[^>]*>([^<]*)<\/button>/);
  eq(first?.[1], 'New workflow…', 'the picker\'s first item: "New workflow…"');
  ok(/^\s*<button[^>]*role="menuitem"[^>]*>New workflow…<\/button>\s*<span class="sep" role="separator"><\/span>\s*<span class="head"/.test(menu), '…above a divider, then the groups');
  eq(count(menu, 'New workflow…'), 1, 'once');

  const before = workflows.custom.length;
  ui.section = 'analyze';
  await editor.openNew();
  eq(ui.section, 'workflows', 'New workflow…: the Workflows page');
  eq(workflows.custom.length, before + 1, 'a new custom workflow');
  ok(/^Untitled/.test(editor.draft?.name ?? ''), `it is open (${editor.draft?.name})`);
  ok(text(html(WorkflowsPage)).includes(editor.draft.name), 'the page shows it');

  const [b, c] = [workflows.builtin, workflows.custom];
  workflows.builtin = [];
  workflows.custom = [];
  h = html(WorkflowsPage);
  const empty = h.match(/<div class="empty none" role="status">([\s\S]*?)<\/div>/)?.[1] ?? '';
  ok(empty.includes('<span>No workflows yet</span>'), 'no workflows: "No workflows yet"');
  ok(/data-sc="btn-primary"[^>]*>[\s\S]*New workflow<\/button>/.test(empty), '…with the same button centred');
  workflows.builtin = b;
  workflows.custom = c;
  ok(!html(WorkflowsPage).includes('No workflows yet'), 'with workflows: no empty state');
  ui.section = 'analyze';
  section('1a New workflow');
}

// ================================================================ 1b. first-visit hints
{
  // the registry: Mockups' final list (docs/contracts/tips.md), ids and order as drafted, inspector-collapse dropped
  eq(
    TIPS.map((t) => t.id),
    ['new-workflow', 'select-modifiers', 'axis-range', 'pin-view', 'copy-link', 'gene-shortcuts', 'select-tab', 'keep-drop', 'step-catalog', 'next-step', 'view-only', 'workflow-picker', 'history-replay', 'columns-panel', 'export-cells', 'code-tab', 'result-click', 'merge', 'files-library'],
    'the registry: the final ids in order',
  );
  eq(new Set(TIPS.map((t) => t.id)).size, TIPS.length, 'ids are unique');
  eq(TIPS.filter((t) => t.disabled).map((t) => t.id), [], 'every tip is built (the axis margin carries data-tip="axis-margin")');
  const T = Object.fromEntries(TIPS.map((t) => [t.id, t.text]));
  eq(T['new-workflow'], 'Build your own workflow · pick the steps and their defaults', 'text: new-workflow');
  eq(T['select-modifiers'], 'Shift adds · Alt subtracts · Ctrl intersects', 'text: select-modifiers');
  eq(T['step-catalog'], 'Run any step at any time · Ctrl K opens this list', 'text: step-catalog');
  eq(T['files-library'], 'Files that steps can use · add once, reuse anywhere', 'text: files-library');
  ok(TIPS.every((t) => t.text && !/\.$/.test(t.text) && t.target && t.page), 'every tip: a text without a final period, a target, a page');
  // "Ctrl" reads "⌘" on Mac (userAgentData first, then navigator.platform)
  eq(tipText('Shift adds · Alt subtracts · Ctrl intersects', true), 'Shift adds · Alt subtracts · ⌘ intersects', 'Mac: Ctrl shows as ⌘');
  eq(tipText('Run any step at any time · Ctrl K opens this list', true), 'Run any step at any time · ⌘ K opens this list', 'Mac: Ctrl K');
  eq(tipText('Ctrl K', false), 'Ctrl K', 'elsewhere: Ctrl stays');
  eq(tipText('Controls and Ctrlx', true), 'Controls and Ctrlx', 'Mac: whole word only');
  // a disabled tip never shows
  eq(pickTip(TIPS.filter((t) => t.id === 'axis-range').map((t) => ({ ...t, disabled: true })), { seen: [], shownOn: new Set(), page: 'workspace:analyze', present: () => true }), null, 'pickTip: a disabled tip is skipped');
  tips.registry = [];
  const A = { id: 'a', target: '#a', text: 'Tip A' };
  const B = { id: 'b', target: '#b', text: 'Tip B' };
  const C = { id: 'c', target: '#c', text: 'Tip C', page: 'workspace:data' };
  const all = () => true;
  const base = { seen: [], shownOn: new Set(), page: 'workspace:analyze', present: all };
  eq(pickTip([A, B], base)?.id, 'a', 'pickTip: in registry order');
  eq(pickTip([A, B], { ...base, seen: ['a'] })?.id, 'b', 'pickTip: a dismissed tip is skipped');
  eq(pickTip([A, B], { ...base, shownOn: new Set(['workspace:analyze']) }), null, 'pickTip: one per page per visit');
  eq(pickTip([A, B], { ...base, present: (t) => t === '#b' })?.id, 'b', 'pickTip: waits for its target');
  eq(pickTip([C], base), null, 'pickTip: a tip of another page');
  eq(pickTip([C], { ...base, page: 'workspace:data' })?.id, 'c', 'pickTip: on its page');

  tips.register(A, B, C);
  eq(pageKey(), 'workspace:analyze', 'the page: the workspace section');
  ok(tips.enabled && !tips.busy, 'on, idle');
  const idleJob = steps.job;
  steps.job = { ...idleJob, phase: 'running', step: 'qc', startedAt: Date.now() };
  ok(steps.busy, 'a job runs');
  eq(tips.idle(all), null, 'never while a job runs');
  steps.job = idleJob;
  ok(!steps.busy, 'the job ended');
  dataset.opening = { name: 'x' };
  eq(tips.idle(all), null, 'never while a dataset opens');
  dataset.opening = null;

  eq(tips.idle(all)?.id, 'a', 'idle: the first tip');
  eq(tips.idle(all)?.id, 'a', 'one at a time: the same one stays');
  tips.gotIt();
  eq(tips.current, null, 'Got it: hidden');
  eq(JSON.parse(store.get(SEEN_KEY)), ['a'], 'Got it: kept in browser storage');
  eq(tips.idle(all), null, 'one per page per visit: nothing more on Analyze');
  ui.section = 'data';
  eq(tips.idle(all)?.id, 'b', 'another page: the next tip');
  // a page change takes the tip with it (an Analyze tip floated over Genomes: its target stayed in the document)
  ui.section = 'genomes';
  eq(tips.offPage, true, 'another page: the tip shown on Data is off its page');
  eq([tips.idle(() => false), tips.current], [null, null], 'another page: withdrawn, even with its target still in the document');
  ok(!tips.seen.includes('b'), '…not dismissed');
  ui.section = 'data';
  eq(tips.idle(all), null, 'back on Data: one per page per visit still');
  ok(/tips\.offPage[\s\S]{0,40}tips\.withdraw\(\)/.test(readFileSync(join(root, 'src/lib/ui/common/HintHost.svelte'), 'utf8')), 'the host withdraws a tip off its page as the page changes');
  tips.withdraw();
  eq(tips.current, null, 'withdrawn (target gone): hidden, not dismissed');
  ok(!tips.seen.includes('b'), '…and not kept as seen');

  tips.loadStored();
  eq(tips.seen, ['a'], 'a reload keeps the dismissed tips');
  tips.hideAll();
  eq([tips.off, store.get(OFF_KEY)], [true, '1'], 'Hide all tips: off, kept');
  ui.section = 'settings';
  eq(tips.idle(all), null, 'off: no tips');
  let h = html(GeneralSection);
  ok(/role="switch"[^>]*aria-checked="false"[^>]*>[\s\S]*Show tips/.test(h), 'Settings › General: "Show tips" off');
  tips.setShow(true);
  eq([tips.off, store.has(OFF_KEY)], [false, false], 'Show tips on: on again');
  h = html(GeneralSection);
  ok(/<h3[^>]*>General<\/h3>/.test(h), 'Settings › General: the heading');
  ok(/role="switch"[^>]*aria-checked="true"/.test(h), '"Show tips" on');
  ok(/<button[^>]*data-sc="btn-secondary"[^>]*>Reset tips<\/button>/.test(h), '"Reset tips"');
  tips.reset();
  eq([tips.seen, store.has(SEEN_KEY)], [[], false], 'Reset tips: every tip again');
  eq([last()?.kind, last()?.text], ['success', 'Tips reset'], 'Reset tips: toast "Tips reset"');
  ui.section = 'analyze';
  eq(tips.idle(all)?.id, 'a', 'after Reset: tips show again (the visit starts afresh)');
  tips.withdraw();

  tips.suppressed = true;
  ui.section = 'data';
  eq(tips.idle(all), null, 'the viewer / embed hook: no tips');
  tips.suppressed = false;
  tips.registry = [];


  // a tip renders the first time its target appears, with no input after that, and not again once dismissed (the
  // host's clock, state/hintWatch.ts, over a fake clock and a fake page: no browser here)
  {
    tips.registry = [];
    store.clear();
    tips.reset(); // a fresh visit
    tips.loadStored();
    tips.register({ id: 'gene-shortcuts', page: 'workspace:analyze', target: '[data-tip="gene-shortcuts"]', text: 'Open this gene as a violin or strip in one click · the arrow changes the columns' });
    ui.section = 'analyze';
    const page = new Set(); // the targets in the page
    let t = 0;
    let timer;
    const env = { now: () => t, setInterval: (fn, ms) => (timer = { fn, ms }), clearInterval: () => (timer = undefined) };
    let shown = 0;
    const w = createIdleWatcher({ idleMs: IDLE_MS, env, tick: () => void (!tips.current && tips.idle((s) => page.has(s)) && shown++) });
    const advance = (ms) => {
      for (let i = 0; i < ms; i += POLL_MS) {
        t += POLL_MS;
        timer?.fn();
      }
    };
    w.start();
    eq(timer.ms, POLL_MS, 'the host polls');
    // Python still starting when the first idle time passes: nothing, and no input afterwards
    const status = runtime.status;
    runtime.status = 'booting';
    advance(IDLE_MS + 1000);
    eq(tips.current, null, 'booting: no tip');
    runtime.status = status;
    advance(IDLE_MS + 1000);
    eq(tips.current, null, 'ready, target not there yet: no tip');
    page.add('[data-tip="gene-shortcuts"]'); // the target appears later, no input follows
    advance(POLL_MS);
    eq(tips.current?.id, 'gene-shortcuts', 'the target appeared: its tip shows once idle');
    h = html(Hint, { id: tips.current.id, text: tipText(tips.current.text, false), top: 0, left: 0, side: 'below', arrow: 12, ongot() {}, onhideall() {} });
    ok(h.includes('data-tip-id="gene-shortcuts"') && h.includes('Open this gene as a violin or strip in one click · the arrow changes the columns'), 'the card renders, text included');
    tips.gotIt();
    advance(IDLE_MS * 4);
    eq([tips.current, shown], [null, 1], 'dismissed: never again, however long it idles');
    tips.seen = [];
    tips.loadStored(); // a reload reads the dismissed tip back from browser storage
    eq(tips.seen, ['gene-shortcuts'], 'kept in storage');
    advance(IDLE_MS * 4);
    eq(tips.current, null, 'dismissed: not after a reload either');
    w.stop();
    eq(timer, undefined, 'stopped');
    tips.seen = [];
    tips.registry = [];
  }

  eq(SET_SECS[0], ['general', 'General'], 'Settings: General first in the nav');
  ui.setSec = 'general';
  ok(html(SettingsPage).includes('<h3 id="set-general">General</h3>'), 'Settings › General shows');
  ui.setSec = 'packages';

  h = html(Hint, { id: 'x', text: 'Drag along an axis to select a range', top: 10, left: 20, side: 'below', arrow: 30, ongot() {}, onhideall() {} });
  ok(/<div class="hint below" role="note"[^>]*data-tip-id="x"[^>]*style="top:10px;left:20px;--arrow:30px"/.test(h), 'the card: placed, a note');
  ok(h.includes('<p class="text">Drag along an axis to select a range</p>'), 'the card: its line');
  ok(/<button[^>]*class="btn btn-sm"[^>]*data-sc="btn-secondary"[^>]*>Got it<\/button>/.test(h), '"Got it" (secondary, small)');
  ok(/<button[^>]*class="hideall"[^>]*>Hide all tips<\/button>/.test(h), 'a muted "Hide all tips"');
  eq([TIP_TEXT.gotIt, TIP_TEXT.hideAll, TIP_TEXT.show, TIP_TEXT.reset, TIP_TEXT.resetDone], ['Got it', 'Hide all tips', 'Show tips', 'Reset tips', 'Tips reset'], 'the strings');
  ui.section = 'analyze';
  section('1b first-visit hints');
}

// ================================================================ 1c. glossary
{
  const terms = (s) => splitTerms(s).filter((x) => x.entry).map((x) => [x.text, x.entry.term]);
  eq(terms('HVG methods'), [['HVG', 'HVG']], 'HVG methods');
  eq(terms('Keep only HVGs'), [['HVGs', 'HVG']], 'a plural');
  eq(terms('DE · leiden · wilcoxon'), [['DE', 'DE']], 'DE in a result name');
  eq(terms('Pseudobulk DE · DESeq2'), [['Pseudobulk', 'pseudobulk'], ['DE', 'DE']], 'DE, not inside DESeq2');
  eq(terms('adj. p-value'), [['adj. p-value', 'adj. p']], 'adj. p-value: one term, the earliest and longest');
  eq(terms('p-value · score · % in group'), [['p-value', 'p-value'], ['score', 'score'], ['% in group', '% in group']], 'DE table headers');
  eq(terms('Regress out total counts'), [['Regress out', 'regress out']], 'regress out, as written');
  eq(terms('Group by batch'), [['batch', 'batch']], 'batch');
  eq(terms('Files: .h5ad, 10x .h5 · folders: .zarr, 10x mtx'), [['h5ad', 'h5ad'], ['zarr', 'Zarr'], ['mtx', 'mtx']], 'h5ad, Zarr and mtx are separate terms');
  eq(terms('PC1 and PC2, PCA'), [['PC1', 'PC'], ['PC2', 'PC'], ['PCA', 'PCA']], 'PC1 is PC, not PCA');
  eq(terms('Library size · Log1p · Scale'), [['Library size', 'Library size'], ['Log1p', 'Log1p'], ['Scale', 'Scale']], 'the Preprocess terms');
  eq(terms('UMAP · integrated, PCA'), [['UMAP', 'UMAP'], ['PCA', 'PCA']], 'two terms in order');
  eq(terms('X_umap, mapped'), [], 'no match inside other words or in another case');
  eq(splitTerms('HVG methods').map((s) => s.text).join(''), 'HVG methods', 'the text is kept whole');
  eq(glossaryLine(glossaryEntry('HVG')), 'HVG · highly variable genes', 'the tooltip line "HVG · highly variable genes"');
  ok(glossaryTitle(glossaryEntry('HVG')).startsWith('HVG · highly variable genes · '), 'as one line: the meaning after " · "');
  eq(firstTerm('Run UMAP')?.term, 'UMAP', 'firstTerm');
  // the Genomes page's terms (docs/contracts/genomes.md §9)
  eq([firstTerm('NCBI taxon ID')?.term, firstTerm('Genome assembly')?.term, firstTerm('Strain')?.term, firstTerm('Gene ID patterns')?.term], ['taxon ID', 'assembly', 'strain', 'gene ID pattern'], 'the Genomes terms in their labels');
  // the final list (Mockups, docs/contracts/glossary.md): these are final text, the rest of the registry is marked draft
  const FINAL = ['HVG', 'PCA', 'PC', 'UMAP', 'DE', 'QC', 'neighbors', 'adj. p', 'p-value', 'score', '% in group', 'Library size', 'Log1p', 'Scale', 'regress out', 'batch', 'Polar', 'Zero center', 'equalize depth', 'h5ad', 'Zarr', 'mtx', 'GFF/GTF', 'feature type', 'attribute', 'restore point', 'fingerprint', 'ontology ID', 'accession', 'annotation release', 'assay', 'suspension type', 'donor', 'development stage', 'batch columns', 'CELLxGENE', 'taxon ID', 'assembly', 'strain', 'gene ID pattern', 'genome prefix', 'extra sequences', 'periodic', 'cosinor', 'Harmonics', 'Amplitude', 'Peak time', 'gene tag', 'Bandwidth', 'zone', 'real time', 'Onset / Offset', 'PC subset', 'loading', 'Same', 'Renamed', 'Ambiguous', 'Unknown', 'alias table', 'Aligned to'];
  eq(GLOSSARY.filter((e) => !e.draft).map((e) => e.term), FINAL, 'the final terms, in the final file\'s order');
  ok(GLOSSARY.filter((e) => e.draft).every((e) => !FINAL.includes(e.term)), 'only the unlisted rows are drafts');
  eq(new Set(GLOSSARY.map((e) => e.term)).size, GLOSSARY.length, 'terms are unique');
  const gl = (t) => glossaryEntry(t);
  // gene aliases (specs gene-aliases.md §8): the status words and "Aligned to" are explicit only, never found in text
  eq(terms('Same · Renamed · Ambiguous · Unknown · Aligned to Ensembl 110 · Unknown genome'), [], 'status words: not matched in text');
  eq(firstTerm('Unknown'), undefined, 'firstTerm skips explicit entries');
  eq(terms('No alias table · renamed IDs count as unknown'), [['alias table', 'alias table']], 'alias table in the No alias table line');
  eq([glossaryLine(gl('Renamed')), gl('Unknown').meaning, glossaryLine(gl('Aligned to'))], ['Renamed · renamed ID', 'The ID is not in the gene info release or its alias table', 'Aligned to · alignment release'], 'explicit entries by name');
  eq([gl('UMAP').meaning, gl('PCA').meaning], ['A 2D or 3D map where similar cells sit close together', 'Reduces the genes to a few components that keep most of the variation'], 'final text replaces the draft');
  eq([gl('QC').expansion, gl('QC').meaning], ['quality control', 'Checks cells and genes by their counts and filters out poor ones'], 'QC');
  eq([gl('neighbors').expansion, gl('score').expansion, gl('Library size').expansion, gl('equalize depth').expansion], ['k-nearest-neighbor graph', 'test statistic', 'total-count normalization', 'depth equalization'], 'expansions');
  eq([gl('h5ad').expansion, gl('Zarr').expansion, gl('mtx').expansion], ['AnnData file', 'Zarr folder', '10x matrix folder'], 'file types, three entries');
  eq(glossaryLine(gl('p-value')), 'p-value · p-value', 'a term that is its own expansion');

  // a scope: the first claim wins, per view; released, the next may claim
  let view = 'p1';
  const sc = new GlossaryScope(() => view);
  const o1 = {}, o2 = {}, o3 = {};
  const k1 = sc.claim('HVG', o1);
  ok(k1 !== null && sc.claim('HVG', o2) === null, 'scope: first appearance only');
  view = 'p2';
  ok(sc.claim('HVG', o3) !== null, 'scope: another panel view starts afresh');
  sc.release(k1, o1);
  view = 'p1';
  ok(sc.claim('HVG', o2) !== null, 'scope: released, the next appearance claims it');

  // outside a panel: plain
  eq(html(GlossaryText, { text: 'HVG methods' }), 'HVG methods', 'outside a panel: plain text');

  // the Preprocess panel: HVG underlined once
  const keyOf = (s) => steps.items.find((i) => i.step.name === s)?.key;
  const showPanel = async (key) => {
    steps.pick(key);
    await until(() => !!steps.panels[key] && !steps.busy, `${key} panel`);
  };
  await showPanel(keyOf('preprocess'));
  let h = html(StepPanel);
  eq(count(h, 'class="term"'), 1, 'Preprocess: one underlined term');
  ok(/<span class="term" role="term" tabindex="0" data-term="HVG"[^>]*>HVG<\/span> methods/.test(h), '…"HVG" of "HVG methods", focusable');
  ok(text(h).includes('Keep only HVGs') && !/data-term="HVG"[^>]*>HVGs</.test(h), '…"Keep only HVGs" plain (second appearance)');
  await showPanel(keyOf('pca'));
  h = html(StepPanel);
  ok(/<h3><span class="term"[^>]*data-term="PCA"[^>]*>PCA<\/span><\/h3>/.test(h), 'PCA: the panel title underlined');
  const umapKey = keyOf('umap');
  if (umapKey) {
    await showPanel(umapKey);
    ok(/data-term="UMAP"/.test(html(StepPanel)), 'UMAP: the panel title underlined');
  }

  // table headers: a term's header gets the glossary tooltip (no native title, no underline); others keep their title
  h = html(DataGrid, {
    label: 'DE',
    columns: [
      { name: 'gene', label: 'gene', title: 'The gene', at: 0, w: '1fr', right: false, mono: true, text: String },
      { name: 'padj', label: 'adj. p', title: 'adj. p-value', at: 1, w: '72px', right: true, mono: false, text: String },
    ],
    rows: [['CD3E', 0.01]],
    first: 0,
    total: 1,
    sort: null,
    onsort: () => {},
  });
  ok(/title="The gene"/.test(h) && !/title="adj\. p-value"/.test(h), 'headers: a term drops the native title, others keep it');
  ok(!h.includes('class="term"'), 'headers: no underline');

  // the tooltip: after HOVER_MS, at once on focus, gone on leave
  const owner = {};
  const e = glossaryEntry('HVG');
  const at = { top: 100, bottom: 120, left: 40 };
  glossaryTip.hover(owner, e, () => at);
  eq(glossaryTip.shown, null, 'hover: not yet');
  await sleep(HOVER_MS - 150);
  eq(glossaryTip.shown, null, `hover: not before ${HOVER_MS} ms`);
  await sleep(250);
  eq(glossaryTip.shown?.entry.term, 'HVG', `hover: after ${HOVER_MS} ms`);
  globalThis.window = { innerHeight: 800, innerWidth: 1200 };
  h = html(GlossaryTip);
  ok(new RegExp(`<div id="${TIP_ID}" class="gtip" role="tooltip" style="top:126px;left:40px">`).test(h), 'the tooltip under its term');
  ok(h.includes('<span class="line">HVG · highly variable genes</span>'), 'first line');
  ok(h.includes(`<span class="meaning">${e.meaning}</span>`), 'muted meaning');
  glossaryTip.leave(owner);
  ok(glossaryTip.shown !== null, 'leave: still there for a moment');
  await sleep(LEAVE_MS + 50);
  eq(glossaryTip.shown, null, `leave: gone after ${LEAVE_MS} ms`);
  glossaryTip.focus(owner, e, at);
  glossaryTip.leave(owner);
  glossaryTip.hover(owner, e, () => at);
  await sleep(LEAVE_MS + 50);
  eq(glossaryTip.shown?.entry.term, 'HVG', 'back in before it went: it stays');
  glossaryTip.drop(owner);
  eq(glossaryTip.shown, null, 'drop (blur, Esc): gone at once');
  // window Escape: closes only an open tooltip, and only when no other handler took the key
  eq(glossaryTip.onEscape({ key: 'Escape' }), false, 'Escape with nothing shown: nothing to do');
  glossaryTip.focus(owner, e, at);
  eq([glossaryTip.onEscape({ key: 'Enter' }), glossaryTip.shown !== null], [false, true], 'another key: stays');
  eq([glossaryTip.onEscape({ key: 'Escape', defaultPrevented: true }), glossaryTip.shown !== null], [false, true], 'Escape handled elsewhere: stays');
  eq([glossaryTip.onEscape({ key: 'Escape', defaultPrevented: false }), glossaryTip.shown], [true, null], 'Escape: closes itself');
  const esc = { key: 'Escape', defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; } };
  glossaryTip.focus(owner, e, at);
  glossaryTip.onEscape(esc);
  eq([esc.defaultPrevented, esc.stopped], [false, undefined], 'it never prevents or stops the event');
  glossaryTip.hover(owner, e, () => at);
  glossaryTip.leave(owner);
  await sleep(HOVER_MS + 50);
  eq(glossaryTip.shown, null, 'left before 500 ms: never shown');
  glossaryTip.focus(owner, e, at);
  eq(glossaryTip.shown?.entry.term, 'HVG', 'focus: at once');
  glossaryTip.hide();

  // the browser's build of the store ($state proxies what it holds there, not in the SSR build above): the tooltip
  // still knows its owner, so it goes when focus moves on
  const dom = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'glossary-dom-'));
  await build({
    configFile: false,
    root,
    logLevel: 'warn',
    publicDir: false,
    plugins: [svelte()],
    resolve: { conditions: ['browser'] },
    build: { outDir: dom, emptyOutDir: true, minify: false, lib: { entry: join(root, 'src/lib/state/glossary.svelte.ts'), formats: ['es'], fileName: () => 'tip.mjs' } },
  });
  const tip = (await import(pathToFileURL(join(dom, 'tip.mjs')).href)).glossaryTip;
  tip.focus(owner, e, at);
  eq(tip.isShown(owner), true, 'browser build: the owner has its tooltip');
  tip.drop(owner);
  eq(tip.shown, null, 'browser build: focus left, the tooltip goes');
  tip.focus(owner, e, at);
  tip.leave(owner);
  await sleep(LEAVE_MS + 50);
  eq(tip.shown, null, 'browser build: pointer left, the tooltip goes');
  section('1c glossary');
}

// ================================================================ 4. Preprocess
{
  const key = steps.items.find((i) => i.step.name === 'preprocess')?.key;
  const refresh = async (params = {}) => {
    steps.panels[key] = await mock.call('step.panel_state', { step: 'preprocess', params: { ...steps.values[key], ...params } });
  };
  steps.pick(key);
  await until(() => !!steps.panels[key] && !steps.busy, 'preprocess panel');
  const groupBy = (h) => /<label for="p-[^"]*-group_by"/.test(h);
  mock.nBatchesMock = 0;
  await refresh();
  eq(steps.panels[key].n_batches, 0, 'no batch key: n_batches 0');
  let h = html(StepPanel);
  ok(!groupBy(h), 'Group by hidden without batches');
  mock.nBatchesMock = 1;
  await refresh();
  ok(!groupBy(html(StepPanel)), 'Group by hidden with 1 batch');
  mock.nBatchesMock = 2;
  await refresh();
  ok(groupBy(html(StepPanel)), 'Group by shown with 2 batches');
  mock.nBatchesMock = 0;
  steps.values[key] = { ...steps.values[key], group_by: 'stage' };
  await refresh();
  ok(groupBy(html(StepPanel)), 'Group by already set: still shown');
  steps.values[key] = { ...steps.values[key], group_by: null };
  await refresh();

  h = html(StepPanel);
  ok(/<div class="more" role="group" aria-label="More options"><button type="button" class="morebtn" aria-expanded="false">[\s\S]*?More options<\/button>\s*<\/div>/.test(h), '"More options", collapsed');
  ok(!text(h).includes('Regress out total counts') && !text(h).includes('Regress out n genes'), 'the regress-out switches inside it, hidden');
  steps.values[key] = { ...steps.values[key], regress_total_counts: true };
  await refresh();
  h = html(StepPanel);
  ok(/class="morebtn"[^>]*>[\s\S]*?More options · 1 set\s*<\/button>/.test(h), '"More options · 1 set" when one is on');
  eq([moreLabel(0), moreLabel(1), moreLabel(2)], ['More options', 'More options · 1 set', 'More options · 2 set'], 'the header');
  eq(PREPROCESS_TEXT.more, 'More options', '"More options"');
  ok(isMoreOption('regress_n_genes') && !isMoreOption('scale') && !isMoreOption('group_by'), 'only the regress-out switches move');
  ok(moreIsSet(true) && !moreIsSet(false) && !moreIsSet(null), 'a switch on counts as set');
  ok(text(h).includes('Scale') || !steps.schema(key).params.some((p) => p.name === 'scale'), 'Scale stays where it was');
  mock.nBatchesMock = undefined;
  section('4 Preprocess');
}

console.log(`test-feedback-ui: ${n} checks passed`);
process.exit(0);
