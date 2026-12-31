// Attach gene info's records per genome (specs gene-aliases.md §6, §7), sclab 0.5.0.dev113: one History entry per genome
// with `provenance`, built here as HistoryEntry objects (invented IDs and counts). Checks:
//   - History: one line per genome ("GRCh38 · Ensembl 116 3f2a9c1d (aligned to Ensembl 110) · 3 columns · 201 renamed ·
//     4 ambiguous · 41 unknown"; a file: its name and fingerprint, then " · PlasmoDB 72"); "(aligned to …)" left out
//     when unset; " · aliases <file>" when they differ, " · no aliases" without; zero counts left out, all Same " · all
//     5,720 IDs same"; an earlier plain-table entry unchanged; a dev114 genome run's " · 5,720 tagged · 4 conflicts"
//     (conflicts only when any); genome runs don't replace each other in the latest per genome;
//   - the runs of one job as pair rows with the group label "Attach gene info · GRCh38, 3D7";
//   - Info › Alignment › Gene info: two genomes, the folded counts, "Attached Dec 30", the link on the open dataset
//     only, "Not attached";
//   - About's "Gene info · Ensembl 116 · PlasmoDB 72"; the Columns panel's writer;
//   - the replay: "Replay stopped at Attach gene info · PlasmoDB 72 isn't in Files" with Download, which fetches it and
//     goes on; no downloader (not hosted) or a changed file: the "… missing" / "… changed" family; sclab's alias table
//     refusal in those words.
//
//   node scripts/test-gene-info-records.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { webcrypto } from 'node:crypto';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'gene-info-records-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.0') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/gene-info-records.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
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
const {
  render, runtime, dataset, steps, openPending, toasts, genomeStore, genomeShort, rowParams, rowParamSegments, segmentsText,
  replayRefusal, aliasRefusal, writesOf, REPLAY_DL_TEXT, replayDownloaders, replayDownloadFor, replayGoOn, GeneInfoRow,
  geneInfoRuns, latestByGenome, runFromParams, geneInfoRunSegments, geneInfoInfoRows, attachedLine, aboutGeneInfo,
  isGeneInfoPair, geneInfoGroupLabel, missingRelease, GI_RECORD_TEXT, taggedText, stemParts, releaseLabel,
} = U;

// a second copy's name (Files' "… (2).txt"): the stem as sclab 0.5.0.dev114 reads it
for (const name of ['ToxoDB-68_TgondiiME49_GeneAliases (2).txt', 'files/ToxoDB-68_TgondiiME49.genes(2).tsv.gz']) {
  if (JSON.stringify(stemParts(name)) !== JSON.stringify({ source: 'ToxoDB', release: '68', genome: 'TgondiiME49' })) throw new Error(`FAILED: stemParts(${name}): ${JSON.stringify(stemParts(name))}`);
}
if (releaseLabel('PlasmoDB-72_Pfalciparum3D7 (3).gff') !== 'PlasmoDB 72') throw new Error('FAILED: releaseLabel of a copy');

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

await runtime.boot();
await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc-pf.h5ad' });
await openPending(null);
await until(() => dataset.summary && !dataset.pending && !steps.busy, 'open');

