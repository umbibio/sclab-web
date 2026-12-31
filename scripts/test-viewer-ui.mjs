// The published dataset viewer and its embed (docs/contracts/url-args-viewer-ui.md §3–4, docs/contracts/viewer.md) in
// node on the mock backend: an SSR build, so the components render to HTML with the same stores. Synthetic
// configuration only (placeholder hosts); no DOM, no Python. Effects don't run in SSR: what they would call
// (views.autosave) is called here.
// Checks:
//   - viewer.json: a valid one parsed, each kind of mistake named; loading it: none (404, a page instead of JSON) is the
//     full app, invalid JSON configuration refuses;
//   - viewer mode from a viewer.json: the Boot screen with the dataset's title (no way to the picker), the dataset opened
//     in the browser from its address, the Code reading its download address (code_url), `?dataset=<id>` and a view
//     link's name choosing the dataset, an unknown id ("No dataset named x");
//   - the layout: top bar (name, short citation linking its DOI, About, theme), the left column (About this dataset,
//     cells × genes, the description as safe markdown, the full citation and DOI, Copy citation, Data links and Code,
//     Figures, "Made with sclab · v<version>"), the plot tabs, the inspector without Step;
//   - every removed feature absent (steps, History, Keep/Drop and Drop selected, Label, column editor, Files, kernel, S3,
//     Open and Save, Settings) and unreachable: backend calls outside the viewer's list refused, a kernel refused, the
//     routes (Settings, History & tables, the loader) refused, view only kept, `?demo` ignored, a dataset address not
//     in the configuration refused;
//   - Figures: a click opens the view in a new plot tab; Copy citation ("Citation copied"); Copy link names the dataset;
//   - Pin to Views: kept in localStorage by dataset id, never written to the data;
//   - embed: the compact header (name, Controls, "Open full view ↗"), no tab strip, no top bar or left column, the
//     inspector behind Controls; "Open full view ↗" and Copy link carry the view and drop ?embed;
//   - the frame guards: the full app never framed; the viewer framed only by its origin and embed_allow (ancestorOrigins,
//     else the referrer; none: refused); the notice with "Open in its own tab".
//
//   node scripts/test-viewer-ui.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'viewer-ui-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.0') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/viewer-ui.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
});

// ---------------------------------------------------------------- the page: address, history, clipboard, storage

const ORIGIN = 'https://viewer.example.org';
const BASE = `${ORIGIN}/`;
globalThis.location = { protocol: 'https:', origin: ORIGIN, pathname: '/', search: '?backend=mock', hash: '', href: `${ORIGIN}/?backend=mock`, assign: (u) => assigned.push(u) };
const assigned = [];
const goTo = (rel) => {
  const u = new URL(rel, ORIGIN);
  Object.assign(location, { pathname: u.pathname, search: u.search, hash: u.hash, href: u.href });
};
globalThis.history = { state: null, replaceState: (_s, _t, url) => goTo(url) };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.document = {
  baseURI: BASE,
  referrer: '',
  getElementById: () => null,
  createElement: () => ({ click() {}, remove() {} }),
  body: { appendChild() {} },
  documentElement: {},
  addEventListener() {},
  removeEventListener() {},
};
let clip = null;
Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: async (t) => void (clip = t) }, userAgent: 'node' }, configurable: true });
const realFetch = globalThis.fetch;
const fetched = [];
globalThis.fetch = async (url, init) => {
  fetched.push(String(url));
  if (String(url).endsWith('/demo/demo.json')) return new Response('[]', { status: 200 });
  return realFetch(url, init);
};

const U = await import(pathToFileURL(join(out, 'ui.js')).href);
const { render, dataset, datasets, runtime, ui, toasts, plots, results, views, examples, viewLinks, decodeFragment, encodeFragment } = U;
const { parseViewerConfig, loadViewerConfig, datasetUrl, figureFragment, originOf, viewerMode, VIEWER_CALLS, viewer, appName, VIEWER_TEXT: T, renderMarkdown } = U;
const { frameEnv, fullAppAllowed, viewerAllowed, decideStart, viewerPins, PINS_KEY } = U;
const { ViewerApp, PageNotice, SelectPanel, Inspector, ResultHeader, BootScreen } = U;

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
const until = async (cond, what, ms = 30000) => {
  for (let t = 0; t < ms; t += 20) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`timed out: ${what}`);
};
const rejects = async (p) => {
  try {
    await p;
    return null;
  } catch (e) {
    return e;
  }
};
const last = () => toasts.msgs[toasts.msgs.length - 1];
const section = (s) => console.log(`ok ${s}`);
const html = (C, props) => render(C, props ? { props } : undefined).body.replace(/ class="svelte-[a-z0-9]+"/g, '').replace(/ svelte-[a-z0-9]+/g, '');

