// The Datasets and Files pages' pure model (src/lib/pages.ts; docs/contracts/datasets-files-pages.md), in node, synthetic
// files only: kind names, the "Used by" summary, the filter field and chips (options, values), every Group by, sorting
// (empty values last, the second click), the rows (group headers with counts, collapsed groups), the virtualized
// window, the Saved column's states and Duplicate's memory threshold (80 %) and copy names.
//
//   node scripts/test-pages.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'pages-'));
await build({ configFile: false, root, logLevel: 'warn', build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/pages.entry.ts'), formats: ['es'], fileName: 'pages' } } });
const P = await import(pathToFileURL(join(out, 'pages.js')).href);

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const NB = '\u00a0';
const sha = (c) => c.repeat(64);
const lib = (name, kind, c, extra = {}) => ({ name, kind, size: 1000, sha256: sha(c), added: '2026-12-01T12:00:00Z', used_by: [], path: `/files/${sha(c)}/${name}`, ...extra });
const srv = (path, c = null, extra = {}) => ({ path, name: path.split('/').pop(), size: 2000, modified: '2026-12-05T12:00:00Z', sha256: c ? sha(c) : null, store: false, ...extra });
const STEPS = [
  { name: 'attach_metadata', label: 'Attach Metadata', kinds: ['table'] },
  { name: 'attach_gene_info', label: 'Attach gene info', kinds: ['gene_table'] },
  { name: 'sctype', label: 'scType', kinds: ['markers', 'gene_sets'] },
];
const use = (label, dataset = 'pbmc-12k') => ({ dataset, step: label, slot: null, label });

// ================================================================ kind names
{
  eq(Object.values(P.KIND_NAMES), ['Dataset (.h5ad)', '10x matrix', 'Gene annotation (GFF/GTF)', 'Table', 'Gene table', 'Gene set', 'Markers', 'Model', 'Workflow', 'Other'], 'the kind names, in order');
  const k = (name, kind) => P.KIND_NAMES[P.pageKind(name, kind)];
  eq(k('pbmc.h5ad', 'reference'), 'Dataset (.h5ad)', '.h5ad');
  eq(k('atlas.zarr', 'reference'), 'Dataset (.h5ad)', 'a .zarr store: a dataset');
  eq(k('matrix.mtx.gz', 'other'), '10x matrix', '.mtx.gz');
  eq(k('barcodes.tsv.gz', 'table'), '10x matrix', 'barcodes.tsv.gz');
  eq(k('filtered_feature_bc_matrix.h5', 'reference'), '10x matrix', '10x .h5');
  eq(k('toxo.gff', 'other'), 'Gene annotation (GFF/GTF)', '.gff');
  eq(k('genes.gtf.gz', 'gene_table'), 'Gene annotation (GFF/GTF)', '.gtf.gz, whatever the library kind');
  eq(k('meta.csv', 'table'), 'Table', 'a table');
  eq(k('TGME49_genes.tsv', 'gene_table'), 'Gene table', 'a gene table');
  eq(k('sets.gmt', 'gene_sets'), 'Gene set', 'gene sets');
  eq(k('markers.csv', 'markers'), 'Markers', 'markers');
  eq(k('model.pkl', 'model'), 'Model', 'a model');
  eq(k('standard.toml', 'other'), 'Workflow', 'a workflow');
  eq(k('notes.pdf', 'other'), 'Other', 'other');
  console.log('ok kind names');
}

// ================================================================ items, Used by, filters, chips
const browser = [
  lib('meta.csv', 'table', 'a', { used_by: [use('Attach Metadata'), use('Attach Metadata', 'bladder')] }),
  lib('markers.csv', 'markers', 'b', { organisms: ['GRCm39'], used_by: [use('scType')] }),
  lib('sets.gmt', 'gene_sets', 'c', { organisms: ['GRCh38', 'GRCm39'] }),
  lib('model.pkl', 'model', 'd'),
  lib('TGME49_genes.tsv', 'gene_table', 'e', { organisms: ['ME49'], size: 5000, meta: { source: { name: 'toxo.gff', sha256: sha('f'), feature: 'gene', id_from: 'ID', columns: [], location: false } } }),
];
const server = [srv('meta.csv', 'a'), srv('data/toxo.gff', 'f'), srv('data/deep/pbmc.h5ad', null, { size: 9000 })];
const items = P.mergeItems({ browser, server, steps: STEPS, srvTags: { 'data/toxo.gff': ['ME49'] } });
const notes = { [`sha:${sha('a')}`]: 'Barcodes from run 2' };
const page = items.map((it) => P.pageItem(it, notes[it.key] ?? '', {}));
const by = (name) => page.find((p) => p.it.name === name);
{
  eq(page.map((p) => p.it.name), ['meta.csv', 'markers.csv', 'sets.gmt', 'model.pkl', 'TGME49_genes.tsv', 'toxo.gff', 'pbmc.h5ad'], 'the page items (both locations merged)');
  eq(by('meta.csv').it.locations, ['browser', 'server'], 'meta.csv on both');
  eq(by('meta.csv').modified, '2026-12-05T12:00:00Z', 'modified: the latest of its copies');
  eq(by('model.pkl').modified, '2026-12-01T12:00:00Z', "modified: a library file's added");
  eq(P.fmtModified(by('model.pkl').modified), 'Dec 1, 2026', 'Modified as a date');
  eq(by('TGME49_genes.tsv').organisms, ['toxoplasma'], 'organism derived from the genome');
  eq(by('sets.gmt').organisms, ['human', 'mouse'], 'organisms of two genomes');
  eq(by('TGME49_genes.tsv').madeFrom, 'toxo.gff', 'Made from');
  eq(by('meta.csv').notes, 'Barcodes from run 2', 'notes');

  // Used by: "Attach Metadata +1"
  eq(P.usedBySummary(by('meta.csv').it.used), 'Attach Metadata +1', 'Used by: the latest, +1');
  eq(P.usedBySummary(by('markers.csv').it.used), 'scType', 'Used by: one');
  eq(P.usedBySummary(by('model.pkl').it.used), '', 'Used by: none');
  eq(P.usedBySummary([use('A'), use('B'), use('C')]), 'C +2', 'Used by: the latest of three, +2');

  // the filter field: name, notes, tags
  const f = (patch) => page.filter((p) => P.matches(p, { ...P.NO_FILTERS, ...patch })).map((p) => p.it.name);
  eq(f({ text: 'META' }), ['meta.csv'], 'filter: the name, case-insensitive');
  eq(f({ text: 'run 2' }), ['meta.csv'], 'filter: the notes');
  eq(f({ text: 'me49' }), ['TGME49_genes.tsv', 'toxo.gff'], 'filter: the tags (and a name)');
  eq(f({ text: 'grcm39 gmt' }), ['sets.gmt'], 'filter: every word');
  eq(f({ text: '  ' }).length, 7, 'filter: blank matches all');
  // chips
  eq(f({ genome: 'GRCm39' }), ['markers.csv', 'sets.gmt'], 'chip Genome');
  eq(f({ genome: 'No genome' }), ['meta.csv', 'model.pkl', 'pbmc.h5ad'], 'chip Genome: No genome');
  eq(f({ kind: 'annotation' }), ['toxo.gff'], 'chip Kind');
  eq(f({ location: 'server' }), ['meta.csv', 'toxo.gff', 'pbmc.h5ad'], 'chip Location: Server');
  eq(f({ location: 'browser', kind: 'table' }), ['meta.csv'], 'two chips');
  eq(f({ usedBy: 'scType' }), ['markers.csv'], 'chip Used by');
  eq(f({ usedBy: 'Not used' }).length, 5, 'chip Used by: Not used');
  eq(P.anyFilter(P.NO_FILTERS), false, 'no filter');
  eq(P.anyFilter({ ...P.NO_FILTERS, kind: 'model' }), true, 'a chip is a filter');
  eq(P.chipOptions(page, 'genome'), ['GRCh38', 'GRCm39', 'ME49', 'No genome'], 'Genome options: presets first, No genome last');
  eq(P.chipOptions(page, 'kind'), ['dataset', 'annotation', 'table', 'gene_table', 'gene_set', 'markers', 'model'], 'Kind options in order');
  eq(P.chipOptions(page, 'location'), ['browser', 'server'], 'Location options');
  eq(P.chipOptions(page, 'usedBy'), ['Attach Metadata', 'scType', 'Not used'], 'Used by options');
  eq(P.FP_TEXT.chipOn('genome', 'ME49'), 'Genome: ME49', 'an active chip: "Genome: ME49"');
  eq(P.FP_TEXT.chipOn('kind', P.chipValueText('kind', 'annotation')), 'Kind: Gene annotation (GFF/GTF)', 'an active Kind chip');
  eq(P.chipValueText('location', 'browser'), 'This browser', 'location value');
  eq(P.chipValueText('location', 'server'), 'Server', 'location value: Server');
  // delete confirm: only the locations involved
  eq(P.FP_TEXT.deleteConfirm(3, ['browser', 'server']), `Delete 3${NB}files? · they're removed from this browser and the server`, 'delete confirm: both');
  eq(P.FP_TEXT.deleteConfirm(1, ['server']), `Delete 1${NB}file? · they're removed from the server`, 'delete confirm: the server only');
  eq(P.FP_TEXT.madeFrom('toxo.gff'), 'Made from toxo.gff · Make gene table', 'Made from');
  eq(P.FP_TEXT.selected(3), '3 selected', 'bulk: 3 selected');
  eq(P.splitName('mouse_markers_for_clusters.csv'), ['mouse_markers_for_clus', 'ters.csv'], 'middle truncation: the end kept');
  console.log('ok items, Used by, filters, chips');
}

// ================================================================ grouping
{
  const g = (b) => P.groupItems(page, b, {}, STEPS).map((x) => [x.label, x.items.map((p) => p.it.name)]);
  eq(
    g('purpose'),
    [
      ['Cell metadata', ['meta.csv']],
      ['Gene sets and markers', ['markers.csv', 'sets.gmt']],
      ['Reference datasets', ['pbmc.h5ad']],
      ['Models', ['model.pkl']],
      ['Gene info', ['TGME49_genes.tsv']],
      ['Other', ['toxo.gff']],
    ],
    "What it's for",
  );
  eq(g('kind').map(([l]) => l), ['Dataset (.h5ad)', 'Gene annotation (GFF/GTF)', 'Table', 'Gene table', 'Gene set', 'Markers', 'Model'], 'Kind: by kind name, in order');
  eq(
    g('genome'),
    [
      ['GRCh38', ['sets.gmt']],
      ['GRCm39', ['markers.csv', 'sets.gmt']],
      ['ME49', ['TGME49_genes.tsv', 'toxo.gff']],
      ['No genome', ['meta.csv', 'model.pkl', 'pbmc.h5ad']],
    ],
    'Genome: a file under each of its genomes, untagged last',
  );
  eq(g('organism').map(([l, f]) => [l, f.length]), [['human', 1], ['mouse', 2], ['toxoplasma', 2], ['No genome', 3]], 'Organism');
  eq(g('step').map(([l]) => l), ['Attach Metadata', 'Attach gene info', 'scType', 'No step'], 'Step: the steps that take a kind, then No step');
  eq(
    g('location'),
    [
      ['This browser', ['meta.csv', 'markers.csv', 'sets.gmt', 'model.pkl', 'TGME49_genes.tsv']],
      ['Server', ['meta.csv', 'toxo.gff', 'pbmc.h5ad']],
    ],
    'Location: a file on both in both',
  );
  eq(P.groupItems(page, 'none').map((x) => [x.id, x.items.length]), [['all', 7]], 'None: one group');
  eq(P.PAGE_GROUP_BYS.map((b) => P.FP_TEXT.groupLabels[b]), ["What it's for", 'Kind', 'Genome', 'Organism', 'Step', 'Location', 'None'], 'Group by labels in order');
  eq(P.DEFAULT_PAGE_GROUP, 'purpose', "What it's for is the default");
  console.log('ok grouping');
}

// ================================================================ sorting
{
  const s = (key, desc = false) => P.sortItems(page, { key, desc }).map((p) => p.it.name);
  eq(s('name'), ['markers.csv', 'meta.csv', 'model.pkl', 'pbmc.h5ad', 'sets.gmt', 'TGME49_genes.tsv', 'toxo.gff'], 'by name, case-insensitive');
  eq(s('name', true)[0], 'toxo.gff', 'by name, descending');
  eq(s('size', true).slice(0, 2), ['pbmc.h5ad', 'TGME49_genes.tsv'], 'by size, largest first');
  eq(s('genome').slice(-3), ['meta.csv', 'model.pkl', 'pbmc.h5ad'], 'empty genomes last');
  eq(s('genome', true).slice(-3), ['meta.csv', 'model.pkl', 'pbmc.h5ad'], 'empty genomes last, descending too');
  eq(s('kind')[0], 'pbmc.h5ad', 'by kind: in kind order');
  eq(s('location'), ['markers.csv', 'model.pkl', 'sets.gmt', 'TGME49_genes.tsv', 'meta.csv', 'pbmc.h5ad', 'toxo.gff'], 'by location: this browser, both, server');
  eq(s('used').slice(0, 2), ['meta.csv', 'markers.csv'], 'by Used by');
  eq(s('modified', true).slice(0, 3), ['meta.csv', 'pbmc.h5ad', 'toxo.gff'], 'by modified, newest first');
  eq(s('notes')[0], 'meta.csv', 'by notes: files with notes first');
  eq(P.nextSort({ key: 'name', desc: false }, 'name'), { key: 'name', desc: true }, 'a second click: the other way');
  eq(P.nextSort({ key: 'name', desc: false }, 'size'), { key: 'size', desc: true }, 'size starts largest first');
  eq(P.nextSort({ key: 'size', desc: true }, 'kind'), { key: 'kind', desc: false }, 'kind starts ascending');
  console.log('ok sorting');
}

// ================================================================ rows and the window
{
  const rows = P.pageRows(page, { filters: P.NO_FILTERS, groupBy: 'purpose', sort: P.DEFAULT_SORT, collapsed: ['sets'] });
  eq(
    rows.filter((r) => r.type === 'group').map((r) => [r.label, r.count, r.collapsed]),
    [
      ['Cell metadata', 1, false],
      ['Gene sets and markers', 2, true],
      ['Reference datasets', 1, false],
      ['Models', 1, false],
      ['Gene info', 1, false],
      ['Other', 1, false],
    ],
    'group rows with counts, one collapsed',
  );
  eq(rows.filter((r) => r.type === 'file').map((r) => r.p.it.name), ['meta.csv', 'pbmc.h5ad', 'model.pkl', 'TGME49_genes.tsv', 'toxo.gff'], 'a collapsed group hides its files');
  const flat = P.pageRows(page, { filters: { ...P.NO_FILTERS, text: 'csv' }, groupBy: 'none', sort: P.DEFAULT_SORT });
  eq(flat.map((r) => [r.type, r.p.it.name]), [['file', 'markers.csv'], ['file', 'meta.csv']], 'None: no group rows; filtered');
  eq(P.pageRows(page, { filters: { ...P.NO_FILTERS, text: 'zzz' }, groupBy: 'purpose', sort: P.DEFAULT_SORT }), [], 'no match: no rows');
  // the window: 1000 rows of 32 px in a 320 px view
  eq(P.windowRows(1000, 32, 0, 320, 8), { start: 0, end: 19, padTop: 0, padBottom: 981 * 32 }, 'the top: 11 rows + 8 overscan');
  const w = P.windowRows(1000, 32, 3200, 320, 8);
  eq([w.start, w.end, w.padTop, w.padBottom], [92, 119, 92 * 32, (1000 - 119) * 32], 'scrolled to row 100');
  eq(P.windowRows(1000, 32, 1e9, 320, 8).end, 1000, 'past the end: clamped');
  eq(P.windowRows(5, 32, 0, 320), { start: 0, end: 5, padTop: 0, padBottom: 0 }, 'few rows: all of them');
  console.log('ok rows and the window');
}

// ================================================================ Datasets page: Saved, Duplicate
{
  const now = Date.parse('2026-12-19T12:00:00Z');
  eq(P.savedState('Saved', now - 2 * 3600e3, now), { text: `2${NB}h ago`, warn: false }, 'Saved: "2 h ago"');
  eq(P.savedState('', now - 5 * 60e3, now), { text: `5${NB}min ago`, warn: false }, 'Saved and clean: "5 min ago"');
  eq(P.savedState('Modified', now - 2 * 3600e3, now), { text: 'Unsaved changes', warn: true }, 'changed since: amber "Unsaved changes"');
  eq(P.savedState('Modified', null, now), { text: 'Unsaved changes', warn: true }, 'never saved, changed');
  eq(P.savedState('', null, now), { text: 'Never', warn: false }, 'never saved: "Never"');
  const GB = 1e9;
  eq(P.duplicateCheck(2.1 * GB, 4 * GB, 1.4 * GB), { ask: true, after: 3.5 * GB }, 'over 80 %: asks (3.5 of 4.0)');
  eq(P.duplicateCheck(1.0 * GB, 4 * GB, 1.4 * GB), { ask: false, after: 2.4 * GB }, 'under 80 %: no ask');
  eq(P.duplicateCheck(1.8 * GB, 4 * GB, 1.4 * GB).ask, false, 'exactly 80 %: no ask');
  eq(P.duplicateCheck(1.81 * GB, 4 * GB, 1.4 * GB).ask, true, 'just over 80 %: asks');
  eq(P.duplicateCheck(null, 4 * GB, 1.4 * GB), { ask: false, after: null }, 'use unknown: no ask');
  eq(P.duplicateCheck(2 * GB, null, 1.4 * GB), { ask: false, after: null }, 'limit unknown: no ask');
  eq(P.DS_TEXT.dupConfirm('pbmc-12k', 1.4 * GB, 3.5 * GB, 4 * GB), `Duplicate pbmc-12k? · uses about 1.4${NB}GB · 3.5 of 4.0${NB}GB after`, 'the confirm line');
  eq(P.DS_TEXT.duplicated('pbmc-12k copy'), 'Duplicated as pbmc-12k copy', 'the toast');
  eq(P.copyName('pbmc-12k', ['pbmc-12k']), 'pbmc-12k copy', 'copy name');
  eq(P.copyName('pbmc-12k', ['pbmc-12k', 'PBMC-12k copy']), 'pbmc-12k copy (2)', 'copy name taken: copy (2)');
  eq(P.DS_TEXT.fingerprint('3f2a' + '0'.repeat(56) + '9c1d'), 'Fingerprint 3f2a…9c1d', 'Fingerprint 3f2a…9c1d');
  console.log('ok Datasets page: Saved, Duplicate');
}

console.log(`${n} checks passed`);