// ---------------------------------------------------------------- History entries as sclab dev113 records them
const [ENS, ENSA, PF, PFA, OLD, PF71] = ['a', 'b', 'c', 'd', 'e', 'f'].map((c) => c.repeat(64));
const ensFile = 'Ensembl-116_Homo_sapiens.GRCh38.genes.tsv.gz';
const ensAli = 'Ensembl-116_Homo_sapiens.GRCh38.aliases.tsv.gz';
const pfFile = 'PlasmoDB-72_Pfalciparum3D7.gff';
const pfAli = 'PlasmoDB-72_Pfalciparum3D7_GeneAliases.txt';
const lib = (sha, name) => `/files/${sha}/${name}`;
const STATUS = ['gene_id_current', 'gene_id_status'];
function run({ sha, file, aliSha, ali, genome, genes, aligned, counts, release, aliRelease, time = '2026-12-30T10:00:00Z', noAliases = false }) {
  const prov = {
    genome,
    alignment_release: aligned ?? null,
    gene_info: { source: lib(sha, file), release, n: 5812, sha: 'g'.repeat(64) },
    ...(noAliases ? {} : { aliases: { source: lib(aliSha, ali), release: aliRelease ?? release, n: 1204, sha: 'h'.repeat(64) } }),
    status_counts: counts,
  };
  return {
    step: 'Attach Gene Info', status: 'success', time,
    params: {
      path: lib(sha, file), path_file: file, path_sha256: sha, path_size: 1000, feature: 'gene', columns: ['symbol', 'biotype', 'description'],
      key: null, id_column: null, on_conflict: 'replace', aliases: noAliases ? null : lib(aliSha, ali), alignment_release: aligned ?? null, genes,
      matched: counts.same + counts.renamed, total: counts.same + counts.renamed + counts.ambiguous + counts.unknown,
      added: ['symbol', 'biotype', 'description', ...STATUS], strip_version: false, provenance: prov,
    },
  };
}
const grch = run({ sha: ENS, file: ensFile, aliSha: ENSA, ali: ensAli, genome: 'Homo_sapiens.GRCh38', genes: 'genome_GRCh38', aligned: '110', release: '116', counts: { same: 59640, renamed: 201, ambiguous: 4, unknown: 41 } });
const pf = run({ sha: PF, file: pfFile, aliSha: PFA, ali: pfAli, genome: 'Pfalciparum3D7', genes: 'genome_3D7', aligned: '68', release: '72', counts: { same: 5479, renamed: 212, ambiguous: 9, unknown: 20 }, time: '2026-12-30T10:00:05Z' });
const legacy = {
  step: 'Attach Gene Info', status: 'success', time: '2026-12-29T09:00:00Z',
  params: { path: lib(OLD, 'TGME49_genes.tsv'), path_file: 'TGME49_genes.tsv', path_sha256: OLD, columns: ['a', 'b', 'c'], added: ['a', 'b', 'c'], matched: 18204, total: 20113 },
};
const short = (c) => genomeShort(genomeStore.reg, c);
const GR = short('Homo_sapiens.GRCh38');
const P3 = short('Pfalciparum3D7');
eq([GR, P3], ['GRCh38', '3D7'], 'the genomes\' short labels');
eq([short('builtin:ME49'), short('TgondiiME49')], ['ME49', 'ME49'], 'a genome recorded by its id (no code): the short label too, never the id');