// ---------------------------------------------------------------- the configuration (placeholders, synthetic)

const FIG = encodeFragment({ kind: 'plot', name: 'whatever', fp: '', plot: { data_key: 'X_umap', selected_axes_1: 'X_UMAP 1', selected_axes_2: 'X_UMAP 2', color: 'leiden' } });
const CONFIG = {
  datasets: [
    {
      id: 'atlas',
      title: 'Example atlas',
      description_md: 'Cells of **an example** tissue · see [the site](https://lab.example.org/x_y_z) <script>alert(1)</script> and [bad](javascript:alert(1))',
      cells: 2700,
      genes: 1000,
      file: 'atlas.h5ad',
      sha256: 'a'.repeat(64),
      citation: { short: 'Smith et al. 2027 · Journal', full: 'Smith J, Doe A. An example atlas. Journal 1, 1 (2027).', doi: '10.1234/example.5678' },
      data_links: [
        { label: 'Download .h5ad', url: 'https://data.example.org/atlas.h5ad' },
        { label: 'Repository', url: 'https://repo.example.org/record/1' },
      ],
      figures: [
        { label: 'Figure 2A · UMAP by cell type', view: FIG },
        { label: 'Figure 2B · a pasted link', view: `https://viewer.example.org/?dataset=atlas#${FIG}` },
      ],
      code_url: 'https://data.example.org/atlas.h5ad',
    },
    {
      id: 'second',
      title: 'Second example',
      description_md: '',
      cells: 500,
      genes: 800,
      url: 'https://data.example.org/second.h5ad',
      citation: { short: 'Doe 2026', full: 'Doe A. Second. (2026).' },
    },
  ],
  embed_allow: ['https://journal.example.com', 'https://lab.example.org:8443'],
  sclab_site_url: 'https://sclab.example.org',
};

// ================================================================ viewer.json: parsed, checked, loaded
{
  const p = parseViewerConfig(CONFIG);
  ok(p.ok, 'the example configuration is valid');
  eq(p.config.datasets[1].citation.doi, '', 'no doi: empty');
  eq([p.config.datasets[1].data_links, p.config.datasets[1].figures], [[], []], 'no links, no figures: empty lists');
  const bad = (mut, want) => {
    const c = JSON.parse(JSON.stringify(CONFIG));
    mut(c);
    const r = parseViewerConfig(c);
    eq([r.ok, r.ok ? '' : r.error.split(':')[0]], [false, want], `refused: ${want}`);
  };
  bad((c) => (c.datasets = []), 'datasets');
  bad((c) => (c.datasets[0].id = '../x'), 'datasets[0].id');
  bad((c) => (c.datasets[1].id = 'atlas'), 'datasets[1].id');
  bad((c) => (c.datasets[0].url = 'https://data.example.org/a.h5ad'), 'datasets[0]');
  bad((c) => delete c.datasets[0].sha256, 'datasets[0].sha256');
  bad((c) => (c.datasets[0].file = 'sub/atlas.h5ad'), 'datasets[0].file');
  bad((c) => (c.datasets[1].url = 'http://data.example.org/a.h5ad'), 'datasets[1].url');
  bad((c) => (c.datasets[0].figures[0].view = 'not a link'), 'datasets[0].figures[0]');
  bad((c) => (c.datasets[0].data_links[0].url = 'javascript:alert(1)'), 'datasets[0].data_links[0]');
  bad((c) => (c.embed_allow = ['https://journal.example.com/path']), 'embed_allow[0]');
  bad((c) => (c.sclab_site_url = 'javascript:alert(1)'), 'sclab_site_url');
  const noSite = JSON.parse(JSON.stringify(CONFIG));
  delete noSite.sclab_site_url;
  ok(parseViewerConfig(noSite).ok && !('sclab_site_url' in parseViewerConfig(noSite).config), 'no sclab_site_url: allowed (Made with sclab as plain text)');
  eq(originOf('https://lab.example.org:8443'), 'https://lab.example.org:8443', 'an origin with its port');
  eq(figureFragment(`https://x.example/?a=1#${FIG}`), FIG, 'a whole link: its fragment');
  eq(datasetUrl(CONFIG.datasets[0], BASE), `${BASE}atlas.h5ad`, 'a file: next to viewer.json');
  eq(datasetUrl(CONFIG.datasets[1], BASE), 'https://data.example.org/second.h5ad', 'a url: as is');

  const answer = (status, body) => async () => new Response(body, { status });
  eq(await loadViewerConfig(BASE, answer(404, 'no')), null, 'no viewer.json: the full app');
  eq(await loadViewerConfig(BASE, answer(200, '<!doctype html><html>')), null, 'the app page instead of JSON: the full app');
  eq(await loadViewerConfig(BASE, async () => Promise.reject(new Error('offline'))), null, 'a failed fetch: the full app');
  eq((await loadViewerConfig(BASE, answer(200, '{"datasets": []}'))).ok, false, 'JSON that is no configuration: refused, not the full app');
  let asked = '';
  eq((await loadViewerConfig(BASE, async (u) => ((asked = u), new Response(JSON.stringify(CONFIG))))).ok, true, 'a valid one');
  eq(asked, `${BASE}viewer.json`, 'read at the deploy root');
  section('viewer.json');
}

