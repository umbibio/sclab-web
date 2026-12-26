// Attach gene info (docs/contracts/gene-info.md §1) over the mock backend, in node: Vite bundles the stores and
// components as a server (SSR) build. The mock's var_names are locus-tag ids (setMockGeneLayout) with `symbol` and
// `description` columns; synthetic tables with made-up values. Checks:
//   - the step in the catalog next to Attach Metadata;
//   - Table: the picker's "Gene info" section first, then "Other tables"; Upload… adds a gene table; "From GFF/GTF…";
//   - ID column options with their overlap, Match on, the match line (amber below half), Columns all checked with the
//     amber "exists" tag, If a column exists (Replace default), Preview (5 matched rows, chosen columns);
//   - no match: Run blocked with "No genes matched · check the ID column"; an unreadable table's reason;
//   - Run: Replace / Keep both ("_2") / Skip into var, unmatched genes empty, the toast, the gene names picked up from
//     "None (use IDs)", the History row; the mock's replay writes the columns again.
//
//   node scripts/test-gene-info-ui.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { webcrypto } from 'node:crypto';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'gene-info-ui-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.0') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/gene-info-ui.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
});

const ORIGIN = 'http://localhost:5173';
globalThis.location = { protocol: 'http:', origin: ORIGIN, pathname: '/', search: '?backend=mock', hash: '', href: `${ORIGIN}/?backend=mock` };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
URL.createObjectURL = () => 'blob:x';
URL.revokeObjectURL = () => {};
globalThis.document = {
  baseURI: `${ORIGIN}/`,
  getElementById: () => null,
  querySelector: () => null,
  createElement: () => ({ click() {}, remove() {} }),
  body: { appendChild() {} },
  documentElement: {},
  addEventListener() {},
  removeEventListener() {},
};
if (!globalThis.crypto) globalThis.crypto = webcrypto;

const U = await import(pathToFileURL(join(out, 'ui.js')).href);
const { render, runtime, dataset, steps, openPending, toasts, files, FileFieldState, geneLabels, geneInfoUi, GI_TEXT: T, GENE_INFO_STEP, matchLine, namesPickup, isGeneInfo, rowParams, setMockGeneLayout, MOCK_SUMMARY } = U;
const { GeneInfoFields, FilePicker, StepPanel } = U;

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
  if (!html.includes(s)) throw new Error(`FAILED: ${what}: no ${JSON.stringify(s)} in\n${html.slice(0, 6000)}`);
};
const hasnt = (html, s, what) => {
  n++;
  if (html.includes(s)) throw new Error(`FAILED: ${what}: ${JSON.stringify(s)} found`);
};
const section = (s) => console.log(`ok ${s}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (cond, what, ms = 30000) => {
  for (let t = 0; t < ms; t += 20) {
    if (cond()) return;
    await sleep(20);
  }
  throw new Error(`timeout: ${what}`);
};
const clean = (h) => h.replace(/<!--[^]*?-->/g, '').replace(/ class="svelte-[a-z0-9]+"/g, '').replace(/ svelte-[a-z0-9]+/g, '').replace(/class="svelte-[a-z0-9]+ /g, 'class="');
const idOf = (i) => `TGME49_${200000 + i * 7}`;
const fmt = (x) => x.toLocaleString('en-US');

async function open(name) {
  await dataset.prepare({ kind: 'url', url: `http://example.test/${name}` });
  await openPending(null);
  await until(() => dataset.summary && !dataset.pending && !steps.busy, 'open');
  await geneLabels.refresh();
}

setMockGeneLayout(true);
await runtime.boot();
await open('toxo.h5ad');
const N = dataset.summary.n_vars;

