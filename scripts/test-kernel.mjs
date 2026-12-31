// The kernel backend (src/lib/backend/kernel/) against scripts/fake-jupyter.mjs: no Python, no browser. Unit checks of
// the version comparison (npm semver vs PEP 440), the profile (auth headers, credentials, socket URL, page and dev
// profiles, label, scrub) and the wire framing; then boots on the fake server: the installed package, a push of the
// app's sources (missing or another version), sclab missing or too old, calls (progress and log events, buffers as typed
// arrays, the Pyodide param mapping, a dataset file from this browser uploaded, Unsupported methods, no browser storage), Cancel -> Cancelled, Stop -> Stopped and a
// fresh bootstrap, a dropped socket (reconnect, the reply kept by the server arrives), the kernel gone (KernelLost), a
// kernel that died (KernelRestarted, usable again), reattach after a reload (takeover; the old page's comm closes), a
// duplicated tab (refused, Retry starts its own kernel), an unreachable server, a wrong token, a server that echoes it.
// Then as a cross-origin isolated page sees the server (scripts/browser-fetch.mjs: CORS and COEP; the fake sends
// Jupyter's headers): Connect works, a reload's stale kernel id (an unreadable 404) starts a new kernel, and a failure is
// told apart (diagnose.ts): wrong token, origin not allowed (not set, or another origin), can't reach, can't tell.
// Throughout: the token is never in an error, an event, a console line or a REST URL.
//
//   node scripts/test-kernel.mjs
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { browserFetch, reachFrom } from './browser-fetch.mjs';
import { startFakeJupyter } from './fake-jupyter.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'kernel-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/kernel.entry.ts'), formats: ['es'], fileName: 'kernel' } },
});
const K = await import(pathToFileURL(join(out, 'kernel.js')).href);
const { KernelBackend, profile: P, version: V, wire: W, bootstrap: B, KERNEL_FILES } = K;

const TOKEN = 'tok-8c1f-SECRET-d00d';
const APP = '0.1.0-dev.17';

// every console line of the run, checked for the token at the end
const printed = [];
for (const m of ['log', 'info', 'warn', 'error', 'debug']) {
  const orig = console[m].bind(console);
  console[m] = (...a) => {
    printed.push(a.map(String).join(' '));
    orig(...a);
  };
}
/** every error message, traceback and event text seen: none may hold the token */
const seen = [];
const note = (x) => (seen.push(JSON.stringify(x, Object.getOwnPropertyNames(x ?? {}))), x);

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (cond, what) => eq(!!cond, true, what);
const rejects = async (p, what) => {
  try {
    await p;
  } catch (e) {
    note(e);
    return e;
  }
  throw new Error(`FAILED: ${what} · resolved`);
};
const waitFor = async (cond, what, ms = 3000) => {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error(`FAILED: ${what} · timed out`);
    await new Promise((r) => setTimeout(r, 5));
  }
  n++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- versions
{
  eq([V.toPep440('0.1.0-dev.17'), V.toPep440('1.2.3'), V.toPep440('1.0.0-rc.1'), V.toPep440('2.0.0-alpha.2'), V.toPep440('2.0.0-beta.3'), V.toPep440('x')], ['0.1.0.dev17', '1.2.3', '1.0.0rc1', '2.0.0a2', '2.0.0b3', null], 'npm -> PEP 440');
  ok(V.sameVersion('0.1.0-dev.17', '0.1.0.dev17'), 'npm and PEP 440 forms are the same version');
  ok(V.sameVersion('0.1', '0.1.0'), 'trailing zeros');
  ok(V.sameVersion('0.1.0.dev17+g1234', '0.1.0-dev.17'), 'a local part is ignored');
  ok(!V.sameVersion('0.1.0-dev.17', '0.1.0.dev16'), 'another dev release');
  ok(!V.sameVersion('0.1.0-dev.17', '0.1.0'), 'dev vs final');
  ok(!V.sameVersion(null, '0.1.0') && !V.sameVersion('garbage', 'garbage'), 'missing or unparsable never match');
  const order = ['0.4.2', '0.5.0.dev9', '0.5.0.dev60', '0.5.0a1.dev1', '0.5.0a1', '0.5.0b2', '0.5.0rc1', '0.5.0', '0.5.0.post1.dev1', '0.5.0.post1', '0.5.1.dev0', '1.0'];
  for (let i = 0; i + 1 < order.length; i++) eq(V.compareVersions(order[i], order[i + 1]), -1, `${order[i]} < ${order[i + 1]}`);
  eq(V.compareVersions('1.0', '1.0.0'), 0, '1.0 == 1.0.0');
  ok(Number.isNaN(V.compareVersions('a.b', '1')), 'unparsable: NaN');
  ok(V.sclabOk('0.5.0.dev120') && V.sclabOk('0.5.0') && !V.sclabOk('0.5.0.dev119') && !V.sclabOk('0.4.9') && V.sclabOk('local-build'), 'sclab minimum');
  const h = { protocol: 1, sclab_web: '0.1.0-dev.17', sclab: '0.5.0', python: '3.12' };
  ok(V.compatible(h, APP), 'same protocol and version');
  ok(V.compatible({ ...h, sclab_web: '0.1.0.dev17' }, APP), 'PEP 440 form of the same version');
  ok(!V.compatible({ ...h, protocol: 2 }, APP), 'another protocol');
  ok(!V.compatible({ ...h, sclab_web: '0.1.0-dev.16' }, APP), 'another version');
  ok(!V.compatible(null, APP), 'no hello');
}