// ================================================================ viewer mode: boot screen, open, the chosen dataset
const config = parseViewerConfig(CONFIG).config;
const URLS = config.datasets.map((d) => datasetUrl(d, BASE));
viewerMode.set(config, URLS, false);

// every backend call the app makes, and the refused ones
const calls = [];
const refused = [];
{
  const inner = runtime.backend.call.bind(runtime.backend);
  runtime.backend.call = (m, p, o) => {
    calls.push({ m, p });
    return inner(m, p, o).catch((e) => {
      if (e?.type === 'NotInViewer') refused.push(m);
      throw e;
    });
  };
}

{
  // the chosen dataset
  eq(viewer.pick({ search: '', hash: '' }).id, 'atlas', 'no argument: the first');
  eq(viewer.pick({ search: '?dataset=second', hash: '' }).id, 'second', '?dataset=<id>');
  eq(viewer.pick({ search: '', hash: `#${encodeFragment({ kind: 'plot', name: appName(config.datasets[1]), fp: '', plot: {} })}` }).id, 'second', "a view link's name picks its dataset");
  eq(viewer.pick({ search: '?dataset=nope', hash: '' }).id, 'atlas', 'an unknown id: the first');
  eq(last().text, 'No dataset named nope', '… with a toast');
  eq(appName(config.datasets[1]), 'second', 'the name a dataset gets: its file without .h5ad');

  // before Python: the boot screen with the dataset's title
  viewer.select(config.datasets[0]);
  let h = html(ViewerApp, { start: false });
  has(h, 'Example atlas', 'the Boot screen shows the dataset title');
  has(h, 'Boot phases', 'the Boot screen');
  hasnt(h, 'Choose data', 'no way to the picker');
  hasnt(h, 'Continue to data', 'no way to the picker (ready)');
  has(html(BootScreen), 'Choose data', 'the full app keeps its boot screen');

  // start: the fragment read (none), Python, the dataset from its address
  goTo('/?backend=mock');
  await viewer.start({ search: '?backend=mock', hash: '' });
  eq([viewer.phase, ui.screen, ui.viewOnly, ui.section], ['ready', 'workspace', true, 'analyze'], 'open: the workspace, view only');
  const stage = calls.find((c) => c.m === 'dataset.stage');
  eq(stage.p.source, { kind: 'url', url: `${BASE}atlas.h5ad`, name: 'atlas.h5ad' }, 'staged from its address next to viewer.json');
  const open = calls.find((c) => c.m === 'dataset.open');
  eq(open.p.origin, { source: 'https://data.example.org/atlas.h5ad', max_barcodes: null }, "the Code reads the data's download address (code_url)");
  eq(datasets.current?.name, 'atlas', 'one dataset, named after its file');
  ok(!calls.some((c) => c.m === 'steps.list' || c.m === 'workflow.list'), 'no steps loaded');
  section('viewer mode: boot screen, open, the chosen dataset');
}

