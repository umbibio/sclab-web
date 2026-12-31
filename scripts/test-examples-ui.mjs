// Example datasets in the app (state/examples.svelte.ts, ExampleDatasets, the top bar's tag, the Citations tab's Data
// reference, view links on an example; docs/contracts/examples-ui.md) in node on the mock backend: an SSR build, so the
// components render to HTML with the same stores. Synthetic entries only (no demo.json is read from disk); no DOM, no
// Python. Effects don't run in SSR: what they would call (examples.ensureMark, viewLinks.maybeApply) is called here.
// Checks:
//   - the picker's section: none with 0 examples; 1: one hairline row (name, "2,700 × 32,738 · 5 MB", "10x Genomics ·
//     CC BY 4.0", Open), no Show all; 7: the first 5 and "Show all", then all 7; inside the picker (and the loader);
//   - opening: the usual open path (a same-origin URL, no size check), a new dataset, "Opened example PBMC 3k", the
//     mark (summary.example); a failed download "Can't download PBMC 3k · HTTP 404" on its row with Retry (Open goes),
//     Retry opens it; in the workspace it adds a dataset (the open ones stay) with the same toast;
//   - ?demo=<id>: read once, the address cleaned (the rest of the query and the fragment kept); known: opens; unknown:
//     the section revealed, "No example named pbmc4k"; no demo.json: nothing, silently;
//   - ?demo + #view: the example opens first (the link holds, no banner meanwhile), then the view applies;
//   - the top bar's "Example" tag and its tooltip; none on another dataset;
//   - the citation: the Data reference added once (reopened, marked again, switched away and back);
//   - Copy link on an example: "?demo=pbmc3k#v=1&name=…&view=…"; on another dataset: no ?demo;
//   - the banner of a link that came with an example: "Open example" (primary) in place of "Open…", and it opens it.
//
//   node scripts/test-examples-ui.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'examples-ui-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.0') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/examples-ui.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
});

// ---------------------------------------------------------------- the page: address, history, clipboard, fetch

const ORIGIN = 'http://localhost:5173';
globalThis.location = { protocol: 'http:', origin: ORIGIN, pathname: '/', search: '?backend=mock', hash: '', href: `${ORIGIN}/?backend=mock` };
/** Go to an address of this page (path, query and fragment), as a new tab would. */
const goTo = (rel) => {
  const u = new URL(rel, ORIGIN);
  Object.assign(location, { pathname: u.pathname, search: u.search, hash: u.hash, href: u.href });
};
const replaced = [];
globalThis.history = {
  state: null,
  replaceState(_s, _t, url) {
    replaced.push(url);
    goTo(url);
  },
};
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
let clip = null;
Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: async (t) => void (clip = t) } }, configurable: true });
// demo/demo.json: what the test serves (null: none, a 404)
let served = null;
const realFetch = globalThis.fetch;
const fetched = [];
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.endsWith('/demo/demo.json')) {
    fetched.push(u);
    return served ? new Response(JSON.stringify(served), { status: 200, headers: { 'content-type': 'application/json' } }) : new Response('Not found', { status: 404 });
  }
  return realFetch(url, init);
};

const U = await import(pathToFileURL(join(out, 'ui.js')).href);
const { render, dataset, datasets, runtime, steps, ui, toasts, plots, citations, CIT, viewLinks, VIEW_LINK_TEXT: VT, encodeFragment } = U;
const { examples, EX_TEXT: T, EX_SHOWN, exampleUrl } = U;
const { ExampleDatasets, Picker, TopBar, ViewLinkBanner, CitationsTab } = U;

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
  if (!html.includes(s)) throw new Error(`FAILED: ${what}: no ${JSON.stringify(s)} in\n${html.slice(0, 3000)}`);
};
const hasnt = (html, s, what) => {
  n++;
  if (html.includes(s)) throw new Error(`FAILED: ${what}: ${JSON.stringify(s)} found`);
};
const count = (html, s) => html.split(s).length - 1;
const until = async (cond, what, ms = 30000) => {
  for (let t = 0; t < ms; t += 20) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`timed out: ${what}`);
};
const last = () => toasts.msgs[toasts.msgs.length - 1];
const section = (s) => console.log(`ok ${s}`);
// the scoped class names (svelte-xxxx) left out
const html = (C, props) => render(C, props ? { props } : undefined).body.replace(/ class="svelte-[a-z0-9]+"/g, '').replace(/ svelte-[a-z0-9]+/g, '');
const NB = '\u00a0';

