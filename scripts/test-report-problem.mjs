// "Report a problem" (docs/contracts/report-problem.md), the pure part (src/lib/reportProblem.ts) in node: the report
// address, the log's text and the 200 KB limit, redaction of the payload, the cooldown, and the hand-off to the report
// page with a fake window (the ready handshake, origin checks, timeout; the URL fragment when cross-origin isolated).
// Fake keys and example.test hosts only.
//
//   node scripts/test-report-problem.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'report-problem-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'src/lib/reportProblem.ts'), formats: ['es'], fileName: 'report' } },
});
const R = await import(pathToFileURL(join(out, 'report.js')).href);

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (c, what) => eq(!!c, true, what);
const size = (x) => new TextEncoder().encode(JSON.stringify(x)).length;

// ================================================================ the report address
eq(R.reportAddress('https://report.example.test/new?form=1'), 'https://report.example.test/new?form=1', 'an absolute https URL');
for (const bad of [undefined, '', '  ', 'http://report.example.test/', '//report.example.test/', '/report', 'report.example.test', 'javascript:alert(1)', 'https://', 'https://user:pw@report.example.test/']) {
  eq(R.reportAddress(bad), '', `not a report address: ${bad}`);
}

// ================================================================ title, browser and OS
eq(R.titleOf('  UMAP fails\nafter filtering  '), 'UMAP fails', 'the title is the first line');
eq([[...R.titleOf('x'.repeat(300))].length, R.titleOf('x'.repeat(300)).endsWith('…')], [R.TITLE_MAX, true], 'a long title is cut');
eq(R.titleOf(''), '', 'no description, no title');
const UA = {
  ff: 'Mozilla/5.0 (X11; Linux x86_64; rv:131.0) Gecko/20100101 Firefox/131.0',
  chrome: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
  edge: 'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.1',
  safari: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
};
eq(R.clientInfo(UA.ff), { browser: 'Firefox 131', os: 'Linux' }, 'Firefox on Linux');
eq(R.clientInfo(UA.chrome), { browser: 'Chrome 130', os: 'Windows' }, 'Chrome on Windows');
eq(R.clientInfo(UA.edge), { browser: 'Edge 130', os: 'Windows' }, 'Edge');
eq(R.clientInfo(UA.safari), { browser: 'Safari 18', os: 'macOS' }, 'Safari on macOS');
eq(R.clientInfo('node'), { browser: 'unknown', os: 'unknown' }, 'unknown');

// ================================================================ the log's text
const parts = { head: ['sclab-web 1.0.0', 'Backend · Pyodide'], dataset: 'Dataset · secret-study · 10 × 20', errors: ['[1] boom'], events: ['[2] opened', '[3] ran'], output: [] };
eq(R.composeLog(parts), 'sclab-web 1.0.0\nBackend · Pyodide\nDataset · secret-study · 10 × 20\n\n## Errors (1)\n[1] boom\n\n## Events (2)\n[2] opened\n[3] ran\n\n## Output (0)\nnone\n', 'environment, then the three lists');
eq(R.composeLog(parts, false), 'sclab-web 1.0.0\nBackend · Pyodide\n', 'without the session log: the environment, no dataset name');
eq(R.fitLog(parts), { text: R.composeLog(parts), cut: false }, 'short: as it is');

