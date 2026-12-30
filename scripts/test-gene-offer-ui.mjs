// The gene info offer (docs/contracts/gene-info.md §3) over the mock backend, in node (SSR build): the quiet note when
// genes are IDs without names (Data › Genes, the Genes tab, the gene search footer), none with names or symbols, its ×
// for that dataset only; "Add gene info…" opens the Attach gene info panel (the hosted releases are its Gene info
// select: scripts/test-gene-aliases-ui.mjs). All ids made up (the mock's).
//
//   node scripts/test-gene-offer-ui.mjs
import { mkdtempSync, readFileSync } from 'node:fs';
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
const { render, runtime, dataset, steps, openPending, plots, ui, geneLabels, geneInfoUi, geneOffer, GENE_OFFER_TEXT: T, setMockGeneLayout } = U;
const { GeneInfoNote, GenesPlot, FrameTab } = U;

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

// ================================================================ Add gene info…: the step panel (no dialog)
setMockGeneLayout(true, false);
await open('syn_b.h5ad');
{
  ui.section = 'data';
  steps.sel = null;
  geneOffer.open();
  const k = geneInfoUi.key;
  ok(k, 'mock lists Attach gene info');
  eq([ui.section, steps.sel], ['analyze', k], '"Add gene info…" opens the Attach gene info panel (specs gene-aliases.md decision 2)');
  ok(!('add' in geneInfoUi), 'no Add gene info dialog');
  section('Add gene info… opens the step panel');
}

console.log(`\n${n} checks passed`);
process.exit(0);