// ---------------------------------------------------------------- profile and auth
{
  const tok = { baseUrl: 'http://localhost:8888/', auth: { kind: 'token', token: TOKEN }, sameOrigin: false };
  const cookie = { baseUrl: 'https://lab.example.org/user/x/', auth: { kind: 'cookie' }, sameOrigin: true };
  eq(P.restHeaders(tok), { 'Content-Type': 'application/json', Authorization: `token ${TOKEN}` }, 'token: Authorization header');
  eq(P.restHeaders({ ...tok, auth: { kind: 'token', token: '' } }), { 'Content-Type': 'application/json' }, 'empty token: no Authorization');
  eq(P.restHeaders(cookie, 'a=1; _xsrf=2|abc|def|123; b=2'), { 'Content-Type': 'application/json', 'X-XSRFToken': '2|abc|def|123' }, 'cookie: X-XSRFToken from _xsrf');
  eq(P.restHeaders(cookie, 'a=1'), { 'Content-Type': 'application/json' }, 'cookie without _xsrf');
  eq(P.xsrfCookie('my_xsrf=no; _xsrf=yes'), 'yes', '_xsrf, not a cookie ending in it');
  eq([P.restCredentials(tok), P.restCredentials(cookie)], ['omit', 'same-origin'], 'credentials: none for a token server, same-origin for cookies');
  eq(P.restUrl(tok, 'api/kernels'), 'http://localhost:8888/api/kernels', 'REST URL has no token');
  ok(!P.restUrl(tok, 'api/kernels').includes(TOKEN), 'REST URL never carries the token');
  const ws = new URL(P.wsUrl(tok, 'k1', 's1'));
  eq([ws.protocol, ws.pathname, ws.searchParams.get('session_id'), ws.searchParams.get('token')], ['ws:', '/api/kernels/k1/channels', 's1', TOKEN], 'socket URL: ws, session, the token');
  const wss = new URL(P.wsUrl(cookie, 'k1', 's1'));
  eq([wss.protocol, wss.pathname, wss.searchParams.has('token')], ['wss:', '/user/x/api/kernels/k1/channels', false], 'https -> wss, base path kept, no token in cookie mode');
  eq(P.kernelLabel(tok), 'Kernel · localhost:8888', 'label');
  eq(P.kernelLabel(cookie), 'Kernel · lab.example.org', 'label without a port');
  eq(P.scrub(`a ${TOKEN} b ${encodeURIComponent(TOKEN)}`, tok), 'a [redacted] b [redacted]', 'scrub');
  eq(P.profileSecrets(cookie), [], 'cookie mode has no secret');
  eq(P.normalizeBase('http://h:1/a/b?token=x#y'), 'http://h:1/a/b/', 'base: slash added, query dropped');

  const doc = (text) => ({ getElementById: (id) => (id === 'sclab-kernel' && text != null ? { textContent: text } : null) });
  eq(P.profileFromPage(doc(null), 'http://h:8888'), null, 'no profile tag');
  eq(P.profileFromPage(doc('{"baseUrl":"/","sameOrigin":true}'), 'http://h:8888'), { baseUrl: 'http://h:8888/', auth: { kind: 'cookie' }, sameOrigin: true }, 'page profile: base_url path on the origin');
  eq(P.profileFromPage(doc('{"baseUrl":"/prefix/","auth":{"kind":"token","token":"x"}}'), 'http://h:8888').auth, { kind: 'cookie' }, 'page profile: a token in it is ignored');
  eq(P.profileFromPage(doc('{"baseUrl":"/prefix/"}'), 'http://h:8888').baseUrl, 'http://h:8888/prefix/', 'page profile: prefix');

  eq(P.devKernelAddress('?backend=pyodide', 'http://localhost:5173/'), null, 'dev hint: not kernel');
  eq(P.devKernelAddress('?backend=kernel&kernel=http://localhost:8888', 'http://localhost:5173/app/'), 'http://localhost:8888/', 'dev hint: the address only');
  eq(P.devKernelAddress('?backend=kernel', 'http://localhost:8888/sclab/'), 'http://localhost:8888/', 'dev hint: same origin');
  const typed = P.typedProfile(' http://localhost:8888 ', ` ${TOKEN} `, 'http://localhost:5173/app/');
  eq([typed.baseUrl, typed.auth, typed.sameOrigin], ['http://localhost:8888/', { kind: 'token', token: TOKEN }, false], 'typed: cross origin carries the token');
  const sameTyped = P.typedProfile('/', TOKEN, 'http://localhost:8888/sclab/');
  eq([sameTyped.baseUrl, sameTyped.auth, sameTyped.sameOrigin], ['http://localhost:8888/', { kind: 'cookie' }, true], 'typed: same origin uses the cookie, the token is dropped');
  eq(P.kernelHost('http://localhost:8888/'), 'localhost:8888', 'host');

  // a JupyterHub server's page (setup 4): the hub fields, no token
  const hubJson = { user: 'alice', server_name: '', hub_prefix: '/hub/', control_panel: '/hub/home', login: '/hub/login' };
  const hp = P.profileFromPage(doc(JSON.stringify({ baseUrl: '/user/alice/', sameOrigin: true, hub: hubJson })), 'https://hub.example.org');
  eq([hp.baseUrl, hp.auth, hp.hub], ['https://hub.example.org/user/alice/', { kind: 'cookie' }, { user: 'alice', serverName: '', hubPrefix: '/hub/', controlPanel: '/hub/home', login: '/hub/login' }], 'hub page profile');
  eq(P.profileFromPage(doc(JSON.stringify({ baseUrl: '/', hub: { ...hubJson, login: 'javascript:alert(1)' } })), 'http://h').hub, undefined, 'hub: a login that is no http(s) URL drops the hub fields');
  eq(P.profileFromPage(doc(JSON.stringify({ baseUrl: '/', hub: { user: 'alice' } })), 'http://h').hub, undefined, 'hub: incomplete fields: none');
  const sub = P.profileFromPage(doc(JSON.stringify({ baseUrl: '/user/alice/', hub: { ...hubJson, control_panel: 'https://hub.example.org/hub/home', login: 'https://hub.example.org/hub/login' } })), 'https://alice.hub.example.org').hub;
  eq([sub.controlPanel, sub.login], ['https://hub.example.org/hub/home', 'https://hub.example.org/hub/login'], 'hub on its own host (per-user subdomains): absolute URLs kept');
  eq(P.hubSignInUrl(hp.hub, 'https://hub.example.org/user/alice/sclab/?x=1#h'), '/hub/login?next=' + encodeURIComponent('/user/alice/sclab/?x=1'), 'Sign in: the Hub login, next = this page');
  eq(P.hubSignInUrl(sub, 'https://alice.hub.example.org/user/alice/sclab/'), 'https://hub.example.org/hub/login?next=' + encodeURIComponent('https://alice.hub.example.org/user/alice/sclab/'), 'Sign in on another host: next is the whole URL');
  eq(P.hubSpawnUrl(hp.hub, 'https://hub.example.org/user/alice/sclab/'), '/hub/spawn/alice?next=' + encodeURIComponent('/user/alice/sclab/'), 'Start server: the spawn page, next = this page');
  eq(P.hubSpawnUrl({ ...hp.hub, serverName: 'big one' }, 'https://hub.example.org/user/alice/big%20one/sclab/'), '/hub/spawn/alice/big%20one?next=' + encodeURIComponent('/user/alice/big%20one/sclab/'), 'Start server: a named server');
  const R = (status, { redirected = false, type = 'application/json' } = {}) => ({ status, redirected, headers: new Headers({ 'Content-Type': type }) });
  eq([403, 401, 424, 502, 503, 404, 500, 200].map((st) => P.hubLapse(hp, R(st))), ['signedOut', 'signedOut', 'stopped', 'stopped', 'stopped', null, null, null], 'hub lapses by status');
  eq([P.hubLapse(hp, R(200, { redirected: true, type: 'text/html; charset=UTF-8' })), P.hubLapse(hp, R(424, { redirected: true }))], ['signedOut', 'stopped'], 'hub: redirected to a login page / to the Hub (server stopped)');
  eq([P.hubLapse(cookie, R(403)), P.hubLapse(tok, R(424))], [null, null], 'no hub: no lapse (the usual errors)');
}