// ================================================================ History lines
{
  const step = 'Attach Gene Info';
  eq(rowParams(step, grch.params), `GRCh38 · ${ensFile} · aaaaaaaa · Ensembl 116 (aligned to Ensembl 110) · 3 columns · 201 renamed · 4 ambiguous · 41 unknown`, 'a stem-named file not in Files: its name and fingerprint, then the release');
  eq(segmentsText(geneInfoRunSegments(runFromParams(grch.params), { genome: GR, file: null, hosted: true })), 'GRCh38 · Ensembl 116 aaaaaaaa (aligned to Ensembl 110) · 3 columns · 201 renamed · 4 ambiguous · 41 unknown', 'hosted: the release, then the fingerprint (spec §7)');
  const segs = geneInfoRunSegments(runFromParams(grch.params), { genome: GR, file: null, hosted: true });
  const fp = segs.find((s) => s.text === 'aaaaaaaa');
  ok(fp && fp.muted && fp.mono && fp.title === `Fingerprint ${ENS}`, 'the fingerprint muted, the full sha256 in its tooltip');
  eq(rowParams(step, pf.params), `3D7 · ${pfFile} · cccccccc · PlasmoDB 72 (aligned to PlasmoDB 68) · 3 columns · 212 renamed · 9 ambiguous · 20 unknown`, 'a dropped file: name and fingerprint, then " · PlasmoDB 72"');
  ok(rowParamSegments(step, pf.params).find((s) => s.text === pfFile)?.mono, 'the file name in mono');
  const same = run({ sha: PF, file: pfFile, aliSha: PFA, ali: pfAli, genome: 'Pfalciparum3D7', genes: 'genome_3D7', release: '72', counts: { same: 5720, renamed: 0, ambiguous: 0, unknown: 0 } });
  eq(rowParams(step, same.params), `3D7 · ${pfFile} · cccccccc · PlasmoDB 72 · 3 columns · all 5,720 IDs same`, 'all Same; no "(aligned to …)" when unset');
  const zero = run({ sha: PF, file: pfFile, aliSha: PFA, ali: pfAli, genome: 'Pfalciparum3D7', genes: 'genome_3D7', aligned: 'PlasmoDB 68', release: '72', counts: { same: 5700, renamed: 20, ambiguous: 0, unknown: 0 } });
  eq(rowParams(step, zero.params), `3D7 · ${pfFile} · cccccccc · PlasmoDB 72 (aligned to PlasmoDB 68) · 3 columns · 20 renamed`, 'zero parts left out; an aligned release recorded with its source as is');
  const other = run({ sha: PF, file: pfFile, aliSha: PF71, ali: 'PlasmoDB-71_Pfalciparum3D7_GeneAliases.txt', aliRelease: '71', genome: 'Pfalciparum3D7', genes: 'genome_3D7', release: '72', counts: { same: 5700, renamed: 20, ambiguous: 0, unknown: 0 } });
  eq(rowParams(step, other.params), `3D7 · ${pfFile} · cccccccc · PlasmoDB 72 · 3 columns · aliases PlasmoDB-71_Pfalciparum3D7_GeneAliases.txt · 20 renamed`, 'aliases from another release: " · aliases <file>" (mono)');
  ok(rowParamSegments(step, other.params).find((s) => s.text === 'PlasmoDB-71_Pfalciparum3D7_GeneAliases.txt')?.mono, 'the aliases file in mono');
  const none = run({ sha: PF, file: pfFile, genome: 'Pfalciparum3D7', genes: null, release: '72', noAliases: true, counts: { same: 5700, renamed: 0, ambiguous: 0, unknown: 20 } });
  eq(rowParams(step, none.params), `3D7 · ${pfFile} · cccccccc · PlasmoDB 72 · 3 columns · no aliases · 20 unknown`, 'no alias table on record: " · no aliases"');
  const all = run({ sha: PF, file: pfFile, aliSha: PFA, ali: pfAli, genome: 'default', genes: null, release: '72', counts: { same: 5700, renamed: 1, ambiguous: 0, unknown: 0 } });
  eq(rowParams(step, all.params), `${pfFile} · cccccccc · PlasmoDB 72 · 3 columns · 1 renamed`, 'All genes: no genome part');
  eq(rowParams(step, legacy.params), 'TGME49_genes.tsv · eeeeeeee · 3 columns · 18,204 of 20,113 matched', 'an earlier plain-table entry: unchanged');
  eq(rowParams('Attach gene info', { ...grch.params, provenance: undefined, path_sha256: OLD, path_file: 'x.tsv', path: lib(OLD, 'x.tsv') }), 'x.tsv · eeeeeeee · 5 columns · 59,841 of 59,886 matched', 'a run without provenance (no alias table): the plain-table line');
  // sclab dev114: genome= runs record n_tagged / n_conflict; gene_id_targets and gene_genome are no chosen columns
  const tag = (e, nTagged, nConflict) => ({ ...e, params: { ...e.params, genes: null, genome: e.params.provenance.genome, added: [...e.params.added, 'gene_id_targets', 'gene_genome'], provenance: { ...e.params.provenance, n_tagged: nTagged, n_conflict: nConflict } } });
  eq(rowParams(step, tag(pf, 5720, 4).params), `3D7 · ${pfFile} · cccccccc · PlasmoDB 72 (aligned to PlasmoDB 68) · 3 columns · 5,720 tagged · 4 conflicts · 212 renamed · 9 ambiguous · 20 unknown`, 'a genome run: "5,720 tagged · 4 conflicts" (Genes per genome)');
  eq(rowParams(step, tag(pf, 5720, 0).params), `3D7 · ${pfFile} · cccccccc · PlasmoDB 72 (aligned to PlasmoDB 68) · 3 columns · 5,720 tagged · 212 renamed · 9 ambiguous · 20 unknown`, 'no conflicts: left out');
  eq(rowParams(step, tag(none, 5720, 1).params), `3D7 · ${pfFile} · cccccccc · PlasmoDB 72 · 3 columns · no aliases · 5,720 tagged · 1 conflict · 20 unknown`, 'one conflict; no aliases');
  const noCounts = tag(none, 5700, 0);
  delete noCounts.params.provenance.status_counts;
  eq(rowParams(step, noCounts.params), `3D7 · ${pfFile} · cccccccc · PlasmoDB 72 · 3 columns · no aliases · 5,700 tagged`, 'a genome run without aliases: no status counts');
  eq([taggedText({ tagged: null, conflicts: null }), taggedText({ tagged: 0, conflicts: 2 }), taggedText({ tagged: 1234, conflicts: 5678 })], ['', '0 tagged · 2 conflicts', '1,234 tagged · 5,678 conflicts'], 'taggedText: none recorded; en-US grouping');
  eq([runFromParams(tag(pf, 9, 1).params)].map((r) => [r.only, r.tagged, r.conflicts]), [['Pfalciparum3D7', 9, 1]], 'a run\'s genome param and tagged counts');
  eq([runFromParams(pf.params)].map((r) => [r.only, r.tagged, r.conflicts]), [[null, null, null]], 'dev113 runs: none');
  section('History lines');
}