const CITATION = '3k PBMCs from a Healthy Donor, Single Cell Gene Expression Dataset by Cell Ranger 1.1.0, 10x Genomics, (2016, May 26).';
const PBMC = {
  id: 'pbmc3k',
  name: 'PBMC 3k',
  file: 'pbmc3k.h5ad',
  cells: 2700,
  genes: 32738,
  bytes: 5_123_456,
  sha256: 'a'.repeat(64),
  source: '10x Genomics',
  source_url: 'https://cf.10xgenomics.com/samples/cell-exp/1.1.0/pbmc3k/pbmc3k_filtered_gene_bc_matrices.tar.gz',
  license: 'CC BY 4.0',
  license_url: 'https://creativecommons.org/licenses/by/4.0/',
  citation: CITATION,
};
const more = (i) => ({ ...PBMC, id: `ex${i}`, name: `Example ${i}`, file: `ex${i}.h5ad`, cells: 100 * i, genes: 1000 + i, bytes: 2_000_000 * i });
const URL_PBMC = `${ORIGIN}/demo/pbmc3k.h5ad`;
const reload = async (list) => {
  served = list;
  examples.loading = null; // a new page: demo.json read again
  examples.all = false;
  return examples.load();
};
const dataRefs = () => (citations.list?.entries ?? []).filter((e) => e.section === 'data').map((e) => e.key);

await runtime.boot();

// ================================================================ the picker's section: 0, 1 and 7 examples
{
  eq(await reload(null), [], 'no demo.json: no examples');
  eq(fetched.at(-1), `${ORIGIN}/demo/demo.json`, 'demo.json read next to the app');
  hasnt(html(ExampleDatasets), 'data-examples', '0 examples: no section');
  hasnt(html(Picker), T.section, '0 examples: the picker has no Example datasets');
  await reload([]);
  hasnt(html(ExampleDatasets), 'data-examples', 'an empty list: no section');

  await reload([PBMC]);
  let h = html(ExampleDatasets);
  has(h, `<h2 class="panel-title">Example datasets</h2>`, 'the section title');
  eq(count(h, 'data-example="'), 1, '1 example: one row');
  has(h, '<span class="name">PBMC 3k</span>', 'line 1: the name');
  has(h, `<span class="muted">2,700 × 32,738 · 5${NB}MB</span>`, 'line 1, muted: cells × genes · download size');
  eq(T.facts(PBMC), `2,700 × 32,738 · 5${NB}MB`, 'the size as the app writes sizes (decimal, no-break space)');
  has(h, '<span class="l2 muted">10x Genomics · CC BY 4.0</span>', 'line 2, muted: source · license');
  ok(/data-sc="btn-secondary" data-example-act="open"[^>]*>Open<\/button>/.test(h), 'a secondary Open');
  hasnt(h, 'Show all', '1 example: no Show all');
  has(html(Picker), 'data-examples', 'the picker shows the section');
  has(html(Picker, { embedded: true }), 'data-examples', 'the loader (Open dataset…) shows it too');

  await reload([PBMC, ...[2, 3, 4, 5, 6, 7].map(more)]);
  eq(EX_SHOWN, 5, 'five before Show all');
  h = html(ExampleDatasets);
  eq(count(h, 'data-example="'), 5, '7 examples: the first 5');
  ok(/data-example-act="all"[^>]*>Show all<\/button>/.test(h), '"Show all"');
  hasnt(h, 'data-example="ex6"', 'the 6th waits for Show all');
  examples.all = true;
  h = html(ExampleDatasets);
  eq(count(h, 'data-example="'), 7, 'Show all: all 7');
  hasnt(h, 'Show all', 'Show all goes');
  section('the section: 0, 1 and 7 examples');
}