// ================================================================ the layout: kept features
let page;
{
  page = html(ViewerApp, { start: false });
  has(page, 'data-viewer="full"', 'the viewer layout');
  has(page, '<option value="atlas" selected="">Example atlas</option>', 'top bar: the dataset name (a switcher: two datasets)');
  viewerMode.config = { ...config, datasets: [config.datasets[0]] };
  const one = html(ViewerApp, { start: false });
  has(one, '<strong class="name" title="Example atlas">Example atlas</strong>', 'one dataset: its name');
  hasnt(one, 'name="viewer-dataset"', 'one dataset: no switcher');
  viewerMode.config = config;
  has(page, 'href="https://doi.org/10.1234/example.5678" target="_blank" rel="noopener noreferrer" data-short-cite="">Smith et al. 2027 · Journal</a>', 'top bar: the short citation, linking its DOI');
  ok(/data-about="">About<\/button>/.test(page), 'top bar: About');
  has(page, 'aria-label="Theme"', 'top bar: the theme');
  has(page, '<h2>About this dataset</h2>', 'left column: About this dataset');
  has(page, '<h3 class="title">Example atlas</h3>', '… the title');
  has(page, '<p class="muted shape">2,700 × 1,000</p>', '… cells × genes');
  has(page, 'Cells of <strong>an example</strong> tissue', '… the description as markdown');
  has(page, '&lt;script&gt;alert(1)&lt;/script&gt;', '… raw HTML stays text');
  hasnt(page, '<script>alert', '… never rendered');
  has(page, '<a href="https://lab.example.org/x_y_z" target="_blank" rel="noopener noreferrer">the site</a>', '… a link: new tab, rel=noopener, its address unmarked');
  has(page, '[bad](javascript:alert(1))', '… a javascript: link stays text');
  has(page, 'Smith J, Doe A. An example atlas. Journal 1, 1 (2027).', '… the full citation');
  has(page, '<a href="https://doi.org/10.1234/example.5678" target="_blank" rel="noopener noreferrer">10.1234/example.5678</a>', '… its DOI link');
  ok(/data-copy-cite=""[^>]*>.*Copy citation<\/button>/s.test(page), '… Copy citation');
  has(page, 'id="vw-data" class="sec">Data</h3>', 'Data');
  has(page, '<a href="https://data.example.org/atlas.h5ad" target="_blank" rel="noopener noreferrer">Download .h5ad</a>', '… the download link');
  has(page, '>Repository</a>', '… the repository link');
  ok(/data-code="">Code<\/button>/.test(page), '… Code');
  has(page, 'id="vw-figs" class="sec">Figures</h3>', 'Figures');
  has(page, '<span>Figure 2A · UMAP by cell type</span>', '… a curated view');
  has(page, 'href="https://sclab.example.org" target="_blank" rel="noopener noreferrer" data-made-with="">Made with sclab · v0.1.0-dev.0</a>', 'footer: Made with sclab · v<version>, linking the sclab site');
  has(page, 'data-tabs="plot"', 'the plot tabs');
  has(page, 'aria-label="Search genes"', 'the gene search');
  has(page, 'aria-label="Inspector"', 'the inspector');
  eq(ui.tabs.map(([t]) => t), ['plot', 'select', 'views', ...(results.has ? ['results'] : [])], 'inspector tabs: Plot, Select, Views (Results when present), no Step');
  ok(/role="tab"[^>]*>\s*Plot\s*<\/button>/.test(page) && /role="tab"[^>]*>\s*Select\s*<\/button>/.test(page), 'the inspector shows Plot and Select');

  // the collapsible left column
  viewer.leftOpen = false;
  const shut = html(ViewerApp, { start: false });
  hasnt(shut, 'data-viewer-left', 'collapsed: no left column');
  has(shut, 'aria-label="Expand panel"', 'collapsed: Expand');
  viewer.leftOpen = true;

  // About and Code dialogs
  viewer.aboutOpen = true;
  has(html(ViewerApp, { start: false }), 'sclab-web 0.1.0-dev.0', 'About: the app version');
  viewer.aboutOpen = false;
  viewer.codeOpen = true;
  const code = html(ViewerApp, { start: false });
  has(code, 'id="vw-code">Code</h2>', 'Code: a dialog');
  has(code, 'Download .py', 'Code: read only (Copy, Download .py)');
  viewer.codeOpen = false;

  section('the layout: kept features');
}