// ================================================================ the runs of one job: pair rows, group label
{
  const h = [legacy, grch, pf];
  const marked = (i) => i === 2;
  eq([0, 1, 2].map((i) => isGeneInfoPair(h, i, marked)), [false, false, true], 'the job\'s second genome is a pair of the first');
  eq(geneInfoGroupLabel(h, 1, marked, 'Attach gene info', short), 'Attach gene info · GRCh38, 3D7', 'group label on the first');
  eq(geneInfoGroupLabel(h, 2, marked, 'Attach gene info', short), 'Attach gene info · GRCh38, 3D7', 'and on the second');
  eq(geneInfoGroupLabel(h, 0, marked, 'Attach gene info', short), '', 'an entry of another job: none');
  const bare = (e) => ({ ...e, params: { ...e.params, provenance: undefined, aliases: null } });
  eq(geneInfoGroupLabel([bare(grch), bare(pf)], 1, (i) => i === 1, 'Attach gene info', short), 'Attach gene info · Ensembl 116, PlasmoDB 72', 'runs without an alias table: their releases');
  eq(isGeneInfoPair(h, 2, () => false), false, 'two runs not of one job (not marked): no pair');
  eq(isGeneInfoPair([grch, { ...pf, status: 'failed' }], 1, () => true), false, 'a failed run is no pair');
  // through steps (History & tables reads steps.paired / steps.groupOf)
  dataset.summary = { ...dataset.summary, history: [...dataset.summary.history, legacy, grch, pf] };
  const at = dataset.summary.history.length - 1;
  steps.pairs = { [at]: true };
  eq([steps.paired(at - 1), steps.paired(at)], [false, true], 'steps.paired: the job\'s later genome');
  eq([steps.groupOf(at - 1), steps.groupOf(at)], ['Attach gene info · GRCh38, 3D7', 'Attach gene info · GRCh38, 3D7'], 'steps.groupOf');
  eq(steps.groupOf(at - 2), '', 'the earlier entry: no group');
  section('pair rows, group label');
}