// ================================================================ pure: match line, names pickup, History segments
{
  eq(matchLine(18204, 20113), { text: '18,204 of 20,113 genes matched', warn: false }, 'match line');
  eq(matchLine(9000, 20113), { text: '9,000 of 20,113 genes matched · check the ID column', warn: true }, 'below half: amber, "· check the ID column"');
  eq(matchLine(0, 20113), null, 'zero: no line (Run says it)');
  eq(matchLine(null, 20113), null, 'no table read: no line');
  const cols = { names: null, descs: 'description', alt: null };
  eq(namesPickup({ added: ['Name', 'product'], added_from: ['Name', 'product'] }, { names: null, descs: null }, cols), { names: 'Name', descs: 'product' }, '"None (use IDs)": the new names and descriptions');
  eq(namesPickup({ added: ['gene_name'] }, { names: null }, cols), { names: 'gene_name', descs: 'description' }, '"None (use IDs)": the names, descriptions kept');
  eq(namesPickup({ added: ['Name_2'], added_from: ['Name'] }, null, cols), { names: 'Name_2', descs: 'description' }, 'auto: a names column auto would miss (Keep both suffix)');
  eq(namesPickup({ added: ['Name_2'], columns: ['Name', 'product'] }, null, cols), { names: 'Name_2', descs: 'description' }, 'sclab records no added_from: the Keep both name maps back to its column');
  eq(namesPickup({ added: ['Name'] }, null, cols), null, 'auto: Name is found by auto as it is');
  eq(namesPickup({ added: ['symbol', 'description'] }, null, cols), null, 'auto: a known names column needs nothing');
  eq(namesPickup({ added: ['Name_2'], added_from: ['Name'] }, null, cols), { names: 'Name_2', descs: 'description' }, 'Keep both: the "_2" column');
  eq(namesPickup({ added: ['Name'] }, { names: 'symbol' }, cols), null, 'a names column chosen by hand stays');
  eq(namesPickup({ added: ['chrom'] }, { names: null }, cols), null, 'no names or descriptions added: nothing');
  ok(isGeneInfo('Attach gene info') && isGeneInfo('Attach Gene Info') && isGeneInfo('attach_gene_info') && !isGeneInfo('Attach Metadata'), 'History step: the description or the name');
  section('match line, names pickup');
}

// ================================================================ the catalog
const key = geneInfoUi.key;
{
  ok(key, 'the mock lists Attach gene info');
  const it = steps.items.find((i) => i.key === key);
  const am = steps.items.find((i) => i.step.name === 'attach_metadata');
  eq([it.step.category, it.step.order, it.step.label], ['processing', 6, 'Attach gene info'], 'Processing, order 6');
  const at = (name) => steps.items.findIndex((i) => i.step.name === name);
  eq(at(GENE_INFO_STEP) - at(am.step.name), 1, 'right after Attach Metadata');
  section('catalog');
}

// ================================================================ tables (synthetic, made-up values)
const tsv = (rows) => rows.map((r) => r.join('\t')).join('\n');
const M = 6000;
const big = tsv([['ID', 'Name', 'product', 'symbol'], ...Array.from({ length: M }, (_, i) => [idOf(i), `gn${i}`, `made-up protein ${i}`, `S${i}`])]);
const few = tsv([['locus', 'note'], ...Array.from({ length: 1000 }, (_, i) => [idOf(i), `n${i}`])]);
const none = tsv([['ID', 'Name'], ...Array.from({ length: 50 }, (_, i) => [`XX_${i}`, `x${i}`])]);
const add = async (name, body, kind) => (await files.call('files.add', { file: new Blob([body]), name, kind })).file;
const fBig = await add('genes.tsv', big, 'gene_table');
const fFew = await add('few.tsv', few, 'table');
const fNone = await add('none.tsv', none, 'gene_table');
const fBad = await add('bad.tsv.gz', 'not gzip', 'gene_table');
await files.load();

