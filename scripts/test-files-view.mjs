// The Files model (src/lib/filesView.ts), pure, in node (synthetic files only): merging browser and server files
// by fingerprint (both locations, one item), kinds of server files, tags (browser confirmed, server sidecar, the guess),
// the steps that take a kind and the runs that used a file (used here); what it's for. The page's groupings and
// filters: scripts/test-pages.mjs.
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
eq(items.filter((i) => i.usedHere).map((i) => i.name), ['meta.csv', 'markers.csv'], 'used here');

// ---------------------------------------------------------------- what it's for
eq(V.PURPOSE.map(([, l]) => l), ['Cell metadata', 'Gene sets and markers', 'Reference datasets', 'Models', 'Gene info', 'Other'], 'the purpose groups');
eq(V.purposeOf('gene_table'), 'geneinfo', 'gene table: Gene info (reserved)');

console.log(`test-files-view: ${n} checks passed`);
