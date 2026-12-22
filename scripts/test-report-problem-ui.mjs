// "Report a problem" in the app (docs/contracts/report-problem.md), over the mock backend, in node: Vite bundles the
// stores and the components as a server (SSR) build; the components render to HTML with them. No DOM, no Python.
// The dialog; Send report only with a report address; the preview is editable and is what is copied and sent; secrets
// stay out; one send per opening and the cooldown; the entry points (step catalog, Settings › About, start page).
//
//   node scripts/test-report-problem-ui.mjs
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'report-problem-ui-'));
// the default build: no report address
delete process.env.VITE_SCLAB_REPORT_URL;
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.0') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/report-problem-ui.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
});

globalThis.location = { protocol: 'http:', search: '?backend=mock', origin: 'http://localhost:5173', href: 'http://localhost:5173/?backend=mock' };
const local = new Map();
globalThis.localStorage = { getItem: (k) => local.get(k) ?? null, setItem: (k, v) => local.set(k, String(v)), removeItem: (k) => local.delete(k) };
const session = new Map();
globalThis.sessionStorage = { getItem: (k) => session.get(k) ?? null, setItem: (k, v) => session.set(k, String(v)), removeItem: (k) => session.delete(k) };
globalThis.document = { getElementById: () => null, createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } };
let clipboard = '';
let blocked = false;
Object.defineProperty(globalThis, 'navigator', {
  value: {
    platform: 'Linux x86_64',
    userAgent: 'Mozilla/5.0 (X11; Linux x86_64; rv:131.0) Gecko/20100101 Firefox/131.0',
    onLine: true,
    clipboard: {
      writeText: async (t) => {
        if (blocked) throw new Error('blocked');
        clipboard = t;
      },
    },
  },
  configurable: true,
});

const U = await import(pathToFileURL(join(out, 'ui.js')).href);
const { render, runtime, dataset, steps, ui, log, s3conn, toasts, openPending, reportProblem: r, REPORT_TEXT: T, SENT_KEY } = U;
const { ReportDialog, AboutSection, StepCatalog, Picker } = U;

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (c, what) => eq(!!c, true, what);
const until = async (cond, what, ms = 30000) => {
  for (let t = 0; t < ms; t += 20) {
    if (cond()) return;
    await new Promise((res) => setTimeout(res, 20));
  }
  throw new Error(`timed out: ${what}`);
};
const decode = (h) => h.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const html = (C, props = {}) => decode(render(C, { props }).body.replace(/<!--[^>]*-->/g, ''));
const src = (p) => readFileSync(join(root, p), 'utf8');
const tag = (h, mark) => new RegExp(`<[a-z]+[^>]*${mark}[^>]*>`).exec(h)?.[0] ?? '';
const disabled = (h, mark) => /\sdisabled(=""|[\s>])/.test(tag(h, mark));
const logBox = (h) => /<textarea[^>]*name="report-log"[^>]*>([\s\S]*?)<\/textarea>/.exec(h)?.[1];

await runtime.boot();
await dataset.prepare({ kind: 'url', url: 'http://example.test/secret-study.h5ad' });
await openPending(null);
await until(() => !dataset.pending && !steps.busy && dataset.summary, 'open');
const name = dataset.summary.name;

// secrets the app holds, and lines that quote them
const SECRET = 'fake+Secret/Key0123456789';
const SESSION = 'fake-session-token-abcdef';
const TOKEN = 'fake0jupyter0token0123';
s3conn.secrets = { x: { secretAccessKey: SECRET, sessionToken: SESSION } };
runtime.backend.secrets = () => [TOKEN];
log.event(`quotes ${SECRET} ${SESSION} ${TOKEN}`);
log.event('got https://s3.example.test/b/x?X-Amz-Signature=deadbeef123');
log.event('kernel at wss://jupyter.example.test/api/kernels/1/channels?token=neverHeld99');
const leaks = (text) => [SECRET, SESSION, TOKEN, 'deadbeef123', 'neverHeld99'].filter((s) => text.includes(s));