// ================================================================ Table: the picker's sections, upload, From GFF/GTF…
{
  const st = new FileFieldState(['gene_table', 'table'], () => {}, () => true);
  st.sections = [T.groupGeneInfo, T.groupTables];
  st.uploadKind = 'gene_table';
  eq(st.groups.map((g) => [g.label, g.files.map((f) => f.name).sort()]), [['Gene info', ['bad.tsv.gz', 'genes.tsv', 'none.tsv']], ['Other tables', ['few.tsv']]], 'sections: "Gene info" first, then the other tables');
  st.open = true;
  const h = clean(render(FilePicker, { props: { st, id: 'p-gi' } }).body);
  ok(h.indexOf('>Gene info</div>') >= 0 && h.indexOf('>Gene info</div>') < h.indexOf('>Other tables</div>'), 'the picker: "Gene info" heading above "Other tables"');
  ok(h.indexOf('genes.tsv') < h.indexOf('>Other tables</div>') && h.indexOf('few.tsv') > h.indexOf('>Other tables</div>'), 'each file under its kind');
  st.upload(Object.assign(new Blob(['a,b\n1,2']), { name: 'upload.csv' }));
  eq(files.adding?.locked, 'gene_table', 'Upload…: added as a gene table (a .csv would be a table)');
  files.adding = null;
  const plain = new FileFieldState(['gene_table', 'table'], () => {}, () => true);
  eq(plain.groups.length, 1, 'other fields: one list');
  section('Table: sections, upload');
}

const panel = () => steps.panels[key];
const info = () => panel()?.gene_info;
const fields = () => clean(render(GeneInfoFields, { props: { key, panel: panel(), values: steps.values[key] ?? {}, locked: false } }).body);
async function pickTable(f) {
  geneInfoUi.pickTable(f.path, null);
  await until(() => info()?.name === f.name || (panel()?.reason ?? '').includes(f.name), `panel for ${f.name}`);
  await until(() => !steps.refreshing[key], 'panel settled');
}

steps.pick(key);
await until(() => panel(), 'panel');
{
  const h = fields();
  has(h, '>Table</label>', 'the Table field');
  has(h, `>${T.fromGff}</button>`, 'the link "From GFF/GTF…"');
  hasnt(h, 'class="lbl">ID column', 'no table: no ID column yet');
  eq(steps.reasons(key).blocked, 'Choose a table file', 'no table: Run waits');
  geneInfoUi.openMake(null, true);
  eq(geneInfoUi.make, { source: null, fromAttach: true }, '"From GFF/GTF…" opens Make gene table for this step');
  geneInfoUi.closeMake();
}

// ================================================================ a table: ID column, match, columns, preview
await pickTable(fBig);
{
  const p = panel();
  eq(p.params.id_column.value, 'ID', 'ID column: the most overlap');
  eq(p.params.id_column.options[0][0], `ID · ${fmt(M)} matched`, 'each option with its overlap');
  ok(p.params.id_column.options.some(([l]) => l === 'Name · 0 matched'), 'other columns: their overlap too');
  const h = fields();
  has(h, 'class="lbl">ID column', 'ID column');
  has(h, `ID · ${fmt(M)} matched</option>`, 'ID column option text');
  has(h, 'class="lbl">Match on', 'Match on: the dataset has a names column');
  has(h, '>Gene IDs</option>', 'Match on: Gene IDs');
  eq(p.params.key.value, null, 'Match on: Gene IDs by default');
  has(h, `<p class="match" data-gi="match">${fmt(M)} of ${fmt(N)} genes matched</p>`, 'the match line');
  for (const c of ['Name', 'product', 'symbol']) has(h, `name="p-${key}-columns-${c}" data-sc="check" checked`, `Columns: ${c} checked`);
  hasnt(h, `columns-ID"`, 'Columns: not the ID');
  eq((h.match(/data-gi="exists"/g) ?? []).length, 1, 'one "exists" tag');
  has(h, '<span class="cn">symbol</span> <span class="exists" data-gi="exists">exists</span>', '"exists" on symbol, which the dataset has');
  has(h, '>If a column exists</span>', 'If a column exists');
  has(h, 'aria-checked="true" class="on">Replace</button>', 'Replace by default');
  has(h, 'aria-checked="false">Keep both</button>', 'Keep both');
  has(h, 'aria-checked="false">Skip</button>', 'Skip');
  has(h, '<th scope="col">ID</th><th scope="col">Name</th><th scope="col" class="desc">product</th><th scope="col">symbol</th>', 'Preview: the ID then the chosen columns; product a Description column');
  eq((h.match(/<tr><td class="mono">/g) ?? []).length, 5, 'Preview: 5 matched rows');
  has(h, `<td class="mono">${idOf(0)}</td><td>gn0</td>`, 'Preview: a matched row (names sans, IDs mono)');
  ok(/<table class="pv fit" data-gi="preview">/.test(h), 'Preview: a Description column: the table fills the panel');
  const d0 = /<td class="desc"( title="([^"]*)")?><span class="clip">([^<]*)<\/span><\/td>/.exec(h);
  ok(d0, 'Preview: the Description cell, cut in a span');
  eq(d0 && d0[1] ? d0[2] : d0?.[3], d0?.[3], 'Preview: the full text in its tooltip (none when blank)');
  eq(steps.reasons(key).blocked, null, 'Run enabled');

  // unchecking a column: the preview follows
  steps.setValue(key, 'columns', ['Name', 'product']);
  await until(() => info()?.preview?.columns.length === 3, 'columns changed');
  const h2 = fields();
  has(h2, `name="p-${key}-columns-symbol" data-sc="check"/>`, "symbol unchecked");
  hasnt(h2, '<th scope="col">symbol</th>', 'Preview: only the chosen columns');
  steps.unsetValue(key, 'columns');
  await until(() => info()?.preview?.columns.length === 4, 'columns back to all');
  section('ID column, Match on, match line, Columns, If a column exists, Preview');
}