// ================================================================ opening: the URL open path, its error and Retry
{
  await reload([PBMC]);
  eq(exampleUrl(PBMC), URL_PBMC, 'a same-origin URL under demo/');
  eq(examples.sourceOf(PBMC), { kind: 'url', url: URL_PBMC, name: 'pbmc3k.h5ad' }, 'opened as a URL source');

  // a failed download: the stage fails once
  const call = runtime.backend.call.bind(runtime.backend);
  let fail = 1;
  const staged = [];
  runtime.backend.call = (m, p, o) => {
    if (m === 'dataset.stage') {
      staged.push(p.source);
      if (fail-- > 0) return Promise.reject(Object.assign(new Error('HTTP 404'), { type: 'HTTPError' }));
    }
    return call(m, p, o);
  };
  eq(ui.screen, 'picker', 'start: the picker');
  eq(await examples.open(PBMC), false, 'the download fails');
  eq(examples.error, { id: 'pbmc3k', text: "Can't download PBMC 3k · HTTP 404" }, 'the row says what failed');
  eq([dataset.error, dataset.pending, examples.opening, ui.screen], [null, null, null, 'picker'], 'nothing else shows it; nothing opened');
  let h = html(ExampleDatasets);
  has(h, "Can't download PBMC 3k · HTTP 404", 'the row: "Can\'t download PBMC 3k · <detail>"');
  ok(/data-sc="btn-secondary" data-example-act="retry"[^>]*>Retry<\/button>/.test(h), 'with Retry');
  hasnt(h, 'data-example-act="open"', 'in place of Open');

  // Retry: the same open, through the usual path (no size check: straight to reading)
  const before = toasts.msgs.length;
  const p = examples.open(PBMC);
  await until(() => dataset.pending, 'staged');
  ok(dataset.pending.phase !== 'check', 'no size check');
  eq(await p, true, 'Retry opens it');
  eq(staged.map((s) => s.url), [URL_PBMC, URL_PBMC], 'staged from its URL');
  eq(examples.error, null, 'the error goes');
  eq([ui.screen, datasets.current?.name, dataset.source?.url], ['workspace', 'pbmc3k', URL_PBMC], 'a dataset named after its file, its source the URL');
  eq([last().kind, last().text], ['success', 'Opened example PBMC 3k'], 'toast "Opened example PBMC 3k"');
  eq(toasts.msgs.slice(before).filter((m) => m.text.startsWith('Opened')).length, 1, 'one toast');
  eq(dataset.summary.example, { id: 'pbmc3k', name: 'PBMC 3k', source: '10x Genomics', source_url: PBMC.source_url, license: 'CC BY 4.0', license_url: PBMC.license_url, citation: CITATION }, 'marked as the example');
  runtime.backend.call = call;
  section('opening: the open path, its error, Retry');
}

// ================================================================ the tag and the citation
const EX_ID = datasets.current.id;
{
  let h = html(TopBar);
  has(h, `<span class="extag" data-example-tag="" title="Source: 10x Genomics · License: CC BY 4.0\n${CITATION}">Example</span>`, 'the tag "Example", its tooltip: the credit, the citation below');
  ok(h.indexOf('data-ds-btn') < h.indexOf('data-example-tag'), 'after the dataset');

  await citations.load();
  eq(dataRefs(), ['data-pbmc3k'], 'the citation is in Citations');
  const ref = citations.list.entries[0];
  eq([ref.text, ref.url, ref.year, ref.kind], [CITATION, PBMC.source_url, 2016, 'dataset'], 'as given, with its source link');
  h = html(CitationsTab);
  has(h, `<h3>${CIT.section('Data', 1)}</h3>`, 'a Data section');
  ok(h.indexOf('Data · 1') < h.indexOf('Software · '), 'before Software');
  has(h, CITATION, 'the citation');
  ok(citations.allText().startsWith(CITATION), 'Copy all starts with it');
  const bib = await runtime.backend.call('citations.export', { format: 'bibtex' });
  ok(bib.startsWith('@misc{pbmc3k,'), 'Download .bib: first');

  // marked again (the effect, a reopen): still one
  await runtime.backend.call('dataset.example', U.markOf(PBMC));
  await examples.ensureMark();
  await citations.load();
  eq(dataRefs(), ['data-pbmc3k'], 'marked again: one reference');
  section('the tag and its tooltip; the citation, once');
}

// ================================================================ Copy link on an example: ?demo=
{
  clip = null;
  ok(await viewLinks.copy({ kind: 'plot', controls: plots.main }), 'copied');
  ok(clip.startsWith(`${ORIGIN}/?backend=mock&demo=pbmc3k#v=1&name=`) && clip.includes('&view='), `the link carries ?demo=pbmc3k (${clip.slice(0, 60)}…)`);
  eq(last().text, VT.copied, 'Link copied');
  section('a view link copied on an example carries ?demo=');
}