// ================================================================ removed features: absent
{
  const words = ['Keep selected', 'Drop selected', 'Label…', 'History &amp; tables', 'Workflows', 'Settings', 'Open dataset', 'Save to', 'Export dataset', 'Files', 'Kernel', 'Jupyter', 'S3', 'Run step', 'Add step', 'Layer roles', 'View only'];
  for (const w of words) hasnt(page, w, `absent: ${w}`);
  hasnt(page, 'aria-label="Pipeline"', 'absent: the step row');
  hasnt(page, 'data-rail', 'absent: the rail');
  ui.itab = 'select';
  const sel = html(SelectPanel);
  has(sel, 'cells selected', 'Select: the selection');
  has(sel, 'Add filter', 'Select: filters');
  for (const w of ['Keep selected', 'Drop selected', 'Label…', 'Load into memory first']) hasnt(sel, w, `Select: no ${w}`);
  const insp = html(Inspector);
  hasnt(insp, '>Step<', 'Inspector: no Step tab');
  ui.itab = 'plot';
  const info = results.list[0];
  if (info) {
    const rh = html(ResultHeader, { info, size: 'compact' });
    hasnt(rh, 'Open in History &amp; tables', 'Results: no History & tables');
    hasnt(rh, 'aria-label="Delete"', 'Results: read only (no Delete)');
    hasnt(rh, 'aria-label="Export"', 'Results: no export');
  }
  section('removed features: absent');
}

// ================================================================ removed features: unreachable
{
  const before = refused.length;
  const no = async (m, p = {}) => {
    const e = await rejects(runtime.backend.call(m, p));
    eq(e?.type, 'NotInViewer', `refused at the source: ${m}`);
  };
  for (const m of ['step.run', 'step.action', 'session.replay', 'workflow.set', 'views.save', 'snapshot.save', 'snapshot.restore', 'snapshot.delete', 'dataset.export_h5ad', 'dataset.save_temp', 'dataset.save_server', 'dataset.close', 'dataset.rename', 'dataset.load', 'dataset.example', 's3.save', 's3.put_object', 'files.list', 'files.add', 'table.upload', 'merge.stage', 'packages.install', 'selection.store', 'result.delete', 'result.xlsx', 'live.notebook', 'settings.r'])
    await no(m);
  await no('dataset.stage', { source: { kind: 'url', url: 'https://elsewhere.example.net/x.h5ad' } });
  await no('dataset.stage', { source: { kind: 'file', file: {} } });
  await no('dataset.open', { source: { kind: 'url', url: URLS[0] } });
  ok(VIEWER_CALLS.has('plot.coords') && !VIEWER_CALLS.has('step.run'), 'the list: read-only calls only');
  eq((await runtime.backend.call('dataset.stage', { source: { kind: 'url', url: URLS[1], name: 'second.h5ad' } })).name, 'second.h5ad', "a configured address is staged");

  const kernel = await rejects(runtime.switchBackend({ kind: 'kernel', profile: { baseUrl: 'http://localhost:8888/', token: 'x' } }));
  eq([kernel?.type, runtime.backend.kind], ['NotInViewer', 'mock'], 'a Jupyter kernel: refused');

  ui.openSettings('files');
  ui.goto('data');
  ui.openLog();
  ui.goto('workflows');
  eq(ui.section, 'analyze', 'routes: Settings, History & tables, Log, Workflows refused');
  datasets.add();
  eq(datasets.loader, false, 'the loader (Open dataset…): refused');
  ui.setViewOnly(false);
  eq(ui.viewOnly, true, 'view only stays');
  eq([U.tips.suppressed, U.tips.enabled], [true, false], 'first-visit tips: suppressed');
  ok(!steps().canRunBasic, 'no step can run');

  const nDemo = fetched.filter((u) => u.endsWith('demo.json')).length;
  goTo('/?demo=pbmc3k&backend=mock');
  await examples.start(location);
  eq([fetched.filter((u) => u.endsWith('demo.json')).length, location.search], [nDemo, '?demo=pbmc3k&backend=mock'], '?demo: ignored (not read, not opened)');
  goTo('/?backend=mock');
  goTo('/?open=https%3A%2F%2Fdata.example.org%2Fother.h5ad&server=https%3A%2F%2Fhub.example.org%2Fuser%2Fx%2F&backend=mock');
  const nFetch = fetched.length;
  await U.urlArgs.start(location);
  eq([fetched.length, location.search, U.urlArgs.queue.length, U.urlArgs.checking], [nFetch, '?open=https%3A%2F%2Fdata.example.org%2Fother.h5ad&server=https%3A%2F%2Fhub.example.org%2Fuser%2Fx%2F&backend=mock', 0, false], '?open, ?server: ignored (not read, no dialog)');
  goTo('/?backend=mock');

  const during = refused.slice(0, before);
  ok(!during.includes('views.save') && !during.includes('step.run'), 'opening and drawing needed nothing outside the list');
  section('removed features: unreachable');
}

