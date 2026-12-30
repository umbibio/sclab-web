// Real-backend end-to-end check of setup 4 (docs/contracts/kernel-backends.md): sclab-web on a REAL JupyterHub. The Hub
// (its own venv), configurable-http-proxy and the single-user servers (.venv-kernel's Python with this checkout's
// sclab_web, jupyterhub-singleuser, Spawner.default_url '/sclab/', mem_limit 3G) from scripts/hub-env.mjs; everything on
// 127.0.0.1, a throwaway password (DummyAuthenticator) and service token, started and killed within this command.
// The client is a browser over HTTP: a cookie jar with paths and HttpOnly, the Sec-Fetch-* headers a browser sends
// (the Hub's XSRF rules depend on them; node's fetch can't send them, so requests go through node:http), redirects
// followed with cookies; the app's own KernelBackend (bundled by Vite) over it, the WebSocket with the cookies.
//
//   node scripts/hub-env.mjs                    once (needs pypi.org, files.pythonhosted.org, registry.npmjs.org)
//   npm run build:kernel                        the build the extension serves
//   npm run check:hub [-- <synthetic.h5ad>]     (or SCLAB_SYNTHETIC=<file>; none: a small synthetic one is generated)
//
// Covers: 1 login over the Hub's form, spawn, /hub/ → /user/alice/ → default_url /sclab/ (OAuth with the Hub) → the app
// page with the profile (baseUrl /user/alice/, hub fields) and the _xsrf cookie on /user/alice/; 2 every asset loads as
// a module script does (CORS mode, which the Hub refuses to authenticate by cookie) and without a login; 3 the app's
// KernelBackend from the page profile: kernel start (POST with XSRF), the proxied kernel WebSocket, hello, env.info, the
// memory limit from MEM_LIMIT (no cgroup limit here), Server files, open the synthetic .h5ad in the user's server root,
// Cancel (interrupt); 4 signed out (the server's cookie gone): the next call says so, the connection is lost with cause
// signedOut, the kernel id kept; the app's Sign in URL → Hub login form → back on the app; the reloaded page reattaches
// the same kernel with its dataset; 5 the server stopped through the Hub API: the connection is lost with cause
// stopped (no five attempts), the pending call fails, the kernel forgotten; the app's Start server URL spawns it again
// and a new kernel boots; 6 a named server (/user/alice/big/): its profile and a boot; 7 no secret (the password, the
// service token, the single-user servers' JUPYTERHUB_API_TOKEN, a cookie value) in any page, error, event, console
// line or the Hub's log.
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { createServer } from 'node:net';
import { tmpdir, totalmem } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { hubEnv, kernelPython } from './hub-env.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const H = hubEnv();
if (!H.ok) {
  console.error(`no JupyterHub for the check (${H.missing.join(', ')}): node scripts/hub-env.mjs`);
  process.exit(2);
}
if (!existsSync(kernelPython())) {
  console.error('no .venv-kernel (node scripts/kernel-env.mjs)');
  process.exit(2);
}
if (!existsSync(join(root, 'src/py/sclab_web/static/index.html'))) {
  console.error('no kernel build: npm run build:kernel');
  process.exit(2);
}
const APP = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const tmp = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'check-hub-'));
const USER = 'alice';
const DATA = 'synthetic.h5ad';
const GiB = 2 ** 30;