// ================================================================ in the workspace: it adds a dataset, the open ones stay
let LINK;
{
  // another dataset first (a file), the example still in the list
  await dataset.prepare({ kind: 'url', url: 'http://example.test/data/mock_pbmc.h5ad' });
  await U.datasets.openFromLoader({ view: false, maxBarcodes: null, keepHvg: false });
  await until(() => !steps.busy && !dataset.pending, 'the other dataset');
  eq(datasets.current.name, 'mock_pbmc', 'another dataset is current');
  eq(dataset.summary.example, undefined, 'not an example');
  hasnt(html(TopBar), 'data-example-tag', 'no tag');
  await citations.load();
  eq(dataRefs(), [], 'no Data reference');
  clip = null;
  await viewLinks.copy({ kind: 'plot', controls: plots.main });
  ok(!clip.includes('demo='), 'a link on another dataset: no ?demo');
  LINK = clip.slice(clip.indexOf('#'));

  // back to the example (its browser copy or its source): the mark is there, the reference once
  await datasets.switchTo(EX_ID, false);
  await until(() => !steps.busy && datasets.currentId === EX_ID && dataset.summary, 'back to the example');
  await examples.ensureMark();
  eq(dataset.summary.example?.id, 'pbmc3k', 'switched back: still the example');
  await citations.load();
  eq(dataRefs(), ['data-pbmc3k'], 'switched back: one reference');
  await datasets.switchTo(datasets.list.find((d) => d.name === 'mock_pbmc').id, false);
  await until(() => !steps.busy && datasets.current?.name === 'mock_pbmc', 'back to mock_pbmc');

  // the example's row while another dataset is open: a new dataset, the others stay
  const names = datasets.list.map((d) => d.name);
  const before = toasts.msgs.length;
  eq(await examples.open(PBMC), true, 'opened from the loader');
  // the example's own entry, Not loaded since it was left, takes it back (as for any file reopened from its source)
  eq(datasets.list.map((d) => d.name), names, 'the open ones stay; its Not loaded entry takes it back');
  eq([datasets.current.id, dataset.source.url], [EX_ID, URL_PBMC], 'the example is current');
  eq(toasts.msgs.slice(before).map((m) => m.text).filter((t) => t.startsWith('Opened')), ['Opened example PBMC 3k'], 'its toast (not "Opened pbmc3k (2)")');
  await citations.load();
  eq(dataRefs(), ['data-pbmc3k'], 'opened again: one reference');
  eq(datasets.loaderOpen, false, 'the loader closed');
  section('in the workspace: added, the others stay');
}

// ================================================================ ?demo=<id>: known, unknown, no demo.json
{
  // known: read once, the address cleaned (the rest of the query and a fragment kept), opened
  goTo('/?backend=mock&demo=pbmc3k#section-2');
  replaced.length = 0;
  eq(examples.read(), 'pbmc3k', 'read');
  eq(replaced, ['/?backend=mock#section-2'], 'the address without ?demo (query and fragment kept)');
  eq(examples.read(), null, 'once');
  const names = datasets.list.map((d) => d.name);
  eq(await examples.demo('pbmc3k'), true, 'a known id opens straight away');
  eq([datasets.list.map((d) => d.name), datasets.current.name, last().text], [[...names, 'pbmc3k (2)'], 'pbmc3k (2)', 'Opened example PBMC 3k'], 'a new dataset (the open ones stay), its toast');

  // unknown: the picker's section, a toast
  goTo('/?demo=pbmc4k');
  await reload([PBMC]);
  const id = examples.read();
  eq(replaced.at(-1), '/', 'cleaned');
  datasets.loaderOpen = false;
  eq(await examples.demo(id), false, 'unknown: nothing opens');
  eq([last().kind, last().text], ['warning', 'No example named pbmc4k'], 'toast "No example named pbmc4k"');
  eq([examples.reveal, datasets.loader], [true, true], 'the picker (the loader here) opens on Example datasets');
  has(html(Picker, { embedded: true }), 'id="example-datasets"', 'the section the picker scrolls to');
  datasets.loaderOpen = false;
  examples.reveal = false;

  // no demo.json: the argument is ignored silently (the address still cleaned)
  goTo('/?backend=mock&demo=pbmc3k');
  const t0 = toasts.msgs.length;
  const d0 = datasets.list.length;
  served = null;
  examples.loading = null;
  await examples.start();
  eq([examples.list, replaced.at(-1), toasts.msgs.length, datasets.list.length, datasets.loaderOpen, viewLinks.hold], [[], '/?backend=mock', t0, d0, false, false], 'no demo.json: nothing, silently');
  section('?demo: known, unknown, no demo.json');
}