// ---------------------------------------------------------------- wire framing
{
  const m = W.makeMessage('shell', 'comm_msg', { comm_id: 'c', data: { id: 1 } }, 'sess', [new Float32Array([1, 2]), new Uint8Array([7, 8, 9]).subarray(1)]);
  eq([m.header.version, m.header.session, m.header.msg_type, m.channel], ['5.3', 'sess', 'comm_msg', 'shell'], 'header');
  const frame = W.encodeMessage(m);
  ok(frame instanceof ArrayBuffer, 'buffers: a binary frame');
  const back = W.decodeMessage(frame);
  eq([back.content, back.buffers.length, [...new Float32Array(back.buffers[0].buffer)], [...new Uint8Array(back.buffers[1].buffer)]], [{ comm_id: 'c', data: { id: 1 } }, 2, [1, 2], [8, 9]], 'binary round trip (a view with an offset sends only its bytes)');
  const text = W.encodeMessage(W.makeMessage('shell', 'kernel_info_request', {}, 's'));
  eq([typeof text, W.decodeMessage(text).header.msg_type], ['string', 'kernel_info_request'], 'no buffers: a text frame');
  ok(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(W.uuid()), 'uuid v4 without randomUUID');
}

// ---------------------------------------------------------------- bootstrap helpers
{
  const a = B.privateName({ 'a.py': 'x', 'b.py': 'y' });
  eq(a, B.privateName({ 'b.py': 'y', 'a.py': 'x' }), 'private name: order of files does not matter');
  ok(a !== B.privateName({ 'a.py': 'x', 'b.py': 'z' }) && /^_sclab_web_app_[0-9a-f]{8}$/.test(a), 'private name follows the sources');
  eq(B.readMarked('x\n' + B.MARK + '{"a":1}\ny'), { a: 1 }, 'marked line');
  eq(B.readMarked('nothing'), null, 'no marked line');
  ok(B.pushCode('_p', { 'é.py': 'ü' }).includes('base64'), 'push sends base64');
  eq(B.stripAnsi('\u001b[31mErr\u001b[0m'), 'Err', 'ANSI stripped');
}

// ---------------------------------------------------------------- the backend on the fake server

const pyDir = join(root, 'src/py/sclab_web');
const realFiles = Object.fromEntries(readdirSync(pyDir).filter((f) => KERNEL_FILES.includes(f)).map((f) => [f, readFileSync(join(pyDir, f), 'utf8')]));
// kernel.py comes with the Python side; a stand-in when this checkout has none
const appFiles = { ...realFiles, 'kernel.py': realFiles['kernel.py'] ?? '# stand-in\n' };

const memStorage = () => {
  const m = new Map();
  return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
};

function backend(fake, { token = TOKEN, storage = memStorage(), nav = 'navigate', files = appFiles, backoff = [20, 20, 20, 20, 20], baseUrl = fake?.baseUrl, deps = {} } = {}) {
  const prof = { baseUrl, auth: { kind: 'token', token }, sameOrigin: false };
  const b = new KernelBackend(prof, {
    appVersion: APP,
    sources: async () => files,
    timeout: 3000,
    deps: { storage, cookie: () => '', pageOrigin: 'http://localhost:5173', backoff, navigationType: () => nav, ...deps },
  });
  const events = [];
  b.subscribe((e) => events.push(note(e)));
  return { b, events, storage };
}
const bootLog = [];
const onBoot = (e) => bootLog.push(note(e));

