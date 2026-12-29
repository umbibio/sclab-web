// Find genes in the gene set dialog (HANDOFF "Find genes in the gene set dialog"), synthetic genes only:
//   1. the query language (src/lib/geneFind.ts): words, phrases, OR, -word, *, the edges; the search, the highlights;
//   2. the Genes box: in set, the identifier it uses, what Add appends;
//   3. Regex mode in a real worker thread running src/lib/geneFind.worker.ts: a catastrophic pattern is ended at the
//      limit, the next search answers;
//   4. the dialog with the mock backend, rendered to HTML (SSR) between store calls: closed, open, the states, the rows,
//      Add, Escape, Load gene table;
//   5. times on a synthetic 50,000-gene table (printed; only loose ceilings).
//
//   node scripts/test-gene-find.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Worker as Thread } from 'node:worker_threads';
import { webcrypto } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import * as F from '../src/lib/geneFind.ts';
import * as R from '../src/lib/references.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (c, what) => eq(!!c, true, what);
const section = (name) => console.log(`ok ${name}`);

// ================================================================ 1. the query language
const terms = (q) => {
  const p = F.parseQuery(q);
  if (!p.ok) return p.error;
  const t = (x) => x.parts.join('*');
  return [p.query.all.map((g) => g.map(t).join('|')), p.query.not.map(t)];
};
eq(terms('surface antigen'), [['surface', 'antigen'], []], 'words');
eq(terms('  SAG  '), [['sag'], []], 'case and space');
eq(terms('"surface antigen" x'), [['surface antigen', 'x'], []], 'an exact phrase');
eq(terms('SAG OR SRS'), [['sag|srs'], []], 'OR');
eq(terms('surface sag or srs or "x y"'), [['surface', 'sag|srs|x y'], []], 'OR binds its two terms before the AND; any case');
eq([terms('OR sag'), terms('sag OR'), terms('OR'), terms('sag OR OR srs')], [[['sag'], []], [['sag'], []], [[], []], [['sag|srs'], []]], 'OR at the edges and twice');
eq([terms('-pseudo'), terms('sag -pseudo -"like protein"'), terms('sag OR -x srs')], [[[], ['pseudo']], [['sag'], ['pseudo', 'like protein']], [['sag', 'srs'], ['x']]], '-word excludes');
eq([terms('-'), terms('sag -'), terms('- sag'), terms('-""')], [[[], []], [['sag'], []], [['sag'], []], [[], []]], 'a lone - is nothing');
eq([terms('MT-CO1'), terms('a-b')], [[['mt-co1'], []], [['a-b'], []]], 'a hyphen inside a word');
eq([terms('"surface'), terms('sag "x'), terms('-"x'), terms('"')], ['quote', 'quote', 'quote', 'quote'], 'an unclosed quote');
eq([terms('""'), terms('*'), terms('SRS*'), terms('a*b'), terms('"a*b"')], [[[], []], [[], []], [['srs'], []], [['a*b'], []], [['a*b'], []]], 'empty terms, *');
eq([F.parseQuery('a*b').query.all[0][0].parts, F.parseQuery('"a*b"').query.all[0][0].parts], [['a', 'b'], ['a*b']], '* splits a word, not a phrase');
eq([F.parseQuery('').empty, F.parseQuery(' OR - ').empty, F.parseQuery('-x').empty], [true, true, false], 'empty');

const TB = {
  ids: ['TGME49_1', 'TGME49_2', 'TGME49_3', 'TGME49_4', 'TGME49_5'],
  names: ['SAG1', 'SRS2', '', 'GRA1', 'SAG1'],
  descs: ['surface antigen SAG1', 'SAG-related sequence, pseudogene', 'hypothetical protein', 'dense granule protein', ''],
};
const all = { id: true, name: true, desc: true };
const found = (q, f = all) => F.searchPlain(TB, F.parseQuery(q).query, f).map((i) => i + 1);
eq(found('sag'), [1, 2, 5], 'substring, case ignored');
eq(found('surface antigen'), [1], 'all words');
eq(found('sag1 antigen'), [1], 'words may be in different fields');
eq(found('"antigen surface"'), [], 'a phrase is exact');
eq(found('sag OR gra'), [1, 2, 4, 5], 'either');
eq(found('sag -pseudo'), [1, 5], 'exclude');
eq(found('-protein'), [1, 2, 5], 'only excluded terms');
eq([found('s*gene'), found('gene*s'), found('sag1*sag1')], [[2], [], []], '* inside one field, in order');
eq(found('sag', { id: false, name: true, desc: false }), [1, 5], 'the Name field only');
eq(found('tgme49', { id: false, name: true, desc: true }), [], 'ID off');
eq(found('nothing'), [], 'no match');

