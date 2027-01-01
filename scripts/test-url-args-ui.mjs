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
//     address as its tooltip; Cancel / Open primary); refusals with Close only (not https, can't reach: an HTTP error
//     and a blocked request); Cancel puts the URL tab back; Open: the URL tab's open path and its size check;
//   - ?open of a Zarr store (a second copy of the app, a fresh page): the dialog with nothing fetched (Cancel: still
//     nothing); after Open one check (zarr.json, then .zmetadata) without cookies or a referrer; its refusals (not a
//     Zarr store, a store at an address without .zarr, no consolidated metadata, an HTTP error, blocked, no answer in
//     time); a v3 and a v2 store open in view only through the URL tab's Zarr path, from the picker and from the
//     workspace; a #view applies once the store is open; each embed plot type's view link lands in its app view;
//   - precedence: ?server's dialog before ?open's; ?demo drops ?open; the address cleaned once; a #view waits for the
//     ?open dataset (no banner meanwhile) and applies once it is open; a dropped ?open lets its banner show;
//   - the link's roles, title, basis, color: the dialog (the title as text, the file name muted under it, the roles
//     line; a long title cut at 80 with its tooltip); every role accepted: opened at once with them, "Layer roles set
//     from the link" with Change; a refused one: the size check's Layer roles prefilled with the rest, the row's note;
//     a missing layer, basis or color: "Not in this dataset: …"; the title the record's name; a Zarr: the step Layer
//     roles prefilled; a link over 8,000 characters refused; several opens: the first, a muted line; parameters not
//     valid: "Ignored from the link: …" once open;
//   - an address without a file type (an API's download link): no Zarr store, read as a file named from its path; HEAD
//     refused or throwing: a ranged GET (fake fetch, and a real local server: a whole body dropped unread, no cookies);
//   - the first plot: the dataset info's default embedding.
//
//   node scripts/test-url-args-ui.mjs
import { mkdtempSync, readFileSync } from 'node:fs';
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
// what data.example.org answers: url → { status, text, len, body } or 'throw' (a blocked request)
const answers = new Map();
const asked = [];
/** each request's cookies and referrer settings */
const sent = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.startsWith('https://data.example.org')) {
    asked.push([init?.method ?? 'GET', u]);
    sent.push([init?.credentials, init?.referrerPolicy, init?.redirect]);
    const a = answers.get(u) ?? { status: 404, text: 'Not Found' };
    if (a === 'throw') throw new TypeError('Failed to fetch');
    return new Response(a.body ?? null, { status: a.status, statusText: a.text, headers: a.len ? { 'content-length': String(a.len) } : {} });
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
/** "Open this dataset?"'s name lines (LinkName.svelte): the link's title (null: none), the file name, its host. */
const nameLines = (h) => ({
  title: h.match(/data-link-title="" title="[^"]*">(.*?)<\/span>/)?.[1] ?? null,
  name: h.match(/<span class="start">([^<]*)<\/span><span class="end">([^<]*)<\/span>/)?.slice(1).join(''),
  host: h.match(/data-link-host="">([^<]*)</)?.[1],
});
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
  answers.set('https://data.example.org/gone.h5ad', { status: 404, text: 'Not Found' });
  h = await refused('https://data.example.org/gone.h5ad', "Can't reach data.example.org · 404 Not Found", 'a 404');
  has(h, `<p class="body" data-url-arg-text="">Can't reach <span class="mono">data.example.org</span> · 404 Not Found</p>`, 'the host in monospace');
  eq(asked, [['HEAD', 'https://data.example.org/gone.h5ad'], ['GET', 'https://data.example.org/gone.h5ad']], 'HEAD, then a GET of the first byte when HEAD fails, as the URL tab checks');
  answers.set('https://data.example.org/blocked.h5ad', 'throw');
  await refused('https://data.example.org/blocked.h5ad', "Can't reach data.example.org · Blocked or no answer · server must allow this site (CORS)", 'blocked');
  // the reader's host check (the embed's) before any request: the viewer's words, the host in monospace
  for (const [value, host] of [
    ['https://127.0.0.1/a.h5ad', '127.0.0.1'],
    ['https://localhost:8443/s/atlas.zarr', 'localhost:8443'],
    ['https://192.168.1.10/api/files/x/content', '192.168.1.10'],
    ['https://x.nip.io/a.h5ad', 'x.nip.io'],
    ['https://user:pw@data.example.org/a.h5ad', 'data.example.org'],
  ]) {
    h = await refused(value, T.blockedHost(host), host);
    has(h, `<p class="body" data-url-arg-text="">Can't show data from <span class="mono">${host}</span> · this host is blocked</p>`, `${host}: the viewer's words`);
    eq(asked, [], `${host}: nothing fetched`);
  }
  section('?open: refusals (https, an HTTP error, blocked; a host the reader refuses), Close only');
}