// ---- installed package of the app's version
const fake = await startFakeJupyter({ token: TOKEN, scenario: 'installed', appVersion: APP });
try {
  const { b, events, storage } = backend(fake);
  eq([b.kind, b.label, b.canInterrupt], ['kernel', `Kernel · ${new URL(fake.baseUrl).host}`, true], 'kind, label, canInterrupt');
  const env = await b.boot(onBoot);
  eq(env, { sclab: '0.5.0.dev120', python: '3.12.7', pyodide: null, memory_limit: 16 * 2 ** 30, memory_source: 'cgroup' }, 'env.info, memory_limit (and its source) from the memory event');
  eq(b.packageManager?.kind, 'pip', 'hello: the package manager');
  eq(bootLog.map((e) => `${e.phase}:${e.status}`), ['isolation:skipped', 'download:skipped', 'start:running', 'start:ok', 'ready:ok'], 'boot phases');
  eq(b.module, 'sclab_web', 'the installed package is used');
  const k = [...fake.kernels.values()][0];
  eq([fake.kernels.size, k.registered, k.pushed, k.commOpens.map((c) => c.data)], [1, 'sclab_web', null, [{}]], 'one kernel, registered, nothing pushed, comm opened without takeover');
  eq([...storage.m.values()], [k.id], 'kernel id kept in session storage');
  ok(events.some((e) => e.type === 'memory' && e.limit === 16 * 2 ** 30), 'memory events reach subscribers');

  // calls
  const evs = [];
  const r = await b.call('debug.sleep', { seconds: 0.05 }, { onEvent: (e) => evs.push(note(e)) });
  eq(r, { slept: 0.05 }, 'debug.sleep reply');
  eq(evs, [{ type: 'progress', label: 'Sleeping', done: 0, total: 2 }, { type: 'log', stream: 'stdout', text: 'zzz\n' }, { type: 'progress', label: 'Sleeping', done: 2, total: 2 }], "the call's progress and its stdout as log events");
  const pc = await b.call('plot.coords', { data_key: 'X_umap', x: 0, y: 1 });
  eq([pc.n, pc.x_label, pc.x instanceof Float32Array, [...pc.x], pc.codes instanceof Uint8Array, [...pc.codes], 'buffers' in pc], [3, 'UMAP1', true, [1.5, -2, 3.25], true, [0, 1, 1], false], 'buffers become typed arrays in the result');
  eq(await b.call('dataset.open', { staged: { path: '/srv/data/pbmc.h5ad', name: 'pbmc.h5ad', bytes: 0 }, max_barcodes: 500 }), { received: { path: '/srv/data/pbmc.h5ad', name: 'pbmc.h5ad', max_barcodes: 500, workflow: null } }, 'dataset.open: a server path, params as the worker passes them');
  eq(await b.call('estimate.pipeline', { after: 'qc' }), { received: { after: 'qc', heap_bytes: 310 * 2 ** 20 } }, 'estimate.pipeline: heap_bytes from the kernel memory');
  const nf = await rejects(b.call('no.such', {}), 'unknown method');
  eq([nf.type, nf.message, nf.traceback], ['NotImplementedError', "Unknown method 'no.such'", 'Traceback ...'], 'a Python error comes back as it is');

  eq(
    await b.call('dataset.open', { staged: { path: 'sclab-web-tmp/a.h5ad', name: 'pbmc', bytes: 0 }, workflow: 'standard', origin: { source: 'pbmc.h5ad', max_barcodes: null } }),
    { received: { path: 'sclab-web-tmp/a.h5ad', name: 'pbmc', max_barcodes: null, workflow: 'standard', origin: { source: 'pbmc.h5ad', max_barcodes: null } } },
    'dataset.open: a moved dataset carries its origin',
  );
  // sources the kernel reads: a server file (nothing copied), a URL (the kernel downloads it)
  const srv = { kind: 'server', path: 'data/pbmc.h5ad', name: 'pbmc.h5ad', where: 'host/data/', bytes: 10 };
  eq(await b.call('dataset.stage', { source: srv }), { path: 'data/pbmc.h5ad', name: 'pbmc.h5ad', bytes: 10 }, 'dataset.stage: a server file is dataset.server_file');
  const urlEvs = [];
  eq(await b.call('dataset.stage', { source: { kind: 'url', url: 'http://x/a.h5ad', name: 'a.h5ad' } }, { onEvent: (e) => urlEvs.push(e) }), { path: 'sclab-web-tmp/u.h5ad', name: 'a.h5ad', bytes: 3 }, 'dataset.stage: a URL is dataset.fetch_url');
  eq(urlEvs.map((e) => e.type === 'progress' && e.label), ['Downloading'], "the kernel's download progress");
  await b.call('dataset.stage', { source: { kind: 'url', url: 'https://x/a.h5ad', name: 'a.h5ad', linked: true } });
  eq(fake.fetches.map((p) => p.trusted), [true, false], 'a typed URL is trusted, one from a link is not');
  eq(fake.fetches.map((p) => 'browser' in p), [false, false], 'a page with Python in this browser says nothing of it');
  b.opts.browserPython = false;
  await b.call('dataset.stage', { source: { kind: 'url', url: 'https://x/a.h5ad', name: 'a.h5ad', linked: true } });
  eq(fake.fetches.at(-1).browser, false, 'a page served by the Jupyter server: the kernel is told it has none');
  delete b.opts.browserPython;
  eq(await b.call('dataset.open', { source: srv, max_barcodes: null, workflow: 'standard' }), { received: { path: 'data/pbmc.h5ad', name: 'pbmc.h5ad', max_barcodes: null, workflow: 'standard' } }, 'dataset.open of a server source: staged, then opened');

  // package installs run in the kernel: cancelInstall interrupts only while the install is the call it runs
  {
    let interrupts = 0;
    fake.handlers['packages.install'] = (_p, { event }) => {
      event({ type: 'log', stream: 'stdout', text: 'Collecting scrublet\n' });
      return new Promise(() => {}); // until the interrupt
    };
    const before = fake.requests.filter((r) => r.path?.endsWith('/interrupt')).length;
    const slowCall = b.call('debug.sleep', { seconds: 0.3 });
    b.cancelInstall(); // a step runs, not an install: nothing interrupted
    eq((await slowCall).slept, 0.3, 'cancelInstall while another call runs: that call goes on');
    const lines = [];
    const inst = b.call('packages.install', { feature: 'scrublet' }, { onEvent: (e) => e.type === 'log' && lines.push(e.text) });
    for (let t = 0; t < 3000 && !lines.length; t += 10) await sleep(10);
    b.cancelInstall();
    const ce = await rejects(inst, 'install canceled');
    interrupts = fake.requests.filter((r) => r.path?.endsWith('/interrupt')).length - before;
    eq([ce.type, lines, interrupts], ['Cancelled', ['Collecting scrublet\n'], 1], "cancelInstall: the kernel's interrupt, the install Cancelled, its output seen");
    delete fake.handlers['packages.install'];
  }

  // a dataset file from this browser (a picked file, a browser copy read by the page): uploaded into the temp folder in
  // chunks (progress "Uploading"), opened there, its temp file deleted once open (a failed open too)
  {
    const dropped = [];
    fake.handlers['dataset.drop_temp'] = (p, { files }) => (dropped.push(p.path), { deleted: files.delete(p.path) });
    const body = new Uint8Array(3000).map((_, i) => i & 255);
    const evs = [];
    const st = await b.call('dataset.stage', { source: { kind: 'file', file: new File([body], 'lung.h5ad') } }, { onEvent: (e) => evs.push(note(e)) });
    ok(/^sclab-web-tmp\/[0-9a-f-]+\.h5ad$/.test(st.path) && st.name === 'lung.h5ad' && st.bytes === 3000, 'dataset.stage of a file: uploaded into the temp folder under its own name');
    eq(evs.map((e) => [e.label, e.done, e.total]), [['Uploading', 0, 3000], ['Uploading', 3000, 3000]], 'dataset.stage of a file: Uploading progress');
    ok(Buffer.compare(fake.files.get(st.path), Buffer.from(body)) === 0, 'the kernel has the file byte for byte');
    const opened = await b.call('dataset.open', { staged: st, workflow: 'standard' });
    eq([opened.received.path, dropped, fake.files.has(st.path)], [st.path, [st.path], false], 'opened: its temp file deleted');
    // dataset.open of a file source: staged (uploaded), then opened, then deleted
    const o2 = await b.call('dataset.open', { source: { kind: 'file', file: new File([body], 'gut.h5') } });
    ok(/^sclab-web-tmp\/[0-9a-f-]+\.h5$/.test(o2.received.path) && dropped.at(-1) === o2.received.path, 'dataset.open of a file: uploaded, opened, deleted');
    // a size check closed without opening: the next file staged replaces it
    const s1 = await b.call('dataset.stage', { source: { kind: 'file', file: new File([body], 'a.h5ad') } });
    await b.call('dataset.stage', { source: { kind: 'file', file: new File([body], 'b.h5ad') } });
    await sleep(50);
    ok(dropped.includes(s1.path) && !fake.files.has(s1.path), 'an upload never opened goes when the next one is staged');
    delete fake.handlers['dataset.drop_temp'];
  }

  // host-side methods: Unsupported
  const unsupported = [
    ['dataset.stage', { source: { kind: 'dir', name: 'a.zarr', files: [] } }],
    ['dataset.stage', { source: { kind: 'mtx', name: 'x', files: [{ name: 'matrix.mtx.gz', file: new Blob(['x']) }] } }],
    ['dataset.view', { source: { kind: 'dir', name: 'a.zarr', files: [] } }],
    ['snapshot.save', { id: 'a' }],
    ['snapshot.restore', { id: 'a' }],
    ['snapshot.export', { id: 'a' }],
    ['merge.stage', { key: 'k', name: 'n' }],
    // result.xlsx and dataset.export_h5ad work with a kernel (a temp file downloaded: scripts/test-kernel-save.mjs)
    // Save to S3 works with a kernel (scripts/check-kernel-s3.mjs), except a browser copy and a .zarr
    ['s3.save', { job: 'j', target: {}, fmt: 'h5ad', copy: { id: 'c' } }],
    ['s3.save', { job: 'j', target: {}, fmt: 'zarr' }],
  ];
  for (const [m, p] of unsupported) {
    const e = await rejects(b.call(m, p), m);
    eq([e.type, /^Not available with a kernel yet: [^·]+$/.test(e.message)], ['Unsupported', true], `${m}: Unsupported`);
  }
  // Attach Metadata's tables: a file from this browser goes up in chunks (progress "Uploading"), then table.adopt keeps it under the
  // root; a URL is downloaded by the kernel first (dataset.fetch_url); a server file is table.server_file as it is
  eq(b.root, '/srv/root', 'hello: the Jupyter root');
  const adopted = [];
  fake.handlers['table.adopt'] = (p, { files }) => {
    adopted.push(p);
    if (p.name === 'bad.csv') return { error: { type: 'ValueError', message: 'Not a table' } };
    return { path: `/srv/root/.sclab/uploads/${p.name}`, rel: `.sclab/uploads/${p.name}`, name: p.name, bytes: files.get(p.path)?.length ?? 3 };
  };
  fake.handlers['table.server_file'] = (p) => ({ path: `/srv/root/${p.path}`, rel: p.path, name: p.path.split('/').pop(), bytes: 12 });
  const tevs = [];
  const text = 'barcode,x\nc1,1\n';
  const up = await b.call('table.upload', { file: new Blob([text]), name: 'meta.csv' }, { onEvent: (e) => tevs.push(note(e)) });
  eq([up.path, up.rel, up.name, up.bytes], ['/srv/root/.sclab/uploads/meta.csv', '.sclab/uploads/meta.csv', 'meta.csv', text.length], 'table.upload: the kernel keeps the file under .sclab/uploads, the absolute path comes back');
  ok(/^sclab-web-tmp\/[0-9a-f-]+\.csv$/.test(adopted[0].path) && adopted[0].name === 'meta.csv', 'table.upload: adopted from a temp file of the temp folder, under the browser file\'s name');
  eq(tevs.map((e) => [e.type, e.label, e.done, e.total]), [['progress', 'Uploading', 0, text.length], ['progress', 'Uploading', text.length, text.length]], 'table.upload: Uploading progress');
  const uurl = await b.call('table.upload', { url: 'http://x/a.csv', name: 'a.csv' });
  eq([adopted[1], uurl.rel], [{ path: 'sclab-web-tmp/u.h5ad', name: 'a.csv' }, '.sclab/uploads/a.csv'], 'table.upload of a URL: downloaded by the kernel (dataset.fetch_url), then adopted');
  const temps = () => [...fake.files.keys()].filter((f) => f.startsWith('sclab-web-tmp/')).length;
  const tempsBefore = temps(); // the fake's adopt moves nothing
  const bad = await rejects(b.call('table.upload', { file: new Blob(['zzz']), name: 'bad.csv' }), 'a refused table');
  eq([bad.type, temps() - tempsBefore], ['ValueError', 0], 'table.upload: a table the kernel refuses leaves no temp file behind');
  eq(await b.call('table.server_file', { path: 'data/meta.csv' }), { path: '/srv/root/data/meta.csv', rel: 'data/meta.csv', name: 'meta.csv', bytes: 12 }, 'table.server_file: the kernel answers with the absolute path');
  delete fake.handlers['table.adopt'];
  delete fake.handlers['table.server_file'];
  b.setS3Auth([{ endpoint: 'https://s3.example.org', bucket: 'b', style: 'path', region: 'us-east-1', credentials: { accessKeyId: 'AKIDX', secretAccessKey: 'sx' } }]);
  const z = await rejects(b.call('dataset.stage', { source: { kind: 'url', url: 'https://s3.example.org/b/d.zarr' } }), 'credentialed zarr');
  eq([z.type, z.message], ['Unsupported', 'Not available with a kernel yet: .zarr in a bucket with credentials'], 'a .zarr in a bucket with credentials: Unsupported');
  b.setS3Auth([]);
  eq((await rejects(b.call('s3.resume', { job: 'none' }), 's3.resume of nothing')).type, 'S3Upload', 's3.resume of an unknown job: S3Upload (nothing to resume)');
  eq(await b.call('s3.discard', { job: 'none' }), {}, 's3.discard of an unknown job: nothing to do');
  eq((await b.call('snapshot.status', {})).available, false, 'no browser storage');
  eq([await b.call('snapshot.list', {}), await b.call('snapshot.delete', {})], [[], { deleted: 0 }], 'browser storage: empty');

  // Cancel
  const sleeping = b.call('debug.sleep', { seconds: 5 });
  await sleep(30);
  b.cancel();
  eq((await rejects(sleeping, 'cancelled sleep')).type, 'Cancelled', 'Cancel -> interrupt -> Cancelled');
  ok(fake.requests.some((q) => q.path.endsWith('/interrupt')), 'interrupt was posted');

  // a dropped socket while a call runs: reconnect with the same session, the kept reply arrives
  const before = events.length;
  const pendingCall = b.call('debug.sleep', { seconds: 0.15 });
  await sleep(20);
  fake.dropSockets();
  eq(await pendingCall, { slept: 0.15 }, 'the reply sent while the socket was down arrives after the reconnect');
  const conn = events.slice(before).filter((e) => e.type === 'connection');
  eq(conn.map((e) => e.state), ['reconnecting', 'connected'], 'connection events: reconnecting, connected');
  eq([conn[0].attempt, conn[0].of], [1, 5], 'reconnect attempt 1 of 5');
  eq(await b.call('env.info', {}), { sclab: '0.5.0.dev120', python: '3.12.7', pyodide: null }, 'calls work after the reconnect');

  // Stop: pending calls Stopped, kernel restarted, bootstrap again
  const long = b.call('debug.sleep', { seconds: 5 });
  await sleep(20);
  bootLog.length = 0;
  const stopping = b.stop(onBoot);
  eq((await rejects(long, 'stopped call')).type, 'Stopped', 'Stop: the pending call rejects with Stopped');
  await stopping;
  ok(fake.requests.some((q) => q.path.endsWith('/restart')), 'restart was posted');
  eq([fake.kernels.size, k.registered, bootLog.at(-1)], [1, 'sclab_web', { type: 'boot', phase: 'ready', status: 'ok' }], 'same kernel, registered again');
  eq((await b.call('debug.sleep', { seconds: 0.01 })).slept, 0.01, 'calls work after Stop');

  // the kernel died and the server restarted it: KernelRestarted, then usable again (empty)
  const dying = b.call('debug.sleep', { seconds: 5 });
  await sleep(20);
  const at = events.length;
  fake.crash(k.id);
  const died = await rejects(dying, 'crash');
  eq([died.type, died.message], ['KernelRestarted', 'The kernel was restarted and has no data'], 'a crash rejects the pending call');
  ok(events.slice(at).some((e) => e.type === 'connection' && e.state === 'restarted'), 'connection event: restarted');
  await waitFor(() => k.registered === 'sclab_web' && k.comm, 'registered again after the crash');
  eq((await b.call('debug.sleep', { seconds: 0.01 })).slept, 0.01, 'calls work after the crash');

  // a reload of this tab: same storage, navigation "reload": reattach to the same kernel and take its comm over
  const reload = backend(fake, { storage, nav: 'reload' });
  const oldCall = b.call('debug.sleep', { seconds: 5 });
  oldCall.catch(() => {}); // rejects before it is awaited below
  await sleep(20);
  await reload.b.boot(() => {});
  eq([fake.kernels.size, k.commOpens.at(-1).data, k.comm.session !== undefined], [1, { takeover: true }, true], 'reload: the same kernel, comm taken over');
  ok(!fake.requests.filter((q) => q.method === 'POST' && q.path === '/api/kernels').slice(1).length, 'reload: no new kernel started');
  eq((await rejects(oldCall, 'old page')).type, 'KernelMoved', "the old page's comm is closed (moved to another tab)");
  eq((await reload.b.call('debug.sleep', { seconds: 0.01 })).slept, 0.01, 'the reloaded page works');

  // a duplicated tab (same storage copied, not a reload, the first tab still connected): refused, forgets the kernel
  // and starts its own (never taken silently)
  const dupStorage = memStorage();
  // (the old page's "moved" cleared the storage this test shares between the two pages; a real old page is gone)
  dupStorage.setItem(`sclab-web:kernel:${fake.baseUrl}`, k.id);
  const dup = backend(fake, { storage: dupStorage, nav: 'navigate' });
  await dup.b.boot(() => {});
  eq(k.commOpens.at(-1).data, {}, 'the duplicate asked without taking over');
  ok(dup.b.kernelId !== k.id && dupStorage.m.size === 1 && [...dupStorage.m.values()][0] === dup.b.kernelId, 'the refused tab forgets the kernel and keeps its own new one');
  eq([fake.kernels.size, (await dup.b.call('env.info', {})).sclab, (await reload.b.call('debug.sleep', { seconds: 0.01 })).slept], [2, '0.5.0.dev120', 0.01], 'a kernel of its own; the first tab is untouched');
  await dup.b.shutdown();
  eq(fake.kernels.size, 1, 'shutdown deletes the kernel');

  // the kernel is gone (culled) while the socket is down: KernelLost
  const lostEvents = reload.events;
  const lostCall = reload.b.call('debug.sleep', { seconds: 5 });
  await sleep(20);
  fake.dropSockets();
  fake.remove(k.id);
  const lost = await rejects(lostCall, 'lost');
  eq([lost.type, lost.message], ['KernelLost', 'The kernel no longer exists'], 'the kernel gone: KernelLost');
  ok(lostEvents.some((e) => e.type === 'connection' && e.state === 'gone' && e.message === 'Kernel shut down' && e.reason === 'unknown'), 'connection event: gone (the kernel no longer exists)');
  eq((await rejects(reload.b.call('env.info', {}), 'after lost')).message, 'Python is not running', 'no calls after the connection is lost');
  eq(storage.m.size, 0, 'a gone kernel is forgotten');
  b.detach();
  reload.b.detach();

  // REST never carried the token in its URL; the socket did (the only place it can)
  ok(fake.requests.filter((q) => q.method !== 'WS').every((q) => !q.tokenInUrl && q.auth), 'REST: token in the header only');
  ok(fake.requests.filter((q) => q.method === 'WS').every((q) => q.tokenInUrl), 'socket: token in its URL');
} finally {
  await fake.close();
}