// ================================================================ records, Info › Alignment › Gene info, About
{
  const h = [legacy, grch, pf];
  eq(geneInfoRuns(h).length, 3, 'every successful run');
  eq(latestByGenome(h).map((r) => r.genome), ['Homo_sapiens.GRCh38', 'Pfalciparum3D7'], 'the latest per genome (a plain table left out)');
  {
    // sclab dev114: genome= runs (genes null) don't replace the other genomes; a genome run without aliases (no status
    // counts) is kept with its provenance (Mockups h)
    const byGenome = (e, extra = {}) => ({ ...e, params: { ...e.params, genes: null, genome: e.params.provenance.genome, ...extra } });
    const pfNoAli = byGenome(pf, { aliases: null, provenance: { ...pf.params.provenance, aliases: null, status_counts: undefined, n_tagged: 5700, n_conflict: 0 } });
    eq(latestByGenome([byGenome(grch), byGenome(pf)]).map((r) => r.genome), ['Homo_sapiens.GRCh38', 'Pfalciparum3D7'], 'genome runs: one per genome, none replaces another');
    eq(latestByGenome([byGenome(grch), pfNoAli]).map((r) => [r.genome, r.counts]), [['Homo_sapiens.GRCh38', grch.params.provenance.status_counts], ['Pfalciparum3D7', null]], 'a genome run without aliases: kept, no counts (provenance doesn\'t depend on aliases)');
    const noAliRows = geneInfoInfoRows(latestByGenome([byGenome(grch), pfNoAli]), short);
    eq([noAliRows[1].aliases, noAliRows[1].counts, noAliRows[1].fold, noAliRows[1].geneInfo.text], [null, null, '', 'PlasmoDB 72'], 'Info › Gene info: the run without aliases listed (Aliases "—", no counts)');
    const noAliHtml = clean(render(GeneInfoRow, { props: { runs: latestByGenome([byGenome(grch), pfNoAli]), open: true } }).body);
    eq((noAliHtml.match(/<span class="muted">—<\/span>/g) ?? []).length >= 1 && /PlasmoDB 72/.test(noAliHtml), true, 'the Info table renders it: Gene info, Aliases "—"');
    const all = { ...grch, params: { ...grch.params, genes: null, provenance: { ...grch.params.provenance, genome: 'default' } } };
    eq(latestByGenome([byGenome(grch), byGenome(pf), all]).map((r) => r.genome), ['default'], 'a run on all genes (no genes, no genome) replaces every earlier one');
  }
  const rows = geneInfoInfoRows(latestByGenome(h), short);
  eq(rows.map((r) => [r.genome, r.aligned, r.geneInfo.text, r.aliases?.text, r.counts?.renamed, r.fold]), [
    ['GRCh38', 'Ensembl 110', 'Ensembl 116', 'Ensembl 116', 201, '201 renamed · 4 ambiguous · 41 unknown'],
    ['3D7', 'PlasmoDB 68', 'PlasmoDB 72', 'PlasmoDB 72', 212, '212 renamed · 9 ambiguous · 20 unknown'],
  ], 'Info rows: Genome · Aligned to · Gene info · Aliases · counts; the fold line under 760 px');
  const odd = run({ sha: OLD, file: 'my_genes.tsv', aliSha: PFA, ali: pfAli, genome: 'Pfalciparum3D7', genes: 'g', release: null, counts: { same: 1, renamed: 0, ambiguous: 0, unknown: 0 }, noAliases: true });
  const r2 = geneInfoInfoRows([runFromParams(odd.params)], short)[0];
  eq([r2.geneInfo, r2.aliases, r2.aligned], [{ text: 'my_genes.tsv', mono: true, title: 'my_genes.tsv · eeeeeeee' }, null, ''], 'a file without a release: its name in mono, name and fingerprint as tooltip; no aliases: null ("—")');
  eq(attachedLine(latestByGenome(h), new Date('2026-12-31T00:00:00Z')), 'Attached Dec 30', '"Attached Dec 30"');
  eq(attachedLine(latestByGenome(h), new Date('2027-02-01T00:00:00Z')), 'Attached Dec 30, 2026', 'another year: with the year');
  eq(aboutGeneInfo(latestByGenome(h)), 'Gene info · Ensembl 116 · PlasmoDB 72', 'About: one line');
  eq(aboutGeneInfo([]), '', 'About: nothing attached, no line');

  const html = clean(render(GeneInfoRow, { props: { runs: latestByGenome(h), open: true } }).body);
  for (const t of ['Genome', 'Aligned to', 'Gene info', 'Aliases', 'Renamed', 'Ambiguous', 'Unknown', 'GRCh38', 'Ensembl 110', 'Ensembl 116', '3D7', 'PlasmoDB 68', 'PlasmoDB 72', '>201<', '>41<', '>212<']) has(html, t, `Info table: ${t}`);
  has(html, '201 renamed · 4 ambiguous · 41 unknown', 'the folded line (shown under 760 px)');
  has(html, 'data-gi-fold', 'fold rows marked');
  has(html, 'Attached Dec 30', 'the attached line');
  has(html, 'data-gi-attach', 'the link on the open dataset');
  has(html, '>Attach gene info</button>', 'link text');
  const closed = clean(render(GeneInfoRow, { props: { runs: latestByGenome(h), open: false } }).body);
  has(closed, 'Attached Dec 30', 'a dataset not open: its record');
  hasnt(closed, 'data-gi-attach', 'no link for a dataset not open');
  const empty = clean(render(GeneInfoRow, { props: { runs: [], open: true } }).body);
  has(empty, 'Not attached', '"Not attached"');
  has(empty, 'data-gi-attach', 'with the link');
  hasnt(empty, '<table', 'no table');
  hasnt(clean(render(GeneInfoRow, { props: { runs: [], open: false } }).body), 'data-gi-attach', 'not attached, not open: no link');

  eq(writesOf(grch), ['var:symbol', 'var:biotype', 'var:description', 'var:gene_id_current', 'var:gene_id_status'], 'Columns panel: Attach gene info wrote these (gene_id_current, gene_id_status too)');
  section('Info, About, Columns');
}

