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

export async function startFakeJupyter({ token = '', scenario = 'installed', appVersion = '0.1.0-dev.17', leaky = false, sclab = '0.5.0.dev60', dropIopub = 0, packageManager = 'pip', memSource = 'cgroup' } = {}) {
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
    const k = { id: randomUUID(), name, registered: null, privateLoaded: new Set(), pushed: null, comm: null, running: null, sessions: new Map(), commOpens: [] };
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
    if (!authed(req, url)) return json(res, 403, { message: leaky ? `Forbidden · got ${req.headers.authorization ?? 'nothing'}` : 'Forbidden' });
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
      if (!action && req.method === 'GET') return json(res, 200, { id: k.id, name: k.name, execution_state: 'idle' });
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

  const helloFor = (version) => ({ protocol: 1, sclab_web: version, sclab_web_pep440: version, sclab, python: '3.12.7', package_manager: { kind: packageManager, exe: null, prefix: '/env' } });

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

  function onMessage(k, session, msg) {
    const send = (channel, type, content, buffers) => deliver(k, session, channel, type, content, msg, buffers);
    const type = msg.header.msg_type;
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
      if (k.comm) deliver(k, k.comm.session, 'iopub', 'comm_close', { comm_id: k.comm.id, data: {} });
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
        case 'dataset.open':
        case 'estimate.pipeline':
          return reply({ ok: true, result: { received: p } });
        default:
          return reply({ ok: false, error: { type: 'NotImplementedError', message: `Unknown method '${data.method}'`, traceback: 'Traceback ...' } });
      }
    }
  }

  await new Promise((r) => http.listen(0, '127.0.0.1', r));
  const { port } = http.address();
  return {
    baseUrl: `http://127.0.0.1:${port}/`,
    kernels,
    requests,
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
    /** the kernel is gone (culled) */
    remove(id) {
      kernels.delete(id);
    },
    async close() {
      for (const c of wss.clients) c.terminate();
      await new Promise((r) => http.close(r));
      http.closeAllConnections?.();
    },
  };
}