const q = F.parseQuery('sag antigen -x').query;
eq(F.markParts('surface antigen SAG1', F.plainRanges('surface antigen SAG1', q)), ['surface ', 'antigen', ' ', 'SAG', '1'], 'highlights');
eq(F.markParts('aaaa', F.plainRanges('aaaa', F.parseQuery('aa aaa').query)), ['', 'aaaa', ''], 'overlaps joined');
eq(F.markParts('İ sag', F.plainRanges('İ sag', q)), ['İ sag'], 'a lowercase form of another length: no highlight');
section('the query language and the search');

// ================================================================ 2. the Genes box
const box = (t) => F.readBox(t);
const inSet = (t) => TB.ids.map((_, i) => i + 1).filter((i) => F.inBox(TB, i - 1, box(t)));
eq(inSet(''), [], 'an empty box');
eq(inSet('TGME49_2\nGRA1 # a comment TGME49_3'), [2, 4], 'by ID or name; comments dropped');
eq(inSet('TGME49_3.2, SAG1'), [1, 3, 5], 'versions stripped; a name two genes have');
eq(inSet('SR* TGME49_4*'), [2, 4], 'prefix rules');
eq(inSet('sag1'), [], 'case as sclab matches it');
eq(
  ['', 'TGME49_1', 'SRS2\nGRA1\nTGME49_1', 'SR*', 'TGME49_*', 'nope'].map((t) => F.boxStyle(TB, box(t))),
  ['id', 'id', 'name', 'name', 'id', 'id'],
  "the box's identifier",
);
eq(F.newEntries(TB, [0, 1, 2], box('')), ['TGME49_1', 'TGME49_2', 'TGME49_3'], 'an empty box: IDs');
eq(F.newEntries(TB, [0, 1, 2, 3, 4], box('GRA1')), ['TGME49_1', 'SRS2', 'TGME49_3', 'TGME49_5'], 'names; a shared name or none: the ID; those there skipped');
eq([F.appendEntries('', ['a', 'b']), F.appendEntries('x\n\n', ['a']), F.appendEntries('x # c', ['a']), F.appendEntries('x', [])], ['a\nb', 'x\na', 'x # c\na', 'x'], 'appended one per line');
const ix = R.geneIndexOf('gene_id\tgene_name\tdescription\nX1\tA\tfirst\nX2\t\t\n');
eq(ix, { ids: ['X1', 'X2'], names: ['A', ''], descs: ['first', ''] }, 'the gene table read with its descriptions');
eq(R.geneIndexOf('gene_id\tproduct\nX1\tkinase\n').descs, ['kinase'], 'a product column');
eq('descs' in R.geneIndexOf('gene_id\tgene_name\nX1\tA\n'), false, 'no description column');
section('the Genes box');

// ================================================================ 3. Regex, in a worker thread
const workerUrl = pathToFileURL(join(root, 'src/lib/geneFind.worker.ts')).href;
let threads = 0;
let live = 0;
function threadWorker() {
  threads++;
  live++;
  const t = new Thread(
    `const { parentPort } = require('node:worker_threads');
     globalThis.self = { postMessage: (m) => parentPort.postMessage(m) };
     const early = [];
     const keep = (d) => early.push(d);
     parentPort.on('message', keep);
     import(${JSON.stringify(workerUrl)}).then(() => {
       parentPort.off('message', keep);
       parentPort.on('message', (data) => self.onmessage({ data }));
       for (const data of early) self.onmessage({ data });
     });`,
    { eval: true },
  );
  t.unref();
  const w = {
    onmessage: null,
    onerror: null,
    postMessage: (m) => t.postMessage(m),
    terminate: () => {
      live--;
      void t.terminate();
    },
  };
  t.on('message', (data) => w.onmessage?.({ data }));
  t.on('error', (e) => w.onerror?.(e));
  return w;
}
const alive = setInterval(() => {}, 1000);