// ================================================================ ?open=: the dialog, Cancel
{
  answers.set('https://data.example.org/nosize.h5', { status: 200, text: 'OK' });
  goTo(`/?open=${encodeURIComponent('https://data.example.org/nosize.h5')}`);
  await urlArgs.start();
  eq(urlArgs.ask, { kind: 'open', url: 'https://data.example.org/nosize.h5', name: 'nosize.h5', host: 'data.example.org', size: 'Size unknown', format: 'file' }, 'no Content-Length: "Size unknown"');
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
  eq(nameLines(h), { title: null, name: 'atlas.h5ad', host: ' · sub.data.example.org:8443' }, 'the file name · its host');
  has(h, `<span data-url-arg-size="">1.2${NB}GB</span>`, 'its size');
  has(h, `<span data-url-arg-from="" title="${URL1}">From <span class="mono">sub.data.example.org:8443</span></span>`, 'From the full host (subdomains, port) in monospace, the address in its tooltip');
  eq(buttons(h), [['btn-secondary', 'Cancel'], ['btn-primary', 'Open']], 'Cancel / Open (primary)');
  ok(h.indexOf('data-link-name') < h.indexOf('data-url-arg-size') && h.indexOf('data-url-arg-size') < h.indexOf('data-url-arg-from'), 'three lines: name, size, from');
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

// ================================================================ ?open= of a Zarr store: a fresh page (a second copy of the app)
{
  goTo('/?backend=mock'); // the mock backend, chosen when the app loads
  const Z = await import(`${pathToFileURL(join(out, 'ui.js')).href}?zarr`);
  ok(Z.urlArgs !== urlArgs && Z.dataset !== dataset, 'a second copy: fresh state');
  const zhtml = (C) =>
    unescape(
      Z.render(C)
        .body.replace(/ class="svelte-[a-z0-9]+"/g, '')
        .replace(/ svelte-[a-z0-9]+/g, ''),
    );
  Z.urlArgs.hosts = [];
  await Z.runtime.boot();
  const STORE = { status: 200, text: 'OK', body: JSON.stringify({ zarr_format: 3, node_type: 'group', attributes: { 'encoding-type': 'anndata' }, consolidated_metadata: { kind: 'inline', must_understand: false, metadata: {} } }) };
  const V2 = { status: 200, text: 'OK', body: JSON.stringify({ zarr_consolidated_format: 1, metadata: { '.zgroup': { zarr_format: 2 }, '.zattrs': { 'encoding-type': 'anndata' } } }) };
  /** the address with ?open, then its dialog: nothing fetched until Open */
  const ask = async (value, frag = '') => {
    goTo(`/?backend=mock&open=${encodeURIComponent(value)}${frag}`);
    asked.length = 0;
    sent.length = 0;
    const started = Z.urlArgs.start();
    if (frag) Z.viewLinks.start();
    await started;
    eq(location.search, '?backend=mock', `${value}: the address cleaned`);
    eq([Z.urlArgs.ask?.kind, asked], ['open', []], `${value}: "Open this dataset?", nothing fetched before Open`);
    return Z.urlArgs.ask;
  };
  const noCookies = (what) => {
    ok(sent.length > 0, `${what}: checked`);
    eq(sent.filter(([c, r]) => c !== 'omit' || r !== 'no-referrer'), [], `${what}: every check without cookies or a referrer`);
  };

  // the dialog, Cancel
  let a = await ask('https://data.example.org/stores/lung.zarr/?sig=abc');
  eq(a, { kind: 'open', url: 'https://data.example.org/stores/lung.zarr/', name: 'lung.zarr', host: 'data.example.org', size: 'Size unknown', format: 'zarr' }, 'a .zarr: its name, "Size unknown", the query dropped');
  let h = zhtml(Z.UrlArgsDialog);
  has(h, '<h2 id="sc-urlarg-title">Open this dataset?</h2>', 'the title');
  eq(nameLines(h).name, 'lung.zarr', 'the store name');
  has(h, '<span data-url-arg-size="">Size unknown</span>', 'Size unknown');
  has(h, '<span data-url-arg-from="" title="https://data.example.org/stores/lung.zarr/">From <span class="mono">data.example.org</span></span>', 'From the host');
  eq(buttons(h), [['btn-secondary', 'Cancel'], ['btn-primary', 'Open']], 'Cancel / Open');
  eq(Z.viewLinks.hold, true, 'a view link would wait');
  Z.urlArgs.dismiss();
  eq([Z.urlArgs.ask, asked, Z.viewLinks.hold, Z.picker.urlText, Z.picker.tab, Z.dataset.opening, Z.dataset.pending], [null, [], false, '', 'local', null, null], 'Cancel: nothing fetched, nothing opens, the picker as it was');
  for (const s of [location.href, replaced.join(' ')]) hasnt(s, 'sig=abc', 'the address keeps no ?open');

  a = await ask('https://data.example.org/stores/plain');
  eq([a.name, a.format, a.size], ['plain', 'maybe-zarr', 'Size unknown'], 'another https address: asked too (maybe a Zarr store)');
  Z.urlArgs.dismiss();
  eq(asked, [], 'Cancel: nothing fetched');

  // refusals after Open (Close only), the picker untouched
  const refusedAfterOpen = async (value, text, what, want) => {
    await ask(value);
    await Z.urlArgs.open();
    eq([Z.urlArgs.ask?.kind, Z.urlArgs.ask?.text], ['open-refused', text], `${what}: refused after Open`);
    eq(asked, want, `${what}: what was checked`);
    noCookies(what);
    const h = zhtml(Z.UrlArgsDialog);
    eq(buttons(h), [['btn-secondary', 'Close']], `${what}: Close only`);
    eq(Z.viewLinks.hold, true, `${what}: a view link waits while it shows`);
    Z.urlArgs.dismiss();
    eq([Z.urlArgs.ask, Z.viewLinks.hold, Z.picker.urlText, Z.picker.tab, Z.dataset.opening, Z.dataset.pending], [null, false, '', 'local', null, null], `${what}: Close, nothing opens, the picker as it was`);
    return h;
  };
  const G = (u) => ['GET', u];
  h = await refusedAfterOpen('https://data.example.org/stores/plain', 'Not a Zarr store · no zarr.json or .zmetadata at this address', 'maybe Zarr, neither key, not a file either', [G('https://data.example.org/stores/plain/zarr.json'), G('https://data.example.org/stores/plain/.zmetadata'), ['HEAD', 'https://data.example.org/stores/plain'], G('https://data.example.org/stores/plain')]);
  has(h, '<p class="body" data-url-arg-text="">Not a Zarr store · no zarr.json or .zmetadata at this address</p>', 'the line');
  answers.set('https://data.example.org/page.zarr/zarr.json', { status: 200, text: 'OK', body: '<!doctype html><title>Home</title>' });
  answers.set('https://data.example.org/page.zarr/.zmetadata', { status: 200, text: 'OK', body: '<!doctype html><title>Home</title>' });
  await refusedAfterOpen('https://data.example.org/page.zarr', 'Not a Zarr store · no zarr.json or .zmetadata at this address', 'a .zarr answering HTML (an SPA host)', [G('https://data.example.org/page.zarr/zarr.json'), G('https://data.example.org/page.zarr/.zmetadata')]);
  answers.set('https://data.example.org/stores/v3/zarr.json', STORE);
  answers.set('https://data.example.org/nocons.zarr/zarr.json', { status: 200, text: 'OK', body: JSON.stringify({ zarr_format: 3, node_type: 'group' }) });
  await refusedAfterOpen('https://data.example.org/nocons.zarr', 'No consolidated metadata · write with sclab.io.write_web_zarr', 'no consolidated metadata', [G('https://data.example.org/nocons.zarr/zarr.json')]);
  answers.set('https://data.example.org/err.zarr/zarr.json', { status: 500, text: 'Internal Server Error' });
  h = await refusedAfterOpen('https://data.example.org/err.zarr', "Can't reach data.example.org · 500 Internal Server Error", 'an HTTP error', [G('https://data.example.org/err.zarr/zarr.json')]);
  has(h, `<p class="body" data-url-arg-text="">Can't reach <span class="mono">data.example.org</span> · 500 Internal Server Error</p>`, 'the host in monospace');
  answers.set('https://data.example.org/blocked.zarr/zarr.json', 'throw');
  // the second request: did it answer with a redirect? (redirect: 'manual', nothing followed)
  await refusedAfterOpen('https://data.example.org/blocked.zarr', "Can't reach data.example.org · Blocked or no answer · server must allow this site (CORS)", 'blocked', [G('https://data.example.org/blocked.zarr/zarr.json'), G('https://data.example.org/blocked.zarr/zarr.json')]);
  eq(sent.map(([, , rd]) => rd), ['error', 'manual'], 'blocked: asked again only to tell a redirect');
  // no answer in time (a short timeout here; 8 s in the app)
  {
    const f = globalThis.fetch;
    globalThis.fetch = (url, init) =>
      String(url).startsWith('https://data.example.org/slow.zarr/')
        ? new Promise((_, no) => init.signal.addEventListener('abort', () => no(new DOMException('aborted', 'AbortError'))))
        : f(url, init);
    eq(await Z.checkZarr('https://data.example.org/slow.zarr', 30), { st: 'timeout' }, 'no answer in time: timeout');
    globalThis.fetch = f;
    eq(T.cantReach('data.example.org', T.noAnswer), "Can't reach data.example.org · No answer", 'its words');
  }
  // while the store is checked: the dialog stays, Open off; Cancel then: nothing opens, no refusal after
  {
    const f = globalThis.fetch;
    let answer;
    globalThis.fetch = (url, init) => (String(url).startsWith('https://data.example.org/wait.zarr/') ? new Promise((r) => (answer = () => r(new Response(STORE.body, { status: 200 })))) : f(url, init));
    await ask('https://data.example.org/wait.zarr');
    const opening = Z.urlArgs.open();
    eq([Z.urlArgs.checking, Z.urlArgs.ask?.kind], [true, 'open'], 'checking: the dialog stays');
    const btn = zhtml(Z.UrlArgsDialog).match(/<button[^>]*data-url-arg-act="open"[^>]*>/)?.[0] ?? '';
    ok(/ disabled[ >=]/.test(btn) && btn.includes('aria-busy="true"'), `its Open off while checking: ${btn}`);
    await Z.urlArgs.open();
    eq(Z.urlArgs.checking, true, 'a second Open meanwhile: nothing more');
    Z.urlArgs.dismiss();
    answer();
    await opening;
    eq([Z.urlArgs.ask, Z.urlArgs.checking, Z.viewLinks.hold, Z.picker.urlText, Z.dataset.opening, Z.dataset.pending], [null, false, false, '', null, null], 'Cancel while checking: nothing opens, no dialog after');
    eq(zhtml(Z.UrlArgsDialog).trim(), '', 'no dialog');
    globalThis.fetch = f;
  }
  eq(await Z.checkZarr('https://data.example.org/stores/v3/'), { st: 'v3', consolidated: true }, 'checkZarr: a v3 store');
  answers.set('https://data.example.org/old.zarr/.zmetadata', V2);
  eq(await Z.checkZarr('https://data.example.org/old.zarr'), { st: 'v2' }, 'checkZarr: a v2 store with consolidated metadata');
  answers.set('https://data.example.org/s3.zarr/zarr.json', { status: 403, text: 'Forbidden' });
  eq(await Z.checkZarr('https://data.example.org/s3.zarr'), { st: 'none' }, "checkZarr: 403 is a missing key (anonymous S3's answer)");
  section('?open of a Zarr store: the dialog with nothing fetched, Cancel, refusals after Open');

  // a v3 store from the picker, with a #view: the URL tab's Zarr path, view only, then the link applies
  answers.set('https://data.example.org/stores/lung.zarr/zarr.json', STORE);
  const frag = `#${Z.encodeFragment({ kind: 'plot', name: 'lung', fp: '', plot: { color: 'leiden' } })}`;
  await ask('https://data.example.org/stores/lung.zarr', frag);
  eq([Z.viewLinks.pending?.name, Z.viewLinks.hold, Z.viewLinks.banner], ['lung', true, null], 'the link waits for the store: no banner');
  await Z.urlArgs.open();
  eq(asked, [G('https://data.example.org/stores/lung.zarr/zarr.json')], 'one check after Open, nothing downloaded (read in place)');
  noCookies('the store');
  eq(Z.urlArgs.ask, null, 'no dialog');
  await until(() => Z.ui.screen === 'workspace' && !Z.dataset.pending && !Z.steps.busy, 'the store opened');
  eq([Z.picker.tab, Z.picker.urlText], ['url', 'https://data.example.org/stores/lung.zarr'], 'through the URL tab');
  eq(Z.dataset.source, { kind: 'url', url: 'https://data.example.org/stores/lung.zarr', name: 'lung.zarr', linked: true, format: 'zarr' }, 'its source: the address, from a link, a Zarr store');
  eq([Z.datasets.current?.name, !!Z.dataset.lazy, Z.ui.viewOnly], ['lung', true, true], 'open in view only, named after the store');
  Z.urlArgs.settle();
  eq(Z.viewLinks.hold, false, 'then the link goes on');
  await Z.viewLinks.maybeApply();
  eq([Z.viewLinks.pending, Z.plots.active?.controls?.color], [null, 'leiden'], 'the #view applies after the Zarr store opens');
  section('?open of a Zarr store: from the picker, view only, the #view after it');

  // each embed plot type's view link (Explore's payload) on the open store
  const base = { plot: 'embedding', basis: null, dims: [1, 2], color: null, gene: null, genes: [], x: null, y: null, group: null, split: null, fit: 'loess', layer: null };
  const lands = async (shown, what) => {
    const before = Z.toasts.msgs.length;
    Z.viewLinks.read(`#${Z.embedLinkFragment({ ...base, ...shown }, 'lung', null)}`);
    eq(Z.viewLinks.pending?.name, 'lung', `${what}: the link names the store`);
    await Z.viewLinks.maybeApply();
    eq(Z.viewLinks.pending, null, `${what}: applied`);
    const t = Z.toasts.msgs[Z.toasts.msgs.length - 1];
    eq([Z.toasts.msgs.length > before, t?.kind, t?.text], [true, 'success', 'Opened linked view'], `${what}: nothing left out`);
    return Z.plots.active;
  };
  let t = await lands({ plot: 'embedding', basis: 'X_umap', color: 'leiden' }, 'embedding by a column');
  eq([t.kind, t.controls.data_key, t.controls.selected_axes_1, t.controls.selected_axes_2, t.controls.color], ['color', 'X_umap', 'X_UMAP 1', 'X_UMAP 2', 'leiden'], 'embedding: the cell plot, its basis, axes and color');
  t = await lands({ plot: 'embedding', basis: 'X_pca', dims: [2, 3], gene: 'CD3E' }, 'embedding by a gene');
  eq([t.controls.data_key, t.controls.selected_axes_1, t.controls.selected_axes_2, t.controls.gene?.gene], ['X_pca', 'X_PCA 2', 'X_PCA 3', 'CD3E'], 'embedding by a gene: the gene colors it');
  t = await lands({ plot: 'scatter', x: 'total_counts', y: 'n_genes', color: 'stage' }, 'scatter');
  eq([t.controls.data_key, t.controls.selected_axes_1, t.controls.selected_axes_2, t.controls.color], ['metadata', 'total_counts', 'n_genes', 'stage'], 'scatter: the metadata plot');
  t = await lands({ plot: 'hist', x: 'total_counts' }, 'histogram');
  eq([t.controls.n_dimensions, t.controls.dist?.v, t.controls.dist?.hist, t.controls.dist?.group], ['1D', 'obs:total_counts', 'hist', null], 'histogram: the 1D plot');
  t = await lands({ plot: 'density', x: 'total_counts', group: 'stage' }, 'density');
  eq([t.controls.dist?.v, t.controls.dist?.hist, t.controls.dist?.group], ['obs:total_counts', 'density', 'stage'], 'density: by group');
  t = await lands({ plot: 'violin', gene: 'CD3E', group: 'leiden', split: 'stage' }, 'violin');
  eq([t.controls.dist?.v, t.controls.dist?.group, t.controls.dist?.split, t.controls.dist?.gkind], ['gene:CD3E', 'leiden', 'stage', 'violin'], 'violin: a gene by group, split');
  t = await lands({ plot: 'strip', x: 'n_genes', group: 'stage' }, 'strip');
  eq([t.controls.dist?.v, t.controls.dist?.group, t.controls.dist?.gkind], ['obs:n_genes', 'stage', 'strip'], 'strip');
  t = await lands({ plot: 'violins', gene: 'CD3E', group: 'leiden', split: 'stage' }, 'violins by group');
  eq([t.kind, t.gene, t.x, t.split, t.o.fit], ['genes', 'CD3E', 'leiden', 'stage', 'none'], 'violins by group: the Genes tab');
  t = await lands({ plot: 'trend', gene: 'CD3E', x: 'total_counts', fit: 'loess' }, 'trend');
  eq([t.kind, t.gene, t.x, t.split, t.o.fit], ['genes', 'CD3E', 'total_counts', '', 'loess'], 'trend: the Genes tab along a number');
  t = await lands({ plot: 'dots', genes: ['MS4A1', 'CD3E'], group: 'leiden' }, 'dot plot');
  eq([t.kind, t.gene, t.x, t.split], ['genes', 'MS4A1', 'leiden', ''], 'dot plot: no link kind (SPEC §7), its first gene by the same group');
  section('the embed plot types: their view links land in the app (the dot plot: its first gene)');

  // a v2 store from the workspace: the loader, then view only
  answers.set('https://data.example.org/v2/old.zarr/.zmetadata', V2);
  await ask('https://data.example.org/v2/old.zarr');
  await Z.urlArgs.open();
  eq(asked, [G('https://data.example.org/v2/old.zarr/zarr.json'), G('https://data.example.org/v2/old.zarr/.zmetadata')], 'a v2 store: zarr.json missing, .zmetadata found');
  await until(() => Z.datasets.current?.name === 'old' && !Z.dataset.pending && !Z.steps.busy && !Z.steps.job.dataset, 'the v2 store opened');
  eq([Z.ui.screen, !!Z.dataset.lazy, Z.dataset.source?.url, Z.dataset.source?.linked], ['workspace', true, 'https://data.example.org/v2/old.zarr', true], 'from the workspace: open in view only');
  section('?open of a Zarr store: a v2 store, from the workspace');

  // a store at an address without .zarr (sclab dev103's format="zarr"): it opens, with or without a trailing slash
  for (const [value, url, name] of [
    ['https://data.example.org/stores/v3?x=1', 'https://data.example.org/stores/v3', 'v3'],
    ['https://data.example.org/datasets/atlas-v2/', 'https://data.example.org/datasets/atlas-v2/', 'atlas-v2'],
  ]) {
    answers.set(`${url.replace(/\/$/, '')}/zarr.json`, STORE);
    const a = await ask(value);
    eq([a.url, a.name, a.format], [url, name, 'maybe-zarr'], `${name}: maybe a Zarr store, the query dropped`);
    await Z.urlArgs.open();
    eq([asked, Z.urlArgs.ask], [[G(`${url.replace(/\/$/, '')}/zarr.json`)], null], `${name}: one check after Open, no refusal`);
    noCookies(name);
    await until(() => Z.datasets.current?.name === name && !Z.dataset.pending && !Z.steps.busy && !Z.steps.job.dataset, `${name}: the store opened`);
    eq([Z.picker.urlText, Z.picker.zarrAt, Z.picker.parts.fmt], [url, url, 'zarr'], `${name}: the URL tab holds a Zarr store (not a 10x mtx folder)`);
    eq([!!Z.dataset.lazy, Z.ui.viewOnly, Z.dataset.info?.format], [true, true, 'zarr'], `${name}: open in view only`);
    eq(Z.dataset.source, { kind: 'url', url, name, linked: true, format: 'zarr' }, `${name}: its source, read with format "zarr"`);
  }
  section('?open of a Zarr store at an address without .zarr: opens (format "zarr")');

  // a Zarr with the link's roles: view only, then the step Layer roles prefilled (running it loads the store), the
  // refused row noted there; no toast
  {
    const url = 'https://data.example.org/stores/linkroles.zarr';
    answers.set(`${url}/zarr.json`, STORE);
    goTo(`/?backend=mock&open=${encodeURIComponent(url)}&roles=X:scaled,raw:counts`);
    await Z.urlArgs.start();
    const n0 = Z.toasts.msgs.length;
    const prev = Z.datasets.currentId;
    await Z.urlArgs.open();
    await until(() => Z.datasets.currentId !== prev && !Z.dataset.pending && !Z.steps.busy && !Z.steps.job.dataset, 'the store opened');
    eq(Z.dataset.info?.expression, undefined, "a store at an address: inspect reads no matrix (the roles are checked against the step's)");
    Z.urlArgs.settle();
    const key = Z.steps.items.find((i) => i.step.name === Z.ROLES_STEP)?.key;
    await until(() => Z.steps.sel === key, 'the step Layer roles picked');
    eq([!!Z.dataset.lazy, Z.steps.sel], [true, key], 'view only, the step Layer roles picked');
    eq([Z.steps.values[key]?.roles, Z.steps.values[key]?.analyze], [{ raw: 'counts' }, 'raw'], 'prefilled: the accepted role, Analyze with its default');
    eq(Z.urlArgs.stepRefused, { id: Z.datasets.currentId, refused: { X: "scaled doesn't fit X · no negative values" } }, "the refused row's note, for this dataset");
    eq(Z.toasts.msgs.slice(n0).some((m) => m.text === T.rolesSet), false, 'no toast');
  }
  section('?open of a Zarr store with roles: the step Layer roles prefilled, the refusal noted');

  // an API's download link (no file type in its path): no Zarr store there, so a file; named from the path
  {
    const api = 'https://data.example.org/api/records/7/files/linkroles.h5ad/content';
    const value = `${api}?download=1`;
    answers.set(value, { status: 200, text: 'OK', len: 94_859_278 });
    const a = await ask(value);
    eq([a.name, a.format, a.fileUrl, a.fileName], ['linkroles.h5ad', 'maybe-zarr', value, 'linkroles.h5ad'], 'named by its file segment, not "content"');
    const prev = Z.datasets.currentId;
    await Z.urlArgs.open();
    eq(asked, [G(`${api}/zarr.json`), G(`${api}/.zmetadata`), ['HEAD', value]], 'no store: the address itself checked as a file, its query kept');
    noCookies('the file fallback');
    eq(sent.filter(([, , rd]) => rd !== 'error'), [], "the file fallback: a link's checks follow no redirect (the store's and the file's)");
    eq([Z.urlArgs.ask, Z.dataset.pending?.phase, Z.dataset.pending?.source], [null, 'check', { kind: 'url', url: value, name: 'linkroles.h5ad', linked: true }], 'a file: the size check, the source named from the path');
    await Z.openPending(null);
    await until(() => Z.datasets.currentId !== prev && !Z.dataset.pending && !Z.steps.busy && !Z.steps.job.dataset, 'the file opened');
    eq([Z.datasets.current?.name.startsWith('linkroles'), !!Z.dataset.lazy, Z.dataset.info?.format], [true, false, 'h5ad'], 'opened as a file');

    // HEAD throws (a host that leaves it out of CORS): a GET of the first byte gives the size
    const other = 'https://data.example.org/api/records/8/files/b/content';
    const f = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
      if (String(url) !== other) return f(url, init);
      asked.push([init?.method ?? 'GET', String(url)]);
      sent.push([init?.credentials, init?.referrerPolicy]);
      if (init?.method === 'HEAD') throw new TypeError('Failed to fetch');
      eq(init?.headers?.Range, 'bytes=0-0', 'the first byte only');
      return new Response('x', { status: 206, statusText: 'Partial Content', headers: { 'content-range': 'bytes 0-0/52428800' } });
    };
    await ask(other);
    await Z.urlArgs.open();
    eq(asked.slice(2), [['HEAD', other], ['GET', other]], 'HEAD threw: a ranged GET');
    noCookies('the ranged GET');
    eq([Z.dataset.pending?.source?.name, Z.picker.urlBytes], ['b.h5ad', 52_428_800], 'its size from Content-Range; read as an .h5ad named "b"');
    Z.dataset.pending = null;
    globalThis.fetch = f;
  }
  section('?open of an address without a file type: no store, a file (HEAD, or a ranged GET)');
}