// ================================================================ the replay
{
  eq(missingRelease(pf.params, PF), 'PlasmoDB 72', 'the missing gene info file\'s release');
  eq(missingRelease(grch.params, ENSA), 'Ensembl 116', 'the missing alias table\'s release');
  eq(missingRelease(grch.params, OLD), '', 'a file the run did not read: none');
  eq(REPLAY_DL_TEXT.notInFiles('Attach gene info', 'Ensembl 116'), "Replay stopped at Attach gene info · Ensembl 116 isn't in Files", 'the stop line (spec §6)');
  eq(await replayDownloadFor(pf, { name: pfFile, status: 'missing', sha256: PF }), null, 'no downloader registered: the usual family');

  // a fake backend: the 3D7 table is not in Files until Download has it
  const have = new Set([ENS, ENSA, PFA]);
  const replayed = [];
  const b = {
    async call(m, p) {
      if (m === 'files.resolve') return have.has(p.sha256) ? { status: 'ok', path: `/files/${p.sha256}/${p.name}`, file: null } : { status: 'missing', path: null, file: null };
      if (m === 'session.replay') {
        replayed.push(p.entries[0].params.genes);
        return { ...dataset.summary, history: [...dataset.summary.history, p.entries[0]] };
      }
      throw new Error(m);
    },
  };
  const asked = [];
  replayDownloaders.attach_gene_info = (m) => {
    asked.push([m.name, m.sha256, m.what]);
    return m.sha256 === PF ? async () => void have.add(PF) : null;
  };
  eq(await replayDownloadFor(grch, { name: pfFile, status: 'changed', sha256: PF }), null, 'a changed file: no Download');
  const dl = await replayDownloadFor(pf, { name: pfFile, status: 'missing', sha256: PF });
  eq(dl?.what, 'PlasmoDB 72', 'a hosted file not in Files: Download offered');
  eq(asked.at(-1), [pfFile, PF, 'PlasmoDB 72'], 'the downloader gets the file, its fingerprint and release');

  toasts.msgs = [];
  let done = 0;
  await replayGoOn(b, [grch, pf], { label: () => 'Attach gene info', done: () => void done++ });
  eq(replayed, ['genome_GRCh38'], 'GRCh38 replayed, then stopped at 3D7');
  const t = toasts.msgs.at(-1);
  eq([t.kind, t.text, t.act?.label], ['warning', "Replay stopped at Attach gene info · PlasmoDB 72 isn't in Files", 'Download'], 'the toast and its Download');
  eq(done, 1, 'done once at the stop');
  t.act.run();
  await until(() => replayed.length === 2, 'Download, then the replay goes on');
  eq(replayed, ['genome_GRCh38', 'genome_3D7'], 'after Download: 3D7 replayed');
  ok(have.has(PF), 'the table is in Files');
  await until(() => done === 2, 'done after the rest');

  // not hosted any more: the downloader says null → the usual family
  have.delete(PF);
  replayDownloaders.attach_gene_info = () => null;
  replayed.length = 0;
  await replayGoOn(b, [pf], { label: () => 'Attach gene info', done: () => {} });
  eq(toasts.msgs.at(-1).text, `Replay stopped at Attach gene info · ${pfFile} missing`, 'not hosted any more: "<file> missing"');
  eq(toasts.msgs.at(-1).act, null, 'no Download');
  delete replayDownloaders.attach_gene_info;

  // sclab's refusal of a recorded alias table (AttachGeneInfo.file_problem) in the family's words
  const head = 'Cannot replay the loaded history here, nothing was applied:\nstep 3 (Attach Gene Info): ';
  eq(replayRefusal(`${head}The gene alias table '/files/${PFA}/${pfAli}' (1204 rows) cannot be read: FileNotFoundError: no such file`), `${pfAli} missing`, 'alias table unreadable: "<file> missing"');
  eq(replayRefusal(`${head}The gene alias table 'PlasmoDB-72_Pfalciparum3D7' (1204 rows) changed: sha 1, recorded 2`), 'PlasmoDB-72_Pfalciparum3D7 changed', 'alias table changed: "<file> changed"');
  eq(aliasRefusal('something else'), null, 'any other error: none');
  section('replay');
}

console.log(`test-gene-info-records: ${n} checks passed`);
process.exit(0);