// ---- a JupyterHub server lapses (setup 4): signed out, the server stopped; a refused folder is neither
{
  const f = await startFakeJupyter({ token: TOKEN, scenario: 'installed', appVersion: APP });
  // what the Hub's proxy answers instead of the server (check-hub.mjs runs a real Hub)
  let mode = null;
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const hubFetch = async (url, init) => {
    const path = new URL(url).pathname;
    if (mode === 'signedOut') return json(403, { message: 'Forbidden' });
    if (mode === 'stopped') return json(424, { message: 'JupyterHub server no longer running' });
    if (mode === 'login') {
      const r = new Response('<!DOCTYPE html><title>JupyterHub</title>', { status: 200, headers: { 'Content-Type': 'text/html' } });
      Object.defineProperty(r, 'redirected', { value: true });
      return r;
    }
    if (mode === 'perm' && path.startsWith('/api/contents/')) return json(403, { message: 'Permission denied: secret' });
    return fetch(url, init);
  };
  const hub = { user: 'alice', serverName: '', hubPrefix: '/hub/', controlPanel: '/hub/home', login: '/hub/login' };
  const storage = memStorage();
  const prof = { baseUrl: f.baseUrl, auth: { kind: 'token', token: TOKEN }, sameOrigin: false, hub };
  const b = new KernelBackend(prof, { appVersion: APP, sources: async () => appFiles, timeout: 3000, deps: { storage, fetch: hubFetch, cookie: () => '', pageOrigin: 'http://localhost:5173', backoff: [20, 20, 20, 20, 20], navigationType: () => 'navigate' } });
  const events = [];
  b.subscribe((e) => events.push(note(e)));
  try {
    await b.boot(() => {});
    const conn = () => events.filter((e) => e.type === 'connection');
    const booted = conn().length;
    // a folder the server refuses (its permissions): an error, the login is fine (api/status answers)
    mode = 'perm';
    const refused = await rejects(b.files().list('secret'), 'refused folder');
    mode = null;
    ok(refused.type !== 'KernelServerStopped' && refused.message !== 'Signed out of JupyterHub', `a refused folder is no lapse (${refused.type})`);
    eq(conn().length, booted, 'a refused folder: the connection stays');
    eq((await b.call('debug.sleep', { seconds: 0.01 })).slept, 0.01, 'calls work after a refused folder');

    // signed out: the next REST call (here Server files) gets 403; the connection is lost at once, cause signedOut
    const running = b.call('debug.sleep', { seconds: 5 });
    await sleep(20);
    mode = 'signedOut';
    const so = await rejects(b.files().list(''), 'signed out');
    eq([so.type, so.message], ['KernelAuth', 'Signed out of JupyterHub'], 'signed out: KernelAuth · Signed out of JupyterHub');
    const lostSo = conn().at(-1);
    eq([lostSo.state, lostSo.cause, lostSo.message], ['lost', 'signedOut', 'Signed out of JupyterHub'], 'connection event: lost, cause signedOut');
    eq((await rejects(running, 'pending at sign-out')).type, 'KernelLost', 'the pending call rejects (KernelLost)');
    eq(storage.m.size, 1, "signed out: this tab's kernel id kept (signing in reloads and reattaches)");
    // Retry while still signed out: lost again at the first attempt, no five tries
    const tries = conn().length;
    await rejects(b.reconnect(), 'retry signed out');
    eq([conn().at(-1).state, conn().at(-1).cause], ['lost', 'signedOut'], 'Retry while signed out: lost again, signedOut');
    eq(conn().slice(tries).filter((e) => e.state === 'reconnecting').length, 1, 'Retry while signed out: one attempt');
    // signed in again (another tab): Retry reconnects to the same kernel, its data kept
    mode = null;
    await b.reconnect();
    eq(conn().at(-1).state, 'connected', 'signed in again: Retry reconnects');
    eq((await b.call('debug.sleep', { seconds: 0.01 })).slept, 0.01, 'calls work after signing in again');

    // the Hub's own session gone too: the call is redirected to its login page (HTML): signed out
    mode = 'login';
    f.dropSockets();
    await waitFor(() => conn().at(-1).state === 'lost', 'redirected to the Hub login while reconnecting: lost');
    eq(conn().at(-1).cause, 'signedOut', 'a login page instead of JSON: signedOut');
    mode = null;
    await b.reconnect();

    // the server stopped (culled, or from the control panel): the socket drops, the proxy hands the path to the Hub (424)
    const t0 = Date.now();
    mode = 'stopped';
    f.dropSockets();
    await waitFor(() => conn().at(-1).state === 'lost', 'the server stopped: lost');
    const st = conn().at(-1);
    eq([st.cause, st.message], ['stopped', 'JupyterHub server stopped'], 'the server stopped: cause stopped');
    ok(Date.now() - t0 < 1000, 'the server stopped: no five attempts');
    eq(storage.m.size, 0, 'the server stopped: the kernel is forgotten (it went with the server)');
    eq((await rejects(b.call('env.info', {}), 'after stop')).message, 'Python is not running', 'no calls after the server stopped');
    mode = null;
  } finally {
    b.detach();
    await f.close();
  }
}