function steps() {
  return U.steps;
}

// ================================================================ Figures, Copy citation, Copy link, pins
{
  const tabs = plots.tabs.length;
  await viewer.openFigure(config.datasets[0].figures[0]);
  eq(plots.tabs.length, tabs + 1, 'Figures: a new plot tab');
  const t = plots.tabs.at(-1);
  eq([plots.current, t.kind, t.controls.color, t.controls.data_key], [t.id, 'color', 'leiden', 'X_umap'], 'in view, with the figure\'s plot');
  eq(last().text, 'Figure 2A · UMAP by cell type', 'its toast names the figure');
  await viewer.openFigure(config.datasets[0].figures[1]);
  eq(plots.tabs.length, tabs + 2, 'a pasted whole link works too (another new tab)');
  await viewer.openFigure({ label: 'broken', view: 'v=9&view=abc' });
  eq(last().text, 'This link needs a newer sclab-web · reload to update', 'a figure of a newer format says so');

  await viewer.copyCitation();
  eq(clip, 'Smith J, Doe A. An example atlas. Journal 1, 1 (2027). https://doi.org/10.1234/example.5678', 'Copy citation: the full citation and its DOI');
  eq(last().text, 'Citation copied', 'toast "Citation copied"');

  goTo('/?backend=mock');
  ok(await viewLinks.copy(viewer.linkState()), 'Copy link');
  const u = new URL(clip);
  eq(u.searchParams.get('dataset'), 'atlas', 'Copy link names the dataset (?dataset=<id>)');
  const d = decodeFragment(u.hash);
  eq([d.ok, d.link.kind, d.link.plot.color], [true, 'plot', 'leiden'], '… with the view');

  // Pin to Views: this browser only
  const saves = calls.filter((c) => c.m === 'views.save').length;
  const tab = plots.active;
  views.pin({ controls: tab.controls, zoom: null, camera: null, size: [400, 300], markerPx: 3, layer: null }, tab.id);
  views.autosave();
  const kept = JSON.parse(store.get(`${PINS_KEY}atlas`) ?? '[]');
  eq([kept.length, kept[0]?.name], [1, 'View 1'], 'Pin to Views: kept in localStorage under the dataset id');
  eq(calls.filter((c) => c.m === 'views.save').length, saves, '… never written to the data');
  await views.load();
  eq(views.pinned.map((v) => v.spec.name), ['View 1'], 'a new page reads them back');
  viewerMode.dataset = config.datasets[1];
  eq(viewerPins.read(), [], "another dataset's pins are its own");
  viewerMode.dataset = config.datasets[0];

  // a dataset by address: its own key per address (the query left out); the old shared key moves to the first one read
  const src = viewerMode.src;
  viewerMode.dataset = { id: 'src', title: 'a', url: 'https://data.example.org/a.zarr' };
  viewerMode.src = 'https://data.example.org/a.zarr?sig=1';
  const keyA = viewerPins.key();
  viewerMode.src = 'https://DATA.example.org/a.zarr/?sig=2';
  eq(viewerPins.key(), keyA, 'the pins key: the address without its query, trailing slash or host case');
  ok(keyA.startsWith(`${PINS_KEY}src.`) && !keyA.includes('example'), '… a hash, the address not in it');
  store.set(`${PINS_KEY}src`, JSON.stringify([{ name: 'Old view' }]));
  eq(viewerPins.read().map((v) => v.name), ['Old view'], 'the shared #src pins move to the first address read');
  eq([store.get(`${PINS_KEY}src`) ?? null, JSON.parse(store.get(keyA))[0].name], [null, 'Old view'], '… moved, not copied');
  viewerMode.src = 'https://data.example.org/b.zarr';
  ok(viewerPins.key() !== keyA, 'another address: another key');
  eq(viewerPins.read(), [], '… with no pins of the first');
  viewerMode.src = src;
  viewerMode.dataset = config.datasets[0];
  section('Figures, Copy citation, Copy link, Pin to Views');
}

