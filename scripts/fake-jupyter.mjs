// A fake Jupyter Server for scripts/test-kernel.mjs: the REST kernel API (start, get, interrupt, restart, delete) and the
// kernel WebSocket (legacy framing: JSON text frames, binary frames with buffers), with kernels that answer the app's
// bootstrap (probe, push, register) and the comm "sclab_web" with canned replies. No Python runs. Like Jupyter Server it
// keeps a session's messages while its socket is gone and replays them when the same session_id reconnects; a
// "crash" sends the server's own status "restarting" (an auto restart) and empties the kernel.
//
//   const fake = await startFakeJupyter({ token, scenario: 'installed', appVersion: '0.1.0-dev.17' })
//   fake.baseUrl · fake.kernels · fake.dropSockets() · fake.crash(id) · fake.remove(id) · fake.requests · await fake.close()
//
// scenario: 'installed' (sclab_web of the app's version) · 'old-version' (another sclab_web) · 'missing' (no sclab_web) ·
// 'no-sclab' · 'old-sclab'. leaky: error bodies echo the request's Authorization header (scrub must remove it).
// Headers and origin checks as jupyter_server 2.21 sends them (scripts/browser-fetch.mjs reads them as a browser does):
// `allowOrigin` (--ServerApp.allow_origin; null: not set) goes into Access-Control-Allow-Origin of every answer that
// isn't an error; an error answer (403, 404, 500, ...) has no CORS header at all; a token-authenticated answer with no
// allowOrigin echoes the request's Origin. A preflight (OPTIONS) is answered without login, echoing the Origin when
// allowOrigin is set and Authorization is asked for; files/ answers no preflight (405). GET /api needs no login; an API
// request from another origin that allowOrigin doesn't name, without the token, is a 404. No answer carries
// Cross-Origin-Resource-Policy.
// The contents API and files/ serve an in-memory root (fake.files, fake.dirs; fake.chunks logs uploads; fake.quota,
// fake.filesDelayMs, fake.putDelayMs); dataset.read_file reads that root over the comm (fake.reads, fake.readDelayMs);
// fake.handlers[method] answers comm calls a test scripts (the backend switch),
// fake.fallback(method, params) any other method the canned replies don't know.
// JupyterLab's side (scripts/test-kernel-lab.mjs): the sessions API (fake.nbSessions; POST binds a path to a kernel id),
// a notebook PUT (type 'notebook', format 'json'), another client's code (fake.foreign(id, 'busy' | 'idle'): its iopub
// status, the parent another session's execute_request; GET api/kernels/<id> says busy meanwhile), a restart by another
// client (fake.restartElsewhere(id): its shutdown_reply with restart, then the new kernel's status "starting") and the
// kernel's outside event on the app's comm (fake.outside(id, event)).
// Running kernels (scripts/test-kernel-attach.mjs): GET api/kernels lists every kernel with last_activity (moved by every
// message, as Jupyter does), execution_state and connections (sockets open now); a silent execute with a user expression
// answers sclab_web.kernel's status_json() (owner, the kernel's `k.datasets`, `k.active`, fake.cull) or release_json()
// (closes the owner's comm with reason "shutdown"), None on a kernel never registered (fake.plain(id): a notebook's
// kernel). A take over closes the old comm with reason "moved", as kernel.py does.
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { WebSocketServer } from 'ws';

const MARK = '@@sclab-web-boot@@ ';

// ---------------------------------------------------------------- legacy framing (written apart from wire.ts on purpose)

function decodeFrame(data, isBinary) {
  if (!isBinary) return { ...JSON.parse(data.toString('utf8')), buffers: [] };
  const buf = Buffer.isBuffer(data) ? data : Buffer.concat(data);
  const n = buf.readUInt32BE(0);
  const offs = Array.from({ length: n }, (_, i) => buf.readUInt32BE(4 * (i + 1)));
  const end = (i) => (i + 1 < n ? offs[i + 1] : buf.length);
  const msg = JSON.parse(buf.subarray(offs[0], end(0)).toString('utf8'));
  msg.buffers = [];
  for (let i = 1; i < n; i++) msg.buffers.push(buf.subarray(offs[i], end(i)));
  return msg;
}

