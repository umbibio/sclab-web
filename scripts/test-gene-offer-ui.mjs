// The gene info offer (docs/contracts/gene-info.md §3) over the mock backend, in node (SSR build): the quiet note when
// genes are IDs without names (Data › Genes, the Genes tab, the gene search footer), none with names or symbols, its ×
// for that dataset only; Add gene info with no catalog (the no-match line and the two other choices) and with a
// fixture catalog on a local 127.0.0.1 server (rows ranked, under 50% not listed, the row text; "Use" downloads with
// progress, saves a gene_table with meta.hosted and the genome tag, opens Attach gene info with it picked; its citation is found by the file's fingerprint
// set; a sha256 mismatch: one error line, nothing saved). All ids made up (the mock's).
//
//   node scripts/test-gene-offer-ui.mjs
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'gene-offer-ui-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.0') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/gene-offer-ui.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
});

const ORIGIN = 'http://localhost:5173';
globalThis.location = { protocol: 'http:', origin: ORIGIN, pathname: '/', search: '?backend=mock', hash: '', href: `${ORIGIN}/?backend=mock` };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.document = {
  baseURI: `${ORIGIN}/`,
  getElementById: () => null,
  createElement: () => ({ click() {}, remove() {} }),
  body: { appendChild() {} },
  documentElement: {},
  addEventListener() {},
  removeEventListener() {},
};

const U = await import(pathToFileURL(join(out, 'ui.js')).href);
const { render, runtime, dataset, steps, openPending, plots, ui, files, geneLabels, geneInfoUi, geneOffer, setGeneCatalogUrl, GENE_OFFER_TEXT: T, setMockGeneLayout } = U;
const { GeneInfoNote, AddGeneInfoDialog, GenesPlot, FrameTab } = U;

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
  if (!html.includes(s)) throw new Error(`FAILED: ${what}: no ${JSON.stringify(s)} in\n${html.slice(0, 4000)}`);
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
const clean = (h) => h.replace(/<!--[^]*?-->/g, '').replace(/ class="svelte-[a-z0-9]+"/g, '').replace(/ svelte-[a-z0-9]+/g, '');
const text = (h) => clean(h).replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
const html = (C, props = {}) => clean(render(C, { props }).body);

async function open(name) {
  await dataset.prepare({ kind: 'url', url: `http://example.test/${name}` });
  await openPending(null);
  await until(() => dataset.summary && !dataset.pending && !steps.busy, 'open');
  // the label store reads on a dataset change through an $effect, which a server build doesn't run
  await geneLabels.refresh();
}

// ================================================================ the note
setMockGeneLayout(true, false);
await runtime.boot();
await open('syn_a.h5ad');
{
  eq([geneLabels.kind, geneLabels.cols.names], ['id', null], 'mock: locus-tag ids, no names column');
  ok(geneOffer.show, 'IDs without names: the note shows');
  const note = html(GeneInfoNote);
  has(note, T.note, 'note: "Genes are IDs without names"');
  has(note, `>${T.add}</button>`, 'note: the link "Add gene info…"');
  has(note, `aria-label="${T.hide}" title="${T.hide}"`, "note: × \"Don't show for this dataset\"");
  eq(text(html(GeneInfoNote, { footer: true })), 'Showing IDs · Add gene info…', 'footer variant: "Showing IDs · Add gene info…"');

  // 1) Data › Genes
  has(html(FrameTab, { frame: 'var' }), 'data-gene-note', 'Data › Genes: the note');
  hasnt(html(FrameTab, { frame: 'obs' }), 'data-gene-note', 'Data › Cells: no note');
  // 2) the top of the Genes tab
  const id = plots.openGenes({ gene: dataset.summary ? 'TGME49_200000' : '', x: 'leiden', split: '' });
  const gp = html(GenesPlot, { tab: plots.tabs.find((t) => t.id === id) });
  has(gp, 'data-gene-note', 'Genes tab: the note');
  ok(gp.indexOf('data-gene-note') < gp.indexOf('aria-label="Gene plot"'), 'Genes tab: at the top');
  // 3) the gene search dropdown's footer (the menu opens on focus, which a server render can't do: the placement)
  const gs = readFileSync(join(root, 'src/lib/ui/plot/GeneSearch.svelte'), 'utf8');
  const menu = gs.slice(gs.indexOf('id="gs-list"'));
  ok(/<GeneInfoNote footer/.test(menu.slice(0, menu.indexOf('{/if}\n</div>'))), 'gene search: the footer inside the dropdown, last');
  ok(/geneOffer\.show\)/.test(gs), 'gene search: the dropdown opens for the footer alone');
  section('note: Data › Genes, Genes tab, search footer');

  // × hides it for this dataset only
  geneOffer.hide();
  ok(!geneOffer.show, '× hides it');
  eq(html(GeneInfoNote), '', 'hidden: nothing rendered');
  hasnt(html(FrameTab, { frame: 'var' }), 'data-gene-note', 'hidden: not in Data › Genes');
  eq(JSON.parse(store.get('sclab.geneInfoNote.hidden')), ['syn_a.h5ad'], 'kept in this browser by dataset name');
  await open('syn_b.h5ad');
  ok(geneOffer.show, 'another dataset: the note shows');
  await open('syn_a.h5ad');
  ok(!geneOffer.show, 'the first dataset again: still hidden');
  section('note: × for this dataset only');

  // names or symbols: no note
  setMockGeneLayout(true, true);
  await open('syn_c.h5ad');
  eq(geneLabels.cols.names, 'symbol', 'ids with a symbol column');
  ok(!geneOffer.show, 'ids with names: no note');
  setMockGeneLayout(false);
  await open('syn_d.h5ad');
  eq(geneLabels.kind, 'symbol', 'symbol var_names');
  ok(!geneOffer.show, 'symbols: no note');
  hasnt(html(FrameTab, { frame: 'var' }), 'data-gene-note', 'symbols: not in Data › Genes');
  section('note: none with names or symbols');
}

