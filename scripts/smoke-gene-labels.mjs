// Gene labels on the real backend (Pyodide, the self-hosted bundle, the worker's reply path; docs/contracts/gene-names.md):
// any h5ad is turned, inside Pyodide, into a copy whose var_names are locus-tag ids with `symbol` and `description`
// columns (gene 0: SAG1, "major surface antigen p30"; every 10th has no symbol). Then the app's rules (geneLabels.ts,
// genes.ts) on what Python sends: var_names are ids, the columns are detected, a description word finds the gene, the
// gene plots (plot.color, genes.by_group, the Gene Expression step), the Genes tab title shows the symbol, History
// stores the id and shows "SAG1 (id)", the choice is kept in uns.
//
//   node scripts/smoke-gene-labels.mjs path/to/data.h5ad
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { rpcReply, takeBuffers } from './pyfiles.mjs';

const data = process.argv[2];
if (!data) throw new Error('usage: node scripts/smoke-gene-labels.mjs path/to/data.h5ad');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'smoke-gene-labels-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: { labels: join(root, 'src/lib/state/geneLabels.ts'), genes: join(root, 'src/lib/state/genes.ts') }, formats: ['es'], fileName: (_, n) => `${n}.js` } },
});
const L = await import(pathToFileURL(join(out, 'labels.js')).href);
const G = await import(pathToFileURL(join(out, 'genes.js')).href);

const base = join(root, 'public/pyodide') + '/';
const manifest = JSON.parse(readFileSync(base + 'manifest.json', 'utf8'));
const { loadPyodide } = await import(pathToFileURL(base + 'pyodide.mjs').href);
const lock = JSON.parse(readFileSync(base + 'sclab-lock.json', 'utf8'));
const py = await loadPyodide({ indexURL: base, lockFileContents: lock, packageBaseUrl: base });
await py.loadPackage(manifest.packages, { messageCallback: () => {} });
const dir = '/home/pyodide/sclab_web';
py.FS.mkdirTree(dir);
const pydir = join(root, 'src/py/sclab_web');
for (const f of readdirSync(pydir).filter((f) => f.endsWith('.py'))) py.FS.writeFile(`${dir}/${f}`, readFileSync(join(pydir, f), 'utf8'));
await py.runPythonAsync('import sclab, sclab_web');

const call = async (method, params = {}) => {
  const res = JSON.parse(await rpcReply(py, method, params));
  if (!res.ok) throw new Error(`${method}: ${res.error.type}: ${res.error.message}\n${res.error.traceback ?? ''}`);
  return res.result;
};
let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
  console.log(`ok ${what}`);
};

// the copy with id var_names, written in Pyodide's FS
py.FS.mkdirTree('/data');
py.FS.writeFile('/data/src.h5ad', readFileSync(data));
await py.runPythonAsync(`
import anndata as ad, pandas as pd
a = ad.read_h5ad('/data/src.h5ad')
ids = [f"TGME49_{200000 + i * 7}" for i in range(a.n_vars)]
sym = [None if i % 10 == 9 else f"SYN{i}" for i in range(a.n_vars)]
sym[0] = "SAG1"
desc = ["hypothetical protein"] * a.n_vars
desc[0] = "major surface antigen p30"
a.var = pd.DataFrame({"symbol": pd.Series(sym, dtype=object).values, "description": desc}, index=ids)
a.write_h5ad('/data/ids.h5ad')
`);
await call('packages.offer', { optional: manifest.optional ?? {} });
const info = await call('dataset.inspect', { path: '/data/ids.h5ad' });
const s = await call('dataset.open', { path: '/data/ids.h5ad', name: 'ids.h5ad', max_barcodes: info.can_cap_barcodes ? 50_000 : null });
console.log(`opened ${s.n_obs} x ${s.n_vars}, var columns ${s.var_columns.join(', ')}`);
const SAG1 = 'TGME49_200000';

// what the store does (geneLabels.svelte.ts refresh)
const li = await call('var.label_info');
const kind = li.id_kind.kind; // sclab's decision (the app falls back to L.geneIdKind only without it)
eq([kind, li.id_kind.pattern], ['id', 'locus tags'], 'locus-tag var_names: ids (sclab gene_id_kind)');
eq(L.geneIdKind(li.sample).kind, kind, 'the fallback classifier agrees');
const cols = L.pickLabelCols(kind, li.columns, li.saved);
eq(cols, { names: 'symbol', descs: 'description', alt: null }, 'symbol and description detected');
const ix = new L.LabelIndex(await call('var.labels', { names: cols.names, descs: cols.descs, alt: cols.alt }));
eq(ix.n, s.n_vars, 'every gene read once');
const short = (g) => L.geneShort(ix.label(g), ix.dup(ix.label(g).symbol));

// search by a description word
const hits = ix.search('surface', 8);
eq([hits[0]?.id, hits[0]?.field], [SAG1, 'desc'], 'a description word finds SAG1');

// plot the gene: the cell plot's color, the Genes tab, the title
const pc = await call('plot.color', { gene: SAG1, layer: null });
takeBuffers(py);
eq([pc.kind, pc.gene], ['numeric', SAG1], 'plot.color by the id');
const x = s.obs.find((o) => o.kind !== 'numeric')?.name;
const gb = await call('genes.by_group', { gene: SAG1, groupby: x, layer: null, n_points: 50 });
takeBuffers(py);
eq(gb.state, 'ok', `genes.by_group by the id (X ${x})`);
eq(G.genesName({ gene: SAG1, x, split: '' }, 'cat', short), `SAG1 · by ${x}`, 'the Genes tab title shows the symbol');
eq(`${short(SAG1)} · ${pc.layer_label ?? pc.layer ?? 'X'}`.startsWith('SAG1 · '), true, 'the color caption shows the symbol');
const code = await call('genes.code', { kind: 'by_group', params: { gene: SAG1, groupby: x, layer: null } });
eq(code.code.includes(SAG1) && !code.code.includes("'SAG1'"), true, 'the code uses the id');

