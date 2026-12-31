// Node Pyodide check of the Column editor's worker path on the real sclab (0.5.0.dev57 and later): the rpc as the worker
// calls it (replies through MEMFS files): columns.list / columns.categories and step.run of drop_columns, add_column and
// set_categories, as src/lib/state/columns.svelte.ts sends them. Checks: `support`; the obs edits (every add_column dtype,
// set_categories rename / swap / reorder / remove / ordered, drop_columns), one History entry each; the same on var;
// sclab's refusals (ValueError, no entry, nothing changed) with their exact texts; replay of the column entries on the
// reopened file; and the mock backend (src/lib/backend/mockColumns.ts) against all of it, text for text.
//   node scripts/check-columns.mjs <sclab-web root> <synthetic.h5ad>
import { readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { rpcReply } from './pyfiles.mjs';

const [root, data] = process.argv.slice(2);
if (!root || !data) {
  console.error('usage: node scripts/check-columns.mjs <sclab-web root> <synthetic.h5ad>');
  process.exit(2);
}
const base = join(root, 'public/pyodide') + '/';
const manifest = JSON.parse(readFileSync(base + 'manifest.json', 'utf8'));
const t0 = performance.now();
const lap = (w) => console.log(`[${((performance.now() - t0) / 1000).toFixed(1)} s] ${w}`);
const assert = (ok, w) => {
  if (!ok) throw new Error(`FAILED: ${w}`);
  console.log(`ok · ${w}`);
};
const same = (got, want, w) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  assert(ok, ok ? w : `${w}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`);
};
const { loadPyodide } = await import(pathToFileURL(base + 'pyodide.mjs').href);
const py = await loadPyodide({ indexURL: base, lockFileURL: base + 'sclab-lock.json', packageBaseUrl: base });
await py.loadPackage(manifest.packages, { messageCallback: () => {} });
const dir = '/home/pyodide/sclab_web';
py.FS.mkdirTree(dir);
for (const f of readdirSync(join(root, 'src/py/sclab_web')).filter((f) => f.endsWith('.py')))
  py.FS.writeFile(`${dir}/${f}`, readFileSync(join(root, 'src/py/sclab_web', f), 'utf8'));
await py.runPythonAsync('import sclab, sclab_web');
lap('sclab ' + py.runPython('sclab.__version__'));

const call = async (method, params = {}) => {
  const res = JSON.parse(await rpcReply(py, method, params));
  if (!res.ok) throw Object.assign(new Error(res.error.message), { type: res.error.type });
  return res.result;
};
/** the error of a call that must fail (null if it went through) */
const fails = (method, params) => call(method, params).then(() => null, (e) => e);
const peek = (expr) => JSON.parse(py.runPython(`import json, sclab_web.rpc as r\nS = r.S\njson.dumps(${expr}, default=str)`));

await call('packages.offer', { optional: manifest.optional });
await call('env.info');
py.FS.mkdirTree('/data');
const path = `/data/${basename(data)}`;
py.FS.writeFile(path, readFileSync(data));
await call('dataset.open', { path, name: basename(data) });
for (const step of ['qc', 'preprocess']) assert((await call('step.run', { step, params: {} })).entry.status === 'success', step);
const N = (await call('dataset.summary')).n_obs;
const G = (await call('dataset.summary')).n_vars;

const history = async () => (await call('dataset.summary')).history;
const list = (axis) => call('columns.list', { axis });
const colsOf = async (axis) => (await list(axis)).columns;
const find = async (axis, name) => (await colsOf(axis)).find((c) => c.name === name);
const cats = (axis, column) => call('columns.categories', { axis, column });
const count = async (column, axis = 'obs') => Object.fromEntries((await cats(axis, column)).categories.map((x) => [x.name, x.n]));
/** one column step through step.run, as the app does: success, ONE new History entry that is this step's with these params */
const run = async (step, params, what) => {
  const n = (await history()).length;
  const r = await call('step.run', { step, params });
  assert(r.entry.status === 'success', `${what}: success`);
  const h = r.summary.history;
  assert(h.length === n + 1, `${what}: one History entry (${n} -> ${h.length})`);
  same(h.at(-1).params, params, `${what}: the entry holds the params as sent`);
  assert(h.at(-1).step === r.entry.step, `${what}: the entry is the step's own (${h.at(-1).step})`);
  return r;
};
/** a refusal: ValueError with this text, nothing recorded, nothing changed */
const refuse = async (step, params, text, what) => {
  const before = JSON.stringify([await history(), await colsOf('obs'), await colsOf('var')]);
  const e = await fails('step.run', { step, params });
  assert(e !== null, `${what}: refused`);
  same([e.type, e.message], ['ValueError', text], `${what}: ValueError and its text`);
  assert(JSON.stringify([await history(), await colsOf('obs'), await colsOf('var')]) === before, `${what}: no History entry, columns unchanged`);
};