// ================================================================ the dialog, without a report address
eq(html(ReportDialog), '', 'closed: nothing');
eq(r.address, '', 'the default build has no report address');
r.show();
let h = html(ReportDialog);
ok(/role="dialog"[^>]*aria-modal="true"/.test(h) && h.includes('data-report-dialog'), 'open: a modal dialog');
ok(/<h2[^>]*>Report a problem<\/h2>/.test(h), 'title');
const what = tag(h, 'name="report-description"');
ok(/\srequired/.test(what) && what.includes('maxlength="5000"') && what.includes(`placeholder="${T.placeholder}"`) && h.includes('What happened'), '"What happened": required, with a placeholder');
ok(/name="report-include-log"[^>]*checked/.test(h) || /checked[^>]*name="report-include-log"/.test(h), '"Include session log" is on');
ok(/<details[^>]*>\s*<summary[^>]*>Preview<\/summary>/.test(h) && !/<details[^>]*\sopen/.test(h), 'the preview is collapsed');
ok(h.includes('Logs can name datasets, files and genes · edit before sending'), 'why the preview is editable');
ok(!h.includes('data-report-send') && !h.includes('Send report'), 'no Send report without an address');
ok(h.includes('data-report-copy') && h.includes('Copy report'), 'Copy report');
await until(() => r.ready, 'the log is collected');
h = html(ReportDialog);
const box = tag(h, 'name="report-log"');
ok(box && !/readonly|disabled/.test(box), 'the preview is a textarea that can be edited');
ok(logBox(h).includes(`Dataset · ${name}`) && logBox(h).includes('## Events') && logBox(h).includes('sclab-web '), 'environment and session log');
eq(leaks(h), [], 'no secret in the preview');
ok(!disabled(h, 'data-report-copy'), 'Copy report is on, with no description too');

// ---- the preview's edits are what is copied
r.description = 'UMAP fails after filtering\nthe plot stays empty';
r.edit(r.log.split(name).join('(removed)'));
h = html(ReportDialog);
ok(!logBox(h).includes(name) && logBox(h).includes('(removed)'), 'an edit shows');
ok(/data-report-title[^>]*>Title · UMAP fails after filtering</.test(h), 'the title: the first line');
ok(await r.copy(), 'copied');
eq(clipboard, `UMAP fails after filtering\n\nUMAP fails after filtering\nthe plot stays empty\n\n${r.log}`, 'title, description, the log as shown');
eq(leaks(clipboard), [], 'no secret copied');
ok(toasts.msgs.some((m) => m.text === T.copied), 'a toast');
blocked = true;
eq(await r.copy(), false, 'clipboard blocked');
blocked = false;

// ---- without the session log
r.includeLog = false;
h = html(ReportDialog);
ok(logBox(h).includes('sclab-web ') && !logBox(h).includes('## Events') && !logBox(h).includes('Dataset') && !logBox(h).includes(name), 'the environment only');
r.includeLog = true;
ok(r.log.includes('(removed)') && !r.log.includes(name), 'ticking it again keeps the edit');

// ---- secrets typed into the fields
r.description = `It failed with ${TOKEN} at http://jupyter.example.test/?token=neverHeld99`;
r.edit(`${r.log}${SECRET}\n`);
h = html(ReportDialog);
ok(h.includes('data-report-redacted'), 'it says keys and tokens are cut');
await r.copy();
eq(leaks(clipboard), [], 'and they are');
r.close();
eq(html(ReportDialog), '', 'closed');

// ================================================================ with a report address
const ADDRESS = 'https://report.example.test/new';
const ORIGIN = 'https://report.example.test';
r.address = ADDRESS;
const listeners = new Set();
const posted = [];
const opened = [];
const popup = { postMessage: (m, o) => posted.push([m, o]) };
const win = {
  crossOriginIsolated: false,
  open: (url) => (opened.push(url), popup),
  addEventListener: (_, fn) => listeners.add(fn),
  removeEventListener: (_, fn) => listeners.delete(fn),
  setTimeout: () => 1,
  clearTimeout: () => {},
};
const ready = (origin) => [...listeners].forEach((fn) => fn({ origin, source: popup, data: { type: 'sclab-report-ready', v: 1 } }));
r.win = win;
r.show();
await until(() => r.ready, 'collected again');
eq([r.description, r.includeLog, r.log.includes('(removed)')], ['', true, false], 'a new opening starts over');
h = html(ReportDialog);
ok(h.includes('data-report-send') && h.includes('Send report') && h.includes('data-report-copy'), 'Send report and Copy report');
ok(disabled(h, 'data-report-send') && h.includes(T.short), 'Send off until there is a description');
r.description = '  too short';
eq(r.canSend, false, 'nine characters are not enough');
await r.submit();
eq(opened.length, 0, 'nothing opens');
r.description = 'UMAP fails after filtering';
h = html(ReportDialog);
ok(!disabled(h, 'data-report-send') && !h.includes(T.short), 'Send on');
ok(/data-report-app[^>]*>Also sent · sclab-web 0\.1\.0-dev\.0 · plain · mock · Firefox 131 · Linux</.test(h), 'what else is sent');
r.edit('edited log\n');
let sending = r.submit();
eq([opened, r.send, r.canSend], [[ADDRESS], 'waiting', false], 'the report page opens; no second send meanwhile');
ready('https://evil.example.test');
eq([posted.length, r.send], [0, 'waiting'], 'another origin is ignored');
ready(ORIGIN);
await sending;
eq([r.send, posted.length, posted[0][1]], ['sent', 1, ORIGIN], 'posted to that origin');
eq(posted[0][0], { type: 'sclab-report', v: 1, report: { title: 'UMAP fails after filtering', description: 'UMAP fails after filtering', log: 'edited log\n', app: { version: '0.1.0-dev.0', build: 'plain', backend: 'mock', browser: 'Firefox 131', os: 'Linux' } } }, 'the message is what the dialog shows');
h = html(ReportDialog);
ok(disabled(h, 'data-report-send') && h.includes(T.sent) && !disabled(h, 'data-report-copy'), 'one send per opening; Copy report stays');
ok(session.has(SENT_KEY), 'the time is kept in sessionStorage');