// History: sclab's Gene Expression (as a notebook runs it; the app opens a Genes tab instead) records its option, the id
// first ("TGME49_200000 - SAG1 - major surface antigen p30"); the app shows "SAG1 (id)" (historyRows geneParamValue)
const gp = await call('step.panel_state', { step: 'gene_expression' });
const layer = gp.params.layer.value ?? gp.params.layer.options[0][1];
const option = `${SAG1} - SAG1 - major surface antigen p30`;
const ge = await call('step.run', { step: 'gene_expression', params: { gene_input: option, layer } });
const stored = String(ge.entry.params.gene_input);
eq([ge.entry.status, stored.split(' ')[0]], ['success', SAG1], 'History stores the id (first word of the option)');
eq(L.geneHistory(ix.label(stored.split(' ')[0])), `SAG1 (${SAG1})`, 'History shows "SAG1 (id)"');

// the choice kept in uns, no History entry
const before = (await call('dataset.summary')).history.length;
await call('var.label_save', { names: null, descs: 'description' });
const li2 = await call('var.label_info');
eq(li2.saved, { names: null, descs: 'description' }, 'the choice is kept in the dataset');
eq(L.pickLabelCols(kind, li2.columns, li2.saved).names, null, '"None (use IDs)" wins over detection');
eq((await call('dataset.summary')).history.length, before, 'no History entry');

// Attach gene info with an alias table (sclab 0.5.0.dev113; specs gene-aliases.md §3-4): gene 1 renamed, gene 2
// ambiguous, gene 3 unknown, the rest the same ids; var.labels sends the statuses, the current id, the candidates and
// the release (History) through the worker's reply path; var.table filters by status
await call('var.label_save', { auto: true });
await py.runPythonAsync(`
import pandas as pd, sclab_web.rpc as rpc
ids = list(rpc.S.adata.var_names)
cur = list(ids)
cur[1] = "TGME49_999007"
genes = pd.DataFrame({"gene_id": [c for i, c in enumerate(cur) if i not in (2, 3)]})
genes["symbol"] = [f"SYM{i}" for i in range(len(genes))]
genes["description"] = "protein"
genes = pd.concat([genes, pd.DataFrame({"gene_id": ["TGME49_998014", "TGME49_997014"], "symbol": ["AMB1", "AMB2"], "description": ["a", "b"]})])
genes.to_csv("/data/PlasmoDB-72_Psynthetic.genes.tsv", sep="\\t", index=False)
rows = [(s, g, "symbol") for g, s in zip(genes["gene_id"], genes["symbol"])]
rows += [(ids[1], cur[1], "old_id"), (ids[2], "TGME49_998014", "old_id"), (ids[2], "TGME49_997014", "old_id")]
pd.DataFrame(rows, columns=["alias", "gene_id", "kind"]).to_csv("/data/PlasmoDB-72_Psynthetic.aliases.tsv", sep="\\t", index=False)
`);
const ids = (await call('var.table', { offset: 0, limit: 4, columns: [] })).rows.map((r) => r[0]);
const run = await call('step.run', { step: 'attach_gene_info', params: { path: '/data/PlasmoDB-72_Psynthetic.genes.tsv', aliases: '/data/PlasmoDB-72_Psynthetic.aliases.tsv', id_column: 'gene_id', columns: ['symbol', 'description'], on_conflict: 'replace' } });
eq(run.entry.status, 'success', 'Attach gene info with an alias table ran');
const li3 = await call('var.label_info');
const cols3 = L.pickLabelCols(kind, li3.columns, li3.saved);
const ix3 = new L.LabelIndex(await call('var.labels', { names: cols3.names, descs: cols3.descs, alt: cols3.alt }));
eq(ix3.hasStatus, true, 'var.labels: the statuses');
eq([0, 1, 2, 3].map((i) => ix3.rawStatus(ids[i])), ['same', 'renamed', 'ambiguous', 'unknown'], 'same, renamed, ambiguous, unknown');
eq(ix3.label(ids[1]).current, 'TGME49_999007', 'the renamed gene\'s current id');
eq(L.geneTip(ix3.label(ids[1])).split('\n').at(-1), 'Renamed ID · gene info from PlasmoDB 72', 'its tooltip line: the release from History');
eq(L.geneTip(ix3.label(ids[2])), `${ids[2]}\nAmbiguous ID · maps to TGME49_997014, TGME49_998014`, 'the ambiguous gene: no name, its candidates');
eq(L.geneTip(ix3.label(ids[3])), `${ids[3]}\nUnknown ID · not in PlasmoDB 72`, 'the unknown gene');
eq(ix3.search('TGME49_999007', 4).map((h) => [h.id, h.field]), [[ids[1], 'current']], 'the current id finds the gene');
const ren = await call('var.table', { offset: 0, limit: 10, status: 'renamed', columns: ['gene_id_current', 'gene_id_status'] });
eq([ren.total, ren.rows[0]], [1, [ids[1], 'TGME49_999007', 'renamed']], 'var.table: the Genes filter on Renamed IDs');
console.log(`\n${n} checks passed\nSMOKE OK`);