eq([F.regexError('^SRS\\d+'), F.regexError('(')], ['', 'Unterminated group'], 'the reason without its preamble');
{
  const rs = new F.RegexSearch(threadWorker, 400);
  const a = await rs.run(TB, '^sa', all);
  eq([a.kind, a.rows, a.marks[0]], ['done', [0, 1, 4], { name: [0, 2] }], 'anchors per field, case ignored');
  eq((await rs.run(TB, 'a.t', all)).marks[0], { desc: [8, 11] }, 'highlights from the worker');
  eq(threads, 1, 'one worker kept');
  const evil = { ids: ['a'.repeat(60) + '!'], names: [''] };
  const t0 = Date.now();
  const b = await rs.run(evil, '(a+)+$', all);
  const took = Date.now() - t0;
  eq(b.kind, 'stopped', 'a catastrophic pattern is stopped');
  ok(took >= 350 && took < 3000, `…at the limit (${took} ms)`);
  eq(live, 0, 'its worker is ended');
  eq((await rs.run(TB, 'gra', all)).rows, [3], 'the next search answers (a new worker, the table sent again)');
  const slow = rs.run(evil, '(a+)+$', all);
  const next = rs.run(TB, 'srs', all);
  eq([(await slow).kind, (await next).rows], ['cancelled', [1]], 'a newer search ends a running one');
  rs.dispose();
  eq(live, 0, 'disposed');
  const long = { ids: Array.from({ length: 250 }, (_, i) => `G${i}`), names: Array(250).fill('') };
  const first = F.searchRegex(long, 'g', all);
  eq([first.rows.length, first.marks.length, F.searchRegex(long, 'g', all, Infinity).marks.length], [250, 200, 250], 'highlights for the listed rows');
}
section('regex in a worker');

// ================================================================ 4. the dialog (SSR, mock backend)
// ---- the list: the columns' widest texts, and the rows drawn
eq(F.widest(['ii', 'WWWW', 'iiiiii', 'abc', 'unlisted long one'], [0, 1, 2, 3], 2), ['WWWW', 'iiiiii'], 'the widest of the listed, not the longest');
eq(F.widest(['ii', 'WWWW', 'iiiiii'], [0, 1, 2], 1, (s) => s.length), ['iiiiii'], 'by the width asked for (monospace: the length)');
const at = (d) => d.rows.map((r) => r.at);
const whole = (d) => d.rows.reduce((n, r) => n + r.gap + 1, d.tail);
let dr = F.drawnRows(100, { start: 40, end: 43 }, 41);
eq([at(dr), whole(dr)], [[40, 41, 42], 100], 'the rows in view');
dr = F.drawnRows(100, { start: 40, end: 43 }, 0);
eq([at(dr), dr.rows.map((r) => r.gap), dr.tail], [[0, 40, 41, 42], [0, 39, 0, 0], 57], 'the tab stop above them stays drawn');
dr = F.drawnRows(100, { start: 0, end: 2 }, 99);
eq([at(dr), dr.rows.map((r) => r.gap), dr.tail], [[0, 1, 99], [0, 0, 97], 0], '…and below them');
dr = F.drawnRows(0, { start: 0, end: 0 }, 0);
eq([at(dr), dr.tail], [[], 0], 'no rows');

const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'gene-find-ui-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.42') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/gene-find-ui.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
});

globalThis.location = { protocol: 'http:', search: '?backend=mock', origin: 'http://localhost:5173', href: 'http://localhost:5173/?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
if (!globalThis.crypto) globalThis.crypto = webcrypto;
globalThis.addEventListener ??= () => {};

const U = await import(pathToFileURL(join(out, 'ui.js')).href);
const { render, runtime, files, genomeStore: gs, genomesPage: pg, library: lib, FindGenes, SetDraft, findSection, findWorker, GeneSetDialog } = U;
findWorker.make = threadWorker;
FindGenes.delay = 5;
SetDraft.delay = 5;

const until = async (cond, what, ms = 15000) => {
  for (let t = 0; t < ms; t += 10) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`timed out: ${what}`);
};
const page = () =>
  render(GeneSetDialog, { props: { d: pg.gs } })
    .body.replace(/<!--[\s\S]*?-->/g, '')
    .replace(/ class="svelte-[a-z0-9]+"/g, '')
    .replace(/ ?svelte-[a-z0-9]+/g, '');
const unescape = (h) => h.replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"');
const has = (h, s, what) => ok(unescape(h).includes(s), `${what} (expected ${JSON.stringify(s)})`);
const hasnt = (h, s, what) => ok(!unescape(h).includes(s), `${what} (unexpected ${JSON.stringify(s)})`);
/** the start tag that has `attr` */
const tag = (h, attr) => new RegExp(`<\\w+[^<>]*${attr}[^<>]*>`).exec(h)?.[0] ?? '';
const count = () => unescape(/data-find-count[^>]*>([^<]*)</.exec(page())?.[1] ?? '').trim();