// ================================================================ the switcher
{
  const h = html(ViewerApp, { start: false });
  has(h, 'name="viewer-dataset"', 'several datasets: a switcher');
  ok(/<option value="second"[^>]*>Second example<\/option>/.test(h), '… listing them by title');
  goTo('/?backend=mock&embed=1#x');
  viewer.switchTo('second');
  eq(new URL(assigned.at(-1)).searchParams.get('dataset'), 'second', 'a switch loads its own page (?dataset=<id>)');
  eq(new URL(assigned.at(-1)).hash, '', '… without the old fragment');
  goTo('/?backend=mock');
  section('the switcher');
}

// ================================================================ embed
{
  viewerMode.embed = true;
  goTo('/?backend=mock&embed=1');
  viewer.controlsOpen = false;
  let h = html(ViewerApp, { start: false });
  has(h, 'data-viewer="embed"', 'embed: the compact layout');
  has(h, '<strong class="ename" title="Example atlas">Example atlas</strong>', 'the compact header: the dataset name');
  ok(/data-controls=""[^>]*>.*Controls<\/button>/s.test(h), '… Controls');
  hasnt(h, 'data-viewer-top', 'no top bar');
  hasnt(h, 'data-viewer-left', 'no left column');
  hasnt(h, 'data-tabs="plot"', 'one plot tab, no tab strip');
  hasnt(h, 'aria-label="Inspector"', 'the inspector behind Controls');
  const m = /<a class="full" href="([^"]+)" target="_blank" rel="noopener noreferrer" data-open-full="">Open full view ↗<\/a>/.exec(h);
  ok(m, '"Open full view ↗" in a new tab');
  const full = new URL(m[1].replace(/&amp;/g, '&'));
  eq([full.searchParams.get('dataset'), full.searchParams.has('embed')], ['atlas', false], '… the full view of this dataset (no ?embed)');
  const fd = decodeFragment(full.hash);
  eq([fd.ok, fd.link.kind, fd.link.plot.color, fd.link.plot.data_key], [true, 'plot', 'leiden', 'X_umap'], '… carrying the view in sight');
  viewer.controlsOpen = true;
  ui.dock(undefined, false);
  h = html(ViewerApp, { start: false });
  has(h, 'data-embed-controls', 'Controls: the inspector');
  has(h, 'aria-label="Inspector"', '… plot controls and Select');
  ok(await viewLinks.copy(viewer.linkState()), 'Copy link in the embed');
  const cu = new URL(clip);
  eq([cu.searchParams.has('embed'), cu.searchParams.get('dataset')], [false, 'atlas'], 'Copy link copies the full-view link');
  viewerMode.embed = false;
  viewer.controlsOpen = false;
  goTo('/?backend=mock');
  section('embed');
}