// ---- the cooldown, then pop-up blocked and no answer: Send stays available
r.show();
await until(() => r.ready, 'collected');
r.description = 'UMAP fails after filtering';
await r.submit();
eq([r.send, opened.length], ['cooldown', 1], 'one a minute');
ok(html(ReportDialog).includes(T.cooldown), 'it says so');
session.clear();
r.win = { ...win, open: () => null };
await r.submit();
eq([r.send, r.canSend, session.size], ['blocked', true, 0], 'pop-up blocked');
let fire;
r.win = { ...win, setTimeout: (fn) => ((fire = fn), 1) };
sending = r.submit();
fire();
await sending;
h = html(ReportDialog);
ok(r.send === 'timeout' && h.includes(T.timeout) && !disabled(h, 'data-report-copy'), 'timeout: a message, Copy report stays');
sending = r.submit();
r.close();
await sending;
eq([listeners.size, session.size, posted.length], [0, 0, 1], 'closing cancels the send');

// ---- cross-origin isolated (the deployed app): in the URL fragment
r.win = { ...win, crossOriginIsolated: true };
r.show();
await until(() => r.ready, 'collected');
r.description = `UMAP fails ${SECRET}`;
await r.submit();
const url = opened.at(-1);
ok(url.startsWith(`${ADDRESS}#sclab-report=`) && r.send === 'opened', 'the report page opens with the report in the fragment');
eq(leaks(Buffer.from(url.split('=')[1], 'base64url').toString('utf8')), [], 'no secret in it');
r.close();

// ================================================================ the entry points
ui.setSec = 'about';
h = html(AboutSection);
ok(/data-report-about[^>]*>Report a problem</.test(h), 'Settings › About');
const catProps = { focusOnMount: false, onenter: () => {}, onleave: () => {}, onpin: () => {} };
ui.catQuery = '';
h = html(StepCatalog, catProps);
ok(/role="group" aria-label="Help"/.test(h) && /data-catalog-report[\s\S]*?Report a problem/.test(h), 'Ctrl K catalog, under Help');
ui.catQuery = 'report';
h = html(StepCatalog, catProps);
ok(h.includes('data-catalog-report') && !h.includes('data-catalog-keys'), 'found by "report"');
ui.catQuery = 'keyboard';
ok(!html(StepCatalog, catProps).includes('data-catalog-report'), 'filtered like a step');
ui.catQuery = '';
ok(/if \(name === REPORT_ROW\) \{\s*ui\.closeCatalog\(\);\s*reportProblem\.show\(\);/.test(src('src/lib/ui/workspace/StepCatalog.svelte')), 'choosing it closes the catalog and opens the dialog');
ok(/data-report-link[^>]*>Report a problem</.test(html(Picker)), 'the start page');
ok(/<ReportDialog \/>/.test(src('src/App.svelte')), 'mounted once for the whole app');
ok(/e\.key === 'Escape'/.test(src('src/lib/ui/common/ReportDialog.svelte')), 'Esc closes it');

console.log(`test-report-problem-ui: ${n} checks passed`);
process.exit(0);