// ---- the app's sources pushed: no sclab_web in the kernel, another version
for (const scenario of ['missing', 'old-version']) {
  const f = await startFakeJupyter({ token: TOKEN, scenario, appVersion: APP });
  try {
    const { b } = backend(f);
    await b.boot(() => {});
    const k = [...f.kernels.values()][0];
    const priv = B.privateName(appFiles);
    eq([b.module, k.registered, Object.keys(k.pushed).sort()], [priv, priv, Object.keys(appFiles).sort()], `${scenario}: the app's sources pushed into ${priv} and registered`);
    ok(Object.keys(k.pushed).every((f) => KERNEL_FILES.includes(f)) && !('server.py' in k.pushed) && !('cli.py' in k.pushed), `${scenario}: only the kernel's files are sent`);
    eq((await b.call('env.info', {})).pyodide, null, `${scenario}: calls work`);
    // the next page in this kernel finds the private package already there: no second push
    k.pushed = null;
    await b.stop(() => {});
    eq(k.pushed !== null, true, `${scenario}: after a restart the package is pushed again (the kernel lost it)`);
    b.detach();
  } finally {
    await f.close();
  }
}

// ---- failures at boot
async function bootFails(opts, fakeOpts, what) {
  const f = fakeOpts ? await startFakeJupyter({ token: TOKEN, appVersion: APP, ...fakeOpts }) : null;
  try {
    const log = [];
    const { b } = backend(f, opts);
    const e = await rejects(b.boot((ev) => log.push(note(ev))), what);
    ok(log.some((ev) => ev.type === 'boot' && ev.phase === 'start' && ev.status === 'failed' && ev.message === e.message), `${what}: the start phase failed with the message`);
    b.detach();
    return e;
  } finally {
    await f?.close();
  }
}
// ---- iopub output missed (a PUB/SUB subscription not live yet after a restart): the bootstrap is sent again
for (const lost of [1, 2]) {
  const f = await startFakeJupyter({ token: TOKEN, scenario: 'installed', appVersion: APP, dropIopub: lost });
  try {
    const { b } = backend(f);
    const t = Date.now();
    await b.boot(() => {});
    eq(b.module, 'sclab_web', `${lost} bootstrap request(s) without iopub output: the boot still completes`);
    ok(Date.now() - t < 10_000, `${lost} lost: waited ${lost} grace period(s), not the timeout`);
    b.detach();
  } finally {
    await f.close();
  }
}
{
  const f = await startFakeJupyter({ token: TOKEN, scenario: 'installed', appVersion: APP, dropIopub: 99 });
  try {
    const { b } = backend(f, { });
    const e = await rejects(b.boot(() => {}), 'a kernel whose iopub never delivers');
    eq(e.type, 'BootstrapFailed', 'no iopub output at all: BootstrapFailed after the tries');
    b.detach();
  } finally {
    await f.close();
  }
}
{
  let e = await bootFails({}, { scenario: 'no-sclab' }, 'no sclab');
  eq([e.type, e.message], ['SclabMissing', `sclab is not installed in the kernel's Python · pip install "sclab>=${V.MIN_SCLAB}"`], 'sclab not installed');
  e = await bootFails({}, { scenario: 'old-sclab' }, 'old sclab');
  eq([e.type, e.message], ['SclabTooOld', `sclab 0.4.2 in the kernel · needs ${V.MIN_SCLAB} or later`], 'sclab too old');
  e = await bootFails({ files: { 'rpc.py': '# no kernel module' } }, { scenario: 'missing' }, 'no kernel.py');
  eq([e.type, e.message], ['BootstrapFailed', "This app build can't use a kernel · use the full build"], 'no kernel module in the build');
  e = await bootFails({ token: 'wrong-token-1234' }, { scenario: 'installed' }, 'wrong token');
  eq([e.type, e.message.includes('refused the token'), e.message.includes('wrong-token-1234')], ['KernelAuth', true, false], 'wrong token: KernelAuth, the token not in it');
  e = await bootFails({ token: '' }, { scenario: 'installed' }, 'no token');
  eq([e.type, / needs a token$/.test(e.message)], ['KernelAuth', true], 'no token: needs a token');
  e = await bootFails({ baseUrl: 'http://127.0.0.1:9/' }, null, 'unreachable');
  eq([e.type, e.message], ['KernelUnreachable', "Can't reach the Jupyter server at 127.0.0.1:9"], 'unreachable (node reads an opaque answer itself: nothing answers)');
  // a server that echoes the Authorization header into its error bodies: scrubbed
  const f = await startFakeJupyter({ token: TOKEN, appVersion: APP, leaky: true });
  try {
    const { b } = backend(f, { baseUrl: f.baseUrl + 'nojupyter/' });
    e = await rejects(b.boot(() => {}), 'leaky 404');
    eq([e.type, e.message], ['KernelHTTPError', `Jupyter server at ${new URL(f.baseUrl).host} · not a Jupyter Server API here · Not found · token [redacted]`], 'an echoed token is scrubbed from the message');
    b.detach();
  } finally {
    await f.close();
  }
}