// ---------------------------------------------------------------- output; no secret may be in any of it
const printed = [];
const real = {};
for (const m of ['log', 'info', 'warn', 'error', 'debug']) {
  real[m] = console[m].bind(console);
  console[m] = (...a) => {
    printed.push(a.map(String).join(' '));
    real[m](...a);
  };
}
/** every error, event, page seen: none may hold a secret */
const seen = [];
const note = (x) => (seen.push(typeof x === 'string' ? x : JSON.stringify(x, Object.getOwnPropertyNames(x ?? {}))), x);
const t0 = performance.now();
const lap = (w) => console.log(`[${((performance.now() - t0) / 1000).toFixed(1).padStart(5)} s] ${w}`);
const assert = (ok, w) => {
  if (!ok) throw new Error(`FAILED: ${w}`);
  console.log(`ok · ${w}`);
};
const same = (got, want, w) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  assert(ok, ok ? w : `${w}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (cond, what, ms = 30000) => {
  const t = Date.now();
  while (!(await cond())) {
    if (Date.now() - t > ms) throw new Error(`FAILED: ${what} · timed out`);
    await sleep(50);
  }
  console.log(`ok · ${what}`);
};
const rejects = async (p, what) => {
  try {
    await p;
  } catch (e) {
    note(e);
    return e;
  }
  throw new Error(`FAILED: ${what} · resolved`);
};
const freePort = () =>
  new Promise((res, rej) => {
    const s = createServer();
    s.once('error', rej);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => res(port));
    });
  });

// ---------------------------------------------------------------- a browser: cookie jar, Sec-Fetch-*, redirects

class Jar {
  cookies = [];
  take(setCookies, url) {
    const u = new URL(url);
    for (const sc of setCookies) {
      const [kv, ...attrs] = sc.split(';').map((s) => s.trim());
      const i = kv.indexOf('=');
      const name = kv.slice(0, i);
      const value = kv.slice(i + 1);
      const a = Object.fromEntries(
        attrs.map((x) => {
          const j = x.indexOf('=');
          return j < 0 ? [x.toLowerCase(), true] : [x.slice(0, j).toLowerCase(), x.slice(j + 1)];
        }),
      );
      const path = typeof a.path === 'string' ? a.path : u.pathname.replace(/\/[^/]*$/, '/') || '/';
      this.cookies = this.cookies.filter((c) => !(c.name === name && c.path === path));
      const expired = a['max-age'] === '0' || (typeof a.expires === 'string' && Date.parse(a.expires) < Date.now());
      if (!expired) this.cookies.push({ name, value, path, httpOnly: !!a.httponly });
    }
  }
  matching(url) {
    const p = new URL(url).pathname;
    return this.cookies.filter((c) => p === c.path || p.startsWith(c.path.endsWith('/') ? c.path : c.path + '/')).sort((a, b) => b.path.length - a.path.length);
  }
  /** the Cookie header of a request to `url` */
  header(url) {
    return this.matching(url).map((c) => `${c.name}=${c.value}`).join('; ');
  }
  /** document.cookie of a page at `url` (no HttpOnly) */
  document(url) {
    return this.matching(url).filter((c) => !c.httpOnly).map((c) => `${c.name}=${c.value}`).join('; ');
  }
  drop(pred) {
    this.cookies = this.cookies.filter((c) => !pred(c));
  }
  values() {
    return this.cookies.map((c) => c.value);
  }
}

let origin = '';
/** One HTTP request with exactly these headers. */
function raw(url, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const h = new Headers();
        for (const [k, v] of Object.entries(res.headers)) for (const x of [].concat(v)) if (k !== 'set-cookie') h.append(k, x);
        const nobody = res.statusCode === 204 || res.statusCode === 304 || method === 'HEAD';
        const r = new Response(nobody ? null : Buffer.concat(chunks), { status: res.statusCode, headers: h });
        r.setCookies = [].concat(res.headers['set-cookie'] ?? []);
        resolve(r);
      });
    });
    req.on('error', reject);
    if (body != null) req.write(typeof body === 'string' || Buffer.isBuffer(body) ? body : String(body));
    req.end();
  });
}

/** A browser request: the jar's cookies, Sec-Fetch-Mode/Site/Dest, Origin on unsafe methods; redirects followed with
 *  cookies (res.redirected, res.url, res.chain). mode 'navigate' is a page load, 'cors' a fetch() or a module script. */
async function bfetch(jar, url, init = {}, mode = 'cors', dest = 'empty') {
  let u = new URL(url, origin).href;
  let method = init.method ?? 'GET';
  let body = init.body;
  let redirected = false;
  const chain = [];
  if (init.signal?.aborted) throw new DOMException('aborted', 'AbortError');
  for (let hop = 0; hop < 20; hop++) {
    const given = init.headers instanceof Headers ? Object.fromEntries(init.headers) : (init.headers ?? {});
    const h = { ...given, 'Sec-Fetch-Mode': mode, 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Dest': dest };
    if (mode === 'navigate') h.Accept = 'text/html';
    const c = jar.header(u);
    if (c) h.Cookie = c;
    if (method !== 'GET' && method !== 'HEAD') h.Origin = origin;
    if (body instanceof URLSearchParams) h['Content-Type'] = 'application/x-www-form-urlencoded';
    const res = await raw(u, { method, headers: h, body });
    jar.take(res.setCookies, u);
    chain.push(`${res.status} ${new URL(u).pathname}`);
    const loc = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && loc) {
      u = new URL(loc, u).href;
      redirected = true;
      if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === 'POST')) {
        method = 'GET';
        body = undefined;
      }
      continue;
    }
    Object.defineProperty(res, 'redirected', { value: redirected });
    Object.defineProperty(res, 'url', { value: u });
    res.chain = chain;
    return res;
  }
  throw new Error(`too many redirects: ${chain.join(' → ')}`);
}

// ---------------------------------------------------------------- the Hub

const [port, hubPort, apiPort] = [await freePort(), await freePort(), await freePort()];
origin = `http://127.0.0.1:${port}`;
const PASSWORD = randomBytes(16).toString('hex');
const SERVICE_TOKEN = randomBytes(24).toString('hex');
const home = join(tmp, 'home');
mkdirSync(join(home, USER), { recursive: true });
const dataArg = process.argv[2] ?? process.env.SCLAB_SYNTHETIC;
if (dataArg) {
  if (!existsSync(dataArg)) {
    console.error(`no such file: ${dataArg}`);
    process.exit(2);
  }
  copyFileSync(dataArg, join(home, USER, DATA));
} else {
  // synthetic counts only: 600 cells x 400 genes
  execFileSync(kernelPython(), ['-c', `
import numpy as np, scipy.sparse as sp, anndata as ad, sys
rng = np.random.default_rng(0)
X = sp.random(600, 400, density=0.1, format="csr", random_state=0, data_rvs=lambda n: rng.integers(1, 20, n)).astype("float32")
a = ad.AnnData(X)
a.obs_names = [f"cell{i}" for i in range(600)]
a.var_names = [f"gene{i}" for i in range(400)]
a.write_h5ad(sys.argv[1])
`, join(home, USER, DATA)], { stdio: ['ignore', 'ignore', 'inherit'] });
}

const py = (v) => JSON.stringify(v);
writeFileSync(
  join(tmp, 'jupyterhub_config.py'),
  `import os
c = get_config()
c.JupyterHub.ip = '127.0.0.1'
c.JupyterHub.port = ${port}
c.JupyterHub.hub_ip = '127.0.0.1'
c.JupyterHub.hub_port = ${hubPort}
c.ConfigurableHTTPProxy.api_url = 'http://127.0.0.1:${apiPort}'
c.ConfigurableHTTPProxy.command = [${py(H.chp)}]
c.JupyterHub.db_url = ${py(`sqlite:///${join(tmp, 'hub.sqlite')}`)}
c.JupyterHub.cookie_secret_file = ${py(join(tmp, 'cookie_secret'))}
c.JupyterHub.pid_file = ${py(join(tmp, 'hub.pid'))}
c.JupyterHub.authenticator_class = 'dummy'
c.DummyAuthenticator.password = os.environ['CHECK_HUB_PASSWORD']
c.Authenticator.allowed_users = {${py(USER)}}
c.JupyterHub.allow_named_servers = True
c.JupyterHub.spawner_class = 'simple'
c.SimpleLocalProcessSpawner.home_dir_template = ${py(join(home, '{username}'))}
c.Spawner.notebook_dir = '~'
# the single-user server: .venv-kernel's Python, this checkout's sclab_web, jupyterhub's singleuser modules beside it
c.Spawner.cmd = [${py(kernelPython())}, '-m', 'jupyterhub.singleuser']
c.Spawner.default_url = '/sclab/'
c.Spawner.mem_limit = '3G'
c.Spawner.start_timeout = 120
c.Spawner.http_timeout = 120
c.Spawner.environment = {
    'PYTHONPATH': ${py(`${join(root, 'src/py')}:${H.suPath}`)},
    'JUPYTER_CONFIG_DIR': ${py(join(tmp, 'jupyter-config'))},
    'JUPYTER_DATA_DIR': ${py(join(tmp, 'jupyter-data'))},
    'JUPYTER_RUNTIME_DIR': ${py(join(tmp, 'jupyter-runtime'))},
    'IPYTHONDIR': ${py(join(tmp, 'ipython'))},
}
c.JupyterHub.services = [{'name': 'check', 'api_token': os.environ['CHECK_HUB_SERVICE_TOKEN']}]
c.JupyterHub.load_roles = [{'name': 'check', 'scopes': ['admin:servers', 'admin:server_state', 'read:users'], 'services': ['check']}]
c.JupyterHub.cleanup_servers = True
`,
);
const logPath = join(tmp, 'hub.log');
const logFd = openSync(logPath, 'w');
const hub = spawn(H.hubPython, ['-m', 'jupyterhub', '-f', join(tmp, 'jupyterhub_config.py')], {
  cwd: tmp,
  env: { ...process.env, PATH: `${dirname(H.hubPython)}:${process.env.PATH}`, CHECK_HUB_PASSWORD: PASSWORD, CHECK_HUB_SERVICE_TOKEN: SERVICE_TOKEN },
  stdio: ['ignore', logFd, logFd],
  detached: true,
});
let hubExit = null;
hub.on('exit', (code, sig) => (hubExit = { code, sig }));
const hubLog = () => (existsSync(logPath) ? readFileSync(logPath, 'utf8') : '');
/** the single-user servers' pids (killed at the end if still there) and their JUPYTERHUB_API_TOKENs (secrets) */
const serverPids = new Set();
const serverTokens = new Set();

/** the Hub's REST API with the service token */
async function api(method, path, body) {
  const r = await fetch(`${origin}/hub/api/${path}`, {
    method,
    headers: { Authorization: `token ${SERVICE_TOKEN}`, 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const t = await r.text();
  return { status: r.status, body: t ? JSON.parse(t) : null };
}
/** wait for `name`'s server ('' default) to be ready; note its pid and API token */
async function serverReady(name) {
  let srv = null;
  await waitFor(async () => {
    srv = (await api('GET', `users/${USER}`)).body?.servers?.[name];
    return !!srv?.ready;
  }, `server ${name || '(default)'} ready`, 120000);
  const pid = srv?.state?.pid;
  if (pid) {
    serverPids.add(pid);
    try {
      const env = readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0');
      for (const kv of env) if (/^(JUPYTERHUB_API_TOKEN|JPY_API_TOKEN)=/.test(kv)) serverTokens.add(kv.split('=')[1]);
    } catch {
      /* not readable: the grep below covers the other secrets */
    }
  }
  return srv;
}
async function serverGone(name) {
  await waitFor(async () => !(await api('GET', `users/${USER}`)).body?.servers?.[name], `server ${name || '(default)'} stopped`, 60000);
}

async function stopHub() {
  if (!hubExit) {
    try {
      process.kill(-hub.pid, 'SIGTERM');
    } catch {
      /* gone */
    }
    for (let i = 0; i < 150 && !hubExit; i++) await sleep(100);
  }
  for (const pid of [hub.pid, ...serverPids]) {
    try {
      process.kill(pid === hub.pid ? -pid : pid, 'SIGKILL');
    } catch {
      /* gone */
    }
  }
}
process.on('SIGINT', () => void stopHub().then(() => process.exit(130)));

let failed = null;
let K;
try {
  for (let i = 0; ; i++) {
    if (hubExit) throw new Error(`the Hub exited at start-up\n${hubLog().slice(-3000)}`);
    try {
      if ((await fetch(`${origin}/hub/api/`)).ok) break;
    } catch {
      /* not listening yet */
    }
    if (i > 600) throw new Error(`the Hub did not start\n${hubLog().slice(-3000)}`);
    await sleep(100);
  }
  const version = (await (await fetch(`${origin}/hub/api/`)).json()).version;
  lap(`JupyterHub ${version} on 127.0.0.1:${port} (proxy), hub ${hubPort}, ${USER}'s home holds ${DATA}`);

  // ================================================================ 1. login, spawn, default_url, the app page
  const jar = new Jar();
  /** the Hub's login form: GET (its _xsrf), POST; the redirects followed */
  async function login(url) {
    const form = await bfetch(jar, url, {}, 'navigate', 'document');
    const html = await form.text();
    const xsrf = /name="_xsrf" value="([^"]+)"/.exec(html)?.[1];
    assert(form.status === 200 && /name="password"/.test(html) && xsrf, `the Hub's login form (${new URL(form.url).pathname})`);
    const action = new URL(/<form[^>]*action="([^"]*)"/.exec(html)?.[1]?.replace(/&amp;/g, '&') || form.url, form.url).href;
    return bfetch(jar, action, { method: 'POST', body: new URLSearchParams({ username: USER, password: PASSWORD, _xsrf: xsrf }) }, 'navigate', 'document');
  }
  await login(`/hub/login?next=${encodeURIComponent(`/hub/spawn/${USER}`)}`);
  await serverReady('');
  const nav = await bfetch(jar, '/hub/', {}, 'navigate', 'document');
  const pageHtml = note(await nav.text());
  const pageUrl = nav.url;
  assert(nav.status === 200 && new URL(pageUrl).pathname === `/user/${USER}/sclab/`, `1. /hub/ → the app at /user/${USER}/sclab/ (${nav.chain.join(' → ')})`);
  assert(nav.chain.includes(`302 /user/${USER}/`), "1. Spawner.default_url '/sclab/': the server's root redirects to the app");
  assert(nav.chain.some((s) => s.includes('/oauth2/authorize')) && nav.chain.some((s) => s.includes('/oauth_callback')), '1. the app page went through the Hub OAuth (no token in the page URL)');
  const tag = /<script id="sclab-kernel" type="application\/json">(.*?)<\/script>/.exec(pageHtml);
  assert(tag, '1. the page carries the profile tag');
  same(
    JSON.parse(tag[1]),
    { baseUrl: `/user/${USER}/`, sameOrigin: true, hub: { user: USER, server_name: '', hub_prefix: '/hub/', control_panel: '/hub/home', login: '/hub/login' } },
    '1. the injected profile: base_url and the hub fields',
  );
  assert(!/token/i.test(tag[1]), '1. no token field in the profile');
  const xsrfCookie = jar.cookies.find((c) => c.name === '_xsrf' && c.path === `/user/${USER}/`);
  assert(xsrfCookie && !xsrfCookie.httpOnly, `1. the _xsrf cookie on /user/${USER}/ (readable by the page)`);
  // the server's login cookie: jupyterhub-user-<OAuth client id> on its base URL (6.3 makes the id random, not the user's name)
  const isLoginCookie = (c) => c.name.startsWith('jupyterhub-user-') && c.path === `/user/${USER}/`;
  assert(jar.cookies.some((c) => isLoginCookie(c) && c.httpOnly), "1. the server's login cookie (HttpOnly)");

  // ================================================================ 2. the assets, as a browser loads them
  const refs = [...pageHtml.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]).filter((u) => !/^(https?:)?\/\//.test(u) && !u.startsWith('data:') && !u.startsWith('#'));
  assert(refs.some((u) => /\.js(\?|$)/.test(u)), `2. index.html references ${refs.length} assets`);
  for (const u of refs) {
    const isScript = /\.js(\?|$)/.test(u);
    const r = await bfetch(jar, new URL(u, pageUrl).href, {}, isScript || /\.css/.test(u) ? 'cors' : 'no-cors', isScript ? 'script' : /\.css/.test(u) ? 'style' : 'image');
    assert(r.status === 200 && !r.redirected && (await r.arrayBuffer()).byteLength > 0, `2. ${u} loads as the browser asks for it (${isScript ? 'module script, CORS mode' : 'asset'})`);
  }
  const anon = await bfetch(new Jar(), new URL(refs.find((u) => /\.js/.test(u)), pageUrl).href, {}, 'cors', 'script');
  assert(anon.status === 200 && !anon.redirected, '2. assets need no login (public, as Jupyter /static/)');
  const anonPage = await bfetch(new Jar(), pageUrl, {}, 'navigate', 'document');
  assert(new URL(anonPage.url).pathname === '/hub/login' && !(await anonPage.text()).includes('sclab-kernel'), '2. the page needs the Hub login (no cookie: the login form)');

  // ================================================================ 3. the app's KernelBackend over the Hub's proxy
  const out = join(tmp, 'bundle');
  await build({
    configFile: false,
    root,
    logLevel: 'warn',
    build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/kernel.entry.ts'), formats: ['es'], fileName: 'kernel' } },
  });
  K = await import(pathToFileURL(join(out, 'kernel.js')).href);
  const { KernelBackend, profile: P, KERNEL_FILES } = K;
  const pyDir = join(root, 'src/py/sclab_web');
  const files = Object.fromEntries(readdirSync(pyDir).filter((f) => KERNEL_FILES.includes(f)).map((f) => [f, readFileSync(join(pyDir, f), 'utf8')]));
  const pageProfile = (html) => {
    const t = /<script id="sclab-kernel" type="application\/json">(.*?)<\/script>/.exec(html);
    return P.profileFromPage({ getElementById: (id) => (id === 'sclab-kernel' && t ? { textContent: t[1] } : null) }, origin);
  };
  const profile = pageProfile(pageHtml);
  same([profile.baseUrl, profile.auth, profile.sameOrigin, profile.hub?.user, profile.hub?.login], [`${origin}/user/${USER}/`, { kind: 'cookie' }, true, USER, '/hub/login'], '3. the app reads a same-origin cookie profile with the hub');

  const memStorage = () => {
    const m = new Map();
    return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
  };
  /** the browser's WebSocket: the jar's cookies for the socket's path (Sec-Fetch-Mode websocket, Origin) */
  class BrowserSocket extends WebSocket {
    constructor(url) {
      const httpUrl = url.replace(/^ws/, 'http');
      super(url, { headers: { Cookie: jar.header(httpUrl), Origin: origin, 'Sec-Fetch-Mode': 'websocket', 'Sec-Fetch-Site': 'same-origin' } });
    }
  }
  /** the app's backend in a page at `page` (its document.cookie: the most specific _xsrf first, as browsers order them) */
  const make = (prof, storage, navigationType = 'navigate', page = pageUrl) => {
    const b = new KernelBackend(prof, {
      appVersion: APP,
      sources: async () => files,
      timeout: 120_000,
      deps: {
        storage,
        fetch: (url, init = {}) => bfetch(jar, url, init, 'cors'),
        WebSocket: BrowserSocket,
        cookie: () => jar.document(page),
        pageOrigin: origin,
        navigationType: () => navigationType,
        backoff: [300, 600, 1200, 2400, 4800],
      },
    });
    const events = [];
    b.subscribe((e) => events.push(note(e)));
    return { b, events, conn: () => events.filter((e) => e.type === 'connection') };
  };
  const storage = memStorage();
  let A = make(profile, storage);
  const env = await A.b.boot((e) => note(e));
  lap(`3. boot through the Hub: sclab ${env.sclab}, Python ${env.python}`);
  assert(env.pyodide === null && typeof env.sclab === 'string', '3. KernelBackend boots (kernel start with XSRF, the proxied WebSocket, the bootstrap)');
  same((await A.b.call('hello', {})).protocol, 1, '3. hello over the sclab_web comm');
  // the memory limit: the cgroup's where there is one, else the Hub's MEM_LIMIT (3G)
  const cgroupLimit = (() => {
    for (const f of ['/sys/fs/cgroup/memory.max', '/sys/fs/cgroup/memory/memory.limit_in_bytes']) {
      try {
        const t = readFileSync(f, 'utf8').trim();
        if (/^\d+$/.test(t) && Number(t) < 2 ** 60) return Number(t);
      } catch {
        /* none */
      }
    }
    return null;
  })();
  await waitFor(() => A.events.some((e) => e.type === 'memory'), '3. a memory event from the kernel');
  const mem = A.events.findLast((e) => e.type === 'memory');
  const wantLimit = Math.min(cgroupLimit ?? 3 * GiB, totalmem());
  same([mem.limit, mem.source], [wantLimit, 'cgroup'], `3. memory limit ${(mem.limit / GiB).toFixed(1)} GB (${cgroupLimit ? 'cgroup' : 'MEM_LIMIT from the Hub'}), marked a limit`);
  const listing = await A.b.files().list('');
  assert(listing.files.some((f) => f.name === DATA), `3. Server files lists ${DATA} in ${USER}'s server root`);
  const staged = await A.b.call('dataset.server_file', { path: DATA });
  const summary = await A.b.call('dataset.open', { staged });
  assert(summary.n_obs > 0 && summary.n_vars > 0, `3. dataset.open: ${summary.n_obs} x ${summary.n_vars}`);
  const sleeping = A.b.call('debug.sleep', { seconds: 60 }).then(
    () => null,
    (e) => note(e),
  );
  await sleep(500);
  A.b.cancel();
  const cancelled = await Promise.race([sleeping, sleep(20000).then(() => 'timeout')]);
  same(cancelled?.type, 'Cancelled', '3. Cancel: POST interrupt through the Hub (XSRF) → Cancelled');
  same((await A.b.call('dataset.origin', {})).name, DATA, '3. the dataset is open in the kernel');

  // ================================================================ 4. signed out: the server's login cookie gone
  const kernelKey = [...storage.m.keys()][0];
  const kernelId = storage.m.get(kernelKey);
  jar.drop(isLoginCookie);
  const so = await rejects(A.b.files().list(''), 'signed out');
  same([so.type, so.message], ['KernelAuth', 'Signed out of JupyterHub'], '4. signed out: the next call says so');
  const lostSo = A.conn().at(-1);
  same([lostSo.state, lostSo.cause], ['lost', 'signedOut'], '4. the connection is lost, cause signedOut');
  same(storage.m.get(kernelKey), kernelId, "4. this tab's kernel id kept");
  // Sign in: the app goes to the Hub login with next back to the app; the Hub's session gone too: its form
  const signIn = P.hubSignInUrl(profile.hub, pageUrl);
  same(signIn, `/hub/login?next=${encodeURIComponent(`/user/${USER}/sclab/`)}`, '4. Sign in URL: the Hub login, next = the app');
  jar.drop((c) => c.name.startsWith('jupyterhub-'));
  const back = await login(signIn);
  const backHtml = note(await back.text());
  assert(back.status === 200 && new URL(back.url).pathname === `/user/${USER}/sclab/` && backHtml.includes('id="sclab-kernel"'), `4. signed in again: back on the app (${back.chain.join(' → ')})`);
  // the reload: the same tab's storage reattaches the same kernel, its dataset still there
  A.b.detach();
  A = make(pageProfile(backHtml), storage, 'reload');
  await A.b.boot((e) => note(e));
  assert(A.b.conn.reattached && storage.m.get(kernelKey) === kernelId, '4. the reloaded page reattaches the same kernel');
  same((await A.b.call('dataset.origin', {})).name, DATA, '4. its dataset is still open');

  // ================================================================ 5. the server stopped through the Hub
  const pending = A.b.call('debug.sleep', { seconds: 120 }).then(
    () => null,
    (e) => note(e),
  );
  await sleep(300);
  const tStop = Date.now();
  same((await api('DELETE', `users/${USER}/server`)).status < 300, true, '5. the Hub stops the server (API)');
  await waitFor(() => A.conn().at(-1)?.state === 'lost', '5. the connection is lost', 60000);
  const lostSt = A.conn().at(-1);
  lap(`5. lost ${((Date.now() - tStop) / 1000).toFixed(1)} s after the stop: ${lostSt.message}`);
  same(lostSt.cause, 'stopped', '5. cause stopped (the Hub answers 424 for the server)');
  const pe = await pending;
  assert(pe && ['KernelLost', 'KernelRestarted'].includes(pe.type), `5. the pending call fails (${pe?.type})`);
  same(storage.m.size, 0, '5. the kernel is forgotten (it went with the server)');
  assert(A.conn().filter((e) => e.state === 'reconnecting').length <= 2, '5. no five reconnect attempts');
  await serverGone('');
  // Start server: the Hub's spawn page, next back to the app
  const spawnUrl = P.hubSpawnUrl(profile.hub, pageUrl);
  same(spawnUrl, `/hub/spawn/${USER}?next=${encodeURIComponent(`/user/${USER}/sclab/`)}`, '5. Start server URL: the spawn page, next = the app');
  const spawned = await bfetch(jar, spawnUrl, {}, 'navigate', 'document');
  await serverReady('');
  const again = new URL(spawned.url).pathname === `/user/${USER}/sclab/` ? spawned : await bfetch(jar, `/user/${USER}/sclab/`, {}, 'navigate', 'document');
  const againHtml = note(await again.text());
  assert(again.status === 200 && againHtml.includes('id="sclab-kernel"'), `5. Start server: the server runs again, the app loads (${spawned.chain.join(' → ')})`);
  A.b.detach();
  A = make(pageProfile(againHtml), storage, 'reload');
  await A.b.boot((e) => note(e));
  assert(!A.b.conn.reattached, '5. a new kernel boots (no stale reattach)');
  same((await A.b.call('hello', {})).protocol, 1, '5. hello on the new server');
  await A.b.shutdown();

  // ================================================================ 6. a named server
  same((await api('POST', `users/${USER}/servers/big`)).status < 300, true, '6. a named server "big" spawns');
  await serverReady('big');
  const named = await bfetch(jar, `/user/${USER}/big/sclab/`, {}, 'navigate', 'document');
  const namedHtml = note(await named.text());
  const np = pageProfile(namedHtml);
  same([named.status, np?.baseUrl, np?.hub?.serverName], [200, `${origin}/user/${USER}/big/`, 'big'], '6. its page: base_url /user/alice/big/, server_name big');
  const B = make(np, memStorage(), 'navigate', named.url);
  await B.b.boot((e) => note(e));
  same((await B.b.call('hello', {})).protocol, 1, '6. a kernel on the named server');
  same(P.hubSpawnUrl(np.hub, `${origin}/user/${USER}/big/sclab/`), `/hub/spawn/${USER}/big?next=${encodeURIComponent(`/user/${USER}/big/sclab/`)}`, '6. its Start server URL');
  await B.b.shutdown();
  await api('DELETE', `users/${USER}/servers/big`);

  // ================================================================ 7. no secret anywhere
  const labeled = [['the password', PASSWORD], ['the service token', SERVICE_TOKEN], ...[...serverTokens].map((t) => ['a server API token', t]), ...jar.cookies.filter((c) => c.value.length >= 16).map((c) => [`cookie ${c.name}`, c.value])];
  const secrets = labeled.map(([, v]) => v);
  assert(serverTokens.size >= 1, `7. the single-user servers' API tokens are known to the check (${serverTokens.size})`);
  const hay = [...printed, ...seen];
  const leaks = hay.filter((s) => secrets.some((x) => s.includes(x)));
  assert(leaks.length === 0, `7. no secret in ${seen.length} pages / errors / events and ${printed.length} console lines`);
  const log = hubLog();
  // JupyterHub itself logs the session id (not a credential) with every new _xsrf cookie (_xsrf_utils): not ours
  const inLog = labeled.filter(([what, x]) => what !== 'cookie jupyterhub-session-id' && log.includes(x));
  for (const [what, x] of inLog) console.log(`in the log: ${what} · ${log.split('\n').filter((l) => l.includes(x)).map((l) => l.split(x).join('[secret]').slice(0, 300)).join(' | ')}`);
  assert(inLog.length === 0, `7. no secret in the Hub's log (${log.split('\n').length} lines, single-user servers included)`);
} catch (e) {
  failed = e;
} finally {
  await stopHub();
}
if (failed) {
  real.error(String(failed.stack ?? failed));
  real.error(`--- the Hub's log (last lines; ${logPath})`);
  const secrets = [PASSWORD, SERVICE_TOKEN, ...serverTokens];
  let tail = hubLog().split('\n').slice(-60).join('\n');
  for (const s of secrets) tail = tail.split(s).join('[secret]');
  real.error(tail);
  process.exit(1);
}
rmSync(tmp, { recursive: true, force: true });
console.log(`check-hub: all checks passed (${((performance.now() - t0) / 1000).toFixed(0)} s)`);
process.exit(0);