// ---------- 1. support, the lists ----------
const lo = await list('obs');
same(lo.support, { drop_columns: true, add_column: true, set_categories: true, to_categorical: true, drop_embeddings: true }, '1. support is all true');
same(lo.axis, 'obs', 'axis');
assert(lo.total === N && lo.batch_key === 'batch', `obs list: ${lo.total} rows, batch_key ${lo.batch_key}`);
const lv = await list('var');
assert(lv.total === G && lv.batch_key === null && lv.support.add_column === true, `var list: ${lv.total} rows, no batch key`);
const DT = ['category', 'bool', 'int', 'float', 'string'];
assert([...lo.columns, ...lv.columns].every((c) => DT.includes(c.dtype) && typeof c.ordered === 'boolean'), 'every column has an add_column dtype name and ordered');
assert(lo.columns.find((c) => c.name === 'batch').dtype === 'category' && lo.columns.find((c) => c.name === 'batch').n_categories === 2, 'batch: category, 2 categories');
lap(`obs ${lo.columns.map((c) => `${c.name}:${c.dtype}`).join(' ')}`);
lap(`var ${lv.columns.map((c) => `${c.name}:${c.dtype}`).join(' ')}`);
const bc = await cats('obs', 'batch');
assert(bc.categories.length === 2 && bc.categories.reduce((a, c) => a + c.n, 0) === N && bc.n_missing === 0 && bc.ordered === false, `columns.categories of batch: ${JSON.stringify(bc.categories)}`);

// ---------- 2. obs: add_column of every dtype ----------
let r = await run('add_column', { axis: 'obs', column: 'celltype', dtype: 'category', value: 'NK', categories: ['T', 'B', 'NK', 'Mono'], ordered: true }, 'add category');
lap(`entry ${JSON.stringify(r.entry.step)}`);
let c = await cats('obs', 'celltype');
same([c.categories, c.ordered, c.n_missing], [[{ name: 'T', n: 0 }, { name: 'B', n: 0 }, { name: 'NK', n: N }, { name: 'Mono', n: 0 }], true, 0], 'celltype: categories in order, every cell NK, ordered');
same(await find('obs', 'celltype'), { name: 'celltype', dtype: 'category', ordered: true, n_categories: 4 }, 'columns.list: celltype');
await run('add_column', { axis: 'obs', column: 'plain', dtype: 'category', value: null }, 'add category without value');
same([(await cats('obs', 'plain')).categories, (await cats('obs', 'plain')).n_missing], [[], N], 'plain: no categories, every cell empty');
await run('add_column', { axis: 'obs', column: 'flag', dtype: 'bool', value: true }, 'add bool');
same(await find('obs', 'flag'), { name: 'flag', dtype: 'bool', ordered: false }, 'flag is bool');
same(peek("[str(S.adata.obs['flag'].dtype), bool(S.adata.obs['flag'].all())]"), ['boolean', true], 'flag: dtype boolean, every cell True');
await run('add_column', { axis: 'obs', column: 'cnt', dtype: 'int', value: 7 }, 'add int');
same(await find('obs', 'cnt'), { name: 'cnt', dtype: 'int', ordered: false, n_distinct: 1, looks_categorical: true }, 'cnt is int (one value: it looks like a category)');
same(peek("[str(S.adata.obs['cnt'].dtype), sorted(set(S.adata.obs['cnt'].tolist()))]"), ['Int64', [7]], 'cnt: dtype Int64, every cell 7');
await run('add_column', { axis: 'obs', column: 'score', dtype: 'float', value: 2.5 }, 'add float');
same(peek("[str(S.adata.obs['score'].dtype), sorted(set(S.adata.obs['score'].tolist()))]"), ['float64', [2.5]], 'score: dtype float64, every cell 2.5');
await run('add_column', { axis: 'obs', column: 'note', dtype: 'string', value: 'hi' }, 'add string');
same(peek("[str(S.adata.obs['note'].dtype), sorted(set(S.adata.obs['note'].tolist()))]"), ['string', ['hi']], 'note: dtype string, every cell hi');
await run('add_column', { axis: 'obs', column: 'empty_int', dtype: 'int', value: null }, 'add int, no value');
same(peek("int(S.adata.obs['empty_int'].isna().sum())"), N, 'empty_int: every cell missing');
same((await colsOf('obs')).slice(-7).map((x) => [x.name, x.dtype]), [['celltype', 'category'], ['plain', 'category'], ['flag', 'bool'], ['cnt', 'int'], ['score', 'float'], ['note', 'string'], ['empty_int', 'int']], 'columns.list follows, in order');

