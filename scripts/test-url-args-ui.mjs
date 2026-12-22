// ?open= and ?server= in the app (state/urlArgs.svelte.ts, UrlArgsDialog, KernelConnect; docs/contracts/url-args.md) and
// Preview features (state/preview.svelte.ts, Settings › Preview features, the tag) in node on the mock backend: an SSR
// build, so the components render to HTML with the same stores. Placeholder hosts only, a test-only preview feature;
// no DOM, no Python, no network (fetch answers for data.example.org here). Effects don't run in SSR: what they would
// call (urlArgs.settle, viewLinks.maybeApply) is called here.
// Checks:
//   - Preview features: Settings' section with 0 features (intro, "No preview features in this version") and with 1
//     (name, description, switch); switched on: stored, "Reload to apply" (a reload feature: off for the code until
//     the next page), the link reloads; a feature without reload: on at once; junk in storage; the tag and its tooltip;
//   - ?server: local and listed hosts fill the Kernel connect panel (address, focus in the token field, the hint), no
//     dialog; another https host: "Connect to this server?" (host in monospace, Cancel / Continue both secondary),
//     Cancel leaves the panel alone, Continue fills it; remote http: "Use an https address for remote servers", Close
//     only; junk: nothing; a token in ?server (or beside it) stripped from the address and in no state, storage or HTML;
//     a whole printed line pasted in the token field: its address and token;
//   - ?open: "Open this dataset?" (the file name in monospace, "1.2 GB" or "Size unknown", "From <host>" with the full
//     address as its tooltip; Cancel / Open primary); refusals with Close only (not https, file type, can't reach: an
//     HTTP error and a blocked request); Cancel puts the URL tab back; Open: the URL tab's open path and its size check;
//   - precedence: ?server's dialog before ?open's; ?demo drops ?open; the address cleaned once; a #view waits for the
//     ?open dataset (no banner meanwhile) and applies once it is open; a dropped ?open lets its banner show.
//
//   node scripts/test-url-args-ui.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'url-args-ui-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.0') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/url-args-ui.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
});

// ---------------------------------------------------------------- the page: address, history, storage, fetch

const ORIGIN = 'http://localhost:5173';
let reloads = 0;
globalThis.location = { protocol: 'http:', origin: ORIGIN, pathname: '/', search: '?backend=mock', hash: '', href: `${ORIGIN}/?backend=mock`, reload: () => void reloads++ };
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
Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: async () => {} } }, configurable: true });
// what data.example.org answers: url → { status, text, len } or 'throw' (a blocked request)
const answers = new Map();
const asked = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.startsWith('https://data.example.org')) {
    asked.push([init?.method ?? 'GET', u]);
    const a = answers.get(u) ?? { status: 404, text: 'Not Found' };
    if (a === 'throw') throw new TypeError('Failed to fetch');
    return new Response(null, { status: a.status, statusText: a.text, headers: a.len ? { 'content-length': String(a.len) } : {} });
  }
  if (u.endsWith('/demo/demo.json')) return new Response('Not found', { status: 404 });
  return realFetch(url, init);
};