await runtime.boot();
await gs.sync();
await gs.detect();

const many = Array.from({ length: 2300 }, (_, i) => `ENSG${String(i + 1).padStart(8, '0')}\tGENE${i + 1}\tsynthetic ${i % 2 ? 'kinase' : 'channel'} ${i + 1}`);
const HEAD = 'gene_id\tgene_name\tdescription';
const tsv = [HEAD, 'ENSG90000001\tCD3E\tT cell surface antigen', 'ENSG90000002\tCD8A\tT cell surface glycoprotein', 'ENSG90000003\tMT-CO1\tmitochondrial', ...many].join('\n') + '\n';
const addTable = async (text, name) => (await files.call('files.add', { file: new File([text], name), name, kind: 'gene_table' })).file.path;
const table = await addTable(tsv, 'synthetic_genes.tsv');
await files.load();
await gs.put('genomes', { id: 'genome:syn', name: 'Syn1', organism: 'builtin:homo-sapiens', accession: 'GCA_900000001.1' });
await gs.put('annotations', { id: 'annotation:syn', genome: 'genome:syn', release: 'Syn 1', table });
await gs.put('genomes', { id: 'genome:bare', name: 'Bare1', organism: 'builtin:homo-sapiens', accession: 'GCA_900000002.1' });
await gs.put('annotations', { id: 'annotation:bare', genome: 'genome:bare', release: 'Bare 1' });
await gs.put('genomes', { id: 'genome:none', name: 'None1', organism: 'builtin:homo-sapiens', accession: 'GCA_900000003.1' });
await lib.putRef({
  id: 'reference:syn',
  name: 'Syn',
  components: [
    { genome: 'genome:syn', annotation: 'annotation:syn' },
    { genome: 'genome:bare', annotation: 'annotation:bare' },
    { genome: 'genome:none', annotation: null },
  ],
  extras: [],
});
pg.openRef('reference:syn');

pg.newSet({ text: 'CD3E' });
const d = pg.gs;
const f = d.find;
let p = page();
has(tag(p, 'data-find-toggle'), 'aria-expanded="false"', 'closed by default');
ok(/data-find-toggle[^>]*><span[^>]*>Find genes</.test(p), 'its title');
hasnt(p, 'data-find-field', 'nothing inside while closed');
hasnt(p, 'dlg wide', 'the dialog at 520');
ok(p.indexOf('data-find-genes') < p.indexOf('name="gene-set-genes"'), 'above the Genes box');
eq(f.escape(), false, 'Escape with the section closed: the dialog');

findSection.set(true);
eq(store.get('sclab.geneFind.open'), '1', 'the open state kept');
await lib.loadIndex(table);
f.sync();
p = page();
has(p, 'class="dlg wide"', 'the dialog widens');
has(tag(p, 'data-find-toggle'), 'aria-expanded="true"', 'open');
has(p, 'placeholder="surface antigen · "exact phrase" · SAG OR SRS · -pseudo · SRS*"', 'the placeholder');
for (const k of ['id', 'name', 'desc']) has(tag(p, `data-find-chip="${k}"`), 'aria-pressed="true"', `${k} on`);
has(tag(p, 'data-find-chip="regex"'), 'aria-pressed="false"', 'Regex off');
for (const l of ['words · all must match', '"…" · exact phrase', 'OR · either', '-word · exclude', '* · any characters', 'Matches anywhere in the field', 'Case is ignored']) has(p, `<span>${l}</span>`, `the ? tooltip: ${l}`);
eq(count(), '2,303 genes in Syn1', 'an empty query: the table');
hasnt(p, 'data-find-list', 'no list');

f.setQuery('surface');
eq(f.result.kind, 'empty', 'not before typing stops');
await until(() => f.result.kind === 'rows', 'the debounced search');
p = page();
eq(count(), '2 match · 1 already in the set', 'the count line');
ok(/data-find-picked[^>]*>1 of 1</.test(p), 'All · None with its count');
has(tag(p, 'aria-label="Select all Genes"'), 'aria-disabled="true"', 'All: nothing to change');
has(p, '<mark>surface</mark>', 'the match highlighted in the description');
has(p, 'title="T cell surface antigen"', 'the full description in its tooltip');
const inRow = tag(p, 'name="find-gene-0"');
ok(/ checked/.test(inRow) && inRow.includes('aria-disabled="true"'), 'a gene in the set: checked and off');
has(p, '>in set<', 'the tag');
has(p, '>Add 1 gene<', 'Add');
has(tag(p, 'data-find-add'), 'data-sc="btn-secondary"', 'secondary: the footer keeps the only primary button');
f.setAll(false);
p = page();
eq([f.picked, / disabled/.test(tag(p, 'data-find-add'))], [[], true], 'None: nothing picked, Add off');
has(p, '>Add 0 genes<', '…at 0');
f.setAll(true);
eq(f.picked, [1], 'All');
f.toggle(1);
eq(f.picked, [], 'a row unchecked');
f.toggle(1);