// ================================================================ the size limit: the oldest lines go
const line = (tag, i) => `${tag} ${String(i).padStart(5, '0')} ${'é"\\'.repeat(20)}`;
const list = (tag, k) => Array.from({ length: k }, (_, i) => line(tag, i));
const big = { ...parts, errors: list('err', 20), events: list('ev', 500), output: list('out', 5000) };
let f = R.fitLog(big);
ok(f.cut && size(f.text) <= R.LOG_MAX_BYTES + 2, `output cut to fit (${size(f.text)})`);
ok(f.text.startsWith('sclab-web 1.0.0\n'), 'the environment stays');
ok(f.text.includes(line('out', 4999)) && !f.text.includes(line('out', 0)), "output's newest kept, oldest gone");
ok(/## Output \(\d+\)\n… \d+ earlier cut\n/.test(f.text), 'it says how many went');
ok(f.text.includes(line('err', 0)) && f.text.includes(line('ev', 0)), 'errors and events untouched while output is enough');
f = R.fitLog({ ...big, events: list('ev', 5000) });
ok(f.text.includes('## Output (0)') && f.text.includes(line('ev', 4999)) && !f.text.includes(line('ev', 0)) && f.text.includes(line('err', 0)), 'then events');
f = R.fitLog({ ...parts, head: ['x'.repeat(R.LOG_MAX_BYTES * 2)] });
ok(f.cut && size(f.text) <= R.LOG_MAX_BYTES + 2 && f.text.startsWith('… start cut'), 'anything else: cut from the start');
const t = R.trimStart('😀'.repeat(1000), 101);
ok(t.cut && size(t.text) <= 103, 'cut text fits');
ok(t.text.split('\n')[1].isWellFormed(), 'never half a character');

// ================================================================ the payload
const app = { version: '1.0.0', build: 'plain', backend: 'pyodide', browser: 'Firefox 131', os: 'Linux' };
let { message, cut } = R.buildMessage({ description: '  UMAP fails\nafter filtering  ', log: 'log text\n', app });
eq(message, { type: 'sclab-report', v: 1, report: { title: 'UMAP fails', description: 'UMAP fails\nafter filtering', log: 'log text\n', app } }, 'the message');
eq(cut, false, 'nothing cut');
({ message, cut } = R.buildMessage({ description: 'é'.repeat(20000), log: `${'old '.repeat(100000)}the newest line\n`, app }));
ok(size(message) <= R.REPORT_MAX_BYTES && cut, `the whole message within 200 KB (${size(message)})`);
eq(message.report.description.length, R.DESCRIPTION_MAX, 'the description has its own cap');
ok(message.report.log.startsWith('… start cut') && message.report.log.endsWith('the newest line\n'), 'the log trimmed from the start');

// ================================================================ redaction
const SECRET = 'fake+Secret/Key0123456789';
const SESSION = 'fake-session-token-abcdef';
const TOKEN = 'fake0jupyter0token0123';
const secrets = [SECRET, SESSION, TOKEN, encodeURIComponent(TOKEN)];
const text = [
  `key ${SECRET} and ${SESSION}`,
  `https://s3.example.test/b/x?X-Amz-Algorithm=AWS4&X-Amz-Credential=AKIAFAKE%2F1&X-Amz-Signature=deadbeef&X-Amz-Security-Token=zzz999`,
  `wss://jupyter.example.test/api/kernels/1/channels?session_id=2&token=${TOKEN}`,
  'http://jupyter.example.test/lab?token=neverConnected42 http://app.example.test/#token=alsoThis43',
].join('\n');
({ message } = R.buildMessage({ description: `It broke\n${text}`, log: text, app, secrets }));
const sent = JSON.stringify(message);
const reportCopy = R.reportText(message.report);
for (const s of [SECRET, SESSION, TOKEN, 'deadbeef', 'AKIAFAKE', 'zzz999', 'neverConnected42', 'alsoThis43']) ok(!sent.includes(s) && !reportCopy.includes(s), `not in the payload or the copy: ${s}`);
ok(sent.includes('X-Amz-Signature=…') && sent.includes('?token=…'), 'cut values are marked');
eq(R.redactReport(R.redactReport(text, secrets), secrets), R.redactReport(text, secrets), 'redacting twice changes nothing');
eq(R.reportText({ title: 'a', description: 'a\nb', log: 'c', app }), 'a\n\na\nb\n\nc', 'Copy report: title, description, log');
eq(R.reportText({ title: '', description: '', log: 'c', app }), 'c', 'no description yet: the log');

// ================================================================ cooldown
const mem = new Map();
const store = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
eq(R.coolingDown(store, 1_000_000), false, 'nothing sent yet');
R.markSent(store, 1_000_000);
eq([R.coolingDown(store, 1_000_001), R.coolingDown(store, 1_059_999), R.coolingDown(store, 1_060_000)], [true, true, false], 'one a minute');
eq(R.coolingDown(null, 1), false, 'no storage');

// ================================================================ the handshake
const ADDRESS = 'https://report.example.test/new';
const ORIGIN = 'https://report.example.test';
function fakeWindow(o = {}) {
  const listeners = new Set();
  const timers = new Map();
  let id = 0;
  const posted = [];
  const popup = { postMessage: (m, origin) => posted.push([m, origin]) };
  const opened = [];
  return {
    crossOriginIsolated: false,
    listeners,
    timers,
    posted,
    popup,
    opened,
    open: (url, target) => (opened.push([url, target]), o.blocked ? null : popup),
    addEventListener: (_, fn) => listeners.add(fn),
    removeEventListener: (_, fn) => listeners.delete(fn),
    setTimeout: (fn, ms) => (timers.set(++id, { fn, ms }), id),
    clearTimeout: (h) => timers.delete(h),
    emit: (origin, data, source = popup) => [...listeners].forEach((fn) => fn({ origin, data, source })),
    ...o,
  };
}
const msg = R.buildMessage({ description: 'UMAP fails after filtering', log: 'log', app }).message;
const ready = { type: 'sclab-report-ready', v: 1 };
const settled = async (p) => {
  let v = 'pending';
  void p.then((r) => (v = r));
  await new Promise((r) => setTimeout(r, 0));
  return v;
};

let w = fakeWindow();
let s = R.sendReport(ADDRESS, msg, w);
eq(w.opened, [[ADDRESS, '_blank']], 'the report page opens in a new window, without noopener');
eq([w.listeners.size, w.timers.values().next().value.ms], [1, 30000], 'listening, 30 s');
w.emit('https://evil.example.test', ready);
w.emit('http://report.example.test', ready);
w.emit('https://report.example.test.evil.test', ready);
w.emit('null', ready);
w.emit(ORIGIN, ready, { other: 'window' });
w.emit(ORIGIN, { type: 'sclab-report-ready', v: 2 });
w.emit(ORIGIN, { type: 'other', v: 1 });
w.emit(ORIGIN, null);
eq([w.posted, await settled(s.result)], [[], 'pending'], 'wrong origin, window, version or type: ignored');
w.emit(ORIGIN, ready);
eq(await s.result, 'posted', 'ready from the report page');
eq(w.posted, [[msg, ORIGIN]], "posted to the report page's origin, never '*'");
w.emit(ORIGIN, ready);
eq([w.posted.length, w.listeners.size, w.timers.size], [1, 0, 0], 'once; nothing left behind');

w = fakeWindow();
s = R.sendReport(ADDRESS, msg, w);
w.timers.values().next().value.fn();
eq([await s.result, w.listeners.size, w.posted.length], ['timeout', 0, 0], 'timeout');

w = fakeWindow();
s = R.sendReport(ADDRESS, msg, w);
s.cancel();
w.emit(ORIGIN, ready);
eq([await s.result, w.listeners.size, w.timers.size, w.posted.length], ['canceled', 0, 0, 0], 'canceled: nothing is posted');

w = fakeWindow({ blocked: true });
eq([await R.sendReport(ADDRESS, msg, w).result, w.listeners.size, w.timers.size], ['blocked', 0, 0], 'pop-up blocked');
w = fakeWindow({
  open: () => {
    throw new Error('no');
  },
});
eq([await R.sendReport(ADDRESS, msg, w).result, w.listeners.size], ['failed', 0], 'open fails');

// ---- cross-origin isolated: the opener link is lost, so the message goes in the URL fragment
w = fakeWindow({ crossOriginIsolated: true });
eq(await R.sendReport(ADDRESS, msg, w).result, 'opened', 'isolated: opened');
const [url] = w.opened[0];
const u = new URL(url);
eq([u.origin + u.pathname, u.search, w.listeners.size, w.posted.length], [ADDRESS, '', 0, 0], 'the report address; nothing in the query, no handshake');
const m = /^#sclab-report=([A-Za-z0-9_-]+)$/.exec(u.hash);
ok(m, 'base64url in the fragment');
const uni = R.buildMessage({ description: 'Überraschung 😀 in the plot', log: 'é\n'.repeat(60000), app }).message;
for (const x of [msg, uni]) eq(JSON.parse(Buffer.from(new URL(R.fragmentUrl(`${ADDRESS}#old`, x)).hash.split('=')[1], 'base64url').toString('utf8')), x, 'it decodes to the message');
eq(await R.sendReport(ADDRESS, msg, fakeWindow({ crossOriginIsolated: true, blocked: true })).result, 'blocked', 'isolated, pop-up blocked');

console.log(`test-report-problem: ${n} checks passed`);