// ================================================================ the link's roles, title, basis and color
{
  const { toasts, SizeCheck, ROLES_STEP } = U;
  const enc = encodeURIComponent;
  const last = () => toasts.msgs[toasts.msgs.length - 1];
  /** a new dataset open (another record than `prev`), the workspace ready; then the link's part after the open */
  const opened = async (prev, what) => {
    await until(() => datasets.currentId !== prev && ui.screen === 'workspace' && !dataset.pending && !dataset.opening && !steps.busy && !steps.job.dataset, `${what} open`);
    urlArgs.settle();
    await urlArgs.finish();
  };
  /** the address, then its dialog */
  const linkTo = async (query) => {
    goTo(`/?backend=mock&${query}`);
    await urlArgs.start();
    eq(location.search, '?backend=mock', 'the address cleaned of every dataset argument');
    return urlArgs.ask;
  };
  const URL2 = 'https://data.example.org/cxg/linkroles.h5ad';
  answers.set(URL2, { status: 200, text: 'OK', len: 94_859_278 });

  // the dialog: the title in body text, the file name muted in monospace under it, the roles muted; never markup
  const TITLE = 'Bone marrow · <i>Triana</i> & co';
  let a = await linkTo(`open=${enc(URL2)}&roles=X:lognorm,raw:counts&title=${enc(TITLE)}&basis=X_pca&color=stage`);
  eq([a.kind, a.title, a.roles], ['open', TITLE, [['X', 'lognorm'], ['raw', 'counts']]], 'the ask carries the title and roles');
  const raw = render(UrlArgsDialog).body;
  ok(raw.includes('Bone marrow · &lt;i>Triana&lt;/i> &amp; co') && !raw.includes('<i>Triana'), 'the title is text, never markup');
  let h = html(UrlArgsDialog);
  eq(nameLines(h), { title: TITLE, name: 'linkroles.h5ad', host: ' · data.example.org' }, 'the title, the file name · its host under it');
  has(h, '<span class="file under" data-link-file="">', 'muted under a title');
  has(h, '<span class="muted" data-url-arg-roles="">Layer roles · <span class="mono">X</span>: log-normalized · <span class="mono">raw</span>: raw counts</span>', "the roles line: the step's names, lower case");
  ok(!h.includes('lognorm') && !h.includes('data-url-arg-opens'), "the link's codes stay out; one dataset: no line about others");
  ok(h.indexOf('data-link-title') < h.indexOf('data-link-name') && h.indexOf('data-url-arg-from') < h.indexOf('data-url-arg-roles'), 'title, name, size, from, roles');
  ok(!h.includes('X_pca') && !h.includes('stage'), 'basis and color not shown');
  eq(buttons(h), [['btn-secondary', 'Cancel'], ['btn-primary', 'Open']], 'buttons unchanged');

  // Open: every role accepted, nothing else to choose, it fits: opened at once with them (no size check to confirm)
  const n0 = toasts.msgs.length;
  let prev = datasets.currentId;
  await urlArgs.open();
  await opened(prev, 'all accepted');
  eq(dataset.summary.expression?.open?.roles, { X: 'lognorm', raw: 'counts' }, 'opened with the link roles');
  eq(dataset.summary.expression?.analyze, 'X', 'Analyze with X (its default for them)');
  const done = toasts.msgs.slice(n0).find((m) => m.text === T.rolesSet);
  eq([done?.kind, done?.act?.label], ['success', 'Change'], '"Layer roles set from the link" with Change');
  done.act.run();
  eq(steps.sel, steps.items.find((i) => i.step.name === ROLES_STEP)?.key, 'Change: the step Layer roles');
  eq([plots.mainControls.data_key, plots.mainControls.color], ['X_pca', 'stage'], 'basis and color: the first plot');
  eq(datasets.current.name, 'Bone marrow · <i>Triana<-i> & co', 'the title: the display name (the record\'s), "/" made "-" (a name has none)');
  eq(toasts.msgs.slice(n0).filter((m) => m.kind === 'warning'), [], 'nothing missing: no note');
  const rolesKey = steps.items.find((i) => i.step.name === ROLES_STEP)?.key;
  eq([steps.status(rolesKey), steps.statusText(rolesKey, 0)], ['ok', 'Ran'], 'the step Layer roles done (not "Not run yet")');

  // a role the data contradicts: the Layer roles section prefilled with the rest, the refused row unset with its note
  a = await linkTo(`open=${enc(URL2)}&roles=X:scaled,raw:counts&basis=X_tsne&color=celltype`);
  eq(a.title, undefined, 'no title: the file name as before');
  eq(nameLines(html(UrlArgsDialog)), { title: null, name: 'linkroles.h5ad', host: ' · data.example.org' }, 'the file name · its host, alone');
  const n1 = toasts.msgs.length;
  prev = datasets.currentId;
  await urlArgs.open();
  eq(dataset.pending?.phase, 'check', 'the size check waits (one confirmation)');
  eq(dataset.pending.expression, { roles: { raw: 'counts' }, analyze: 'raw' }, 'prefilled: the accepted role, Analyze with its default');
  eq(dataset.pending.refused, { X: "scaled doesn't fit X · no negative values" }, 'the refusal and why');
  h = html(SizeCheck);
  has(h, `<span class="amber" data-role-refused="X">scaled doesn't fit X · no negative values</span>`, "the refused row's note");
  await openPending(null);
  await opened(prev, 'refused');
  const after = toasts.msgs.slice(n1);
  eq(after.some((m) => m.text === T.rolesSet), false, 'no "set from the link" toast after a refusal');
  eq(after.filter((m) => m.kind === 'warning').map((m) => m.text), ['Not in this dataset: X_tsne, celltype'], "basis and color missing: the view links' note");
  eq([plots.mainControls.data_key, plots.mainControls.color], ['X_umap', 'leiden'], 'the defaults for both');

  // a layer the file lacks: noted with the rest; the roles accepted otherwise still wait for the section
  a = await linkTo(`open=${enc(URL2)}&roles=X:lognorm,umi:counts`);
  prev = datasets.currentId;
  await urlArgs.open();
  eq([dataset.pending?.phase, dataset.pending?.expression, dataset.pending?.refused], ['check', { roles: { X: 'lognorm' }, analyze: 'X' }, {}], 'a missing layer: not all accepted, the section prefilled');
  const n2 = toasts.msgs.length;
  await openPending(null);
  await opened(prev, 'missing layer');
  eq(toasts.msgs.slice(n2).filter((m) => m.kind === 'warning').map((m) => m.text), ['Not in this dataset: umi'], 'the missing layer named');

  // a refused link: too long (Close only)
  const long = await linkTo(`open=${enc(URL2)}&title=${'x'.repeat(8000)}`);
  eq([long.kind, long.text], ['open-refused', T.tooLong], 'over 8,000 characters: refused');
  has(html(UrlArgsDialog), `<p class="body" data-url-arg-text="">${T.tooLong}</p>`, 'its note');
  eq(buttons(html(UrlArgsDialog)), [['btn-secondary', 'Close']], 'Close only');
  urlArgs.dismiss();
  eq(viewLinks.hold, false, 'nothing waits');

  // three datasets: the first's dialog, one muted line; parameters not valid: dropped, one note once it is open
  const B = 'https://data.example.org/b.h5ad';
  const three = await linkTo(`open=${enc(URL2)}&roles=X:raw&color=${enc('a\nb')}&open=${enc(B)}&title=B&open=${enc(B)}&then=merge`);
  eq([three.kind, three.url, three.opens, three.roles, three.title], ['open', URL2, 3, undefined, undefined], 'the first dataset, as usual; its bad roles dropped');
  h = html(UrlArgsDialog);
  has(h, '<span class="muted" data-url-arg-opens="">Only the first of 3 datasets opens for now</span>', 'the muted line, with the count of opens');
  eq(buttons(h), [['btn-secondary', 'Cancel'], ['btn-primary', 'Open']], 'Cancel / Open as usual');
  const n3 = toasts.msgs.length;
  prev = datasets.currentId;
  await urlArgs.open();
  if (dataset.pending) await openPending(null);
  await opened(prev, 'three');
  eq(toasts.msgs.slice(n3).filter((m) => m.kind === 'warning').map((m) => m.text), ['Ignored from the link: roles, color'], 'one note naming what was dropped');
  eq(datasets.current.name.startsWith('linkroles'), true, "the later datasets' titles not used");

  // a long title: whole in the page, one line by the layout (CSS), the whole text in its tooltip
  const LONG = `${'Atlas '.repeat(18)}end`;
  await linkTo(`open=${enc(URL2)}&title=${enc(LONG)}`);
  h = html(UrlArgsDialog);
  eq([nameLines(h).title, h.includes(`title="${LONG}"`)], [LONG, true], 'the string not cut');
  const css = readFileSync(new URL('../src/lib/ui/common/LinkName.svelte', import.meta.url), 'utf8');
  const rule = (sel) => css.match(new RegExp(`\\n  \\${sel} \\{([^}]*)\\}`))?.[1] ?? '';
  has(rule('.title'), 'white-space: nowrap;', 'one line');
  has(rule('.title'), 'overflow: hidden;', 'cut');
  has(rule('.title'), 'text-overflow: ellipsis;', 'with "…"');
  urlArgs.dismiss();
  // a long file name: cut in its middle, the host whole
  const FILE = `${'pbmc_multiome_'.repeat(8)}filtered_v3.h5ad`;
  const DEEP = `https://data.example.org/cxg/${FILE}`;
  answers.set(DEEP, { status: 200, text: 'OK', len: 20_000_000 });
  await linkTo(`open=${enc(DEEP)}&title=Atlas`);
  h = html(UrlArgsDialog);
  eq(nameLines(h), { title: 'Atlas', name: FILE, host: ' · data.example.org' }, 'the name whole in the page, the host after it');
  has(h, `<span class="end">${FILE.slice(-10)}</span>`, 'its end kept in view');
  has(rule('.start'), 'text-overflow: ellipsis;', 'the name cut before its end');
  has(rule('.host'), 'flex: none;', 'the host not shrunk');
  ok(!/ellipsis|hidden|nowrap/.test(rule('.host')), 'the host never cut');
  urlArgs.dismiss();
  // a title that reads like a host and path stays in its own line: the address's host is still under it
  // a Zarr store: asked at once, nothing fetched
  const ELSE = 'https://files.example.org/pub/x.zarr';
  const FAKE = 'pbmc.zarr · data.example.org';
  for (const title of ['data.example.org/pbmc.zarr', FAKE]) {
    await linkTo(`open=${enc(ELSE)}&title=${enc(title)}`);
    h = html(UrlArgsDialog);
    eq(nameLines(h), { title, name: 'x.zarr', host: ' · files.example.org' }, `${title}: the real file and host under it`);
    ok(h.indexOf('data-link-title') < h.indexOf('data-link-file'), 'the title first, never in its place');
    urlArgs.dismiss();
  }
  eq((await linkTo(`open=${enc(URL2)}&title=${'y'.repeat(200)}`)).title, `${'y'.repeat(119)}…`, 'the title itself: at most 120, "…" the last');
  urlArgs.dismiss();
  // the link's title wins over a title the data records in its dataset info
  {
    const call = runtime.backend.call;
    runtime.backend.call = function (method, ...rest) {
      if (method === 'dataset_info.get') return Promise.resolve({ info: { title: 'Recorded <atlas>' } });
      return call.call(this, method, ...rest);
    };
    const NEW = 'https://data.example.org/cxg/titled.h5ad';
    answers.set(NEW, { status: 200, text: 'OK', len: 20_000_000 });
    await linkTo(`open=${enc(NEW)}&title=Linked`);
    prev = datasets.currentId;
    await urlArgs.open();
    if (dataset.pending) await openPending(null);
    await opened(prev, 'recorded title');
    await until(() => datasets.current.name === 'Linked', 'the link’s title');
    await new Promise((r) => setTimeout(r, 20)); // nothing reads the recorded one over it afterwards
    eq(datasets.current.name, 'Linked', 'the link’s title, not the recorded one');
    const frag = viewLinks.encode({ kind: 'plot', controls: plots.mainControls }, false, '').frag;
    ok(frag.startsWith('v=1&name=Linked&view='), `a copied view link names it by the link’s title (${frag.slice(0, 60)})`);
    runtime.backend.call = call;
  }
  // a file this browser knows: the link's title wins over the record's name, whether the record is found before the
  // title is applied or after it (lineage.read held, so both orders are run)
  {
    const { records } = U;
    const KNOWN = 'https://data.example.org/cxg/known.h5ad';
    answers.set(KNOWN, { status: 200, text: 'OK', len: 20_000_000 });
    const call = runtime.backend.call;
    const openAs = async (title, late) => {
      let release = null;
      if (late) {
        const gate = new Promise((r) => (release = r));
        runtime.backend.call = function (method, ...rest) {
          const out = () => call.call(this, method, ...rest);
          return method === 'lineage.read' ? gate.then(out) : out();
        };
      }
      await linkTo(title === null ? `open=${enc(KNOWN)}` : `open=${enc(KNOWN)}&title=${enc(title)}`);
      prev = datasets.currentId;
      await urlArgs.open();
      if (dataset.pending) await openPending(null);
      await opened(prev, `known file, ${title}`);
      if (release) {
        if (title !== null) await until(() => datasets.current.name === title, `${title} applied before the record is found`);
        release();
      }
      await records.idle();
      await new Promise((r) => setTimeout(r, 100));
      runtime.backend.call = call;
      return [datasets.current.name, records.of(datasets.current)?.name];
    };
    eq(await openAs('First name', false), ['First name', 'First name'], 'a new file: the title, its record named so');
    /** a later visit: the records stay, the session's datasets don't */
    const later = () => Object.assign(datasets, { list: [], currentId: null, lastId: null });
    later();
    eq(await openAs('Second name', true), ['Second name', 'Second name'], 'recognized after the title: not renamed back');
    later();
    eq(await openAs('Third name', false), ['Third name', 'Third name'], 'recognized before the title: the title');
    later();
    eq(await openAs(null, true), ['Third name', 'Third name'], 'no title: the record’s name, as before');
    // in the same visit, read again into its Not loaded row (linked to the record from the start)
    const row = datasets.currentId;
    await linkTo(`open=${enc(URL2)}`);
    prev = datasets.currentId;
    await urlArgs.open();
    if (dataset.pending) await openPending(null);
    await opened(prev, 'another file');
    await records.idle();
    eq(await openAs('Fourth name', true), ['Fourth name', 'Fourth name'], 'read again: the title');
    ok(datasets.currentId === row, 'into its row');
  }
  // basis naming the default embedding (X_umap here), as the key or without X_: shown and held, never emptied
  for (const basis of ['X_umap', 'umap']) {
    plots.main = { ...plots.main, data_key: 'metadata' }; // what the plot held before (the bug: it stayed)
    await linkTo(`open=${enc(URL2)}&basis=${basis}`);
    prev = datasets.currentId;
    await urlArgs.open();
    if (dataset.pending) await openPending(null);
    await opened(prev, `basis=${basis}`);
    eq([plots.main.data_key, plots.mainControls.data_key, plots.followData], ['X_umap', 'X_umap', false], `basis=${basis}: the default embedding shown and held`);
  }

  // X alone as raw counts (no Layer roles section): roles that fit open at once with them, the toast, the step done
  const XO = 'https://data.example.org/cxg/xonly.h5ad';
  answers.set(XO, { status: 200, text: 'OK', len: 20_000_000 });
  await linkTo(`open=${enc(XO)}&roles=X:counts`);
  const n4 = toasts.msgs.length;
  prev = datasets.currentId;
  await urlArgs.open();
  eq(dataset.pending, null, 'X alone as raw counts, the roles fit: no size check to confirm');
  await opened(prev, 'X alone');
  eq(dataset.summary.expression?.open?.roles, { X: 'counts' }, 'opened with the link roles');
  eq(toasts.msgs.slice(n4).find((m) => m.text === T.rolesSet)?.kind, 'success', '"Layer roles set from the link"');
  eq(steps.status(rolesKey), 'ok', 'the step done');
  // a role that doesn't fit it: the size check as usual, the roles not used, no toast
  await linkTo(`open=${enc(XO)}&roles=X:lognorm`);
  const n5 = toasts.msgs.length;
  prev = datasets.currentId;
  await urlArgs.open();
  eq([dataset.pending?.phase, dataset.pending?.expression], ['check', null], 'a role that does not fit: the size check, nothing prefilled');
  await openPending(null);
  await opened(prev, 'X alone, refused');
  eq([dataset.summary.expression?.open, toasts.msgs.slice(n5).some((m) => m.text === T.rolesSet)], [undefined, false], 'not used, no toast');

  // layers named as Object's own keys: no note unless refused
  {
    const rows = ['constructor', 'toString', 'X'].map((name) => ({ name, kind: 'other', label: 'Other' }));
    const t = render(U.RolesTable, { props: { matrices: rows, hasX: true, form: { roles: {}, analyze: null }, prefix: 't', onchange: () => {}, refused: { X: 'note' } } }).body;
    eq([t.includes('data-role-refused="constructor"'), t.includes('data-role-refused="toString"'), t.includes('data-role-refused="X"')], [false, false, true], 'a layer named constructor or toString: no bogus note');
  }
  section("the link: roles (accepted: open at once, toast; refused: the section prefilled with its note), title, basis and color");
}