// ---------- 2. obs: set_categories ----------
// a categorical with cells in it, as the app makes one: apply_label (a mask each) into a new column
const sid = async (lo_, hi) => (await call('selection.store', { indices: Array.from({ length: hi - lo_ }, (_, i) => lo_ + i) })).id;
for (const [label, a, b] of [['A', 0, 10], ['B', 10, 30], ['C', 30, 60]])
  await call('step.run', { step: 'apply_label', params: { column: 'grp', label, mask: await sid(a, b), n: b - a } });
same(await count('grp'), { A: 10, B: 20, C: 30 }, 'grp: A 10, B 20, C 30 cells (apply_label)');
same((await cats('obs', 'grp')).n_missing, N - 60, 'grp: the rest are empty');

await run('set_categories', { axis: 'obs', column: 'grp', categories: ['alpha', 'B', 'C'], ordered: false, rename: { A: 'alpha' } }, 'rename');
same(await count('grp'), { alpha: 10, B: 20, C: 30 }, 'rename: the cells follow their category');
await run('set_categories', { axis: 'obs', column: 'grp', categories: ['alpha', 'B', 'C'], ordered: false, rename: { alpha: 'B', B: 'alpha' } }, 'swap');
same(await count('grp'), { alpha: 20, B: 10, C: 30 }, 'swap {alpha: B, B: alpha}: each cell follows its category, the order stays');
same(peek("S.adata.obs['grp'].iloc[[0, 10, 30, 60]].astype(object).where(S.adata.obs['grp'].iloc[[0, 10, 30, 60]].notna(), None).tolist()"), ['B', 'alpha', 'C', null], 'swap: cell 0 was A (now B), cell 10 was B (now alpha)');
await run('set_categories', { axis: 'obs', column: 'grp', categories: ['C', 'B', 'alpha'], ordered: false }, 'reorder');
same(Object.keys(await count('grp')), ['C', 'B', 'alpha'], 'reorder: the new order');
await run('set_categories', { axis: 'obs', column: 'grp', categories: ['C', 'alpha'], ordered: false }, 'remove');
same(await count('grp'), { C: 30, alpha: 20 }, 'remove B: the others keep their cells');
same((await cats('obs', 'grp')).n_missing, N - 50, 'remove B: its 10 cells became empty (NaN)');
await run('set_categories', { axis: 'obs', column: 'grp', categories: ['alpha', 'C', 'new'], ordered: true }, 'ordered, a new category');
c = await cats('obs', 'grp');
same([c.categories, c.ordered], [[{ name: 'alpha', n: 20 }, { name: 'C', n: 30 }, { name: 'new', n: 0 }], true], 'ordered: true, the new category has no cells');
same(await find('obs', 'grp'), { name: 'grp', dtype: 'category', ordered: true, n_categories: 3 }, 'columns.list: grp ordered, 3 categories');

// ---------- 2. obs: drop_columns ----------
r = await run('drop_columns', { axis: 'obs', columns: ['flag', 'cnt', 'empty_int'] }, 'drop 3 columns');
const names = (await colsOf('obs')).map((x) => x.name);
assert(!['flag', 'cnt', 'empty_int'].some((n) => names.includes(n)) && ['celltype', 'score', 'note', 'grp'].every((n) => names.includes(n)), `dropped: ${names.join(', ')}`);
assert(r.summary.obs.every((o) => names.includes(o.name)) && names.every((n) => r.summary.obs.some((o) => o.name === n)), 'dataset.summary.obs follows');
const tb = await call('obs.table', { offset: 0, limit: 2 });
assert(!tb.columns.some((x) => x.name === 'flag') && tb.columns.some((x) => x.name === 'grp'), 'obs.table follows');