// ================================================================ Add gene info: no catalog
setMockGeneLayout(true, false);
await open('syn_b.h5ad');
const ids = (await runtime.backend.call('var.labels', { names: null, descs: null, alt: null })).ids;
{
  geneOffer.open();
  ok(geneInfoUi.add, '"Add gene info…" opens the dialog');
  setGeneCatalogUrl('');
  geneOffer.reset();
  has(html(AddGeneInfoDialog), T.loading, 'before the catalog is read: a status line');
  await geneOffer.load();
  const d = html(AddGeneInfoDialog);
  has(d, `<h2 id="sc-agi-title">${T.title}</h2>`, 'title "Add gene info"');
  has(d, T.none, 'no catalog: "No hosted gene info matches these IDs"');
  has(d, `>${T.own}</button>`, 'then "Use my own table…"');
  has(d, `>${T.make}</button>`, 'and "From a GFF/GTF…"');
  ok(d.indexOf(T.none) < d.indexOf(T.own), 'the two choices below the line');
  hasnt(d, 'data-hosted', 'no rows');
  section('dialog: no catalog');
}

// ================================================================ Add gene info: a fixture catalog
const tsv = `gene_id\tname\tdescription\n${ids.map((id, i) => `${id}\tsyn${i}\tmade-up protein ${i}`).join('\n')}\n`;
const table = Buffer.from(tsv);
const sha = createHash('sha256').update(table).digest('hex');
const base = { source: 'SynDB', organism: 'Synthetica exempli', n_genes: ids.length, size: table.length, license: 'CC BY 4.0', citation: 'SynDB (made up)' };
const half = Math.ceil(ids.length * 0.8);
const catalog = [
  { ...base, id: 'syn-low', release: '1', genome: 'LOW', url: 'syn1.tsv', sha256: sha, ids: ids.slice(0, Math.floor(ids.length * 0.3)) },
  { ...base, id: 'syn-most', release: '2', genome: 'MOST', url: 'syn1.tsv', sha256: sha, id_sample: [...ids.filter((_, i) => i % 10 === 0).slice(0, 40), ...Array.from({ length: 10 }, (_, i) => `SYNX_${i}`)] },
  { ...base, id: 'syn-all', release: '3', genome: 'ALL', url: 'syn1.tsv', sha256: sha, ids },
  { ...base, id: 'syn-bad', release: '4', genome: 'BAD', url: 'syn1.tsv', sha256: '0'.repeat(64), ids: ids.slice(0, half) },
];
let tableHits = 0;
const srv = createServer((req, res) => {
  if (req.url === '/catalog.json') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(catalog));
  } else if (req.url === '/syn1.tsv') {
    tableHits++;
    res.writeHead(200, { 'content-length': String(table.length) });
    res.write(table.subarray(0, 64));
    setTimeout(() => res.end(table.subarray(64)), 60);
  } else {
    res.writeHead(404);
    res.end();
  }
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
try {
  setGeneCatalogUrl(`http://127.0.0.1:${srv.address().port}/catalog.json`);
  geneOffer.open();
  await geneOffer.load();
  eq(geneOffer.rows.map((m) => [m.entry.id, Math.round(m.share * 100)]), [['syn-all', 100], ['syn-bad', 80], ['syn-most', 80]], 'ranked by overlap; 30% not listed');
  eq(tableHits, 0, 'opening the dialog downloads no table');
  const d = html(AddGeneInfoDialog);
  has(d, 'SynDB 3 · ALL', 'row: "SynDB 3 · ALL"');
  has(d, `${ids.length.toLocaleString('en-US')} genes · 100% match · `, 'muted line: genes · match');
  has(d, ' · CC BY 4.0', 'muted line: license');
  eq((d.match(/>Use<\/button>/g) ?? []).length, 3, 'a "Use" per row');
  hasnt(d, T.none, 'matches: no no-match line');
  hasnt(d, 'SynDB 1 · LOW', 'the 30% table not listed');
  section('dialog: rows ranked, cutoff, row text');

  // a sha256 mismatch: one line, nothing saved, the dialog stays
  await files.load();
  const before = files.list.length;
  await geneOffer.use(geneOffer.rows[1].entry);
  eq(geneOffer.error, "Can't download syn1.tsv · checksum mismatch", 'mismatch: one error line');
  eq(files.list.length, before, 'mismatch: nothing saved');
  ok(geneInfoUi.add, 'mismatch: the dialog stays');
  has(html(AddGeneInfoDialog), `role="alert">Can't download syn1.tsv · checksum mismatch</div>`, 'mismatch: shown');
  section('Use: sha256 mismatch rejected');

  // Use: download with progress, save, Attach gene info with it picked
  ui.section = 'data';
  const seen = new Set();
  const poll = setInterval(() => geneOffer.progress && seen.add(geneOffer.progress), 5);
  await geneOffer.use(geneOffer.rows[0].entry);
  clearInterval(poll);
  eq(geneOffer.error, '', 'Use: no error');
  ok([...seen].some((s) => s.startsWith('Downloading syn1.tsv · ')), `Use: a progress line (${[...seen][0]})`);
  const f = files.list.find((x) => x.sha256 === sha);
  ok(f, 'saved to Files');
  eq([f.name, f.kind, f.organisms], ['syn1.tsv', 'gene_table', ['ALL']], 'Gene info, tagged with the genome');
  eq(f.meta?.hosted, { id: 'syn-all', name: 'SynDB 3 · ALL', source: 'SynDB', release: '3', genome: 'ALL', organism: 'Synthetica exempli', license: 'CC BY 4.0', citation: 'SynDB (made up)', url: `http://127.0.0.1:${srv.address().port}/syn1.tsv` }, 'meta.hosted: license, citation, source');
  ok(!geneInfoUi.add, 'the dialog closes');
  const k = geneInfoUi.key;
  ok(k, 'mock lists Attach gene info');
  eq([ui.section, steps.sel], ['analyze', k], 'Attach gene info opens');
  eq(steps.values[k]?.path, f.path, 'with the table picked');
  eq(steps.values[k]?.source, undefined, 'no source param: sclab\'s step carries none');
  eq(U.hostedSources(files.list)[f.sha256]?.citation, 'SynDB (made up)', 'its citation goes to Citations by the file fingerprint (hosted sources)');
  eq(U.hostedSources(files.list)[f.sha256]?.id, 'syn-all', 'with its id');
  section('Use: download, save, Attach gene info');

  // the other choices
  geneOffer.open();
  geneInfoUi.openMake(null);
  ok(!geneInfoUi.add && geneInfoUi.make?.source === null, '"From a GFF/GTF…" opens Make gene table');
  geneInfoUi.closeMake();
  section('other choices');
} finally {
  srv.close();
  setGeneCatalogUrl('');
}

console.log(`\n${n} checks passed`);
process.exit(0);