f.add();
eq(d.text, 'CD3E\nCD8A', 'added by name, as the box names genes; CD3E skipped');
eq(f.added, 1, 'one added');
p = page();
has(p, '>Added 1 gene<', 'the line');
eq([count(), f.query, f.result.rows.length], ['2 match · 2 already in the set', 'surface', 2], 'the query and the list stay, the added row in set');
await until(() => !d.checking && d.check.n === 2, 'the existing check runs on the box');
eq(d.check.missing, [], 'both found');
await until(() => f.added === 0, 'the line goes after 3 s', 5000);

f.query = 'synthetic';
f.run();
eq(count(), '2,300 match · check the pattern before adding', 'over 2,000');
p = page();
has(tag(p, 'data-find-count'), 'warn', 'amber');
const drawn = (h) => (h.match(/data-find-row=/g) ?? []).length;
/** the height the rows left out after the drawn ones hold */
const tail = (h) => Number([...h.matchAll(/role="presentation" style="height: (\d+)px/g)].at(-1)?.[1]);
eq([drawn(p), tail(p)], [20, 180 * 28], '200 rows listed, those in view drawn');
has(tag(p, 'role="listitem"'), 'aria-setsize="2300" aria-posinset="1"', 'the count and the place, for a screen reader');
has(p, '>Show all 2,300<', 'Show all');
has(p, '>Add 2,300 genes<', 'Add stays on');
f.showAll = true;
p = page();
eq([drawn(p), tail(p)], [20, 2280 * 28], 'all of them listed, still only those in view drawn');
hasnt(p, 'data-find-all', '…and no Show all');
f.query = 'kinase';
f.run();
eq([f.showAll, count()], [false, '1,150 match · 0 already in the set'], 'a new query: 200 again');
f.query = 'zzzz';
f.run();
eq(count(), 'No match', 'no match');
f.query = '"surface';
f.run();
eq(count(), 'Unclosed quote', 'unclosed quote');
hasnt(page(), 'data-find-list', '…and no list');

f.query = '^cd[38]';
f.toggleRegex();
await until(() => f.result.kind === 'rows' && !f.busy, 'the regex search');
p = page();
has(p, 'placeholder="Regular expression · case is ignored"', "Regex's placeholder");
has(p, '<span>Regular expression · case is ignored</span>', 'its tooltip says so');
hasnt(p, 'words · all must match', 'the syntax is off');
eq(count(), '2 match · 2 already in the set', 'the pattern');
has(p, '<mark>CD3</mark>', 'highlighted');
f.query = 'synthetic';
f.run();
await until(() => f.result.kind === 'rows' && !f.busy && f.result.rows.length === 2300, 'a broad regex');
eq([f.result.marks(199), f.result.marks(200)], [{ desc: [0, 9] }, {}], 'highlights for the first 200');
await f.listAll();
eq([f.showAll, f.result.marks(200), f.result.rows.length], [true, { desc: [0, 9] }, 2300], 'Show all asks for the rest');
f.query = '(';
f.run();
eq(count(), 'Invalid pattern · Unterminated group', 'an invalid pattern');
f.query = '(\\w|\\w|\\s)+#';
f.run();
eq(f.busy, true, 'running');
await until(() => !f.busy, 'the 2 s stop', 10000);
eq(count(), 'Search stopped after 2 s · simplify the pattern', 'stopped');
f.toggleRegex();
f.toggleField('id');
f.toggleField('name');
eq(f.fields, { id: false, name: false, desc: true }, 'two chips off');
f.toggleField('desc');
eq(f.fields.desc, true, 'the last one stays on');
has(tag(page(), 'data-find-chip="desc"'), 'aria-disabled="true"', '…and says so');
f.toggleField('id');
f.toggleField('name');

f.query = 'surface';
f.run();
ok(pg.escape() && pg.gs === d, 'Escape clears the field first');
eq([f.query, f.result.kind, count()], ['', 'empty', '2,303 genes in Syn1'], '…its text and results');
ok(pg.escape() && pg.gs === null, 'then closes the dialog');
f.dispose();

// ---- no gene table: Load gene table
pg.newSet();
eq(findSection.open, true, 'the next dialog starts open');
const g = pg.gs.find;
pg.gs.setComponent('genome:none');
g.sync();
p = page();
has(p, "None1's gene table isn't loaded", 'no release');
hasnt(p, 'data-find-load', 'nothing to load it into');
pg.gs.setComponent('genome:bare');
g.sync();
p = page();
has(p, "Bare1's gene table isn't loaded", 'a release without a table');
has(p, '>Load gene table<', 'offered');
hasnt(p, 'data-find-count', 'no count');
await pg.gs.loadTable(new File([`${HEAD}\nB1\tbeta\tsynthetic beta\n`], 'bare_genes.tsv'));
g.sync();
ok(gs.user.annotations.find((a) => a.id === 'annotation:bare').table?.endsWith('/bare_genes.tsv'), "set as the release's gene table");
await until(() => g.table, 'read');
g.sync();
eq(count(), '1 gene in Bare1', 'then searched');
await pg.gs.loadTable(new File([gzipSync(`${HEAD}\nB2\tgamma\tsynthetic gamma\nB3\tdelta\tx\n`)], 'bare_more.tsv.gz'));
g.sync();
await until(() => g.table?.ids[0] === 'B2', 'a zipped table read');
eq(g.table.ids, ['B2', 'B3'], 'unzipped');
pg.gs = null;
g.dispose();
section('the dialog');

// ================================================================ 5. times, 50,000 genes
const WORDS = ['surface', 'antigen', 'kinase', 'protein', 'putative', 'transporter', 'hypothetical', 'membrane', 'ribosomal', 'granule', 'zinc', 'finger', 'domain', 'containing'];
let seed = 7;
const rnd = (k) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 16) % k;
const bigText = `${HEAD}\n${Array.from({ length: 50000 }, (_, i) => `ENSG${String(i).padStart(11, '0')}\tGENE${i}\t${Array.from({ length: 8 }, () => WORDS[rnd(WORDS.length)]).join(' ')}`).join('\n')}\n`;
const time = (what, fn, most) => {
  const t0 = performance.now();
  const r = fn();
  const ms = performance.now() - t0;
  console.log(`  ${what.padEnd(46)}${ms.toFixed(1).padStart(8)} ms`);
  ok(ms < most, `${what} under ${most} ms`);
  return r;
};
console.log('50,000 genes:');
const big = time('read the table (once)', () => R.geneIndexOf(bigText), 2000);
const plain = (s) => F.searchPlain(big, F.parseQuery(s).query, all);
time('first plain search (lowercases the table)', () => plain('kinase'), 1500);
time('words: surface antigen', () => plain('surface antigen'), 500);
time('phrase, OR, -, *', () => plain('"zinc finger" OR gran*protein -ribosomal'), 500);
time('no match', () => plain('qqqqqq'), 500);
const rows = plain('protein');
console.log(`  (${rows.length} match "protein")`);
const empty = F.readBox('');
time('in set, all matches', () => rows.filter((i) => F.inBox(big, i, empty)), 500);
time('highlights, 200 rows', () => rows.slice(0, 200).map((i) => F.plainRanges(big.descs[i], F.parseQuery('protein').query)), 100);
const added = time('Add: the entries of all matches', () => F.newEntries(big, rows, empty), 1000);
const full = F.readBox(added.join('\n'));
time('in set with all of them in the box', () => rows.filter((i) => F.inBox(big, i, full)), 500);
{
  const rs = new F.RegexSearch(threadWorker);
  for (const [label, pattern] of [['regex: first (starts the worker, sends)', 'zinc.?finger'], ['regex: next', '^GENE1\\d{3}$'], ['regex: every gene matches', '.']]) {
    const t0 = performance.now();
    const a = await rs.run(big, pattern, all);
    const ms = performance.now() - t0;
    console.log(`  ${label.padEnd(46)}${ms.toFixed(1).padStart(8)} ms  (${a.rows?.length ?? a.kind})`);
    eq(a.kind, 'done', `${label} within the limit`);
  }
  rs.dispose();
}
section('times');

clearInterval(alive);
console.log(`ok ${n} checks`);
process.exit(0);