// ---------------------------------------------------------------- as a cross-origin isolated page sees the server
{
  const ORIGIN = 'http://localhost:5173';
  const page = () => browserFetch({ origin: ORIGIN });
  const f = await startFakeJupyter({ token: TOKEN, scenario: 'installed', appVersion: APP, allowOrigin: ORIGIN });
  try {
    // the origin allowed, the right token: Connect works through CORS (preflights, the allowed origin in every answer)
    let bf = page();
    const storage = memStorage();
    const { b } = backend(f, { storage, deps: { fetch: bf, reach: reachFrom() } });
    await b.boot(() => {});
    eq((await b.call('env.info', {})).sclab, '0.5.0.dev120', 'the page: boots and calls through CORS');
    ok(bf.log.every(([, , r]) => r === 'ok'), 'the page could read every answer');
    b.detach();
    // a reload whose kernel is gone: its GET is a 404 without CORS headers (unreadable); the server, origin and token
    // are fine, so it counts as gone: a new kernel, no takeover
    const stale = [...storage.m.keys()][0];
    const oldId = storage.m.get(stale);
    f.remove(oldId);
    bf = page();
    const r2 = backend(f, { storage, nav: 'reload', deps: { fetch: bf, reach: reachFrom() } });
    await r2.b.boot(() => {});
    ok(bf.log.some(([m, path, r]) => m === 'GET' && path.startsWith('/api/kernels/') && r === 'cors'), "the stale kernel's 404 was unreadable");
    eq([r2.b.conn.reattached, f.kernels.size, !!storage.m.get(stale) && storage.m.get(stale) !== oldId], [false, 1, true], 'a stale kernel id: a new kernel started');
    r2.b.detach();

    // a wrong token: Jupyter's 403 has no CORS headers (the page reads nothing), GET api does: "Wrong token"
    bf = page();
    let e = await bootFails({ token: 'wrong-token-1234', deps: { fetch: bf, reach: reachFrom() } }, { scenario: 'installed', allowOrigin: ORIGIN }, 'the page: wrong token');
    eq([e.type, e.message.includes('refused the token'), e.message.includes('wrong-token-1234')], ['KernelAuth', true, false], 'the page, a wrong token: KernelAuth');
    ok(bf.log.some(([m, path, r]) => m === 'POST' && path === '/api/kernels' && r === 'cors'), "the page, a wrong token: the 403 itself was unreadable");
    e = await bootFails({ token: '', deps: { fetch: page(), reach: reachFrom() } }, { scenario: 'installed', allowOrigin: ORIGIN }, 'the page: no token');
    eq([e.type, / needs a token$/.test(e.message)], ['KernelAuth', true], 'the page, no token: needs a token');

    // the origin not allowed (allow_origin not set, or another origin): KernelOrigin with the command
    for (const allowOrigin of [null, 'http://127.0.0.1:5173']) {
      bf = page();
      e = await bootFails({ deps: { fetch: bf, reach: reachFrom() } }, { scenario: 'installed', allowOrigin }, `the page: origin not allowed (${allowOrigin})`);
      eq([e.type, e.message], ['KernelOrigin', `The Jupyter server at ${e.message.split(' ')[4]} doesn't allow this page · --ServerApp.allow_origin=${ORIGIN}`], `the page, allow_origin ${allowOrigin ?? 'not set'}: origin not allowed`);
      ok(bf.log.every(([, , r]) => r === 'cors'), `the page, allow_origin ${allowOrigin ?? 'not set'}: nothing readable`);
    }
    // what the old probe did: an opaque no-cors request from the isolated page is blocked by COEP (no CORP from Jupyter)
    bf = page();
    await rejects(bf(f.baseUrl + 'api', { mode: 'no-cors' }), 'no-cors under COEP');
    eq(bf.log, [['GET', '/api', 'coep']], "the page's own no-cors probe: blocked by COEP require-corp");
    ok(f.requests.filter((q) => q.method !== 'WS').every((q) => !q.tokenInUrl), 'the page: no REST request with the token in its URL');

    // nothing there: can't reach; the probe can't tell (a browser without COEP credentialless): the combined message
    e = await bootFails({ baseUrl: 'http://127.0.0.1:9/', deps: { fetch: page(), reach: reachFrom() } }, null, 'the page: unreachable');
    eq([e.type, e.message], ['KernelUnreachable', "Can't reach the Jupyter server at 127.0.0.1:9"], "the page, nothing there: can't reach");
    e = await bootFails({ deps: { fetch: page(), reach: async () => null } }, { scenario: 'installed', allowOrigin: null }, 'the page: cannot tell');
    eq([e.type, e.message.endsWith(`· not running, or it doesn't allow this page · --ServerApp.allow_origin=${ORIGIN}`)], ['KernelUnreachable', true], "the page, the probe can't tell: both causes named");
  } finally {
    await f.close();
  }
}