function encodeFrame(msg, buffers) {
  const json = Buffer.from(JSON.stringify(msg), 'utf8');
  if (!buffers?.length) return { data: json.toString('utf8'), binary: false };
  const parts = [json, ...buffers.map((b) => Buffer.from(b.buffer, b.byteOffset, b.byteLength))];
  const head = Buffer.alloc(4 * (parts.length + 1));
  head.writeUInt32BE(parts.length, 0);
  let at = head.length;
  parts.forEach((p, i) => {
    head.writeUInt32BE(at, 4 * (i + 1));
    at += p.length;
  });
  return { data: Buffer.concat([head, ...parts]), binary: true };
}

// ---------------------------------------------------------------- the server

export async function startFakeJupyter({ token = '', scenario = 'installed', appVersion = '0.1.0-dev.17', leaky = false, sclab = '0.5.0.dev130', dropIopub = 0, packageManager = 'pip', memSource = 'cgroup', allowOrigin = null } = {}) {
  // dropIopub: the first N execute_requests lose their iopub output (a PUB/SUB subscription not live yet after a restart)
  let iopubToDrop = dropIopub;
  const kernels = new Map();
  /** every HTTP request: method, path, whether the URL had a token, whether it had the Authorization header */
  const requests = [];

  const authed = (req, url) => {
    if (!token) return true;
    const h = req.headers.authorization ?? '';
    return h === `token ${token}` || url.searchParams.get('token') === token;
  };

  const json = (res, status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(body === undefined ? '' : JSON.stringify(body));
  };

  const newKernel = (name) => {
    const k = { id: randomUUID(), name, registered: null, privateLoaded: new Set(), pushed: null, comm: null, running: null, sessions: new Map(), commOpens: [], datasets: [], active: null, lastActivity: new Date().toISOString(), probes: [] };
    kernels.set(k.id, k);
    return k;
  };

  // one session = one client id: its socket (null while away) and the messages kept meanwhile
  const deliver = (k, session, channel, msgType, content, parent = null, buffers = []) => {
    const s = k.sessions.get(session);
    if (!s) return;
    const msg = {
      channel,
      header: { msg_id: randomUUID(), msg_type: msgType, session: 'kernel', username: 'kernel', date: new Date().toISOString(), version: '5.3' },
      parent_header: parent ? parent.header : {},
      metadata: {},
      content,
    };
    const f = encodeFrame(msg, buffers);
    if (s.ws && s.ws.readyState === 1) s.ws.send(f.data, { binary: f.binary });
    else s.queue.push(f);
  };

  // ---------------------------------------------------------------- the contents API and files/ (an in-memory root)
  // files: contents path -> Buffer; dirs: contents paths of folders ('' the root). Like Jupyter's LargeFileManager a
  // PUT with `chunk` 1 creates the file, 2.. append, -1 appends the last; the parent folder must exist. `quota`: bytes
  // the "disk" holds (a chunk beyond it fails as Jupyter does with ENOSPC). `filesDelayMs`: files/ sends 64 KB pieces
  // this far apart (an abort test).
  const files = new Map();
  const dirs = new Set(['']);
  const chunks = []; // every upload request: {path, chunk, bytes}
  const parentOf = (p) => p.split('/').slice(0, -1).join('/');
  const used = () => [...files.values()].reduce((s, b) => s + b.length, 0);
  const model = (p, withContent) => {
    const name = p.split('/').pop() ?? '';
    if (dirs.has(p)) {
      const kids = [];
      if (withContent) {
        for (const d of dirs) if (d && parentOf(d) === p) kids.push(model(d, false));
        for (const f of files.keys()) if (parentOf(f) === p) kids.push(model(f, false));
      }
      return { name, path: p, type: 'directory', size: null, last_modified: '2026-12-08T10:00:00Z', content: withContent ? kids : null };
    }
    return { name, path: p, type: name.endsWith('.ipynb') ? 'notebook' : 'file', size: files.get(p).length, last_modified: '2026-12-07T09:00:00Z', content: null };
  };
  function contentsApi(req, res, path) {
    const parts = [];
    req.on('data', (c) => parts.push(c));
    req.on('end', () => (req.method === 'PUT' && fake.putDelayMs ? setTimeout(answer, fake.putDelayMs) : answer()));
    function answer() {
      if (req.method === 'GET') {
        if (!dirs.has(path) && !files.has(path)) return json(res, 404, { message: `No such file or directory: ${path}` });
        return json(res, 200, model(path, true));
      }
      if (req.method === 'DELETE') {
        if (!files.delete(path) && !dirs.delete(path)) return json(res, 404, { message: `File or directory does not exist: ${path}` });
        return json(res, 204);
      }
      if (req.method === 'PUT') {
        const body = JSON.parse(Buffer.concat(parts).toString('utf8') || '{}');
        if (!dirs.has(parentOf(path))) return json(res, 500, { message: `Unexpected error while saving file: ${path} [Errno 2] No such file or directory` });
        if (body.type === 'directory') {
          dirs.add(path);
          return json(res, 201, model(path, false));
        }
        if (body.type === 'notebook' && body.format === 'json') {
          files.set(path, Buffer.from(JSON.stringify(body.content), 'utf8'));
          return json(res, 201, model(path, false));
        }
        if (body.type !== 'file' || body.format !== 'base64') return json(res, 400, { message: 'Must specify format of file contents as base64' });
        const bytes = Buffer.from(body.content ?? '', 'base64');
        chunks.push({ path, chunk: body.chunk, bytes: bytes.length });
        const prev = body.chunk === 1 || body.chunk == null ? Buffer.alloc(0) : (files.get(path) ?? Buffer.alloc(0));
        if (fake.quota != null && used() - (files.get(path)?.length ?? 0) + prev.length + bytes.length > fake.quota)
          return json(res, 500, { message: `Unexpected error while saving file: ${path} [Errno 28] No space left on device` });
        files.set(path, Buffer.concat([prev, bytes]));
        return json(res, 200, model(path, false));
      }
      return json(res, 405, { message: 'Method not allowed' });
    }
  }
  function serveFile(req, res, path) {
    const b = files.get(path);
    if (!b) return json(res, 404, { message: 'Not found' });
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': String(b.length) });
    if (!fake.filesDelayMs) return res.end(b);
    let at = 0;
    const tick = () => {
      if (res.destroyed) return;
      const end = Math.min(b.length, at + 65536);
      res.write(b.subarray(at, end));
      at = end;
      if (at >= b.length) res.end();
      else setTimeout(tick, fake.filesDelayMs);
    };
    tick();
  }
  /** a test's own comm answers, by method: (params, {files, event, kernel}) => result | {error} | Promise */
  const handlers = {};
  const fake = { quota: null, filesDelayMs: 0, putDelayMs: 0, readDelayMs: 0, reads: [], allowOrigin };
  const nbSessions = [];

  const resetKernel = (k) => {
    k.registered = null;
    k.privateLoaded = new Set();
    k.comm = null;
    if (k.running) clearTimeout(k.running.timer);
    k.running = null;
  };

  const http = createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    requests.push({ method: req.method, path: url.pathname, tokenInUrl: url.searchParams.has('token'), auth: !!req.headers.authorization });
    const origin = req.headers.origin;
    const tokenAuthed = !!token && authed(req, url);
    const api = url.pathname === '/api' || url.pathname.startsWith('/api/');
    // CORS as Jupyter sets it in prepare(); an error answer loses it (tornado's send_error clears the headers)
    const writeHead = res.writeHead.bind(res);
    res.writeHead = (status, headers = {}) => {
      const h = { ...headers };
      if (status < 400) {
        if (fake.allowOrigin) h['Access-Control-Allow-Origin'] = fake.allowOrigin;
        else if (tokenAuthed && origin) h['Access-Control-Allow-Origin'] = origin;
      }
      return writeHead(status, h);
    };
    if (req.method === 'OPTIONS') {
      if (!api) return json(res, 405, { message: 'Method not allowed' });
      const wantsAuth = (req.headers['access-control-request-headers'] ?? '').toLowerCase().split(',').some((x) => x.trim() === 'authorization');
      const h = { 'Access-Control-Allow-Headers': 'accept, content-type, authorization, x-xsrftoken', 'Access-Control-Allow-Methods': 'GET, PUT, POST, PATCH, DELETE, OPTIONS' };
      if (fake.allowOrigin) h['Access-Control-Allow-Origin'] = wantsAuth && origin ? origin : fake.allowOrigin;
      writeHead(200, h);
      return res.end();
    }
    // APIHandler.check_origin: another origin than the server's own, not allowed, no token → 404
    const ownOrigin = `http://${req.headers.host}`;
    const badOrigin = api && origin && origin !== ownOrigin && !tokenAuthed && fake.allowOrigin !== '*' && fake.allowOrigin !== origin;
    if (url.pathname === '/api' && req.method === 'GET') return badOrigin ? json(res, 404, { message: 'Not Found', reason: null }) : json(res, 200, { version: '2.21.1' });
    if (!authed(req, url)) return json(res, 403, { message: leaky ? `Forbidden · got ${req.headers.authorization ?? 'nothing'}` : 'Forbidden' });
    if (badOrigin) return json(res, 404, { message: 'Not Found', reason: null });
    if (url.pathname === '/api/status' && req.method === 'GET') return json(res, 200, { started: '2026-12-09T10:00:00Z', kernels: kernels.size, connections: 0 });
    if (url.pathname === '/api/contents' || url.pathname.startsWith('/api/contents/')) return contentsApi(req, res, decodeURIComponent(url.pathname.slice('/api/contents'.length)).replace(/^\/+|\/+$/g, ''));
    if (url.pathname.startsWith('/files/')) return serveFile(req, res, decodeURIComponent(url.pathname.slice('/files/'.length)));
    if (url.pathname === '/api/sessions') {
      if (req.method === 'GET') return json(res, 200, nbSessions);
      let sb = '';
      req.on('data', (c) => (sb += c));
      req.on('end', () => {
        const b = JSON.parse(sb || '{}');
        const k = kernels.get(b.kernel?.id);
        if (!k) return json(res, 404, { message: 'Kernel does not exist' });
        const sess = { id: randomUUID(), path: b.path, name: b.name, type: b.type, kernel: { id: k.id, name: k.name, execution_state: 'idle' } };
        nbSessions.push(sess);
        json(res, 201, sess);
      });
      return;
    }
    if (url.pathname === '/api/kernels' && req.method === 'GET') return json(res, 200, [...kernels.values()].map(modelOf));
    const m = url.pathname.match(/^\/api\/kernels(?:\/([^/]+))?(?:\/(interrupt|restart))?$/);
    if (!m) return json(res, 404, { message: leaky ? `Not found · ${req.headers.authorization}` : 'Not found' });
    const [, id, action] = m;
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      if (!id && req.method === 'POST') {
        const k = newKernel(JSON.parse(body || '{}').name ?? 'python3');
        return json(res, 201, { id: k.id, name: k.name, execution_state: 'starting' });
      }
      const k = id ? kernels.get(id) : null;
      if (!k) return json(res, 404, { message: `Kernel does not exist: ${id}` });
      if (!action && req.method === 'GET') return json(res, 200, modelOf(k));
      if (!action && req.method === 'DELETE') {
        kernels.delete(k.id);
        for (const s of k.sessions.values()) s.ws?.close();
        return json(res, 204);
      }
      if (action === 'interrupt' && req.method === 'POST') {
        const r = k.running;
        if (r) {
          clearTimeout(r.timer);
          k.running = null;
          r.reply({ ok: false, error: { type: 'Cancelled', message: 'Canceled' } });
        }
        return json(res, 204);
      }
      if (action === 'restart' && req.method === 'POST') {
        resetKernel(k);
        return json(res, 200, { id: k.id, name: k.name, execution_state: 'restarting' });
      }
      return json(res, 405, { message: 'Method not allowed' });
    });
  });

  /** A kernel as the REST API shows it: connections = sockets open now. */
  function modelOf(k) {
    const connections = [...k.sessions.values()].filter((s) => s.ws && s.ws.readyState === 1).length;
    return { id: k.id, name: k.name, execution_state: k.execState ?? 'idle', last_activity: k.lastActivity, connections };
  }

  const wss = new WebSocketServer({ noServer: true });
  http.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, 'http://x');
    requests.push({ method: 'WS', path: url.pathname, tokenInUrl: url.searchParams.has('token'), auth: !!req.headers.authorization });
    const m = url.pathname.match(/^\/api\/kernels\/([^/]+)\/channels$/);
    const k = m && kernels.get(m[1]);
    if (!authed(req, url) || !k) {
      socket.write(`HTTP/1.1 ${k ? 403 : 404} Nope\r\n\r\n`);
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const session = url.searchParams.get('session_id') ?? randomUUID();
      const s = k.sessions.get(session) ?? { ws: null, queue: [] };
      k.sessions.set(session, s);
      s.ws = ws;
      for (const f of s.queue.splice(0)) ws.send(f.data, { binary: f.binary });
      ws.on('message', (data, isBinary) => onMessage(k, session, decodeFrame(data, isBinary)));
      ws.on('close', () => {
        if (s.ws === ws) s.ws = null;
      });
    });
  });

  // ---------------------------------------------------------------- the kernel

  const helloFor = (version) => ({ protocol: 1, sclab_web: version, sclab_web_pep440: version, sclab, python: '3.12.7', package_manager: { kind: packageManager, exe: null, prefix: '/env' }, root: '/srv/root', cull: fake.cull ?? null });

  function runCode(k, code) {
    const arg = (fn) => {
      const mm = code.match(new RegExp(`${fn}\\(("(?:[^"\\\\]|\\\\.)*")(?:, ("(?:[^"\\\\]|\\\\.)*"))?\\)`));
      return mm ? [JSON.parse(mm[1]), mm[2] ? JSON.parse(mm[2]) : undefined] : null;
    };
    let a;
    if ((a = arg('_sclab_web_probe'))) {
      const [priv] = a;
      const out = { python: '3.12.7', sclab: null, hello: null, module: null };
      if (scenario === 'no-sclab') {
        out.sclab_error = "ModuleNotFoundError: No module named 'sclab'";
        return { stdout: MARK + JSON.stringify(out) + '\n' };
      }
      out.sclab = scenario === 'old-sclab' ? '0.4.2' : sclab;
      if (k.privateLoaded.has(priv)) Object.assign(out, { hello: helloFor(appVersion), module: priv });
      else if (scenario === 'installed' || scenario === 'old-sclab') Object.assign(out, { hello: helloFor(appVersion), module: 'sclab_web' });
      else if (scenario === 'old-version') Object.assign(out, { hello: helloFor('0.1.0-dev.3'), module: 'sclab_web' });
      else out.error = "ModuleNotFoundError: No module named 'sclab_web'";
      return { stdout: MARK + JSON.stringify(out) + '\n' };
    }
    if ((a = arg('_sclab_web_push'))) {
      const [name, b64] = a;
      const files = JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
      k.pushed = files;
      const out = { hello: null, module: name };
      if (!files['kernel.py']) out.error = `ModuleNotFoundError: No module named '${name}.kernel'`;
      else {
        k.privateLoaded.add(name);
        out.hello = helloFor(appVersion);
      }
      return { stdout: MARK + JSON.stringify(out) + '\n' };
    }
    if ((a = arg('_sclab_web_register'))) {
      k.registered = a[0];
      return { stdout: 'noise before the line\n' + MARK + JSON.stringify({ ok: true }) + '\n' };
    }
    return { error: { ename: 'SyntaxError', evalue: 'unknown code' } };
  }

  /** sclab_web.kernel.status_json() / release_json() of a silent execute's user expression; undefined: not one */
  function expression(k, expr) {
    if (!/status_json|release_json/.test(expr)) return undefined;
    if (!k.registered) return 'None';
    if (expr.includes('release_json')) {
      const had = !!k.comm;
      if (k.comm) deliver(k, k.comm.session, 'iopub', 'comm_close', { comm_id: k.comm.id, data: { reason: 'shutdown', message: 'Kernel shut down from another tab' } });
      k.comm = null;
      return JSON.stringify({ released: had });
    }
    return JSON.stringify({ protocol: 1, sclab_web: appVersion, owner: !!k.comm, active: k.active, datasets: k.datasets, memory: 3.1e9, cull: fake.cull ?? null });
  }

  function onMessage(k, session, msg) {
    const send = (channel, type, content, buffers) => deliver(k, session, channel, type, content, msg, buffers);
    const type = msg.header.msg_type;
    k.lastActivity = new Date().toISOString();
    const ue = type === 'execute_request' ? msg.content.user_expressions?.s : undefined;
    if (ue !== undefined && !msg.content.code) {
      k.probes.push({ session, username: msg.header.username, silent: msg.content.silent, store_history: msg.content.store_history });
      const text = expression(k, ue);
      send('iopub', 'status', { execution_state: 'busy' });
      send('shell', 'execute_reply', { status: 'ok', execution_count: null, user_expressions: { s: text === undefined ? { status: 'error', ename: 'NameError', evalue: 'x' } : { status: 'ok', data: { 'text/plain': text }, metadata: {} } } });
      send('iopub', 'status', { execution_state: 'idle' });
      return;
    }
    if (type === 'kernel_info_request') {
      send('iopub', 'status', { execution_state: 'busy' });
      send('shell', 'kernel_info_reply', { status: 'ok', protocol_version: '5.3', implementation: 'fake' });
      send('iopub', 'status', { execution_state: 'idle' });
      return;
    }
    if (type === 'execute_request') {
      const lost = iopubToDrop > 0 && iopubToDrop--;
      if (lost) {
        send('shell', 'execute_reply', { status: 'ok', execution_count: null, user_expressions: {} });
        return;
      }
      send('iopub', 'status', { execution_state: 'busy' });
      const r = runCode(k, msg.content.code);
      // the reply (shell) before the output (iopub), as a real kernel may deliver them: the client must wait for idle
      if (r.error) send('shell', 'execute_reply', { status: 'error', ename: r.error.ename, evalue: r.error.evalue, traceback: ['\u001b[31mTraceback\u001b[0m', r.error.evalue] });
      else send('shell', 'execute_reply', { status: 'ok', execution_count: null, user_expressions: {} });
      if (r.stdout) {
        const half = Math.floor(r.stdout.length / 2);
        send('iopub', 'stream', { name: 'stdout', text: r.stdout.slice(0, half) });
        send('iopub', 'stream', { name: 'stdout', text: r.stdout.slice(half) });
      }
      send('iopub', 'status', { execution_state: 'idle' });
      return;
    }
    if (type === 'comm_open') {
      const { comm_id, target_name, data } = msg.content;
      k.commOpens.push({ comm_id, data });
      if (target_name !== 'sclab_web' || !k.registered) return send('iopub', 'comm_close', { comm_id, data: {} });
      if (k.comm && !data?.takeover) {
        send('iopub', 'comm_msg', { comm_id, data: { id: null, event: { type: 'refused', message: 'Another tab is using this kernel' } } });
        return send('iopub', 'comm_close', { comm_id, data: {} });
      }
      if (k.comm) deliver(k, k.comm.session, 'iopub', 'comm_close', { comm_id: k.comm.id, data: { reason: 'moved', message: 'This kernel moved to another tab' } });
      k.comm = { id: comm_id, session };
      send('iopub', 'comm_msg', { comm_id, data: { id: null, event: { type: 'memory', used: 300 * 2 ** 20, limit: 16 * 2 ** 30, source: memSource } } });
      return;
    }
    if (type === 'comm_close') {
      if (k.comm?.id === msg.content.comm_id) k.comm = null;
      return;
    }
    if (type === 'comm_msg') {
      const { comm_id, data } = msg.content;
      if (k.comm?.id !== comm_id) return;
      const reply = (body, buffers) => {
        send('iopub', 'comm_msg', { comm_id, data: { id: data.id, ...body } }, buffers);
        send('iopub', 'comm_msg', { comm_id, data: { id: null, event: { type: 'memory', used: 310 * 2 ** 20, limit: 16 * 2 ** 30, source: memSource } } });
      };
      const event = (e) => send('iopub', 'comm_msg', { comm_id, data: { id: data.id, event: e } });
      const p = data.params ?? {};
      switch (data.method) {
        case 'env.info':
          return reply({ ok: true, result: { sclab, python: '3.12.7', pyodide: null } });
        case 'debug.sleep': {
          event({ type: 'progress', label: 'Sleeping', done: 0, total: 2 });
          // Python's print in the comm handler: an iopub stream whose parent is the comm_msg
          send('iopub', 'stream', { name: 'stdout', text: 'zzz\n' });
          const timer = setTimeout(() => {
            k.running = null;
            event({ type: 'progress', label: 'Sleeping', done: 2, total: 2 });
            reply({ ok: true, result: { slept: p.seconds } });
          }, p.seconds * 1000);
          k.running = { timer, reply };
          return;
        }
        case 'plot.coords': {
          const x = new Float32Array([1.5, -2, 3.25]);
          const codes = new Uint8Array([0, 1, 1]);
          return reply({ ok: true, result: { n: 3, x_label: 'UMAP1' }, buffers: [{ name: 'x', dtype: '<f4', n: 3 }, { name: 'codes', dtype: '|u1', n: 3 }] }, [x, codes]);
        }
        case 'dataset.server_file':
          return reply({ ok: true, result: { path: p.path, name: p.path.split('/').pop(), bytes: 10 } });
        case 'dataset.read_file': {
          // as kernel.py: up to `length` bytes from `offset` as the buffer `data` (none when nothing is left)
          if (handlers[data.method]) break;
          const b = files.get(p.path);
          if (!b) return reply({ ok: false, error: { type: 'FileNotFoundError', message: `No such file on the server: ${p.path}` } });
          const piece = b.subarray(p.offset, p.offset + Math.min(p.length, 64 * 2 ** 20));
          fake.reads.push({ path: p.path, offset: p.offset, n: piece.length });
          const body = { ok: true, result: { size: b.length, offset: p.offset, n: piece.length } };
          if (!piece.length) return reply(body);
          const go = () => reply({ ...body, buffers: [{ name: 'data', dtype: '|u1', n: piece.length }] }, [new Uint8Array(piece)]);
          if (fake.readDelayMs) setTimeout(go, fake.readDelayMs);
          else go();
          return;
        }
        case 'dataset.fetch_url':
          (fake.fetches ??= []).push(p);
          event({ type: 'progress', label: 'Downloading', done: 3, total: 3 });
          return reply({ ok: true, result: { path: 'sclab-web-tmp/u.h5ad', name: p.name ?? 'u.h5ad', bytes: 3 } });
        case 'dataset.open':
        case 'estimate.pipeline':
          if (handlers[data.method]) break;
          return reply({ ok: true, result: { received: p } });
        default:
          break;
      }
      const h = handlers[data.method] ?? (fake.fallback && !["env.info", "debug.sleep"].includes(data.method) ? (q, ctx) => fake.fallback(data.method, q, ctx) : null);
      if (h) {
        // a test's own answer: a result, {error}, or a promise of one (slow calls); `interrupt` rejects a running one
        const run = Promise.resolve().then(() => h(p, { files, event, kernel: k }));
        let settled = false;
        // the call an interrupt rejects; one answered later leaves a newer call's mark alone
        const mine = {
          timer: null,
          reply: (body) => {
            settled = true;
            reply(body);
          },
        };
        k.running = mine;
        const done = () => {
          settled = true;
          if (k.running === mine) k.running = null;
        };
        run.then(
          (r) => {
            if (settled) return;
            done();
            reply(r && r.error ? { ok: false, error: r.error } : { ok: true, result: r });
          },
          (e) => {
            if (settled) return;
            done();
            reply({ ok: false, error: { type: e.type ?? 'Error', message: String(e.message ?? e) } });
          },
        );
        return;
      }
      switch (data.method) {
        default:
          return reply({ ok: false, error: { type: 'NotImplementedError', message: `Unknown method '${data.method}'`, traceback: 'Traceback ...' } });
      }
    }
  }

  await new Promise((r) => http.listen(0, '127.0.0.1', r));
  const { port } = http.address();
  return Object.assign(fake, {
    baseUrl: `http://127.0.0.1:${port}/`,
    kernels,
    requests,
    files,
    dirs,
    chunks,
    handlers,
    /** close every socket from the server's side (a network drop) */
    dropSockets() {
      for (const k of kernels.values()) for (const s of k.sessions.values()) s.ws?.terminate();
    },
    /** the kernel died and the server restarted it: status "restarting" (no parent) to every session, data gone */
    crash(id) {
      const k = kernels.get(id);
      resetKernel(k);
      for (const session of k.sessions.keys()) deliver(k, session, 'iopub', 'status', { execution_state: 'restarting' });
      // ...and the restarted kernel is empty; the server's kernel_info shows it is up
    },
    /** another client's code (a notebook's cell) starts or ends: its iopub status to every session; `silentIdle`: the
     *  idle message is lost (only GET api/kernels/<id> tells) */
    foreign(id, state, silentIdle = false) {
      const k = kernels.get(id);
      k.foreignMsg ??= randomUUID();
      const parent = { header: { msg_id: k.foreignMsg, msg_type: 'execute_request', session: 'lab-session', username: '', date: '', version: '5.3' } };
      k.execState = state;
      if (!(state === 'idle' && silentIdle)) for (const session of k.sessions.keys()) deliver(k, session, 'iopub', 'status', { execution_state: state }, parent);
      if (state === 'idle') k.foreignMsg = null;
    },
    /** another client restarted the kernel (POST .../restart from JupyterLab): no status from the server, the old
     *  kernel's shutdown_reply (restart) and the new one's "starting" */
    restartElsewhere(id) {
      const k = kernels.get(id);
      resetKernel(k);
      const parent = { header: { msg_id: randomUUID(), msg_type: 'shutdown_request', session: 'server-session', username: '', date: '', version: '5.3' } };
      for (const session of k.sessions.keys()) {
        deliver(k, session, 'iopub', 'shutdown_reply', { status: 'ok', restart: true }, parent);
        deliver(k, session, 'iopub', 'status', { execution_state: 'starting' });
      }
    },
    /** the kernel's `outside` event (sclab_web.live) on the app's comm */
    outside(id, event) {
      const k = kernels.get(id);
      if (k.comm) deliver(k, k.comm.session, 'iopub', 'comm_msg', { comm_id: k.comm.id, data: { id: null, event: { type: 'outside', ...event } } });
    },
    nbSessions,
    /** the kernel is gone (culled) */
    remove(id) {
      kernels.delete(id);
    },
    async close() {
      for (const c of wss.clients) c.terminate();
      await new Promise((r) => http.close(r));
      http.closeAllConnections?.();
    },
  });
}