// ================================================================ the first plot: the dataset info's default embedding
{
  const { autoDataKey, defaultEmbedding } = U;
  const sum = (obsm, d) => ({ obsm: obsm.map(([key, width]) => ({ key, width })), ...(d !== undefined ? { default_embedding: d } : {}) });
  // the portal's case: a 3D UMAP key next to a 2D default
  const both = [['X_3d_umap_harmony_integration', 3], ['X_2d_projection', 2]];
  eq(autoDataKey(sum(both)), 'X_3d_umap_harmony_integration', 'no default: any "umap" key, as before');
  eq(autoDataKey(sum(both, 'X_2d_projection')), 'X_2d_projection', 'the default embedding first');
  eq([autoDataKey(sum(both, '2d_projection')), defaultEmbedding(sum(both, '2d_projection'))], ['X_2d_projection', 'X_2d_projection'], 'named without the X_ prefix');
  eq(autoDataKey(sum([['2d_projection', 2], ['X_umap', 2]], 'X_2d_projection')), '2d_projection', 'a key without the prefix, named with it');
  eq(autoDataKey(sum([['X_umap', 2], ['X_pca', 50]], 'X_pca')), 'X_pca', 'PCA when it is the default');
  eq(autoDataKey(sum([['X_umap', 2], ['X_line', 1]], 'X_line')), 'X_umap', 'a 1-component default: the usual rule');
  eq(autoDataKey(sum([['X_umap', 2]], 'X_tsne')), 'X_umap', 'a default not in obsm: the usual rule');
  eq(autoDataKey(sum([['X_umap', 2]], '')), 'X_umap', 'an empty default: the usual rule');
  eq(autoDataKey(sum([], 'X_umap')), 'metadata', 'no embedding: metadata');
  section('the first plot: the dataset info\'s default embedding');
}