// ---------------------------------------------------------------- the size checks follow the kernel's limit
{
  const S = K.sizing;
  eq(S.memoryLimit(), S.WASM_LIMIT, 'default limit: 4 GB');
  const info = { format: 'h5ad', matrices: [{ name: 'X', nnz: 400e6, dtype: 'float32', sparse: true }], n_obs: 100000, n_vars: 30000, obsm: [], can_cap_barcodes: false, bytes: 0, format_label: '' };
  eq(S.estimate(info).level, 'over', '400 M non-zeros: over 4 GB');
  S.setMemoryLimit(64 * 2 ** 30);
  eq([S.memoryLimit(), S.estimate(info).level, S.earlyWarning(2e9)], [64 * 2 ** 30, 'ok', null], 'a 64 GB kernel: fits');
  S.setMemoryLimit(null);
  eq(S.memoryLimit(), 64 * 2 ** 30, 'an unknown limit keeps the last');
}

// ---------------------------------------------------------------- the token never leaked
{
  const leaks = [...seen, ...printed].filter((s) => s.includes(TOKEN) || s.includes(encodeURIComponent(TOKEN)));
  eq(leaks, [], 'no error, event, prompt text or console line holds the token');
}

console.log(`test-kernel: ${n} checks passed`);
process.exit(0);