// ---------- 3. var ----------
await run('add_column', { axis: 'var', column: 'n_hits', dtype: 'int', value: 3 }, 'var: add int');
same(await find('var', 'n_hits'), { name: 'n_hits', dtype: 'int', ordered: false, n_distinct: 1, looks_categorical: true }, 'var: n_hits is int');
same(peek("[len(S.adata.var), sorted(set(S.adata.var['n_hits'].tolist())), 'n_hits' in S.adata.obs]"), [G, [3], false], 'var: n_hits on every gene, not in obs');
await run('add_column', { axis: 'var', column: 'vgrp', dtype: 'category', value: 'x', categories: ['x', 'y'], ordered: false }, 'var: add category');
await run('set_categories', { axis: 'var', column: 'vgrp', categories: ['y', 'ex'], ordered: true, rename: { x: 'ex' } }, 'var: set_categories');
c = await cats('var', 'vgrp');
same([c.categories, c.ordered, c.n_missing], [[{ name: 'y', n: 0 }, { name: 'ex', n: G }], true, 0], 'var: vgrp renamed and reordered');
await run('drop_columns', { axis: 'var', columns: ['n_hits'] }, 'var: drop');
assert(!(await colsOf('var')).some((x) => x.name === 'n_hits') && (await colsOf('var')).some((x) => x.name === 'vgrp'), 'var: n_hits dropped, vgrp kept');
assert((await colsOf('obs')).some((x) => x.name === 'grp'), 'obs unchanged by the var edits');
assert((await fails('columns.list', { axis: 'rows' })) !== null, 'columns.list of another axis refuses');
same((await fails('columns.categories', { axis: 'obs', column: 'score' }))?.message, "column 'score' is not categorical", 'columns.categories of a number: refused');
const ek = await fails('columns.categories', { axis: 'obs', column: 'nope' });
same([ek?.type, ek?.message], ['KeyError', `"column 'nope' not in adata.obs"`], 'columns.categories of an unknown column: KeyError');