// ================================================================ the frame guards
{
  const win = ({ framed = false, ancestors, referrer = '', origin = ORIGIN }) => {
    const self = {};
    const ao = ancestors ? { length: ancestors.length, item: (i) => ancestors[i] ?? null } : undefined;
    return { self, top: framed ? {} : self, location: { origin, ...(ao ? { ancestorOrigins: ao } : {}) }, document: { referrer } };
  };
  const allow = config.embed_allow;
  const top = frameEnv(win({}));
  eq([fullAppAllowed(top), viewerAllowed(top, allow)], [true, true], 'not framed: both render');
  const evil = frameEnv(win({ framed: true, ancestors: ['https://evil.example.net'] }));
  eq(fullAppAllowed(evil), false, 'the full app: never framed');
  eq(fullAppAllowed(frameEnv(win({ framed: true, ancestors: [ORIGIN] }))), false, '… not even by its own origin');
  eq(viewerAllowed(evil, allow), false, 'the viewer: an unlisted site refused');
  eq(viewerAllowed(frameEnv(win({ framed: true, ancestors: ['https://journal.example.com'] })), allow), true, 'a listed site (ancestorOrigins)');
  eq(viewerAllowed(frameEnv(win({ framed: true, ancestors: ['https://lab.example.org:8443'] })), allow), true, 'a listed site with its port');
  eq(viewerAllowed(frameEnv(win({ framed: true, ancestors: ['https://lab.example.org'] })), allow), false, 'another port: refused');
  eq(viewerAllowed(frameEnv(win({ framed: true, ancestors: ['https://journal.example.com', 'https://evil.example.net'] })), allow), false, 'a listed site inside an unlisted one: refused');
  eq(viewerAllowed(frameEnv(win({ framed: true, ancestors: [ORIGIN] })), allow), true, 'its own origin');
  eq(viewerAllowed(frameEnv(win({ framed: true, referrer: 'https://journal.example.com/article/1' })), allow), true, 'no ancestorOrigins: the referrer, listed');
  eq(viewerAllowed(frameEnv(win({ framed: true, referrer: 'https://evil.example.net/' })), allow), false, '… unlisted');
  eq(viewerAllowed(frameEnv(win({ framed: true, referrer: '' })), allow), false, '… none sent: refused');
  const throwing = { self: {}, get top() { throw new Error('cross-origin'); }, location: { origin: ORIGIN }, document: { referrer: '' } };
  eq(frameEnv(throwing).framed, true, 'a top that cannot be read: framed');
  // what src/main.ts mounts
  const here = `${ORIGIN}/`;
  const good = parseViewerConfig(CONFIG);
  eq(decideStart(null, top, here), { kind: 'app' }, 'no viewer.json, not framed: the full app');
  eq(decideStart(null, frameEnv(win({ framed: true, ancestors: [ORIGIN] })), here), { kind: 'notice', text: "Can't run inside another page", href: here }, 'no viewer.json, framed: the notice, never the app');
  eq(decideStart(good, top, here).kind, 'viewer', 'a viewer.json: the viewer');
  eq(decideStart(good, frameEnv(win({ framed: true, ancestors: ['https://journal.example.com'] })), here).kind, 'viewer', '… framed by a listed site');
  eq(decideStart(good, evil, here), { kind: 'notice', text: "Can't be embedded on this site", href: here }, '… framed by another: the notice');
  eq(decideStart({ ok: false, error: 'datasets: a non-empty list' }, top, here), { kind: 'notice', text: "Can't read viewer.json · datasets: a non-empty list" }, 'a bad viewer.json: its notice, not the app');
  const notice = html(PageNotice, { text: T.framedApp, href: `${ORIGIN}/` });
  has(notice, "Can't run inside another page", 'the full app framed: says so');
  has(notice, `<a href="${ORIGIN}/" target="_blank" rel="noopener noreferrer">Open in its own tab</a>`, '… "Open in its own tab"');
  has(html(PageNotice, { text: T.framedViewer, href: `${ORIGIN}/` }), "Can't be embedded on this site", 'the viewer on an unlisted site');
  hasnt(html(PageNotice, { text: T.badConfig('datasets') }), 'Open in its own tab', 'a bad viewer.json: the notice, no link');
  section('the frame guards');
}

// ================================================================ markdown
{
  eq(renderMarkdown('a <b>b</b> & "c"'), '<p>a &lt;b&gt;b&lt;/b&gt; &amp; &quot;c&quot;</p>', 'raw HTML escaped');
  eq(renderMarkdown('- one\n- *two*\n\nnext `<i>`'), '<ul><li>one</li><li><em>two</em></li></ul><p>next <code>&lt;i&gt;</code></p>', 'lists, emphasis, code');
  eq(renderMarkdown('[x](https://a.example/?q=1&r=2)'), '<p><a href="https://a.example/?q=1&amp;r=2" target="_blank" rel="noopener noreferrer">x</a></p>', 'a link');
  eq(renderMarkdown('[x](data:text/html,hi)'), '<p>[x](data:text/html,hi)</p>', 'a data: link stays text');
  eq(renderMarkdown('[x" onclick="y](https://a.example/)'), '<p><a href="https://a.example/" target="_blank" rel="noopener noreferrer">x&quot; onclick=&quot;y</a></p>', 'no attribute escapes');
  section('markdown');
}

viewerMode.clear();
console.log(`viewer ui: ${n} checks passed`);
process.exit(0);