// ================================================================ a real local server: the file fallback's requests
{
  const { headOrFirstByte, checkZarr } = U;
  const http = await import('node:http');
  const BIG = 64 * 1024 * 1024;
  const seen = [];
  let streamed = 0;
  const srv = http.createServer((req, res) => {
    seen.push([req.method, req.url, req.headers.range ?? null, req.headers.cookie ?? null]);
    const p = req.url.split('?')[0];
    if (p.endsWith('/zarr.json') || p.endsWith('/.zmetadata')) return res.writeHead(404).end('Not Found');
    if (p === '/zenodo/content') {
      // HEAD refused; a ranged GET answered with the first byte
      if (req.method === 'HEAD') return res.writeHead(405).end();
      return res.writeHead(206, { 'Content-Range': `bytes 0-0/${BIG}`, 'Content-Length': '1' }).end('x');
    }
    if (p === '/norange/content') {
      // HEAD refused; the GET ignores the range and sends the whole file: dropped after the headers
      if (req.method === 'HEAD') return res.writeHead(501).end();
      res.writeHead(200, { 'Content-Length': String(BIG) });
      const chunk = Buffer.alloc(1 << 16);
      const pump = () => {
        while (streamed < BIG) {
          streamed += chunk.length;
          if (!res.write(chunk)) return void res.once('drain', pump);
        }
        res.end();
      };
      res.on('close', () => {});
      return pump();
    }
    if (p === '/gone/content') return res.writeHead(404).end();
    if (p === '/moved.h5ad') return res.writeHead(302, { Location: '/plain.h5ad' }).end();
    if (p === '/slow.h5ad') return; // never answers
    res.writeHead(200, { 'Content-Length': '10' }).end(req.method === 'HEAD' ? undefined : '0123456789');
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    eq(await checkZarr(`${base}/zenodo/content`), { st: 'none' }, 'local server: no store at the address');
    let r = await headOrFirstByte(`${base}/zenodo/content?download=1`);
    eq([r.status, r.headers.get('content-range')], [206, `bytes 0-0/${BIG}`], 'HEAD refused (405): a ranged GET, its size');
    eq(seen.slice(-2).map(([m, u, range]) => [m, u, range]), [['HEAD', '/zenodo/content?download=1', null], ['GET', '/zenodo/content?download=1', 'bytes=0-0']], 'HEAD, then GET with Range: bytes=0-0, the query kept');
    r = await headOrFirstByte(`${base}/norange/content`);
    eq([r.status, r.headers.get('content-length')], [200, String(BIG)], 'a server ignoring the range: its Content-Length');
    await new Promise((res) => setTimeout(res, 300));
    ok(streamed < BIG, `the body dropped unread (${streamed} of ${BIG} bytes sent)`);
    r = await headOrFirstByte(`${base}/gone/content`);
    eq(r.status, 404, 'both fail: the answer kept (Can\'t reach · 404)');
    r = await headOrFirstByte(`${base}/plain.h5ad`);
    eq([r.status, seen[seen.length - 1][0]], [200, 'HEAD'], 'HEAD answers: no GET');
    eq(seen.filter(([, , , cookie]) => cookie !== null), [], 'no cookies sent');
    // a link's address: no redirect followed (a redirect to a private host would pass the host check); the URL tab's: followed
    let threw = false;
    try {
      await headOrFirstByte(`${base}/moved.h5ad`, { link: true });
    } catch {
      threw = true;
    }
    eq(threw, true, "a link's check: a redirect refused (HEAD and GET)");
    r = await headOrFirstByte(`${base}/moved.h5ad`);
    eq(r.status, 200, "the URL tab's check: a redirect followed");
    // no answer: each request gives up after its time (8 s; shorter here)
    const t0 = Date.now();
    threw = false;
    try {
      await headOrFirstByte(`${base}/slow.h5ad`, { ms: 200 });
    } catch {
      threw = true;
    }
    eq([threw, Date.now() - t0 < 2000], [true, true], 'no answer: given up (HEAD, then GET, each 200 ms here)');
    eq(U.HEAD_CHECK_MS, 8000, "8 s per request by default (checkZarr's)");
    // a link's: no answer in time is not asked a third time (the redirect probe)
    const n0 = seen.length;
    threw = false;
    try {
      await headOrFirstByte(`${base}/slow.h5ad`, { ms: 200, link: true });
    } catch {
      threw = true;
    }
    eq([threw, seen.slice(n0).map(([m]) => m)], [true, ['HEAD', 'GET']], "a link's address that doesn't answer: HEAD, GET, no probe");
  } finally {
    srv.closeAllConnections?.();
    srv.close();
  }
  section('a local server: no store, HEAD refused, a ranged GET; a whole body dropped; no cookies; a link refuses a redirect; a time limit');
}

// ================================================================ redirects: followed from a listed host; the final address nowhere
{
  const { log, toasts, probeHere, checkZarr, headOrFirstByte, Picker } = U;
  const SIG = 'X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=0123secretsignature&X-Amz-Credential=secretcredential';
  const CDN = `https://cdn-lfs.example.com/repos/blob123?${SIG}`;
  const secret = /secretsignature|secretcredential|X-Amz|cdn-lfs|blob123|169\.254/;
  const printed = [];
  const real = {};
  for (const k of ['log', 'info', 'warn', 'error', 'debug']) {
    real[k] = console[k];
    console[k] = (...a) => void printed.push(a.map((x) => (x instanceof Error ? `${x.message} ${x.stack}` : typeof x === 'string' ? x : JSON.stringify(x))).join(' '));
  }
  /** where huggingface.co's redirect ends; its answers */
  let to = CDN;
  const STORE = JSON.stringify({ zarr_format: 3, node_type: 'group', attributes: { 'encoding-type': 'anndata' }, consolidated_metadata: { kind: 'inline', must_understand: false, metadata: {} } });
  const hf = [];
  const f0 = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.startsWith('https://moved.example.org/')) {
      hf.push([init?.method ?? 'GET', u, init?.redirect]);
      // a browser: 'error' rejects, 'manual' gives an opaque answer
      if (init?.redirect === 'manual') return { type: 'opaqueredirect', status: 0, ok: false, body: null, redirected: false };
      throw new TypeError('Failed to fetch');
    }
    if (!u.startsWith('https://huggingface.co/')) return f0(url, init);
    hf.push([init?.method ?? 'GET', u, init?.redirect, init?.credentials, init?.referrerPolicy]);
    if (init?.redirect !== 'follow') throw new TypeError('Failed to fetch');
    const zarr = u.endsWith('/zarr.json');
    const r = new Response(init?.method === 'HEAD' ? null : zarr ? STORE : 'x', { status: 200, statusText: 'OK', headers: zarr ? {} : { 'content-length': '94859278' } });
    Object.defineProperties(r, { redirected: { value: true }, url: { value: to }, type: { value: 'cors' } });
    return r;
  };
  /** everything the app holds, shows or writes */
  const everything = () =>
    JSON.stringify({
      events: log.events,
      errors: log.errors,
      output: log.output,
      toasts: toasts.msgs,
      source: dataset.source,
      pending: dataset.pending,
      summary: dataset.summary,
      info: dataset.info,
      history: steps.history,
      job: steps.job,
      records: datasets.liveRecs,
      current: datasets.current,
      queue: urlArgs.queue,
      picker: [picker.urlText, picker.linkedUrl, picker.linkProbe, picker.probe, picker.zarrAt, picker.fileAt],
      storage: [...store],
      address: [location.href, ...replaced],
      html: [html(UrlArgsDialog), html(Picker)],
      printed,
    });
  const enc = encodeURIComponent;
  const link = async (value) => {
    urlArgs.queue = [];
    goTo(`/?backend=mock&open=${enc(value)}`);
    hf.length = 0;
    await urlArgs.start();
    return urlArgs.ask;
  };
  const opened = async (prev, what) => {
    await until(() => datasets.currentId !== prev && ui.screen === 'workspace' && !dataset.pending && !dataset.opening && !steps.busy && !steps.job.dataset, `${what} open`);
    urlArgs.settle();
    await urlArgs.finish();
  };
  try {
    // a file
    const FILE = 'https://huggingface.co/datasets/lab/atlas/resolve/main/redirected.h5ad';
    let a = await link(FILE);
    eq([a.kind, a.url, a.host, a.size], ['open', FILE, 'huggingface.co', `95${NB}MB`], 'a listed host that redirects: checked, its size');
    eq(hf, [['HEAD', FILE, 'follow', 'omit', 'no-referrer']], 'followed, without cookies or a referrer');
    let prev = datasets.currentId;
    await urlArgs.open();
    eq(dataset.pending?.source, { kind: 'url', url: FILE, name: 'redirected.h5ad', linked: true }, 'the source: the link');
    ok(!secret.test(everything()), 'the size check: no final address anywhere');
    await openPending(null);
    await opened(prev, 'a redirected file');
    ok(!secret.test(everything()), `opened: no final address in History, records, params, log or HTML (${everything().match(secret)?.[0]})`);

    // redirected to a private host, or to http
    for (const bad of ['https://169.254.169.254/latest/meta-data/', `http://cdn-lfs.example.com/repos/blob123?${SIG}`]) {
      to = bad;
      a = await link('https://huggingface.co/datasets/lab/atlas/resolve/main/bad.h5ad');
      eq([a.kind, a.text], ['open-refused', "Can't reach huggingface.co · Redirects to a blocked address"], `redirected to ${new URL(bad).protocol}//${new URL(bad).host}: refused`);
      eq(hf.map(([m]) => m), ['HEAD'], 'nothing more asked');
      ok(!secret.test(everything()), 'the refusal: no final address');
      urlArgs.dismiss();
      const z = await checkZarr('https://huggingface.co/datasets/lab/atlas/resolve/main/atlas.zarr');
      eq(z, { st: 'redirect', detail: T.redirectBlocked }, 'a store redirected there: refused');
      await link('https://huggingface.co/datasets/lab/atlas/resolve/main/bad.zarr');
      await urlArgs.open();
      eq([urlArgs.ask?.kind, urlArgs.ask?.text], ['open-refused', "Can't reach huggingface.co · Redirects to a blocked address"], 'a .zarr link: refused after Open');
      ok(!secret.test(everything()), 'no final address');
      urlArgs.dismiss();
    }
    to = CDN;

    // a Zarr store: its check and the URL tab's Check of the same link followed
    const ZARR = 'https://huggingface.co/datasets/lab/atlas/resolve/main/moved.zarr';
    a = await link(ZARR);
    eq([a.kind, a.format, hf], ['open', 'zarr', []], 'a .zarr: asked first');
    prev = datasets.currentId;
    await urlArgs.open();
    await opened(prev, 'a redirected store');
    eq([dataset.source?.url, dataset.source?.linked, !!dataset.lazy], [ZARR, true, true], 'opened in view only, under the link');
    eq(hf, [['GET', `${ZARR}/zarr.json`, 'follow', 'omit', 'no-referrer']], 'its zarr.json followed');
    picker.urlText = ZARR;
    picker.probe = null;
    hf.length = 0;
    await picker.checkUrl();
    eq([hf, picker.probe?.reach.st], [[['GET', `${ZARR}/zarr.json`, 'follow', 'omit', 'no-referrer']], 'ok'], "the URL tab's check of the link: the link's rules");
    ok(!secret.test(everything()), 'no final address');

    // the backend switch's probe of a link
    hf.length = 0;
    eq(await probeHere(FILE, globalThis.fetch, true), true, 'a link probed');
    eq(hf, [['HEAD', FILE, 'follow', 'omit', 'no-referrer']], 'as a link request');
    to = 'https://169.254.169.254/x';
    eq(await probeHere(FILE, globalThis.fetch, true), false, 'redirected to a private host: not reachable');
    to = CDN;

    // a lookalike and an unlisted host: refused, said as such
    a = await link('https://moved.example.org/a.h5ad');
    eq([a.kind, a.text], ['open-refused', "Can't reach moved.example.org · Redirects elsewhere · use the direct address"], 'an unlisted host that redirects');
    eq(hf.map(([m, , rd]) => [m, rd]), [['HEAD', 'error'], ['GET', 'error'], ['GET', 'manual']], 'never followed');
    urlArgs.dismiss();
    await link('https://moved.example.org/a.zarr');
    await urlArgs.open();
    eq(urlArgs.ask?.text, "Can't reach moved.example.org · Redirects elsewhere · use the direct address", "an unlisted host's .zarr that redirects");
    urlArgs.dismiss();
    // an address without a file type: no store there, and the file's address redirects: said, not "Not a Zarr store"
    const api = 'https://api.example.org/datafile/7';
    const f1 = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
      const u = String(url);
      if (!u.startsWith('https://api.example.org/')) return f1(url, init);
      if (u !== api) return new Response(null, { status: 404 });
      if (init?.redirect === 'manual') return { type: 'opaqueredirect', status: 0, ok: false, body: null, redirected: false };
      throw new TypeError('Failed to fetch');
    };
    a = await link(api);
    eq([a.kind, a.format], ['open', 'maybe-zarr'], 'an address without a file type');
    await urlArgs.open();
    eq(urlArgs.ask?.text, "Can't reach api.example.org · Redirects elsewhere · use the direct address", 'its redirect said');
    urlArgs.dismiss();
    globalThis.fetch = f1;
    hf.length = 0;
    let err = null;
    try {
      await headOrFirstByte('https://moved.example.org/b.h5ad', { link: true });
    } catch (e) {
      err = e;
    }
    eq(err?.message, T.redirects, 'headOrFirstByte: the redirect');
  } finally {
    globalThis.fetch = f0;
    Object.assign(console, real);
  }
  section('redirects: followed from a listed host, refused to a blocked address or from another host; the final address nowhere');
}

