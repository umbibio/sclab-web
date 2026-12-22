// The Merge datasets dialog's preview with the mock backend, rendered to HTML (SSR): the obs columns only some inputs
// have (merge.preview columns_partial), one line each ("<column> · only in <values> · missing for the others"), more
// than 3 behind "· and N more"; none: no lines.
//
//   node scripts/test-merge-ui.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'merge-ui-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.42') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/merge-ui.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
});

globalThis.location = { protocol: 'http:', search: '?backend=mock', origin: 'http://localhost:5173', href: 'http://localhost:5173/?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.document = { getElementById: () => null, querySelector: () => null, createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } };
const { render, dataset, datasets, runtime, steps, openPending, MergeDialog } = await import(pathToFileURL(join(out, 'ui.js')).href);

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const until = async (cond, what, ms = 30000) => {
  for (let t = 0; t < ms; t += 20) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`timed out: ${what}`);
};
const html = () => render(MergeDialog, { props: {} }).body.replace(/<!--[\s\S]*?-->/g, '').replace(/ class="svelte-[a-z0-9]+"/g, '').replace(/ svelte-[a-z0-9]+/g, '');
const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
/** the block of partial columns: the lines shown, then the summary and the lines behind it */
const partial = () => {
  const at = html().match(/<div class="partial"[^>]*>([\s\S]*?)<\/div>/);
  if (!at) return null;
  const [shown, more = ''] = at[1].split('<details>');
  const spans = (h) => [...h.matchAll(/<span>([^<]*)<\/span>/g)].map((x) => x[1]);
  return { shown: spans(shown), summary: text(more.match(/<summary>([\s\S]*?)<\/summary>/)?.[1] ?? ''), more: spans(more) };
};

// the mock's columns_partial replaced by `columns` for the cases it doesn't have
let columns = null;
const call = runtime.backend.call.bind(runtime.backend);
runtime.backend.call = async (method, params, opts) => {
  const r = await call(method, params, opts);
  return method === 'merge.preview' && columns ? { ...r, columns_partial: columns } : r;
};

async function open(url) {
  await dataset.prepare({ kind: 'url', url });
  await openPending(null);
  await until(() => !dataset.pending && !steps.busy, `open ${url}`);
}

await runtime.boot();
await open('http://example.test/pbmc.h5ad');
await open('http://example.test/bladder.h5ad');
const [a, b] = datasets.list;
datasets.openMerge();
a.bytes = 0.2e9; // the mock's 1.1 GB per dataset would be too large to merge
datasets.setMerge({ sel: { [a.id]: true, [b.id]: true }, vals: { [a.id]: 'WT', [b.id]: 'KO' }, name: 'merged' });
eq(partial(), null, 'no preview: no lines');

async function preview(cols) {
  columns = cols;
  datasets.setMerge({}); // any change drops the preview
  await datasets.previewMerge();
  eq([datasets.merge.error, !!datasets.mergeShown?.preview], ['', true], 'preview shown');
}
const line = (column, values) => `${column} · only in ${values} · missing for the others`;

await preview(null);
eq(partial(), { shown: [line('cell_type', 'WT')], summary: '', more: [] }, "the mock's partial column, by the label value");

await preview({ cell_type: ['WT'], donor: ['WT', 'KO'], age: ['KO'] });
eq(partial(), { shown: [line('cell_type', 'WT'), line('donor', 'WT, KO'), line('age', 'KO')], summary: '', more: [] }, 'three columns: all shown');

await preview({ cell_type: ['WT'], donor: ['WT'], age: ['KO'], sex: ['KO'], batch_id: ['WT'] });
eq(partial(), { shown: [line('cell_type', 'WT'), line('donor', 'WT'), line('age', 'KO')], summary: '· and 2 more', more: [line('sex', 'KO'), line('batch_id', 'WT')] }, 'more than three: the rest behind "and N more"');
eq(/class="(pwarn|perr)"[^>]*>[^<]*(<svg[\s\S]*?<\/svg>)?<span>cell_type/.test(html()), false, 'information, not a warning');

await preview({});
eq(partial(), null, 'every input has every column: no lines');

console.log(`ok merge ui (${n} checks)`);
process.exit(0);
