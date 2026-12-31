// Attach gene info with gene aliases (specs gene-aliases.md; sclab 0.5.0.dev114) over the mock backend, in node (SSR
// build). Synthetic data only: the mock's locus-tag-like ids and made-up tables, served from a local fake host
// (127.0.0.1) as the hosted index and its files. Checks:
//   - fetch on select: "Counting…", "Counted at Run · can't reach <host>", "Counted at Run · N MB to download";
//   - the hosted index: the genome block (guessed from gene IDs), the select (Hosted with "latest", File…, None), the
//     lines (genes · size · license; a release without an alias table), the genes by table membership and those in
//     no genome, Run: the fetched tables saved to Files (gene info tags, hosted meta), the toast with Show genes,
//     gene_id_current / gene_id_status / gene_genome, the Gene IDs block, "… attached · Run replaces it";
//   - the index down (Can't reach … · Retry), not configured;
//   - File… drop-in: a VEuPathDB GFF alone (no alias table line, the match line, Release from the file name, the two
//     links), then with its _GeneAliases.txt (status counts); wrong kind; wrong genome; aliases only;
//   - two genomes: genes per genome by table membership (no genome, 2 genomes, 0 genes blocks Run), two runs with
//     genome= (the second without aliases: aliases ''), conflicts, provenance per genome, two Gene IDs rows, a replay;
//   - a replay refused when the alias table is gone; Add gene info… opens the panel; Workflows "Hosted · latest".
//
//   node scripts/test-gene-aliases-ui.mjs
import { mkdtempSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as FX from './gene-host-fixtures.mjs';
import { buildFixtures, idOf } from './gene-host-fixtures.mjs';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'gene-aliases-ui-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.0') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/gene-aliases-ui.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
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

const U = await import(pathToFileURL(join(out, 'ui.js')).href);
const { render, runtime, dataset, dsInfo, steps, openPending, toasts, files, library, datasetOrg, geneLabels, geneInfoUi, geneOffer, geneInfoPanel: gp, GI_TEXT: T, GENE_INFO_STEP, latestByGenome, setGeneInfoUrl, setMockGeneLayout, MOCK_SUMMARY, MOCK_HOST_PARASITE, valueText } = U;
const { GeneInfoFields, StepPanel } = U;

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
  if (!html.includes(s)) throw new Error(`FAILED: ${what}: no ${JSON.stringify(s)} in\n${html.slice(0, 8000)}`);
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
const fmt = (x) => x.toLocaleString('en-US');
// toasts pushed since a mark (by id: shown toasts expire and are capped, so counting them shifts under load)
const toastMark = () => Math.max(0, ...toasts.msgs.map((m) => m.id));
const toastsSince = (id) => toasts.msgs.filter((m) => m.id > id);

async function open(name) {
  await dataset.prepare({ kind: 'url', url: `http://example.test/${name}` });
  await openPending(null);
  await until(() => dataset.summary && !dataset.pending && !steps.busy, 'open');
  await geneLabels.refresh();
  await datasetOrg.refresh();
}

setMockGeneLayout(true);
await runtime.boot();
await open('toxo.h5ad');
const N = dataset.summary.n_vars;
const key = geneInfoUi.key;
ok(key, 'the mock lists Attach gene info');
steps.pick(key);
await until(() => steps.panels[key], 'panel');
const fields = () => clean(render(GeneInfoFields, { props: { key, panel: steps.panels[key], values: steps.values[key] ?? {}, locked: false } }).body);
const blocks = () => gp.blocks;
const B = () => blocks()[0];