// the dialog on a phone: the layout viewport is the app's min-width (1280 px), the visible one 390 × 844; the scrim
// covers the visible one, the dialog centred in it (width capped to it), rendered at the end of <body>
{
  const { visualBoxStyle } = U;
  const phone = visualBoxStyle({ offsetLeft: 0, offsetTop: 0, width: 390, height: 844 });
  eq(phone, 'left:0px;top:0px;width:390px;height:844px;right:auto;bottom:auto;--vv-w:390px;--vv-h:844px', 'a phone: the scrim over the visible 390 × 844');
  const scrolled = visualBoxStyle({ offsetLeft: 600.4, offsetTop: 120, width: 390, height: 700 });
  ok(scrolled.startsWith('left:600px;top:120px;width:390px;height:700px'), 'scrolled sideways in the 1280 px layout: the scrim follows the visible part');
  // the dialog's width from its CSS: 480 px, capped to the visible width less 2 × 16 px; centred in the scrim
  const src = readFileSync(join(root, 'src/lib/ui/workspace/UrlArgsDialog.svelte'), 'utf8');
  ok(/<div class="scrim" style=\{box \|\| undefined\} use:portal>/.test(src), 'the scrim: at the end of <body>, over the visible viewport');
  ok(/const vv = a \? window\.visualViewport : null;[\s\S]*vv\.addEventListener\('resize', set\);\s*vv\.addEventListener\('scroll', set\);/.test(src), 'followed as the visible viewport moves or resizes');
  ok(src.includes('max-width: calc(var(--vv-w, 100vw) - 2 * var(--sc-s-4));') && src.includes('max-height: calc(var(--vv-h, 100dvh) - 96px - var(--sc-s-4));'), "the dialog's caps: the visible viewport's size, not the layout's");
  const w = Math.min(480, 390 - 32);
  eq((390 - w) / 2, 16, 'at 390 px: the dialog 358 px wide from x 16 (Open on screen)');
  // SSR: no window, no style (the CSS inset: 0 stays the fallback)
  goTo('/?backend=mock&open=https%3A%2F%2Fdata.example.org%2Fs%2Fatlas.zarr');
  await urlArgs.start();
  const h = html(UrlArgsDialog);
  ok(/<div class="scrim[^"]*">/.test(h), `rendered without a style on the server (${h.match(/<div class="scrim[^>]*>/)?.[0]})`);
  urlArgs.dismiss();
  section('the dialog on a phone: over the visible viewport, at the end of <body>');
}

console.log(`url args UI: ${n} checks passed`);
process.exit(0);