// ---------- 3b. Make categorical (sclab 0.5.0.dev86 to_categorical) and Attach Metadata's hint ----------
// a table with whole-number columns (one with missing values: pandas reads it as float), a float and a text column
py.runPython(`
import sclab_web.rpc as r
names = list(r.S.adata.obs_names)
rows = ['barcode,cluster2,gap,score2,label']
for i, b in enumerate(names):
    rows.append(f"{b},{'' if i % 10 == 0 else i % 12},{i % 3},{i * 0.37:.3f},t{i % 4}")
open('/data/meta_cat.csv', 'w').write('\\n'.join(rows) + '\\n')
`);
const attached = await call('step.run', { step: 'attach_metadata', params: { path: '/data/meta_cat.csv', on: 'barcode', key: null, target: 'obs', columns: ['cluster2', 'gap', 'score2', 'label'], overwrite: false } });
assert(attached.entry.status === 'success', '3b. Attach Metadata ran');
same(attached.looks_categorical, ['cluster2', 'gap'], '3b. the step result lists the added columns that look like categories (not the float, not the text)');
const c2 = await find('obs', 'cluster2');
same([c2.dtype, c2.n_distinct, c2.looks_categorical], ['float', 12, true], '3b. columns.list: cluster2 is float64 (missing values), 12 distinct, looks categorical');
same([(await find('obs', 'gap')).dtype, (await find('obs', 'gap')).looks_categorical], ['int', true], '3b. gap: int, looks categorical');
same([(await find('obs', 'score2')).looks_categorical, (await find('obs', 'score2')).n_distinct > 50, (await find('obs', 'label')).looks_categorical], [false, true, undefined], '3b. a float with many values does not; text carries no flag');
await run('to_categorical', { axis: 'obs', column: 'cluster2' }, '3b. make categorical');
same(peek("[str(S.adata.obs['cluster2'].dtype), list(S.adata.obs['cluster2'].cat.categories), bool(S.adata.obs['cluster2'].cat.ordered), int(S.adata.obs['cluster2'].isna().sum())]"), ['category', ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11'], false, Math.ceil(N / 10)], '3b. categories in numeric order ("9" before "10", no ".0"), unordered, missing stays missing');
same(peek("list(S.adata.obs.columns).index('cluster2') - list(S.adata.obs.columns).index('gap')"), -1, '3b. the column keeps its position');
same(await find('obs', 'cluster2'), { name: 'cluster2', dtype: 'category', ordered: false, n_categories: 12 }, '3b. columns.list: categorical now, no flags');
await run('add_column', { axis: 'var', column: 'vnum', dtype: 'int', value: 3 }, '3b. var: add int');
await run('to_categorical', { axis: 'var', column: 'vnum' }, '3b. var: make categorical');
same(peek("list(S.adata.var['vnum'].cat.categories)"), ['3'], '3b. var: one category');

// ---------- 4. sclab's refusals ----------
// the batch key ('batch', set when the file opened: Session reads a column named batch)
const REFUSALS = [
  ['to_categorical', { axis: 'obs', column: 'batch' }, "'batch' is the batch key: clear the batch key first", 'to_categorical: the batch key'],
  ['to_categorical', { axis: 'obs', column: 'nope' }, "unknown column 'nope'", 'to_categorical: unknown column'],
  ['to_categorical', { axis: 'rows', column: 'a' }, "axis must be 'obs' or 'var', not 'rows'", 'to_categorical: axis'],
  ['to_categorical', { axis: 'obs', column: 'grp' }, "column 'grp' is category, not numeric", 'to_categorical: a categorical'],
  ['to_categorical', { axis: 'obs', column: 'note' }, "column 'note' is string, not numeric", 'to_categorical: text'],
  ['to_categorical', { axis: 'obs', column: 'celltype' }, "column 'celltype' is category, not numeric", 'to_categorical: an ordered categorical'],
  ['drop_columns', { axis: 'obs', columns: ['celltype', 'batch'] }, "'batch' is the batch key: clear the batch key first", 'drop the batch key'],
  ['set_categories', { axis: 'obs', column: 'batch', categories: ['a'], ordered: false }, "'batch' is the batch key: clear the batch key first", 'set_categories on the batch key'],
  ['drop_columns', { axis: 'obs', columns: ['celltype', 'nope', 'zip'] }, "unknown columns: ['nope', 'zip']", 'drop unknown columns'],
  ['drop_columns', { axis: 'var', columns: ['nope'] }, "unknown columns: ['nope']", 'drop unknown var column'],
  ['drop_columns', { axis: 'rows', columns: ['a'] }, "axis must be 'obs' or 'var', not 'rows'", 'axis'],
  ['set_categories', { axis: 'obs', column: 'nope', categories: [], ordered: false }, "unknown column 'nope'", 'set_categories unknown column'],
  ['set_categories', { axis: 'var', column: 'grp', categories: [], ordered: false }, "unknown column 'grp'", 'set_categories on the other axis'],
  ['add_column', { axis: 'obs', column: 'score', dtype: 'int', value: null }, "column 'score' already exists", 'add: existing column'],
  ['add_column', { axis: 'obs', column: 'batch', dtype: 'int', value: null }, "column 'batch' already exists", 'add: the batch key exists too'],
  ['add_column', { axis: 'var', column: 'vgrp', dtype: 'int', value: null }, "column 'vgrp' already exists", 'add: existing var column'],
  ['add_column', { axis: 'obs', column: 'z', dtype: 'date', value: null }, "dtype must be one of ['category', 'bool', 'int', 'float', 'string'], not 'date'", 'add: dtype'],
  ['add_column', { axis: 'obs', column: 'z', dtype: 'string', value: ['a'] }, "value must be a single value, not ['a']", 'add: value'],
  ['add_column', { axis: 'obs', column: 'z', dtype: 'int', value: 1, categories: ['1'] }, "categories and ordered are for dtype 'category' only", 'add: categories off category'],
  ['add_column', { axis: 'obs', column: 'z', dtype: 'float', value: 1, ordered: true }, "categories and ordered are for dtype 'category' only", 'add: ordered off category'],
  ['add_column', { axis: 'obs', column: 'z', dtype: 'category', value: 'c', categories: ['a', 'b'] }, "value 'c' is not one of the categories ['a', 'b']", 'add: value not in categories'],
  ['add_column', { axis: 'obs', column: 'z', dtype: 'category', value: 3, categories: ['3'] }, "value 3 is not one of the categories ['3']", 'add: a number is not its text'],
  ['add_column', { axis: 'obs', column: 'z', dtype: 'category', value: null, categories: ['a', 'a'] }, "duplicate categories in ['a', 'a']", 'add: duplicate categories'],
  ['add_column', { axis: 'obs', column: 'z', dtype: 'int', value: 'x' }, "cannot make 'x' a int: invalid literal for int() with base 10: np.str_('x')", 'add: cannot make an int'],
  ['add_column', { axis: 'obs', column: 'z', dtype: 'int', value: '' }, "cannot make '' a int: invalid literal for int() with base 10: np.str_('')", 'add: cannot make an int of the empty text'],
  ['add_column', { axis: 'obs', column: 'z', dtype: 'int', value: 1.5 }, 'cannot make 1.5 a int: cannot safely cast non-equivalent object to int64', 'add: cannot make an int of 1.5'],
  ['add_column', { axis: 'obs', column: 'z', dtype: 'float', value: 'abc' }, "cannot make 'abc' a float: could not convert string to float: 'abc'", 'add: cannot make a float'],
  ['add_column', { axis: 'obs', column: 'z', dtype: 'bool', value: 'abc' }, "cannot make 'abc' a bool: Need to pass bool-like values", 'add: cannot make a bool'],
  ['add_column', { axis: 'obs', column: 'z', dtype: 'bool', value: 'True' }, "cannot make 'True' a bool: Need to pass bool-like values", 'add: the text True is no bool (JSON true is)'],
  // set_categories on a column that is not categorical: the dtype names are pandas'
  ['set_categories', { axis: 'obs', column: 'score', categories: [], ordered: false }, "column 'score' is float64, not categorical", 'set_categories on float64'],
  ['set_categories', { axis: 'obs', column: 'note', categories: [], ordered: false }, "column 'note' is string, not categorical", 'set_categories on string'],
  ['set_categories', { axis: 'obs', column: 'grp', categories: ['a', 'b', 'a'], ordered: false }, "duplicate categories in ['a', 'b', 'a']", 'set_categories: duplicate categories'],
  ['set_categories', { axis: 'obs', column: 'grp', categories: ['a'], ordered: false, rename: { x: 'y' } }, "cannot rename ['x']: not categories of 'grp'", 'set_categories: rename of an unknown category'],
  ['set_categories', { axis: 'obs', column: 'grp', categories: ['alpha', 'C', 'new'], ordered: false, rename: { C: 'alpha' } }, "renaming {'C': 'alpha'} would make duplicate categories", 'set_categories: a rename onto an existing category (a merge)'],
  ['set_categories', { axis: 'obs', column: 'grp', categories: ['alpha', 'C', 'new'], ordered: false, rename: { alpha: 'new' } }, "renaming {'alpha': 'new'} would make duplicate categories", 'set_categories: a rename onto an existing, empty category'],
];
for (const [step, params, text, what] of REFUSALS) await refuse(step, params, text, what);
lap('refusals done');

// ---------- 5. replay of the column entries on the reopened file ----------
const all = JSON.parse(await py.runPythonAsync('import json, sclab, sclab_web.rpc; json.dumps(sclab.read_step_history(sclab_web.rpc._session().adata), default=str)'));
const COLUMN_STEPS = ['drop_columns', 'add_column', 'set_categories', 'to_categorical'];
const colSteps = all.filter((e) => COLUMN_STEPS.includes(e.step));
same(COLUMN_STEPS.map((s) => colSteps.filter((e) => e.step === s).length), [2, 10, 6, 2], 'History holds the column entries: 2 drops, 10 adds, 6 set_categories, 2 to_categorical (not the refused ones)');
const before = { obs: await colsOf('obs'), var: await colsOf('var'), grp: await count('grp'), cc: await cats('obs', 'celltype') };
await call('dataset.open', { path, name: basename(data) });
assert(!(await colsOf('obs')).some((x) => x.name === 'celltype'), 'reopened: the added columns are gone');
const re = await call('session.replay', { entries: all });
assert(re.history.length === all.length, `replay: ${re.history.length} entries`);
assert(re.history.every((h) => h.status === 'success'), 'replay: every entry succeeded');
same(await colsOf('obs'), before.obs, 'replay: the obs columns as before (dtypes, order, ordered, categories)');
same(await colsOf('var'), before.var, 'replay: the var columns as before');
same(await count('grp'), before.grp, 'replay: grp has the same cells in its categories');
same(await cats('obs', 'celltype'), before.cc, 'replay: celltype as before');
const code = (await call('session.code')).code;
assert(code.includes('.drop(columns=') && code.includes('cat.set_categories') && code.includes('pd.CategoricalDtype'), 'generated code has the column edits');
assert(code.includes('adata.obs["cluster2"] = sclab.utils.numeric_to_categorical(adata.obs["cluster2"])'), 'generated code makes cluster2 categorical with sclab.utils.numeric_to_categorical');

// ---------- the mock backend, text for text ----------
// the real sclab's answers to the same params, then mockColumns.ts (node strips its types) on a frame of the same dtypes
const { MockColumns } = await import(pathToFileURL(join(root, 'src/lib/backend/mockColumns.ts')).href);
py.runPython(`
import numpy as np, pandas as pd, sclab_web.rpc as r
o = r.S.adata.obs
n = len(o)
o['np_int'] = np.arange(n, dtype='int64')
o['np_f32'] = np.zeros(n, dtype='float32')
o['np_bool'] = np.zeros(n, dtype=bool)
o['np_obj'] = pd.Series(['a'] * n, index=o.index, dtype=object)
`);
const real = async (step, params) => {
  const e = await fails('step.run', { step, params });
  return e ? [e.type, e.message] : 'ok';
};
const frame = (axis, extra) => ({
  index: ['c0', 'c1', 'c2'],
  cols: axis === 'var' ? extra : [
    { name: 'grp', kind: 'text', dtype: 'category', values: ['alpha', 'C', null], rank: [0, 1, -1] },
    { name: 'score', kind: 'number', dtype: 'float64', values: [1, 2, 3] },
    { name: 'note', kind: 'text', dtype: 'string', values: ['a', 'b', 'c'] },
    { name: 'flag', kind: 'text', dtype: 'boolean', values: ['True', 'True', 'True'] },
    { name: 'cnt', kind: 'number', dtype: 'Int64', values: [1, 2, 3] },
    { name: 'np_int', kind: 'number', dtype: 'int64', values: [1, 2, 3] },
    { name: 'np_f32', kind: 'number', dtype: 'float32', values: [1, 2, 3] },
    { name: 'np_bool', kind: 'text', dtype: 'bool', values: ['False', 'False', 'False'] },
    { name: 'np_obj', kind: 'text', dtype: 'object', values: ['a', 'a', 'a'] },
    { name: 'batch', kind: 'text', dtype: 'category', values: ['a', 'b', 'a'], rank: [0, 1, 0] },
    ...extra,
  ],
});
const mockHost = (mc) => {
  const frames = { obs: frame('obs', [{ name: 'celltype', kind: 'text', dtype: 'category', values: [null, null, null], rank: [-1, -1, -1] }]), var: frame('var', [{ name: 'vgrp', kind: 'text', dtype: 'category', values: ['y', 'ex', 'ex'], rank: [0, 1, 1] }]) };
  mc.cats.set('obs:grp', ['alpha', 'C', 'new']);
  mc.cats.set('obs:batch', ['a', 'b']);
  mc.cats.set('obs:celltype', ['T', 'B', 'NK', 'Mono']);
  mc.cats.set('var:vgrp', ['y', 'ex']);
  return { frame: (axis) => frames[axis], obs: [], varColumns: [], obsCats: () => [], batchKey: 'batch' };
};
const mocked = (step, params) => {
  const mc = new MockColumns();
  try {
    mc.run(step, structuredClone(params), mockHost(mc));
    return 'ok';
  } catch (e) {
    return ['ValueError', e.message];
  }
};
// real columns of the same names in the open dataset: refusals only (nothing here records anything)
const PARITY = [
  ...REFUSALS.map(([step, params, , what]) => [step, params, what]),
  ...['np_int', 'np_f32', 'np_bool', 'np_obj', 'cnt', 'flag'].map((column) => ['set_categories', { axis: 'obs', column, categories: [], ordered: false }, `set_categories on ${column}`]),
  // to_categorical's refusals name the same dtypes ("is bool, not numeric"); the ones it accepts are not run here
  ...['np_bool', 'np_obj', 'flag'].map((column) => ['to_categorical', { axis: 'obs', column }, `to_categorical on ${column}`]),
];
await call('step.run', { step: 'add_column', params: { axis: 'obs', column: 'cnt', dtype: 'int', value: 1 } });
await call('step.run', { step: 'add_column', params: { axis: 'obs', column: 'flag', dtype: 'bool', value: true } });
const mismatches = [];
const parity = async (step, params, what) => {
  const got = mocked(step, params);
  const want = await real(step, params);
  if (JSON.stringify(got) === JSON.stringify(want)) return console.log(`ok · mock: ${what}`);
  mismatches.push(`${what}\n    mock ${JSON.stringify(got)}\n    real ${JSON.stringify(want)}`);
};
for (const [step, params, what] of PARITY) await parity(step, params, `mock: ${what}`);
// the dtype names the real sclab shows in "is <dtype>, not categorical", for every kind of column
same((await real('set_categories', { axis: 'obs', column: 'np_int', categories: [], ordered: false }))[1], "column 'np_int' is int64, not categorical", 'real: numpy int is int64');
same((await real('set_categories', { axis: 'obs', column: 'np_bool', categories: [], ordered: false }))[1], "column 'np_bool' is bool, not categorical", 'real: numpy bool is bool');
same((await real('set_categories', { axis: 'obs', column: 'np_obj', categories: [], ordered: false }))[1], "column 'np_obj' is object, not categorical", 'real: text read from a file is object');
same((await real('set_categories', { axis: 'obs', column: 'np_f32', categories: [], ordered: false }))[1], "column 'np_f32' is float32, not categorical", 'real: float32');
// values that add_column takes or refuses: the same outcome in both (the real sclab's first, each into its own column)
const ADDS = [
  ['int', 3], ['int', 3.0], ['int', '3'], ['int', ' 3 '], ['int', '3.0'], ['int', true], ['int', null], ['int', ''], ['int', 'x'], ['int', 1.5], ['int', 'nan'], ['int', -2],
  ['float', 2], ['float', '2.5'], ['float', 'nan'], ['float', ''], ['float', 'abc'], ['float', true], ['float', null], ['float', 0.1],
  ['bool', true], ['bool', false], ['bool', 1], ['bool', 0], ['bool', null], ['bool', 'x'], ['bool', ''], ['bool', 'True'], ['bool', 'false'], ['bool', 2],
  ['string', null], ['string', true], ['string', ''], ['string', 5], ['string', 'x'],
  ['category', null], ['category', 'a'], ['category', 3],
];
let k = 0;
for (const [dtype, value] of ADDS) {
  const params = { axis: 'var', column: `p${k++}`, dtype, value };
  await parity('add_column', params, `mock add_column ${dtype} ${JSON.stringify(value)}`);
}
// the reads refuse alike
for (const [axis, column] of [['obs', 'nope'], ['obs', 'score'], ['var', 'nope'], ['var', 'vgrp']]) {
  const e = await fails('columns.categories', { axis, column });
  let got = 'ok';
  try {
    const mc = new MockColumns();
    mc.categories(axis, column, mockHost(mc));
  } catch (x) {
    got = [/not categorical/.test(x.message) ? 'ValueError' : 'KeyError', x.message];
  }
  const want = e ? [e.type, e.message] : 'ok';
  if (JSON.stringify(got) === JSON.stringify(want)) console.log(`ok · mock: columns.categories ${axis} ${column}`);
  else mismatches.push(`columns.categories ${axis} ${column}\n    mock ${JSON.stringify(got)}\n    real ${JSON.stringify(want)}`);
}
assert(mismatches.length === 0, `the mock answers as the real sclab does${mismatches.length ? `: ${mismatches.length} differ\n  ${mismatches.join('\n  ')}` : ''}`);

lap('done');
process.exit(0);