// ================================================================ the panel in StepPanel
{
  const h = clean(render(StepPanel, { props: {} }).body);
  has(h, 'data-gi="match"', 'StepPanel renders the gene info fields');
  hasnt(h, '>Source<', 'no generic field for the Data param');
  section('StepPanel');
}

// ================================================================ Run: Replace, the toast, names picked up, History
await geneLabels.choose({ names: null, descs: null });
eq(geneLabels.saved, { names: null, descs: null }, 'gene names on "None (use IDs)"');
const varVals = async (col) => (await runtime.backend.call('var.labels', { names: col, descs: null, alt: null })).names;
{
  const before = toasts.items.length;
  ok(await steps.run(key), 'Attach gene info ran');
  const t = toasts.items.slice(before).map((x) => x.text);
  ok(t.includes(`Attached 3 columns to ${fmt(M)} genes`), `the toast (${t.join(' | ')})`);
  ok(['Name', 'product', 'symbol'].every((c) => MOCK_SUMMARY.var_columns.includes(c)), 'columns in var');
  const names = await varVals('Name');
  eq([names[0], names[M - 1], names[M], names[N - 1]], ['gn0', `gn${M - 1}`, null, null], 'matched genes filled, unmatched empty');
  eq((await varVals('symbol'))[1], 'S1', 'Replace: symbol replaced');
  await until(() => geneLabels.saved?.names === 'Name', 'names picked up');
  eq(geneLabels.saved, { names: 'Name', descs: 'product' }, '"None (use IDs)" picks up Name and product');
  eq(geneLabels.cols.names, 'Name', 'the genes show their new names');
  const e = dataset.summary.history.at(-1);
  ok(isGeneInfo(e.step), `History: the step (${e.step})`);
  eq(rowParams(e.step, e.params), `genes.tsv · ${fBig.sha256.slice(0, 8)} · 3 columns · ${fmt(M)} of ${fmt(N)} matched`, 'History row');
  section('Run: Replace, toast, names picked up, History');
}

