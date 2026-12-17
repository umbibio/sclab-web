// The Files panel's model (src/lib/filesView.ts), pure, in node (synthetic files only): merging browser and server files
// by fingerprint (both locations, one item), kinds of server files, tags (browser confirmed, server sidecar, the guess),
// the steps that take a kind and the runs that used a file (Used by, Last used, used here); every grouping (what it's
// for, step, organism, genome, location as a folder tree, none), the Show filters and their count, the genome filter inside
// groups ("3 hidden" and dimmed rows), the default view.
//
//   node scripts/test-files-view.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'files-view-'));
await build({ configFile: false, root, logLevel: 'warn', build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/files-view.entry.ts'), formats: ['es'], fileName: 'view' } } });
const V = await import(pathToFileURL(join(out, 'view.js')).href);

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const sha = (c) => c.repeat(64);
const lib = (name, kind, c, extra = {}) => ({ name, kind, size: 1000, sha256: sha(c), added: '2026-12-01T00:00:00Z', used_by: [], path: `/files/${sha(c)}/${name}`, ...extra });
const srv = (path, c = null, extra = {}) => ({ path, name: path.split('/').pop(), size: 2000, modified: '2026-12-02T00:00:00Z', sha256: c ? sha(c) : null, store: false, ...extra });
const STEPS = [
  { name: 'attach_metadata', label: 'Attach Metadata', kinds: ['table'] },
  { name: 'sctype', label: 'scType', kinds: ['markers', 'gene_sets'] },
  { name: 'select', label: 'Select', kinds: ['table'] },
];
const browser = [
  lib('meta.csv', 'table', 'a', { used_by: [{ dataset: 'pbmc-12k', step: 'attach_metadata', slot: null, label: 'Attach Metadata' }] }),
  lib('markers.csv', 'markers', 'b', { organisms: ['GRCm39'] }),
  lib('sets.gmt', 'gene_sets', 'c'),
  lib('model.pkl', 'model', 'd'),
];
const server = [srv('meta.csv', 'a'), srv('data/other.csv', 'e'), srv('data/deep/pbmc.h5ad'), srv('atlas.zarr', null, { store: true, size: null }), srv('genes.gtf', 'f'), srv('notes.pdf', 'g')];
const guesses = {
  [`sha:${sha('c')}`]: [{ organism: 'human', genome: 'GRCh38', evidence: 'gene symbol case', confidence: 'low', assumed: true }],
  [V.srvGuessKey(server[1])]: [{ organism: 'rat', genome: 'mRatBN7.2', evidence: 'ENSRNOG gene IDs', confidence: 'medium', assumed: true }],
  // an organism without a preset genome: no tag
  [`sha:${sha('d')}`]: [{ organism: 'chicken', genome: null, evidence: 'ENSGALG gene IDs', confidence: 'medium' }],
};
const items = V.mergeItems({ browser, server, srvTags: { 'genes.gtf': ['GRCh38', 'GRCm39', 'myRef'] }, guessOf: (k) => guesses[k] ?? null, steps: STEPS, dataset: 'pbmc-12k', history: [{ sha256: sha('b'), label: 'scType' }] });
const by = (name) => items.find((i) => i.name === name);

// ---------------------------------------------------------------- items
eq(items.length, 9, 'meta.csv on both sides is one item');
eq([by('meta.csv').locations, by('meta.csv').folder, by('meta.csv').key], [['browser', 'server'], '', `sha:${sha('a')}`], 'merged by fingerprint');
eq(by('other.csv').locations, ['server'], 'a server-only file');
eq([by('other.csv').folder, by('pbmc.h5ad').folder, by('pbmc.h5ad').key], ['data', 'data/deep', 'srv:data/deep/pbmc.h5ad'], 'folders; no fingerprint: keyed by path');
eq([by('atlas.zarr').kind, by('pbmc.h5ad').kind, by('other.csv').kind, by('notes.pdf').kind], ['reference', 'reference', 'table', 'other'], 'server kinds (a store is a reference dataset)');
eq([by('markers.csv').tags, by('markers.csv').guess], [['GRCm39'], null], 'browser tags confirmed');
eq([by('sets.gmt').tags, by('sets.gmt').guess?.[0].evidence], [['GRCh38'], 'gene symbol case'], 'the guess shows as a suggestion');
eq([by('model.pkl').tags, by('model.pkl').guess], [[], null], 'a guess without a genome: no tag, no suggestion');
eq([by('other.csv').tags, by('genes.gtf').tags, by('genes.gtf').guess], [['mRatBN7.2'], ['GRCh38', 'GRCm39', 'myRef'], null], 'server: guess by its key; sidecar tags');
eq(by('meta.csv').steps.map((s) => s.name), ['attach_metadata', 'select'], 'steps that take a table');
eq(V.usedByText(by('meta.csv')), 'Used by Attach Metadata · Select', 'Used by …');
eq(V.lastUsedText(by('meta.csv')), 'Last used in pbmc-12k · Attach Metadata', 'Last used in …');
eq([V.usedByText(by('model.pkl')), V.lastUsedText(by('model.pkl')), V.rowTip(by('model.pkl'))], ['', '', ''], 'no users: no tooltip');
eq(V.rowTip(by('markers.csv')), 'Used by scType\nLast used in pbmc-12k · scType', 'History of the open dataset counts as a use');
eq(items.filter((i) => i.usedHere).map((i) => i.name), ['meta.csv', 'markers.csv'], 'used here');

const base = { groupBy: 'purpose', show: V.DEFAULT_SHOW, server: true, active: [], steps: STEPS };
const names = (g) => g.rows.map((r) => r.item?.name ?? `${r.folder.name}/`);
const summary = (v) => v.groups.map((g) => [g.label, names(g)]);

// ---------------------------------------------------------------- what it's for
let v = V.buildView(items, base);
eq(summary(v), [
  ['Cell metadata', ['meta.csv', 'other.csv']],
  ['Gene sets and markers', ['markers.csv', 'sets.gmt']],
  ['Reference datasets', ['atlas.zarr', 'pbmc.h5ad']],
  ['Models', ['model.pkl']],
  ['Other', ['genes.gtf', 'notes.pdf']],
], 'purpose: the order, empty groups hidden (Gene info), each file once');
eq([v.filtered, v.flat, v.groups[0].count], [0, false, 2], 'nothing filtered');
eq(V.PURPOSE.map(([, l]) => l), ['Cell metadata', 'Gene sets and markers', 'Reference datasets', 'Models', 'Gene info', 'Other'], 'the purpose groups');
eq(V.purposeOf('gene_table'), 'geneinfo', 'gene table: Gene info (reserved)');
eq(V.buildView(V.mergeItems({ browser: [lib('g.tsv', 'gene_table', 'h')], server: null }), { ...base, server: false }).groups.map((g) => g.label), ['Gene info'], 'a gene table');

// ---------------------------------------------------------------- step: a file under every step that takes it
v = V.buildView(items, { ...base, groupBy: 'step' });
eq(summary(v), [
  ['Attach Metadata', ['meta.csv', 'other.csv']],
  ['scType', ['markers.csv', 'sets.gmt']],
  ['Select', ['meta.csv', 'other.csv']],
  ['No step', ['atlas.zarr', 'genes.gtf', 'model.pkl', 'notes.pdf', 'pbmc.h5ad']],
], 'step: copies under each step');
eq(v.groups[0].rows[0].id === v.groups[2].rows[0].id, false, 'copies have their own row ids');
eq(v.groups[0].rows[0].item.key, v.groups[2].rows[0].item.key, 'and share the item key (hover highlights the others)');

// ---------------------------------------------------------------- organism
v = V.buildView(items, { ...base, groupBy: 'organism' });
eq(summary(v), [
  ['human', ['genes.gtf', 'sets.gmt']],
  ['mouse', ['genes.gtf', 'markers.csv']],
  ['rat', ['other.csv']],
  ['Other', ['genes.gtf']],
  ['No genome', ['atlas.zarr', 'meta.csv', 'model.pkl', 'notes.pdf', 'pbmc.h5ad']],
], 'organism: the genomes\' organisms in preset order, unknown ones under Other, untagged last');
v = V.buildView(items, { ...base, groupBy: 'organism', organisms: { myRef: 'axolotl' } });
eq(v.groups.map((g) => g.label), ['human', 'mouse', 'rat', 'axolotl', 'No genome'], 'a free-text genome\'s chosen organism');

// ---------------------------------------------------------------- genome
v = V.buildView(items, { ...base, groupBy: 'genome' });
eq(summary(v), [
  ['GRCh38', ['genes.gtf', 'sets.gmt']],
  ['GRCm39', ['genes.gtf', 'markers.csv']],
  ['mRatBN7.2', ['other.csv']],
  ['myRef', ['genes.gtf']],
  ['No genome', ['atlas.zarr', 'meta.csv', 'model.pkl', 'notes.pdf', 'pbmc.h5ad']],
], 'genome: presets order, then others, untagged last');

// ---------------------------------------------------------------- location: This browser; Server as a tree
const folders = [{ path: 'data', name: 'data', modified: '' }, { path: 'data/deep', name: 'deep', modified: '' }];
v = V.buildView(items, { ...base, groupBy: 'location', folders, opened: [] });
eq(summary(v), [
  ['This browser', ['markers.csv', 'meta.csv', 'model.pkl', 'sets.gmt']],
  ['Server', ['data/', 'atlas.zarr', 'genes.gtf', 'meta.csv', 'notes.pdf']],
], 'location: folders first, closed');
eq([v.groups[0].location, v.groups[1].location, v.groups[1].count], ['browser', 'server', 6], 'location groups');
v = V.buildView(items, { ...base, groupBy: 'location', folders, opened: ['data', 'data/deep'] });
eq(v.groups[1].rows.map((r) => [r.item?.name ?? r.folder.name, r.depth, r.open]), [['data', 0, true], ['deep', 1, true], ['pbmc.h5ad', 2, false], ['other.csv', 1, false], ['atlas.zarr', 0, false], ['genes.gtf', 0, false], ['meta.csv', 0, false], ['notes.pdf', 0, false]], 'open folders list what they hold');
eq(V.buildView(items, { ...base, groupBy: 'location', server: false }).groups.map((g) => g.label), ['This browser'], 'no server: no Server group');

// ---------------------------------------------------------------- none
v = V.buildView(items, { ...base, groupBy: 'none' });
eq([v.flat, v.groups.length, names(v.groups[0])], [true, 1, ['atlas.zarr', 'genes.gtf', 'markers.csv', 'meta.csv', 'model.pkl', 'notes.pdf', 'other.csv', 'pbmc.h5ad', 'sets.gmt']], 'none: flat, by name');

// ---------------------------------------------------------------- Show filters
v = V.buildView(items, { ...base, groupBy: 'none', show: { browser: true, server: false, usedHere: false } });
eq([names(v.groups[0]), v.filtered], [['markers.csv', 'meta.csv', 'model.pkl', 'sets.gmt'], 5], 'This browser only (meta.csv is on both)');
v = V.buildView(items, { ...base, groupBy: 'none', show: { browser: false, server: true, usedHere: false } });
eq([names(v.groups[0]).length, v.filtered], [6, 3], 'Server only');
v = V.buildView(items, { ...base, groupBy: 'none', show: { browser: true, server: true, usedHere: true } });
eq([names(v.groups[0]), v.filtered], [['markers.csv', 'meta.csv'], 7], 'only files used in this dataset');
v = V.buildView(items, { ...base, server: false, groupBy: 'none', show: { browser: true, server: true, usedHere: false } });
eq(names(v.groups[0]), ['markers.csv', 'meta.csv', 'model.pkl', 'sets.gmt'], 'no server connected: its files never show');
eq(V.buildView(items, { ...base, show: { browser: false, server: false, usedHere: false } }).groups, [], 'nothing shown: no groups');

// ---------------------------------------------------------------- the genome filter inside groups
v = V.buildView(items, { ...base, active: ['GRCh38'] });
const sets = v.groups.find((g) => g.id === 'sets');
eq([names(sets), sets.count, sets.hiddenCount, sets.showHidden], [['sets.gmt'], 2, 1, false], '"1 hidden": markers.csv (GRCm39)');
v = V.buildView(items, { ...base, active: ['GRCh38'], showHidden: { sets: true } });
eq(v.groups.find((g) => g.id === 'sets').rows.map((r) => [r.item.name, r.hidden]), [['markers.csv', true], ['sets.gmt', false]], 'shown dimmed');
v = V.buildView(items, { ...base, groupBy: 'location', folders, opened: ['data'], active: ['GRCh38'] });
eq([v.groups[1].hiddenCount, names(v.groups[1])], [1, ['data/', 'deep/', 'atlas.zarr', 'genes.gtf', 'meta.csv', 'notes.pdf']], 'the tree: other.csv (mRatBN7.2) hidden');

// ---------------------------------------------------------------- the default view
eq([V.isDefaultView('purpose', V.DEFAULT_SHOW, true), V.isDefaultView('step', V.DEFAULT_SHOW, true)], [true, false], 'Group by changed: not default');
eq([V.isDefaultView('purpose', { browser: true, server: false, usedHere: false }, true), V.isDefaultView('purpose', { browser: true, server: false, usedHere: false }, false)], [false, true], 'Server unchecked matters only when connected');
eq(V.isDefaultView('purpose', { browser: true, server: true, usedHere: true }, false), false, 'used here: not default');
eq(V.VIEW_TEXT.filtered(5), 'Filtered · 5 hidden', 'the filtered line');

console.log(`test-files-view: ${n} checks passed`);