// ================================================================ ?demo + #view: the example first, then the view
{
  const name = 'pbmc3k';
  const frag = `#${encodeFragment({ kind: 'plot', name, fp: '', plot: { color: 'leiden' } })}`;
  goTo(`/?backend=mock&demo=pbmc3k${frag}`);
  replaced.length = 0;
  served = [PBMC];
  examples.loading = null;
  const n0 = datasets.list.length;
  const tabs0 = plots.tabs.length;
  // as App does: ?demo first, then the fragment
  const started = examples.start();
  viewLinks.start();
  eq(replaced, [`/?backend=mock${frag}`, '/?backend=mock'], 'both read once: ?demo, then the fragment; the address clean');
  eq([viewLinks.pending?.name, viewLinks.hold, viewLinks.banner], [name, true, null], 'the link waits for the example: no banner');
  eq(viewLinks.maybeApply(), null, 'it does not apply to an open dataset of that name meanwhile');
  await started;
  eq([datasets.list.length >= n0, dataset.source.url, viewLinks.demo, viewLinks.hold], [true, URL_PBMC, 'pbmc3k', false], 'the example opened first');
  eq(plots.tabs.length, tabs0, 'the view not applied before the example is open');
  await viewLinks.maybeApply();
  eq([viewLinks.pending, plots.tabs.length, plots.active.controls.color, last().text], [null, tabs0 + 1, 'leiden', 'Opened linked view'], 'then the view');
  section('?demo + #view');
}

// ================================================================ the banner's "Open example"
{
  // a link that came with an example, the example closed: the banner's primary button opens it
  const name = 'pbmc3k';
  goTo(`/?backend=mock${LINK.replace(/^#.*$/, `#${encodeFragment({ kind: 'plot', name, fp: '', plot: { color: 'stage' } })}`)}`);
  viewLinks.read();
  viewLinks.demo = 'pbmc3k';
  datasets.unload(datasets.currentId);
  if (datasets.dialog) await datasets.doUnload();
  await until(() => !steps.busy && datasets.none, 'unloaded');
  eq(viewLinks.banner, { text: VT.bannerNone(name), other: false }, 'the banner still shows');
  let h = html(ViewLinkBanner);
  ok(/data-sc="btn-primary" data-link-act="example"[^>]*>Open example<\/button>/.test(h), '"Open example" (primary)');
  hasnt(h, 'data-link-act="open"', 'in place of Open…');
  has(h, `data-link-act="dismiss">${VT.dismiss}</button>`, 'Dismiss stays');

  // another dataset open: Apply here, Open example, Dismiss
  await datasets.switchTo(datasets.list.find((d) => d.name === 'mock_pbmc').id, false);
  await until(() => !steps.busy && datasets.current?.name === 'mock_pbmc', 'mock_pbmc');
  h = html(ViewLinkBanner);
  ok(h.indexOf('data-link-act="apply"') < h.indexOf('data-link-act="example"') && h.indexOf('data-link-act="example"') < h.indexOf('data-link-act="dismiss"'), 'Apply here, Open example, Dismiss');

  // an example this deploy doesn't have: Open…
  viewLinks.demo = 'pbmc9k';
  h = html(ViewLinkBanner);
  has(h, `data-link-act="open">${VT.open}</button>`, 'an unknown example: Open…');
  hasnt(h, 'data-link-act="example"', 'no Open example');
  viewLinks.demo = 'pbmc3k';

  // Open example: the example opens, then the link applies
  const tabs0 = plots.tabs.length;
  const opening = examples.open(examples.byId(viewLinks.demo));
  eq(viewLinks.banner, null, 'no banner while it opens');
  hasnt(html(ViewLinkBanner), 'data-link-banner', 'none rendered');
  eq(await opening, true, 'Open example opened it');
  eq([dataset.source.url, last().text], [URL_PBMC, 'Opened example PBMC 3k'], 'the example, its toast');
  await viewLinks.maybeApply();
  eq([viewLinks.pending, viewLinks.demo, plots.tabs.length, plots.active.controls.color], [null, null, tabs0 + 1, 'stage'], 'then the view applied');
  section('the banner: Open example');
}

console.log(`examples UI: ${n} checks passed`);
process.exit(0);