// ================================================================ Keep both, Skip
{
  await until(() => info()?.exists?.length === 3, 'every column exists now');
  const h = fields();
  eq((h.match(/data-gi="exists"/g) ?? []).length, 3, 'every column "exists"');
  steps.setValue(key, 'on_conflict', 'keep_both');
  await until(() => panel().params.on_conflict.value === 'keep_both', 'Keep both');
  has(fields(), 'aria-checked="true" class="on">Keep both</button>', 'Keep both on');
  ok(await steps.run(key), 'ran with Keep both');
  ok(['Name_2', 'product_2', 'symbol_2'].every((c) => MOCK_SUMMARY.var_columns.includes(c)), 'Keep both adds "_2"');
  eq((await varVals('Name_2'))[2], 'gn2', 'Name_2 filled');
  eq(geneLabels.saved?.names, 'Name', 'a names column already chosen stays');
  eq(rowParams('Attach gene info', dataset.summary.history.at(-1).params).split(' · ').slice(2).join(' · '), `3 columns · ${fmt(M)} of ${fmt(N)} matched`, 'History: Keep both');

  const cols = MOCK_SUMMARY.var_columns.length;
  steps.setValue(key, 'on_conflict', 'skip');
  await until(() => panel().params.on_conflict.value === 'skip', 'Skip');
  const before = toasts.items.length;
  ok(await steps.run(key), 'ran with Skip');
  eq(MOCK_SUMMARY.var_columns.length, cols, 'Skip: no column written');
  ok(toasts.items.slice(before).some((x) => x.text === `Attached 0 columns to ${fmt(M)} genes`), 'Skip: the toast says none');
  section('Keep both, Skip');
}

// ================================================================ amber, no match, unreadable
{
  await pickTable(fFew);
  eq(panel().params.id_column.value, 'locus', 'another table: its best ID column');
  has(fields(), `<p class="match warn" data-gi="match">1,000 of ${fmt(N)} genes matched · check the ID column</p>`, 'below half: amber');

  await pickTable(fNone);
  hasnt(fields(), 'data-gi="match"', 'zero: no match line');
  eq(steps.reasons(key).blocked, T.noMatch, 'zero: Run blocked, "No genes matched · check the ID column"');
  const sp = clean(render(StepPanel, { props: {} }).body);
  has(sp, T.noMatch, 'zero: the reason by Run');

  await pickTable(fBad);
  eq(steps.reasons(key).blocked, "Can't read bad.tsv.gz · gzip is not read by the mock", 'unreadable: "Can\'t read <name> · <detail>"');
  hasnt(fields(), 'class="lbl">ID column', 'unreadable: no ID column');
  section('amber, no match, unreadable');
}

// ================================================================ replay (mock): the columns written again
{
  const entry = dataset.summary.history.find((e) => isGeneInfo(e.step));
  await open('toxo.h5ad');
  ok(!MOCK_SUMMARY.var_columns.includes('Name'), 'reopened: the attached columns are gone');
  await runtime.backend.call('session.replay', { entries: [entry] });
  ok(['Name', 'product', 'symbol'].every((c) => MOCK_SUMMARY.var_columns.includes(c)), 'replay writes the columns again');
  eq((await varVals('Name'))[3], 'gn3', 'replayed values');
  // an entry of the app's earlier step (dev.50): "Attach gene info", match_on / if_exists: still the same step in History
  const old = { ...entry, step: 'Attach gene info', params: (({ key: k, on_conflict: c, ...rest }) => ({ ...rest, match_on: k ?? null, if_exists: c ?? 'replace', source: null, added_from: rest.added }))(entry.params) };
  await open('toxo.h5ad');
  await runtime.backend.call('session.replay', { entries: [old] });
  ok(['Name', 'product', 'symbol'].every((c) => MOCK_SUMMARY.var_columns.includes(c)), 'a dev.50 entry replays');
  eq(steps.historyLabel('Attach gene info'), 'Attach gene info', 'a dev.50 entry: its label');
  eq(steps.historyLabel(entry.step), 'Attach gene info', 'sclab\'s description: the label "Attach gene info"');
  section('replay');
}

void GENE_INFO_STEP;
console.log(`test-gene-info-ui: ${n} checks passed`);
process.exit(0);