const U = await import(pathToFileURL(join(out, 'ui.js')).href);
const { render, dataset, datasets, runtime, steps, ui, plots, picker, kernelUi, openPending, viewLinks, encodeFragment, urlArgs, URL_ARGS_TEXT: T } = U;
const { preview, PREVIEW_TEXT: P, PREVIEW_KEY, PREVIEW_FEATURES } = U;
const { UrlArgsDialog, KernelConnect, Picker, SettingsPage, PreviewSection, PreviewTag, ViewLinkBanner } = U;

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (c, what) => eq(!!c, true, what);
const has = (h, s, what) => {
  n++;
  if (!h.includes(s)) throw new Error(`FAILED: ${what}: no ${JSON.stringify(s)} in\n${h.slice(0, 3000)}`);
};
const hasnt = (h, s, what) => {
  n++;
  if (h.includes(s)) throw new Error(`FAILED: ${what}: ${JSON.stringify(s)} found`);
};
const count = (h, s) => h.split(s).length - 1;
const until = async (cond, what, ms = 30000) => {
  for (let t = 0; t < ms; t += 20) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`timed out: ${what}`);
};
const section = (s) => console.log(`ok ${s}`);
const unescape = (h) => h.replace(/<!--[^>]*-->/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const html = (C, props) =>
  unescape(
    render(C, props ? { props } : undefined)
      .body.replace(/ class="svelte-[a-z0-9]+"/g, '')
      .replace(/ svelte-[a-z0-9]+/g, ''),
  );
const NB = '\u00a0';
/** the dialog's buttons: [data-sc, text] */
const buttons = (h) => [...h.matchAll(/<button type="button" class="btn" data-sc="([^"]+)"[^>]*>([^<]*)<\/button>/g)].map((m) => [m[1], m[2]]);
/** a fresh page's ?server state */
const freshServer = () => {
  kernelUi.prefill = null;
  kernelUi.seg = 'pyodide';
  urlArgs.queue = [];
  urlArgs.hosts = [];
};

await runtime.boot();

// ================================================================ Preview features
{
  eq(PREVIEW_FEATURES, [], 'no real preview feature registered yet');
  eq(preview.features, [], 'none in the app');
  ui.setSec = 'preview';
  let h = html(SettingsPage);
  has(h, '>Preview features</button>', 'Settings lists "Preview features"');
  ok(h.indexOf('>Preview features</button>') < h.indexOf('>About</button>'), 'before About');
  h = html(PreviewSection);
  has(h, `<h3 id="set-preview">${P.section}</h3>`, 'the section title');
  has(h, `<p class="muted">Not released yet · they can change or go away, and work made with them may not open in later versions</p>`, 'the muted intro');
  has(h, `<p class="muted" data-preview-empty="">No preview features in this version</p>`, '0 features: the empty line');
  hasnt(h, 'role="switch"', 'no switch');
  eq(preview.enabled('anything'), false, 'an unknown feature is off');

  // a test-only feature that needs a reload
  const F = { id: 'test-only', name: 'Test feature', description: 'Only in tests · does nothing', needsReload: true };
  preview.register(F);
  h = html(PreviewSection);
  hasnt(h, 'data-preview-empty', '1 feature: no empty line');
  eq(count(h, 'data-preview-feature='), 1, 'one row');
  has(h, '<span class="name" id="pv-test-only">Test feature</span>', 'its name');
  has(h, '<span class="desc" id="pv-test-only-d">Only in tests · does nothing</span>', 'its muted description');
  ok(/role="switch" class="sw" aria-checked="false"/.test(h), 'a switch, off');
  ok(h.indexOf('class="lines"') < h.indexOf('role="switch"'), 'the switch on the right');
  hasnt(h, 'Reload to apply', 'no Reload link before a change');
  eq(preview.enabled('test-only'), false, 'off');

  preview.set('test-only', true);
  eq(JSON.parse(store.get(PREVIEW_KEY)), { 'test-only': true }, 'kept in localStorage');
  h = html(PreviewSection);
  ok(/role="switch" class="sw on" aria-checked="true"/.test(h), 'the switch on');
  has(h, `data-preview-reload="">Reload to apply</button>`, 'the inline "Reload to apply" link');
  eq(preview.enabled('test-only'), false, 'a reload feature stays as loaded until the reload');
  preview.reload();
  eq(reloads, 1, 'the link reloads the page');
  preview.reset([F]); // the next page
  eq(preview.enabled('test-only'), true, 'after the reload: on');
  hasnt(html(PreviewSection), 'Reload to apply', 'the link goes');
  preview.set('test-only', false);
  has(html(PreviewSection), 'Reload to apply', 'switched back off: the link again');
  eq(preview.enabled('test-only'), true, 'still on until the reload');
  preview.set('test-only', true);
  hasnt(html(PreviewSection), 'Reload to apply', 'back as loaded: no link');

  // a feature without a reload: at once
  preview.register({ id: 'live', name: 'Live feature', description: 'Applies at once' });
  preview.set('live', true);
  eq(preview.enabled('live'), true, 'no reload needed: on at once');
  ok(!/data-preview-feature="live"[\s\S]*Reload to apply/.test(html(PreviewSection)), 'and no Reload link');
  preview.set('live', false);
  eq([preview.enabled('live'), JSON.parse(store.get(PREVIEW_KEY))], [false, { 'test-only': true }], 'off: dropped from storage');
  preview.set('unknown', true);
  eq(JSON.parse(store.get(PREVIEW_KEY)), { 'test-only': true }, 'an unregistered id is not stored');

  // storage junk: all off
  store.set(PREVIEW_KEY, '{not json');
  preview.reset([F]);
  eq(preview.enabled('test-only'), false, 'unreadable storage: off');
  store.set(PREVIEW_KEY, JSON.stringify({ 'test-only': 'yes' }));
  preview.reset([F]);
  eq(preview.enabled('test-only'), false, 'a non-true value: off');
  store.delete(PREVIEW_KEY);
  preview.reset();
  eq(preview.features, [], 'back to the registry: none');

  // the tag
  h = html(PreviewTag);
  eq(h.trim(), '<span class="pvtag" data-preview-tag="" title="Preview feature · can change">Preview</span>', 'the tag "Preview", its tooltip');
  section('Preview features: 0 and 1, the switch, Reload to apply, the tag');
}

// ================================================================ ?server=: local and listed hosts
{
  freshServer();
  goTo('/?backend=mock&server=http%3A%2F%2Flocalhost%3A8888%2Flab%3Ftoken%3Dsecret123#x');
  replaced.length = 0;
  await urlArgs.start();
  eq(replaced, ['/?backend=mock#x'], 'read once, the address cleaned (the rest kept)');
  eq([location.search, location.hash], ['?backend=mock', '#x'], 'no ?server left');
  eq(urlArgs.ask, null, 'local: no dialog');
  eq(kernelUi.prefill?.address, 'http://localhost:8888/', 'the panel takes the address (lab dropped)');
  eq(kernelUi.seg, 'kernel', 'the Kernel connect panel shown');
  let h = html(KernelConnect);
  has(h, 'name="kernel-address"', 'the form');
  ok(/name="kernel-address"[^>]*value="http:\/\/localhost:8888\/"/.test(h), 'the address filled in');
  ok(/name="kernel-token"[^>]*autofocus/.test(h), 'the focus in the token field');
  ok(/name="kernel-token"[^>]*aria-describedby="kc-token-hint"/.test(h), 'the hint describes the field');
  has(h, '<span class="hint tokhint" id="kc-token-hint" data-kc-token-hint="">Paste the token or the whole line the server printed</span>', 'its hint');
  ok(/name="kernel-token"[^>]*>/.test(h) && !/name="kernel-token"[^>]*value=/.test(h), 'the token field empty');
  h = html(Picker);
  has(h, 'data-kc-token-hint', "the picker's Backend card shows it");
  ok(/role="radio" aria-checked="true"[^>]*>Jupyter kernel/.test(h), 'Jupyter kernel chosen');
  // the token is nowhere
  for (const [what, s] of [
    ['the address', location.href],
    ['history', replaced.join(' ')],
    ['state', JSON.stringify([kernelUi.prefill, kernelUi.result, urlArgs.queue])],
    ['storage', JSON.stringify([...store])],
    ['the panel', html(KernelConnect)],
    ['the picker', html(Picker)],
  ])
    hasnt(s, 'secret123', `the token is not in ${what}`);

  // no form without ?server: no hint, no autofocus
  kernelUi.prefill = null;
  h = html(KernelConnect);
  hasnt(h, 'data-kc-token-hint', 'no ?server: no hint');
  ok(!/name="kernel-token"[^>]*autofocus/.test(h), 'no ?server: no autofocus');

  // a remembered connection to another address: its token stays out of a ?server panel
  store.set(U.REMEMBER_KEY, JSON.stringify({ url: 'http://localhost:9999/', token: 'kept-token' }));
  kernelUi.prefillServer('http://127.0.0.1:8888/');
  h = html(KernelConnect);
  ok(/name="kernel-address"[^>]*value="http:\/\/127\.0\.0\.1:8888\/"/.test(h), "?server's address wins over the remembered one");
  ok(!/name="kernel-remember"[^>]* checked/.test(h), 'not "Remember" (that was for another address)');
  store.delete(U.REMEMBER_KEY);

  // listed by the deploy
  freshServer();
  urlArgs.hosts = ['kernel.example.org', '*.hub.example.net'];
  goTo('/?server=https%3A%2F%2Fa.hub.example.net%2Fuser%2Fme%2F');
  await urlArgs.start();
  eq([urlArgs.ask, kernelUi.prefill?.address, location.search], [null, 'https://a.hub.example.net/user/me/', ''], "on the deploy's list: no dialog, the panel filled");
  freshServer();
  urlArgs.hosts = ['kernel.example.org'];
  goTo('/?server=kernel.example.org');
  await urlArgs.start();
  eq([urlArgs.ask, kernelUi.prefill?.address], [null, 'https://kernel.example.org/'], 'listed, no scheme: https');
  section('?server: local and listed, the prefilled panel, the token stripped');
}

// ================================================================ ?server=: another host, remote http, junk
{
  freshServer();
  urlArgs.hosts = ['kernel.example.org'];
  goTo('/?backend=mock&server=https%3A%2F%2Fdev.example.org%3A8443%2F&token=abc999');
  replaced.length = 0;
  await urlArgs.start();
  eq(replaced, ['/?backend=mock'], 'the address cleaned (a token beside ?server too)');
  eq(urlArgs.ask, { kind: 'server', address: 'https://dev.example.org:8443/', host: 'dev.example.org:8443' }, 'another host: asked first');
  eq(kernelUi.prefill, null, 'the panel not filled yet');
  let h = html(UrlArgsDialog);
  has(h, '<h2 id="sc-urlarg-title">Connect to this server?</h2>', 'the title');
  has(h, `<p class="body" data-url-arg-text=""><span class="mono">dev.example.org:8443</span> isn't on this site's list · it would receive your data and files</p>`, 'the host in monospace, the line');
  eq(buttons(h), [['btn-secondary', 'Cancel'], ['btn-secondary', 'Continue']], 'Cancel / Continue, both secondary');
  has(h, 'aria-label="Close"', 'a close button');
  hasnt(h, 'abc999', 'no token');
  urlArgs.dismiss();
  eq([urlArgs.ask, kernelUi.prefill, kernelUi.seg], [null, null, 'pyodide'], 'Cancel: nothing filled, nothing shown');
  eq(html(UrlArgsDialog).trim(), '', 'the dialog closed');

  // Continue: the same prefilled panel
  goTo('/?server=https%3A%2F%2Fdev.example.org%2F');
  await urlArgs.start();
  urlArgs.continueServer();
  eq([urlArgs.ask, kernelUi.prefill?.address, kernelUi.seg], [null, 'https://dev.example.org/', 'kernel'], 'Continue: the panel filled');
  h = html(KernelConnect);
  ok(/name="kernel-address"[^>]*value="https:\/\/dev\.example\.org\/"/.test(h) && /name="kernel-token"[^>]*autofocus/.test(h), 'its address, the focus in the token field');
  has(h, T.tokenHint, 'and the hint');

  // in the workspace: Settings → Backend
  freshServer();
  ui.screen = 'workspace';
  ui.section = 'analyze';
  kernelUi.prefillServer('http://localhost:8888/');
  eq([ui.section, ui.setSec], ['settings', 'backend'], 'in the workspace: Settings → Backend');
  ui.screen = 'picker';

  // remote http: refused, Close only
  freshServer();
  urlArgs.hosts = ['kernel.example.org'];
  goTo('/?server=http%3A%2F%2Fkernel.example.org%3A8888%2F');
  await urlArgs.start();
  eq(urlArgs.ask, { kind: 'server-refused', text: 'Use an https address for remote servers' }, 'remote http: refused (listed or not)');
  h = html(UrlArgsDialog);
  has(h, '<h2 id="sc-urlarg-title">Connect to this server?</h2>', 'the title');
  has(h, '<p class="body" data-url-arg-text="">Use an https address for remote servers</p>', 'the refusal');
  eq(buttons(h), [['btn-secondary', 'Close']], 'Close only');
  urlArgs.dismiss();
  eq([urlArgs.ask, kernelUi.prefill], [null, null], 'Close: nothing');

  // junk: nothing, silently (the address still cleaned)
  for (const junk of ['javascript%3Aalert(1)', 'ftp%3A%2F%2Fexample.org%2F', '', 'http%3A%2F%2Fuser%3Apw%40localhost%3A8888%2F']) {
    freshServer();
    goTo(`/?backend=mock&server=${junk}`);
    await urlArgs.start();
    eq([urlArgs.ask, kernelUi.prefill, location.search], [null, null, '?backend=mock'], `junk ignored: ${junk || '(empty)'}`);
  }
  section('?server: another host (Cancel, Continue), remote http, junk');
}

// ================================================================ the token field takes the whole printed line
{
  // what KernelConnect's paste handling uses: the configurator's parser
  freshServer();
  kernelUi.prefillServer('http://localhost:8888/');
  const h = html(KernelConnect);
  has(h, 'name="kernel-token"', 'the token field');
  eq(U.parseServerLine('    http://127.0.0.1:8888/lab?token=0123abcd'), { ok: true, baseUrl: 'http://127.0.0.1:8888/', host: '127.0.0.1:8888', token: '0123abcd' }, 'a printed line: address and token');
  eq(U.parseServerLine('0123abcd').ok, false, 'a bare token is left as typed');
  section('the token field: the printed line (serverSetup/paste)');
}

// ================================================================ ?open=: refusals
{
  freshServer();
  const refused = async (value, text, what) => {
    goTo(`/?backend=mock&open=${encodeURIComponent(value)}`);
    asked.length = 0;
    await urlArgs.start();
    eq(location.search, '?backend=mock', `${what}: the address cleaned`);
    eq([urlArgs.ask?.kind, urlArgs.ask?.text], ['open-refused', text], `${what}: refused`);
    const h = html(UrlArgsDialog);
    has(h, '<h2 id="sc-urlarg-title">Open this dataset?</h2>', `${what}: the title`);
    eq(buttons(h), [['btn-secondary', 'Close']], `${what}: Close only (no Open)`);
    eq(viewLinks.hold, true, `${what}: a view link holds while it shows`);
    urlArgs.dismiss();
    eq([urlArgs.ask, viewLinks.hold, picker.urlText, picker.tab], [null, false, '', 'local'], `${what}: Close drops it, the picker as it was`);
    return h;
  };
  let h = await refused('http://data.example.org/atlas.h5ad', 'Only https addresses can be opened', 'http');
  has(h, '<p class="body" data-url-arg-text="">Only https addresses can be opened</p>', 'the line');
  eq(asked, [], 'nothing fetched');
  await refused('https://data.example.org/atlas.zarr', 'Unsupported file type · use .h5ad, 10x .h5', 'a .zarr');
  await refused('https://data.example.org/folder/', 'Unsupported file type · use .h5ad, 10x .h5', 'a folder');
  answers.set('https://data.example.org/gone.h5ad', { status: 404, text: 'Not Found' });
  h = await refused('https://data.example.org/gone.h5ad', "Can't reach data.example.org · 404 Not Found", 'a 404');
  has(h, `<p class="body" data-url-arg-text="">Can't reach <span class="mono">data.example.org</span> · 404 Not Found</p>`, 'the host in monospace');
  eq(asked, [['HEAD', 'https://data.example.org/gone.h5ad']], 'one HEAD, as the URL tab checks');
  answers.set('https://data.example.org/blocked.h5ad', 'throw');
  await refused('https://data.example.org/blocked.h5ad', "Can't reach data.example.org · Blocked or no answer · server must allow this site (CORS)", 'blocked');
  section('?open: refusals (https, file type, an HTTP error, blocked), Close only');
}

// ================================================================ ?open=: the dialog, Cancel
{
  answers.set('https://data.example.org/nosize.h5', { status: 200, text: 'OK' });
  goTo(`/?open=${encodeURIComponent('https://data.example.org/nosize.h5')}`);
  await urlArgs.start();
  eq(urlArgs.ask, { kind: 'open', url: 'https://data.example.org/nosize.h5', name: 'nosize.h5', host: 'data.example.org', size: 'Size unknown' }, 'no Content-Length: "Size unknown"');
  has(html(UrlArgsDialog), '<span data-url-arg-size="">Size unknown</span>', 'shown');
  picker.tab = 'local';
  urlArgs.dismiss();
  eq([urlArgs.ask, picker.urlText, viewLinks.hold, dataset.opening, dataset.pending], [null, '', false, null, null], 'Cancel: nothing opens, the URL tab as it was');

  const URL1 = 'https://sub.data.example.org:8443/atlas/atlas.h5ad';
  globalThis.fetch = ((f) => async (url, init) => (String(url) === URL1 ? new Response(null, { status: 200, statusText: 'OK', headers: { 'content-length': '1200000000' } }) : f(url, init)))(globalThis.fetch);
  goTo(`/?open=${encodeURIComponent(URL1)}`);
  await urlArgs.start();
  const h = html(UrlArgsDialog);
  has(h, 'role="dialog" aria-modal="true"', 'a modal dialog');
  has(h, '<h2 id="sc-urlarg-title">Open this dataset?</h2>', 'the title');
  has(h, '<span class="mono name" data-url-arg-name="">atlas.h5ad</span>', 'the file name in monospace');
  has(h, `<span data-url-arg-size="">1.2${NB}GB</span>`, 'its size');
  has(h, `<span data-url-arg-from="" title="${URL1}">From <span class="mono">sub.data.example.org:8443</span></span>`, 'From the full host (subdomains, port) in monospace, the address in its tooltip');
  eq(buttons(h), [['btn-secondary', 'Cancel'], ['btn-primary', 'Open']], 'Cancel / Open (primary)');
  ok(h.indexOf('data-url-arg-name') < h.indexOf('data-url-arg-size') && h.indexOf('data-url-arg-size') < h.indexOf('data-url-arg-from'), 'three lines: name, size, from');
  eq([dataset.opening, dataset.pending], [null, null], 'nothing opens by itself');
  urlArgs.dismiss();
  section('?open: the dialog (name, size or "Size unknown", from), Cancel');
}

// ================================================================ precedence: ?server, then ?open; #view after it opens
{
  freshServer();
  urlArgs.hosts = [];
  answers.set('https://data.example.org/atlas.h5ad', { status: 200, text: 'OK', len: 94_859_278 });
  const frag = `#${encodeFragment({ kind: 'plot', name: 'atlas', fp: '', plot: { color: 'leiden' } })}`;
  goTo(`/?backend=mock&server=${encodeURIComponent('https://dev.example.org/')}&open=${encodeURIComponent('https://data.example.org/atlas.h5ad')}${frag}`);
  replaced.length = 0;
  // as App does: these first, then ?demo's reader, then the fragment
  const started = urlArgs.start();
  viewLinks.start();
  eq(replaced, [`/?backend=mock${frag}`, '/?backend=mock'], 'read once: ?server and ?open, then the fragment; the address clean');
  eq([viewLinks.pending?.name, viewLinks.hold, viewLinks.banner], ['atlas', true, null], 'the link waits for the ?open dataset: no banner');
  eq(urlArgs.ask?.kind, 'server', "?server's dialog first");
  await started;
  eq(urlArgs.queue.map((a) => a.kind), ['server', 'open'], "?open's waits behind it");
  urlArgs.dismiss();
  eq(urlArgs.ask?.kind, 'open', "then ?open's");
  eq(viewLinks.hold, true, 'canceling ?server leaves the link waiting');

  // Open: the URL tab's open path, then the size check
  const opening = urlArgs.open();
  eq([picker.tab, picker.urlText], ['url', 'https://data.example.org/atlas.h5ad'], 'the URL tab with the URL');
  ok(dataset.opening, 'staging (Selected data shows it)');
  await opening;
  eq([dataset.pending?.phase, dataset.pending?.source], ['check', { kind: 'url', url: 'https://data.example.org/atlas.h5ad', name: 'atlas.h5ad', linked: true }], 'the size check takes over, the source marked as from a link');
  urlArgs.settle();
  eq(viewLinks.hold, true, 'the link still waits during the size check');
  has(html(Picker), 'role="dialog"', 'the size check shows over the picker');
  await openPending(null);
  await until(() => ui.screen === 'workspace' && !steps.busy && !dataset.pending, 'opened');
  eq(datasets.current?.name, 'atlas', 'the dataset is open');
  urlArgs.settle();
  eq(viewLinks.hold, false, 'then the link goes on');
  const tabs0 = plots.tabs.length;
  await viewLinks.maybeApply();
  eq([viewLinks.pending, plots.tabs.length, plots.active.controls.color], [null, tabs0 + 1, 'leiden'], 'the #view applies after ?open loads');
  section('precedence: ?server first, ?open, then the #view');
}

// ================================================================ precedence: ?demo drops ?open; a dropped ?open lets the banner show
{
  goTo(`/?backend=mock&demo=pbmc3k&open=${encodeURIComponent('https://data.example.org/atlas.h5ad')}`);
  replaced.length = 0;
  asked.length = 0;
  await urlArgs.start();
  eq([urlArgs.ask, asked, replaced, viewLinks.hold], [null, [], ['/?backend=mock&demo=pbmc3k'], false], '?demo wins: ?open dropped unread, ?demo left for its reader');

  // a link with an ?open that is canceled: its banner shows
  const frag = `#${encodeFragment({ kind: 'plot', name: 'other', fp: '', plot: {} })}`;
  goTo(`/?open=${encodeURIComponent('https://data.example.org/atlas.h5ad')}${frag}`);
  const started = urlArgs.start();
  viewLinks.start();
  eq(viewLinks.banner, null, 'no banner while ?open is pending');
  await started;
  urlArgs.dismiss();
  eq(viewLinks.hold, false, 'Cancel: the link goes on');
  ok(viewLinks.banner, 'its banner shows');
  has(html(ViewLinkBanner), 'data-link-banner', 'rendered');
  viewLinks.dismiss();
  section('precedence: ?demo over ?open; a dropped ?open');
}

console.log(`url args UI: ${n} checks passed`);
process.exit(0);