// ================================================================ synthetic hosted tables (gene-host-fixtures.mjs)
const { genesRows, aliasRows, genesGz, aliasesGz, emptyAliasesGz, index, metas } = buildFixtures();
const { SAME, REN, AMB, newId, S68, S67, S66, tsv, sha } = FX;
void emptyAliasesGz;
const hits = { genes: 0, aliases: 0, index: 0, meta: 0, head: 0 };
let indexDown = false;
let noHead = false;
let filesDown = false;
let bigHead = false;
const srv = createServer((req, res) => {
  const u = req.url ?? '';
  const mm = /^\/v1\/([^/]+)\/\1\.meta\.json$/.exec(u);
  if (mm && metas[decodeURIComponent(mm[1])]) {
    hits.meta++;
    res.writeHead(200, { 'content-type': 'application/json' });
    return void res.end(JSON.stringify(metas[decodeURIComponent(mm[1])]));
  }
  if (u === '/v1/index.json') {
    hits.index++;
    if (indexDown) {
      res.writeHead(404, 'Not Found');
      return void res.end();
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    return void res.end(JSON.stringify(index));
  }
  const m = /^\/v1\/([^/]+)\/\1\.(genes|aliases)\.tsv\.gz$/.exec(u);
  if (m && req.method === 'HEAD') {
    hits.head++;
    if (noHead) {
      res.writeHead(405);
      return void res.end();
    }
    res.writeHead(200, { 'content-length': String(bigHead ? 15 * 1024 * 1024 : (m[2] === 'genes' ? genesGz : aliasesGz).length) });
    return void res.end();
  }
  if (m) {
    hits[m[2]]++;
    if (filesDown) {
      res.writeHead(503, 'Service Unavailable');
      return void res.end();
    }
    const body = m[2] === 'genes' ? genesGz : aliasesGz;
    res.writeHead(200, { 'content-length': String(body.length) });
    res.write(body.subarray(0, 64));
    return void setTimeout(() => res.end(body.subarray(64)), 30);
  }
  res.writeHead(404);
  res.end();
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const HOST = `127.0.0.1:${srv.address().port}`;

try {
  // ================================================================ Add gene info… opens the step panel
  {
    steps.sel = null;
    geneOffer.open();
    eq(steps.sel, key, '"Add gene info…" opens Attach gene info (no dialog)');
    ok(!('add' in geneInfoUi), 'no Add gene info dialog state');
    section('Add gene info… opens the panel');
  }

  // ================================================================ no index configured
  {
    setGeneInfoUrl('');
    gp.reset();
    gp.ensure();
    await until(() => gp.index.st === 'none', 'not configured');
    eq(hits.index, 0, 'not configured: nothing fetched');
    eq(gp.value(B()), 'file', 'no hosted list: File… by default');
    hasnt(fields(), 'data-gi="index-line"', 'not configured: no index line');
    section('index: not configured');
  }

  // ================================================================ the index down, Retry
  {
    setGeneInfoUrl(`http://${HOST}/v1`);
    indexDown = true;
    gp.reset();
    gp.ensure();
    await until(() => gp.index.st === 'down', 'index down');
    const h = fields();
    has(h, `Can't reach ${HOST} · 404 Not Found`, 'down: "Can\'t reach <host> · 404 Not Found"');
    has(h, `>${T.retry}</button>`, 'down: Retry');
    eq(gp.value(B()), 'file', 'down: File… (the drop zone works)');
    indexDown = false;
    gp.retry();
    await until(() => gp.index.st === 'ok', 'Retry reads it');
    hasnt(fields(), 'data-gi="index-line"', 'Retry: the line goes');
    section('index: down, Retry');
  }

  // ================================================================ fetch on select: can't reach, over 20 MB
  {
    const fetchedBefore = hits.genes + hits.aliases;
    filesDown = true;
    gp.reset();
    gp.ensure();
    await until(() => gp.index.st === 'ok', 'index');
    gp.ensure();
    eq(gp.genesLine(B()), T.counting, 'the preselected latest: "Counting…" while its tables are fetched');
    await until(() => gp.fetches[S68] === 'failed', 'fetch failed');
    eq(gp.genesLine(B()), `Counted at Run · can't reach ${HOST}`, 'a failed fetch: "Counted at Run · can\'t reach <host>"');
    eq([steps.reasons(key).blocked, gp.noGenome, gp.multi], [null, null, null], 'not counted: not blocked, no last-block lines (decided at Run)');
    eq(gp.estimateText, T.downloads(U.resourceSize(genesGz.length + aliasesGz.length)), 'not fetched: the estimate shows what\'s left to download');
    filesDown = false;
    bigHead = true;
    gp.reset();
    gp.ensure();
    await until(() => gp.index.st === 'ok', 'index');
    gp.ensure();
    await until(() => gp.fetches[S68] === 'big', 'over 20 MB');
    eq(gp.genesLine(B()), `Counted at Run · ${T.toDownload(U.resourceSize(30 * 1024 * 1024))}`, 'over 20 MB together (HEAD sizes): "Counted at Run · 30 MB to download"');
    eq(hits.genes + hits.aliases, fetchedBefore + 1, 'over 20 MB: nothing fetched (the one before: the failed genes table)');
    eq(steps.reasons(key).blocked, null, 'over 20 MB: Run on');
    eq(gp.estimateText, T.downloads(U.resourceSize(30 * 1024 * 1024)), 'over 20 MB: "Downloads 30 MB"');
    bigHead = false;
    gp.reset();
    section('fetch on select: Counting…, can\'t reach, over 20 MB');
  }

  // ================================================================ one genome, hosted: the block, the select, Run
  {
    gp.ensure();
    await until(() => gp.index.st === 'ok', 'index');
    eq(datasetOrg.genomes[0], 'builtin:ME49', 'the mock guesses ME49 from its gene ids');
    eq(blocks().map((b) => [b.key, b.short, b.tag]), [['builtin:ME49', 'ME49', 'TgondiiME49']], 'one block: the guessed genome; its tag the VEuPathDB code');
    eq(gp.heading.text, T.guessed, 'heading: "guessed from gene IDs"');
    eq(B().aligned, '', 'a guessed genome: Aligned to Not set');
    {
      const h0 = fields();
      has(h0, `${T.notSet}</span>`, 'guessed: "Not set"');
      has(h0, `data-gi="set-in-info">${T.setInInfo}</button>`, 'guessed: "Set in Info"');
      has(h0, 'class="val"', '"Set in Info" inline after "Not set"');
    }
    const h0 = hits.genes + hits.aliases;
    gp.ensure();
    eq(gp.genesLine(B()), T.counting, '"Counting…"');
    await until(() => gp.fetches[S68] === 'ok', 'fetched on select');
    eq(hits.genes + hits.aliases, h0 + 2, 'fetched on select: the genes and the aliases table');
    ok(!files.list.some((f) => f.name.startsWith(S68)), 'fetched: not in Files before Run');
    gp.ensure();
    await until(() => gp.genes(B()) != null, 'genes of the guessed genome');
    const members = SAME + REN + AMB;
    const unknown = N - members;
    eq(gp.genesLine(B()), `${fmt(members)} genes · ${T.byTable}`, 'one genome: its table\'s genes (and old IDs), "· by gene table"');
    eq(gp.noGenome?.text, T.noGenome(unknown), 'the rest: "N genes in no genome · skipped"');
    eq(gp.noGenome?.ids.split('\n'), [...Array.from({ length: 10 }, (_, k) => idOf(members + k)), T.more(unknown - 10)], 'its tooltip: 10 IDs, then "+ N more"');
    has(fields(), `data-gi="no-genome" title="${idOf(members)}`, 'the line with its IDs as the title');
    hasnt(fields(), 'Check ID patterns', 'no link on the line');
    eq(gp.multi, null, 'one genome: no genes of 2 genomes');
    const b = B();
    eq([b.hosted?.code, b.hosted?.source, b.hosted?.site], ['TgondiiME49', 'ToxoDB', 'ToxoDB'], 'the index genome by its VEuPathDB code; the site from its source');
    eq(b.veupath, { site: 'ToxoDB', code: 'TgondiiME49' }, 'VEuPathDB site and organism code from the index');
    eq(gp.index.data.genomes.map((g) => [g.code, g.site, g.latest]), [['TgondiiME49', 'ToxoDB', S68], ['Madeup_species.SYN1', '', 'Ensembl-116_Madeup_species.SYN1']], 'the index: genomes (a release without a stem dropped), Ensembl no site');
    eq(gp.value(b), `hosted:${S68}`, 'latest preselected');
    const opts = gp.options(b);
    eq(opts.map((g) => [g.label, g.options.map((o) => o.label)]), [['Hosted', ['ToxoDB 68 · latest', 'ToxoDB 67', 'ToxoDB 66']], ['', ['File…', 'None']]], 'the select: Hosted newest first, then File…, None');
    ok(gp.release(b).meta, 'the meta read (before the fetch)');
    const r68 = gp.release(b);
    eq([r68.genes.n, r68.genes.sha256, r68.genes.size, r68.aliases?.n, r68.aliases?.size, r68.oldIds, r68.license], [genesRows.length - 1, sha(genesGz), genesGz.length, aliasRows.length - 1, aliasesGz.length, true, 'CC BY 4.0'], 'meta: counts, checksums, licence; HEAD: sizes');
    const h = fields();
    has(h, `>${T.genomes}</span>`, '"Genomes" heading');
    has(h, '>guessed from gene IDs</span>', 'the heading\'s source');
    has(h, '<optgroup label="Hosted"><option value="hosted:ToxoDB-68_TgondiiME49" selected="">ToxoDB 68 · latest</option>', 'the select\'s Hosted group');
    has(h, `${fmt(genesRows.length - 1)} genes · `, 'muted line: genes');
    has(h, ' · CC BY 4.0</p>', 'muted line: license');
    has(h, `>${T.alsoAdds}</p>`, '"Also adds gene_id_current, gene_id_status"');
    for (const c of ['name', 'description', 'biotype']) has(h, `name="p-${key}-columns-${c}" data-sc="check" checked`, `Columns: ${c} checked`);
    has(h, `<summary>${T.moreOptions}</summary>`, 'More options');
    has(h, '>If a column exists</span>', 'If a column exists under More options');
    hasnt(h, 'data-gi="ids"', 'no run yet: no Gene IDs block');
    eq(steps.reasons(key).blocked, null, 'Run on');
    eq(gp.estimateText, T.under5, 'fetched on select: nothing to download at Run, "Under 5 s"');
    has(clean(render(StepPanel, { props: {} }).body), `data-gi="estimate"><span>${T.under5}`, 'StepPanel: the estimate above Run');
    gp.set(b, `hosted:${S67}`);
    gp.release(b);
    await until(() => gp.release(b).meta, 'meta 67');
    eq(gp.release(b).aliases, null, 'an empty alias table (counts.aliases.total 0): none to download');
    has(fields(), T.noAliases, 'a release without an alias table: "No alias table · renamed IDs count as unknown"');
    eq(gp.estimateText, T.downloads(U.resourceSize(genesGz.length)), 'not fetched yet: only the gene table to download');
    gp.ensure();
    await until(() => gp.fetches[S67] === 'ok', 'fetched 67');
    gp.ensure();
    await until(() => gp.genes(B()) === SAME, 'counted 67');
    eq(gp.genesLine(B()), `${fmt(SAME)} genes · ${T.byTable}`, 'no alias table: the gene table\'s genes only');
    gp.set(b, `hosted:${S66}`);
    gp.release(b);
    await until(() => gp.release(b).meta, 'meta 66');
    ok(gp.release(b).aliases && gp.release(b).oldIds === false, 'symbols only: an alias table without old IDs');
    has(fields(), T.noAliases, 'symbols only: "No alias table · …" too');
    gp.set(b, `hosted:${S68}`);
    // HEAD refused: sizes unknown, no estimate line
    noHead = true;
    delete gp.metas[S68];
    gp.release(b);
    await until(() => gp.release(b).meta, 'meta 68 without HEAD');
    eq([gp.release(b).genes.size, gp.release(b).genes.sha256, gp.estimateText], [null, sha(genesGz), T.under5], 'HEAD refused: size unknown, checksum kept; fetched already: "Under 5 s"');
    gp.set(b, `hosted:${S66}`);
    delete gp.metas[S66];
    gp.release(b);
    await until(() => gp.release(b).meta, 'meta 66 without HEAD');
    eq(gp.estimateText, '', 'HEAD refused, not fetched: size unknown, no estimate');
    hasnt(clean(render(StepPanel, { props: {} }).body), 'data-gi="estimate"', 'size unknown: no estimate line');
    gp.set(b, `hosted:${S68}`);
    noHead = false;
    delete gp.metas[S68];
    gp.release(b);
    await until(() => gp.release(b).genes.size != null, 'meta 68 again');
    const fetched = { ...hits };

    const before = toastMark();
    const lines = new Set();
    const poll = setInterval(() => steps.job?.lastLine && lines.add(steps.job.lastLine), 3);
    const ran1 = await steps.run(key);
    if (!ran1) console.log('RUN', JSON.stringify(steps.runs[key]), toastsSince(before).map((x) => x.text));
    ok(ran1, 'Attach gene info ran');
    clearInterval(poll);
    eq([hits.genes, hits.aliases], [fetched.genes, fetched.aliases], 'Run: the tables fetched on select, no second download');
    ok(![...lines].some((l) => l.startsWith('Downloading ')), `no download line (${[...lines].join(' | ')})`);
    const gf = files.list.find((f) => f.name === `${S68}.genes.tsv.gz`);
    const af = files.list.find((f) => f.name === `${S68}.aliases.tsv.gz`);
    ok(gf && af, 'both saved to Files, named by the stem');
    eq([gf.kind, gf.organisms, gf.meta?.gene_info], ['gene_table', ['builtin:ME49'], { role: 'gene_info', genome: 'builtin:ME49', release: 'ToxoDB 68', stem: S68 }], 'Files: gene info, the genome tag, its release');
    eq(af.meta?.gene_info?.role, 'aliases', 'the alias table tagged aliases');
    eq(gf.meta?.hosted?.license, 'CC BY 4.0', 'hosted meta: the licence');
    const toast = toastsSince(before).find((x) => x.text.startsWith('Attached'));
    eq(toast?.text, `Attached 3 columns to ${fmt(SAME + REN)} genes · ${REN} renamed · ${AMB} ambiguous`, 'the toast: counts, zero parts left out (no unknown: genes in no table are not handled)');
    eq(toast?.act?.label, T.showGenes, 'the toast: Show genes');
    let shown = null;
    const keep = gp.showStatus;
    gp.showStatus = (s, g) => (shown = [s, g]);
    toast.act.run();
    gp.showStatus = keep;
    eq(shown, ['renamed', null], 'Show genes: the first listed status');
    ok(['gene_id_current', 'gene_id_status', 'gene_id_targets', 'gene_genome', 'symbol', 'description', 'biotype'].every((c) => MOCK_SUMMARY.var_columns.includes(c)), 'var: the columns (name as symbol), the status columns, gene_genome');
    const gg = runtime.backend.vf().cols.find((c) => c.name === 'gene_genome');
    eq([gg.dtype, gg.values.filter((x) => x === 'TgondiiME49').length, gg.values.filter((x) => x == null).length], ['category', members, unknown], 'gene_genome: the genome\'s genes tagged, the rest NA');
    const st = (await runtime.backend.call('var.table', { offset: SAME - 1, limit: 3, columns: ['gene_id_status', 'gene_id_current', 'description'] })).rows;
    eq(st.map((r) => r.slice(1).sort()), [['same', idOf(SAME - 1), `made-up protein ${SAME - 1}`], ['renamed', newId(SAME), `renamed protein ${SAME} · now ${newId(SAME)}`], ['renamed', newId(SAME + 1), `renamed protein ${SAME + 1} · now ${newId(SAME + 1)}`]].map((r) => r.sort()), 'renamed: the current id, the description noted');
    const e = dataset.summary.history.at(-1);
    eq([e.params.genome, e.params.provenance?.genome, e.params.provenance?.status_counts, e.params.provenance?.n_tagged, e.params.provenance?.n_conflict], ['TgondiiME49', 'TgondiiME49', { same: SAME, renamed: REN, ambiguous: AMB, unknown: 0 }, members, 0], 'History: genome=, provenance per genome, n_tagged, n_conflict');
    eq(e.params.aliases, af.path, 'the run read the alias table from Files');

    eq(latestByGenome(dataset.summary.history).length, 1, 'one run');
    eq(gp.summaryRows.map((r) => [r.label, r.counts]), [['ME49', { same: SAME, renamed: REN, ambiguous: AMB, unknown: 0 }]], 'Gene IDs: one row, the short label');
    // Info › Gene info: the run's time ("Attached <date>")
    ok(latestByGenome(dataset.summary.history)[0]?.time, 'the run has a time (Info: "Attached <date>")');
    // Match on: not gene info's own output columns
    await until(() => steps.panels[key]?.params?.key?.options?.length, 'Match on options');
    const mo = gp.matchOptions(steps.panels[key].params.key.options).map((o) => (Array.isArray(o) ? o[1] : o));
    ok(mo.includes(null), 'Match on: Gene IDs kept');
    eq(mo.filter((c) => ['gene_id_status', 'gene_id_current', 'gene_id_targets', 'gene_genome', 'biotype', 'description'].includes(c)), [], `Match on: no gene info output column (${mo.join(', ')})`);
    // gene id statuses (the marks, the Genes filter): read again after each run, though the columns stay the same
    await geneLabels.refresh();
    eq(geneLabels.index?.statusCounts(), { renamed: REN, ambiguous: AMB, unknown: 0 }, 'gene labels: the run\'s statuses');
    {
      const f = runtime.backend.vf();
      const was = f.index.slice(SAME, SAME + 40);
      for (let i = SAME; i < SAME + 40; i++) f.index[i] = newId(i); // 40 renamed genes now carry their current ids
      ok(await steps.run(key), 're-run: the same columns');
      await geneLabels.refresh(); // as steps' geneNames does after a run (not forced)
      eq(geneLabels.index?.statusCounts(), { renamed: REN - 40, ambiguous: AMB, unknown: 0 }, 'gene labels: re-read after the re-run (Renamed 60, not the stale 100)');
      was.forEach((id, k) => (f.index[SAME + k] = id));
      ok(await steps.run(key), 'run again on the original ids');
      await geneLabels.refresh();
      eq(geneLabels.index?.statusCounts(), { renamed: REN, ambiguous: AMB, unknown: 0 }, 'gene labels: back');
    }
    const h2 = fields();
    has(h2, `>${T.idsHeading}</span>`, 'the Gene IDs block');
    has(h2, `aria-label="Show ${REN} renamed IDs in the Genes table"`, 'a count link\'s name');
    // Mockups' fix: zeros are plain muted text, not links; the genome column carries its full name as a title
    has(h2, '<td class="sc-num zero">0</td>', 'a zero count: plain text in a muted cell');
    {
      const ids = h2.slice(h2.indexOf('<table class="ids"'), h2.indexOf('</table>', h2.indexOf('<table class="ids"')));
      ok(!/<button[^>]*>0<\/button>/.test(ids), 'no zero is a link');
      ok(/<th scope="row" title="[^"]+">/.test(ids), 'the genome cell: its name as a title (shown in full when cut)');
    }
    section('Gene IDs table: zeros, genome title');
    has(h2, `${T.attached('ToxoDB 68')}</p>`, '"ToxoDB 68 attached · Run replaces it"');
    has(h2, 'ToxoDB 68 · latest · in Files</option>', 'the option: in Files');
    eq(gp.estimateText, T.under5, 'in Files: "Under 5 s"');
    eq(valueText(GENE_INFO_STEP, { type: 'File', name: 'path' }, gf.path, {}), 'Hosted · latest', 'Workflows editor: "Hosted · latest"');
    // a replay missing the hosted table: Download fetches it again (replayDownload.ts' downloader)
    const dl = await gp.replayDownload({ entry: e, name: gf.name, sha256: gf.sha256, what: 'ToxoDB 68' });
    ok(typeof dl === 'function', 'replay: the hosted table can be downloaded again');
    eq(await gp.replayDownload({ entry: e, name: gf.name, sha256: '0'.repeat(64), what: 'ToxoDB 68' }), null, 'replay: another sha256 than the index\'s: not offered');
    eq(await gp.replayDownload({ entry: e, name: 'mine.tsv', sha256: null, what: '' }), null, 'replay: a file of the user\'s: not offered');
    await files.call('files.remove', { sha256: gf.sha256, force: true });
    await files.load();
    await dl();
    ok(files.list.some((f) => f.sha256 === gf.sha256 && f.name === gf.name), 'replay: Download puts it back in Files');
    section('one genome, hosted: block, select, downloads, toast, status columns, Gene IDs');
  }

  // ================================================================ File…: a VEuPathDB GFF alone, then with its aliases
  const gffText = (ids) => ['##gff-version 3', ...ids.map(([id, name, desc], i) => `syn1\tSynDB\tprotein_coding_gene\t${i * 100 + 1}\t${i * 100 + 90}\t.\t+\t.\tID=${id};Name=${name};description=${desc}`)].join('\n') + '\n';
  const gffIds = [];
  for (let i = 0; i < 4500; i++) gffIds.push([idOf(i), `g${i}`, `made-up ${i}`]);
  for (let i = 4500; i < 4550; i++) gffIds.push([newId(i), `n${i}`, `moved ${i}`]);
  const blob = (text, name) => Object.assign(new Blob([text]), { name });
  {
    await open('toxo.h5ad');
    gp.ensure();
    await until(() => blocks()[0]?.key === 'builtin:ME49', 'genomes');
    const b = B();
    gp.set(b, 'file');
    let h = fields();
    has(h, '>Release</label>', 'File…: Release');
    has(h, T.downloadFrom('ToxoDB'), '"Download from ToxoDB · needs a ToxoDB login"');
    eq(gp.links(b).downloads, null, 'organism code known: no downloads page');
    has(h, 'href="https://toxodb.org/a/service/raw-files/release-68/TgondiiME49/txt/ToxoDB-68_TgondiiME49_GeneAliases.txt"', 'the aliases link (the latest release)');
    has(h, 'href="https://toxodb.org/a/service/raw-files/release-68/TgondiiME49/gff/data/ToxoDB-68_TgondiiME49.gff"', 'the GFF link');
    has(h, 'aria-label="ToxoDB-68_TgondiiME49.gff, opens toxodb.org"', 'a link\'s accessible name');
    has(h, `>${T.dropHere}</span>`, 'the drop zone');
    has(h, `>${T.hint}</p>`, 'the hint');
    eq(steps.reasons(key).blocked, T.addFile('ME49'), 'nothing dropped: "Add a file for ME49"');

    // wrong kind
    const nf = files.list.length;
    await gp.addFiles(b, [blob('hello\tworld\n', 'notes.txt')]);
    eq(gp.drop(b).error?.text, T.notGeneInfo, 'wrong kind: "Not gene info · …"');
    eq(files.list.length, nf, 'wrong kind: not kept in Files');

    // aliases only
    await gp.addFiles(b, [blob('TGME49_9045000\tTGME49_228000\tTGME49_228007\n', 'ToxoDB-65_TgondiiME49_GeneAliases.txt')]);
    eq(gp.drop(b).aliases?.n, 2, 'VEuPathDB aliases: its old ids');
    eq(steps.reasons(key).blocked, T.needsGeneInfo('ME49'), 'aliases only: "Needs gene info for ME49 · …"');
    gp.removeFile(b, 'aliases');

    // the GFF alone
    await gp.addFiles(b, [blob(gffText(gffIds), 'ToxoDB-66_TgondiiME49.gff')]);
    const d = gp.drop(b);
    eq([d.gene?.role, d.gene?.format, d.gene?.n, d.gene?.release], ['gene_info', 'gff', gffIds.length, 'ToxoDB 66'], 'the GFF: its role and genes, the release from its name');
    eq(gp.releaseText(b), 'ToxoDB 66', 'Release: filled from the file name');
    eq(d.status, `ToxoDB-66_TgondiiME49.gff · ${T.roleGene(gffIds.length)}`, 'the role line announced');
    await until(() => gp.drop(b).match, 'match line');
    eq(gp.matchLine(b), { text: `${fmt(4500)} of ${fmt(4500)} genes matched`, warn: false }, 'the match line: of the genome\'s genes (its table\'s), not the dataset\'s');
    ok(gp.drop(b).match.total < N, 'the match line\'s total: the genome\'s genes, under the dataset\'s');
    h = fields();
    has(h, 'title="ToxoDB-66_TgondiiME49.gff">ToxoDB-66_TgondiiME49.gff</span>', 'the file row');
    has(h, `aria-label="${T.remove('ToxoDB-66_TgondiiME49.gff')}"`, '× Remove <file>');
    has(h, `${T.roleGene(gffIds.length)}</span>`, 'the role line');
    has(h, `data-gi="no-aliases">${T.noAliases}</p>`, 'gene info without aliases: the muted line');
    has(h, 'release-66/TgondiiME49/gff/data/ToxoDB-66_TgondiiME49.gff', 'the links follow the Release');
    const gfile = files.list.find((f) => f.name === 'ToxoDB-66_TgondiiME49.gff');
    eq(gfile?.meta?.gene_info, { role: 'gene_info', genome: 'builtin:ME49', release: 'ToxoDB 66', stem: 'ToxoDB-66_TgondiiME49' }, 'dropped: saved to Files with the genome and release');
    eq(steps.reasons(key).blocked, null, 'GFF alone: Run on');
    ok(await steps.run(key), 'ran with the GFF alone');
    let e = dataset.summary.history.at(-1);
    eq([e.params.matched, e.params.genome, e.params.aliases, e.params.provenance?.aliases, e.params.provenance?.status_counts, e.params.provenance?.n_tagged], [4500, 'TgondiiME49', '', null, undefined, 4500], 'no aliases: aliases \'\' given, provenance with aliases None and no status counts, the GFF\'s genes tagged');
    gp.ensure();
    await until(() => (gp.ensure(), gp.genes(b) === 4500), 'counted by the GFF'); // the app: ensure() in an $effect
    eq(gp.genesLine(b), `${fmt(4500)} genes · ${T.byTable}`, 'File…: the dropped table\'s genes');
    ok(MOCK_SUMMARY.var_columns.includes('symbol') && !MOCK_SUMMARY.var_columns.includes('gene_id_status'), 'GFF: symbol written, no status columns without aliases');

    // with its aliases
    const veuRows = [];
    for (let i = 4500; i < 4550; i++) veuRows.push(`${newId(i)}\t${idOf(i)}`);
    await gp.addFiles(b, [blob(veuRows.join('\n') + '\n', 'ToxoDB-66_TgondiiME49_GeneAliases.txt')]);
    eq([gp.drop(b).error, gp.drop(b).aliases?.n], [null, 50], 'Aliases · 50 old IDs');
    has(fields(), `${T.roleAliases(50)}</span>`, 'the aliases row');
    await until(() => gp.drop(b).match?.matched === 4550, 'match with aliases');
    eq(gp.matchLine(b)?.text, `${fmt(4550)} of ${fmt(4550)} genes matched`, 'the match line counts renamed too (the alias table\'s old IDs are the genome\'s)');
    ok(await steps.run(key), 'ran with GFF + aliases');
    e = dataset.summary.history.at(-1);
    eq(e.params.provenance?.status_counts, { same: 4500, renamed: 50, ambiguous: 0, unknown: 0 }, 'status counts (only the genome\'s genes)');
    eq(gp.summaryRows[0].counts.renamed, 50, 'Gene IDs: the latest run');

    // a GFF of another genome: refused here
    await gp.addFiles(b, [blob(gffText([['PF3D7_0000100', 'x', 'y']]), 'PlasmoDB-72_Pfalciparum3D7.gff')]);
    eq(gp.drop(b).error?.text, T.wrongGenome('PlasmoDB-72_Pfalciparum3D7.gff', '3D7'), 'wrong genome: "Wrong genome · <file> matches 3D7"');
    eq(gp.drop(b).error?.useFor, null, 'no 3D7 block: no Use for');
    eq(gp.drop(b).gene?.name, 'ToxoDB-66_TgondiiME49.gff', 'the block\'s file stays');
    section('File…: GFF alone, then with aliases; wrong kind, wrong genome, aliases only');

    // a replay refused when the alias table is gone
    const af = files.list.find((f) => f.path === e.params.aliases);
    await files.call('files.remove', { sha256: af.sha256, force: true });
    await files.load();
    await open('toxo.h5ad');
    let err = '';
    try {
      await runtime.backend.call('session.replay', { entries: [e] });
    } catch (x) {
      err = String(x?.message ?? x);
    }
    ok(/gene alias table .* cannot be read/.test(err), `replay refused: the alias table can't be read (${err.split('\n')[0]})`);
    section('replay refused without the alias table');
  }

  // ================================================================ two genomes: genes per genome by table, two runs
  {
    await open('toxo.h5ad');
    const half = 5000;
    // made-up ids: the first half P. falciparum-like; idOf(half) in both genomes' tables; one in no table; a marker
    const both = idOf(half);
    const rename = () => {
      const f = runtime.backend.vf();
      for (let i = 0; i < half; i++) f.index[i] = `PF3D7_${String(1000000 + i)}`;
      f.index[half + 1] = 'MADEUP_1';
      return f;
    };
    let v = rename();
    const marker = v.index[N - 1];
    const ref = { id: 'reference:syn', name: 'P. falciparum + T. gondii', components: [{ genome: 'builtin:3D7', annotation: null }, { genome: 'builtin:ME49', annotation: null }], extras: [{ id: 'extra:mrk', name: 'MRK', flag: 'marker', genes: [marker] }] };
    library.putRef(ref);
    await dsInfo.ensure();
    await dsInfo.save({ reference: ref.id });
    await until(() => dsInfo.info.reference === ref.id, 'reference set');
    await until(() => (gp.ensure(), blocks().length === 2), 'two blocks');
    eq(gp.heading.text, 'from P. falciparum + T. gondii', 'heading: "from <reference>"');
    eq(blocks().map((b) => [b.short, b.tag]), [['3D7', 'Pfalciparum3D7'], ['ME49', 'TgondiiME49']], 'one block per component, in order; the marker gets none');
    const [pf, tg] = blocks();
    eq(gp.value(pf), 'file', '3D7: not hosted, File…');
    has(fields(), T.notHosted('3D7'), '"No hosted gene info for 3D7"');
    // 3D7: a hosted-format pair dropped in (gene table + long aliases); the gene in both genomes' tables too
    const pfGenes = [['gene_id', 'name', 'description', 'biotype'], ...Array.from({ length: half }, (_, k) => [v.index[k], `pf${k}`, `pf thing ${k}`, 'protein_coding']), [both, 'pfboth', 'shared', 'protein_coding']];
    await gp.addFiles(pf, [blob(tsv(pfGenes), 'SynDB-3_Pfalciparum3D7.genes.tsv')]);
    await gp.addFiles(pf, [blob(tsv([['alias', 'gene_id', 'kind', 'source'], ['OLD1', v.index[0], 'old_id', 'SynDB']]), 'SynDB-3_Pfalciparum3D7.aliases.tsv')]);
    eq([gp.drop(pf).gene?.format, gp.drop(pf).aliases?.format], ['table', 'long'], '3D7: a gene table and a long alias table');
    eq(gp.drop(pf).match, null, 'several genomes: no match line (the heading counts)');
    // ME49: hosted 67 (no alias table), fetched on select
    gp.set(tg, `hosted:${S67}`);
    const nTg = SAME - half - 2; // idOf(half + 2 .. SAME - 1): idOf(half) is 3D7's, MADEUP_1 in no table
    await until(() => (gp.ensure(), gp.genes(pf) != null && gp.genes(tg) != null), 'genes per genome');
    eq([gp.genes(pf), gp.genes(tg)], [half + 1, nTg], 'genes by table membership; the first block keeps the shared gene');
    const none = N - (half + 1) - nTg;
    eq([gp.noGenome?.text, gp.multi?.text, gp.multi?.ids], [T.noGenome(none), T.multi(1), both], 'in no genome: MADEUP_1, the marker and the rest; 1 gene in 2 genomes');
    let h = fields();
    has(h, `data-gi="genes">${fmt(half + 1)} genes · ${T.byTable}</span>`, 'the block heading: "5,001 genes · by gene table"');
    has(h, `data-gi="no-genome" title="MADEUP_1`, '"N genes in no genome · skipped", the IDs in the tooltip');
    has(h, `data-gi="multi" title="${both}">${T.multi(1)}</p>`, '"1 gene in 2 genomes · skipped", its ID in the tooltip');
    eq(gp.genesLine({ ...pf, mask: 'is_pf' }), `${fmt(half + 1)} genes · ${T.byTable} · ${T.within('is_pf')}`, 'with a genes mask: "· within <column>"');
    eq(steps.reasons(key).blocked, null, 'every genome has genes: Run on');

    // a genome given 0 genes blocks Run
    const keep = gp.counts;
    const zero = (tag) => ({ ...keep, members: { ...keep.members, blocks: keep.members.blocks.map((r) => (r.genome === tag ? { ...r, n_genes: 0 } : r)) } });
    gp.counts = zero('Pfalciparum3D7');
    eq(steps.reasons(key).blocked, `${T.noGenes('3D7')} · ${T.checkFile}`, 'under a file: "No genes match 3D7 · check the file"');
    has(fields(), `data-gi="no-genes">${T.noGenes('3D7')} · ${T.checkFile}</p>`, 'the block\'s line');
    gp.counts = zero('TgondiiME49');
    eq(steps.reasons(key).blocked, T.noGenes('ME49'), 'hosted: "No genes match ME49"');
    hasnt(fields(), 'data-gi="source" disabled', 'hosted: the select stays open');
    gp.set(tg, 'none');
    eq(steps.reasons(key).blocked, null, 'a genome set to None does not block');
    gp.set(tg, `hosted:${S67}`);
    gp.counts = keep;

    const plan = steps.plans[GENE_INFO_STEP];
    const n0 = dataset.summary.history.length;
    const before = toastMark();
    ok(await steps.run(key), 'ran: one job');
    const ran = dataset.summary.history.slice(n0);
    const pfAli = files.list.find((f) => f.name === 'SynDB-3_Pfalciparum3D7.aliases.tsv');
    eq(ran.map((x) => [x.params.genome, x.params.aliases, x.params.genes, x.params.on_conflict, x.params.provenance?.genome, x.params.provenance?.aliases?.source ?? null, x.params.provenance?.n_tagged, x.params.provenance?.n_conflict]),
      [['Pfalciparum3D7', pfAli.path, null, 'replace', 'Pfalciparum3D7', 'SynDB-3_Pfalciparum3D7.aliases.tsv', half + 1, 0], ['TgondiiME49', '', null, 'replace', 'TgondiiME49', null, nTg, 1]],
      'two runs, in block order, genome= each; the second without aliases (aliases \'\' given, not the first\'s); its conflict counted');
    ok(typeof plan === 'function', 'the plan hook');
    const gg = () => v.cols.find((c) => c.name === 'gene_genome')?.values ?? [];
    const tally = () => [gg().filter((x) => x === 'Pfalciparum3D7').length, gg().filter((x) => x === 'TgondiiME49').length, gg().filter((x) => x == null).length];
    eq(tally(), [half + 1, nTg, none], 'gene_genome: each genome\'s genes; the shared gene 3D7\'s; the rest NA');
    ok(toastsSince(before).some((x) => x.text.startsWith('Attached 3 columns to ')), 'one toast for the job');
    eq(gp.summaryRows[0]?.label, '3D7', 'Gene IDs: 3D7 first, in block order');
    ok(!gp.summaryRows.some((r) => r.key === String(n0 + 1)), 'Gene IDs: no row of the run without aliases (no status counts)');
    eq([steps.paired(n0 + 1), steps.groupOf(n0), steps.groupOf(n0 + 1)], [true, 'Attach gene info · 3D7, ME49', 'Attach gene info · 3D7, ME49'], 'History: the second run a pair row, the group label "Attach gene info · 3D7, ME49"');
    await until(() => (gp.ensure(), gp.counts?.members && gp.counts.key && gp.genes(tg) === nTg), 'genes per genome again');
    eq([gp.genes(pf), gp.genes(tg), gp.multi?.text], [half + 1, nTg, T.multi(1)], 'after the run: the same counts (own tags are no conflict)');

    // a replay of the two runs tags the same genes
    const after = tally();
    await open('toxo.h5ad');
    v = rename();
    eq(v.cols.some((c) => c.name === 'gene_genome'), false, 'reopened: gene_genome gone');
    await runtime.backend.call('session.replay', { entries: ran });
    v = runtime.backend.vf();
    eq(tally(), after, 'replay: gene_genome written again, the same genes');
    section('two genomes: genes per genome, blockers, two runs (aliases \'\'), conflicts, replay');
  }

  // ================================================================ the mock's genes=mixed (dev, UX shots): human + ME49
  {
    setMockGeneLayout(true, true, false, true);
    library.putRef(MOCK_HOST_PARASITE);
    await open('mixed.h5ad');
    // no dsInfo.ensure() here: the panel reads the dataset's info itself (the reference before any Info tab is opened)
    await until(() => (gp.ensure(), dsInfo.info.reference === MOCK_HOST_PARASITE.id && blocks().length === 2), 'two blocks, the reference read by the panel');
    eq(gp.heading.text, `from ${MOCK_HOST_PARASITE.name}`, 'genes=mixed: the genomes from the reference');
    eq(blocks().map((b) => b.short), ['GRCh38', 'ME49'], 'genes=mixed: a block per genome, human first');
    // a dropped file of another source (Ensembl, on a ToxoDB genome): its release describes the file only
    const me = blocks()[1];
    gp.set(me, 'file');
    const synRows = [['gene_id', 'name', 'description', 'biotype'], ...Array.from({ length: 5 }, (_, k) => [`SYN1G${String(k).padStart(5, '0')}`, `s${k}`, 'made-up', 'protein_coding'])];
    await gp.addFiles(me, [blob(tsv(synRows), 'Ensembl-116_Madeup_species.SYN1.genes.tsv')]);
    ok(gp.drop(me).gene?.release === 'Ensembl 116' || gp.drop(me).error, 'the SYN1 table read (its release Ensembl 116)');
    ok(gp.releaseText(me) !== 'Ensembl 116', `Release: not the other source's (${gp.releaseText(me)})`);
    ok(!JSON.stringify(gp.links(me)).includes('116'), 'the links stay on ToxoDB\'s own release');
    ok(!JSON.stringify(gp.links(me)).includes('Ensembl'), 'no Ensembl release in ToxoDB links');
    setMockGeneLayout(true);
    section('genes=mixed: the host + parasite reference, both genomes');
  }

  // ================================================================ CSS (Mockups' fixes for the docked inspector)
  {
    const src = readFileSync(join(root, 'src/lib/ui/workspace/GeneInfoFields.svelte'), 'utf8');
    const css = src.slice(src.indexOf('<style>'));
    const rule = (sel) => {
      const at = css.indexOf(`\n  ${sel} {`);
      return at < 0 ? '' : css.slice(at, css.indexOf('}', at));
    };
    const narrow = css.slice(css.indexOf('@container (max-width: 359.98px)'));
    const nbt = narrow.slice(narrow.indexOf('.bt {'), narrow.indexOf('}', narrow.indexOf('.bt {')));
    ok(narrow.indexOf('.bt {') > 0 && narrow.indexOf('.bt {') < narrow.indexOf('\n  }') && nbt.includes('flex-direction: column'), 'a block under 360 px: the genes count on its own line under the genome name');
    ok(/data-gi="genes"/.test(src) && /<span class="muted num" data-gi="genes">/.test(src), 'the genes count is muted');
    ok(rule('.ids').includes('width: 100%'), 'the Gene IDs table: as wide as the panel, never wider');
    ok(rule('.ids tr > :last-child').includes('padding-right: var(--sc-s-3)'), 'the Gene IDs table: the blocks\' inner padding on the right (Unknown off the edge)');
    ok(rule('.ids tr > :first-child').includes('padding-left: var(--sc-s-3)'), '... and on the left');
    const gcol = rule(".ids th[scope='row']");
    ok(['min-width: 0', 'overflow: hidden', 'text-overflow: ellipsis', 'max-width: 0'].every((d) => gcol.includes(d)), 'the genome column shrinks first (min-width 0, ellipsis)');
    ok(rule('.ids td.zero').includes('color: var(--sc-muted)'), 'zeros muted');
    section('CSS: block heading under 360 px, Gene IDs table');
  }
} finally {
  srv.close();
  setGeneInfoUrl('');
}

console.log(`test-gene-aliases-ui: ${n} checks passed`);
process.exit(0);
