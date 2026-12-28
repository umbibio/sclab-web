// The version label and the new-version notice (HANDOFF "Version label and update notice"), in node against the mock
// backend: Vite bundles the stores and the components as a server (SSR) build; the flows run through the store and the
// components render to HTML with it. No DOM, no Python, no network. Checks:
//   1. units: semver order with prereleases, the page's address (plain, live, pinned), the check schedule (on load,
//      every 30 min, on return after more than 10 min hidden; pinned once; plain never) with fake timers and a fake
//      document;
//   2. the rail's label ("v<version>", " · pinned", its tooltip, Settings › About), About's "Copy versions" (the lines,
//      browser and kernel, the toast) and its pinned line ("Pinned version · Open latest", " · latest is <v>");
//   3. the notice: shown for a newer version on the live address only, silent failures, × until a still newer one
//      (browser storage), Reload: at once without unsaved changes or with a kernel, else "Reload now?" with one dataset
//      (Export…) or several.
//
//   node scripts/test-version.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'version-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.42') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/version.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
});

globalThis.location = { protocol: 'http:', search: '?backend=mock', origin: 'http://localhost:5173', href: 'http://localhost:5173/?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.document = { getElementById: () => null, createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } };
let clip = null;
let clipBlocked = false;
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: { userAgent: 'node', clipboard: { writeText: async (t) => { if (clipBlocked) throw new Error('blocked'); clip = t; } } },
});

const U = await import(pathToFileURL(join(out, 'ui.js')).href);
const { render, V, appVersion: A, VERSION_TEXT: T, DISMISS_KEY, versionLines, datasets, dataset, runtime, steps, toasts, ui, openPending } = U;
const { Rail, TopBar, AboutSection, ReloadDialog } = U;

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (cond, what) => eq(!!cond, true, what);
const until = async (cond, what, ms = 30000) => {
  for (let t = 0; t < ms; t += 20) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`timed out: ${what}`);
};
const unesc = (h) => h.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const text = (h) => unesc(h.replace(/<!--[^>]*-->/g, '').replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
const html = (C, props = {}) => render(C, { props }).body.replace(/<!--[^>]*-->/g, '');

// ================================================================ 1. units
// semver order
const { compareVersions: cmp, isNewer, parseSemver, addressKind, baseOf, resolveLive, scheduleChecks, CHECK_EVERY_MS, HIDDEN_RECHECK_MS } = V;
const sign = (x) => Math.sign(x);
eq(sign(cmp('0.1.0-dev.9', '0.1.0-dev.10')), -1, 'semver: 0.1.0-dev.9 < 0.1.0-dev.10 (numbers by value)');
eq(sign(cmp('0.1.0-dev.10', '0.1.0-dev.9')), 1, 'semver: 0.1.0-dev.10 > 0.1.0-dev.9');
eq(sign(cmp('0.1.0-dev.42', '0.1.0-dev.42')), 0, 'semver: equal');
eq(sign(cmp('0.1.0', '0.1.0-dev.99')), 1, 'semver: a release above its prereleases');
eq(sign(cmp('0.1.0-dev.99', '0.1.0')), -1, 'semver: a prerelease below its release');
eq(sign(cmp('0.2.0-dev.1', '0.1.9')), 1, 'semver: minor before prerelease');
eq(sign(cmp('1.0.0', '0.99.99')), 1, 'semver: major');
eq(sign(cmp('0.1.10', '0.1.9')), 1, 'semver: patch by value');
eq(sign(cmp('1.0.0-alpha', '1.0.0-alpha.1')), -1, 'semver: fewer identifiers first');
eq(sign(cmp('1.0.0-alpha.1', '1.0.0-alpha.beta')), -1, 'semver: numbers below words');
eq(sign(cmp('1.0.0-beta', '1.0.0-alpha')), 1, 'semver: words by ASCII');
eq(sign(cmp('1.0.0+build.5', '1.0.0')), 0, 'semver: build metadata ignored');
eq(sign(cmp('v0.1.0-dev.43', '0.1.0-dev.42')), 1, 'semver: a leading v');
eq([parseSemver('not a version'), parseSemver('0.1'), parseSemver('0.1.0-')], [null, null, null], 'semver: invalid → null');
eq([isNewer('0.1.0-dev.43', '0.1.0-dev.42'), isNewer('0.1.0-dev.42', '0.1.0-dev.42'), isNewer('0.1.0-dev.41', '0.1.0-dev.42'), isNewer('garbage', '0.1.0-dev.42'), isNewer(null, '0.1.0')], [true, false, false, false, false], 'isNewer');

// the address
const LIVE = 'https://pages.example.test/o/r/branch/pages/index.html';
eq(baseOf(LIVE), 'https://pages.example.test/o/r/branch/pages/', 'baseOf: the file name goes');
eq(baseOf('https://pages.example.test/o/r/branch/pages'), 'https://pages.example.test/o/r/branch/pages/', 'baseOf: a last segment without a dot is a folder');
eq(baseOf('https://pages.example.test/o/r/branch/pages/?backend=mock#x'), 'https://pages.example.test/o/r/branch/pages/', 'baseOf: query and hash go');
eq(baseOf('not a url'), '', 'baseOf: not a URL');
eq(resolveLive('/index.html', 'https://dev.example.test'), 'https://dev.example.test/index.html', 'resolveLive: a path on this origin');
eq(resolveLive(LIVE, 'https://other.example.test'), LIVE, 'resolveLive: a full URL as is');
eq(resolveLive('//evil.example.test/x', 'https://dev.example.test'), '//evil.example.test/x', 'resolveLive: protocol-relative is not a path (baseOf drops it)');
eq(resolveLive(undefined, 'https://dev.example.test'), '', 'resolveLive: none');
eq(resolveLive('/index.html', ''), '', 'resolveLive: a path without an origin');
eq(addressKind(resolveLive('/index.html', 'https://h.example.test'), 'https://h.example.test/v/0.1.0/index.html'), 'pinned', 'a path live: /v/x/ is pinned');
eq(addressKind(resolveLive('/index.html', 'https://h.example.test'), 'https://h.example.test/'), 'live', 'a path live: the root is live');
eq(addressKind('', 'http://localhost:5173/'), 'plain', 'address: no live URL (dev server, kernel build) → plain');
eq(addressKind(undefined, 'https://pages.example.test/o/r/branch/pages/'), 'plain', 'address: undefined live URL → plain');
eq(addressKind('garbage', 'https://pages.example.test/o/r/branch/pages/'), 'plain', 'address: an unusable live URL → plain');
eq(addressKind(LIVE, 'https://pages.example.test/o/r/branch/pages/'), 'live', 'address: its own base is the live one → live');
eq(addressKind('https://pages.example.test/o/r/branch/pages/', 'https://pages.example.test/o/r/branch/pages/index.html?x=1'), 'live', 'address: live with or without index.html');
eq(addressKind(LIVE, 'https://pages.example.test/o/r/tag/pages-v0.1.0-dev.40/'), 'pinned', 'address: a version tag → pinned');
eq(addressKind(LIVE, 'https://pages.example.test/o/r/commit/abc1234/'), 'pinned', 'address: a commit → pinned');
eq(addressKind(LIVE, 'http://localhost:4173/'), 'pinned', 'address: another host with a live URL configured → pinned');

// the schedule: fake timers, a fake document
function fakeEnv(hidden = false) {
  const env = { t: 0, checks: 0, timers: [], listeners: new Set(), doc: null };
  env.doc = {
    hidden,
    addEventListener: (_t, fn) => env.listeners.add(fn),
    removeEventListener: (_t, fn) => env.listeners.delete(fn),
  };
  env.deps = {
    check: () => env.checks++,
    now: () => env.t,
    setInterval: (fn, ms) => {
      const h = { fn, ms, next: env.t + ms, live: true };
      env.timers.push(h);
      return h;
    },
    clearInterval: (h) => (h.live = false),
    doc: env.doc,
  };
  env.advance = (ms) => {
    const end = env.t + ms;
    for (;;) {
      const due = env.timers.filter((h) => h.live && h.next <= end).sort((a, b) => a.next - b.next)[0];
      if (!due) break;
      env.t = due.next;
      due.next += due.ms;
      due.fn();
    }
    env.t = end;
  };
  env.setHidden = (h) => {
    env.doc.hidden = h;
    for (const fn of env.listeners) fn();
  };
  return env;
}
const MIN = 60_000;
eq([CHECK_EVERY_MS, HIDDEN_RECHECK_MS], [30 * MIN, 10 * MIN], 'schedule: every 30 min, again after 10 min hidden');
let e = fakeEnv();
let stop = scheduleChecks('live', e.deps);
eq(e.checks, 1, 'schedule (live): checks on load');
e.advance(29 * MIN);
eq(e.checks, 1, 'schedule (live): nothing before 30 min');
e.advance(1 * MIN);
eq(e.checks, 2, 'schedule (live): at 30 min');
e.advance(60 * MIN);
eq(e.checks, 4, 'schedule (live): every 30 min');
// hidden 10 min or less: no extra check
e.setHidden(true);
e.advance(10 * MIN);
e.setHidden(false);
eq(e.checks, 4, 'schedule (live): back after exactly 10 min hidden → no extra check');
// hidden more than 10 min: a check on return
e.setHidden(true);
e.advance(5 * MIN);
e.setHidden(true); // a repeated hidden event keeps the first time
e.advance(5 * MIN + 1);
e.setHidden(false);
eq(e.checks, 5, 'schedule (live): back after more than 10 min hidden → a check');
e.setHidden(false);
eq(e.checks, 5, 'schedule (live): a repeated visible event checks nothing');
stop();
e.advance(120 * MIN);
e.setHidden(true);
e.advance(20 * MIN);
e.setHidden(false);
eq([e.checks, e.listeners.size], [5, 0], 'schedule (live): stop ends the timer and the listener');
// a page loaded hidden (a background tab) counts from load
e = fakeEnv(true);
scheduleChecks('live', e.deps);
e.advance(11 * MIN);
e.setHidden(false);
eq(e.checks, 2, 'schedule (live): loaded hidden, shown 11 min later → a check');
// pinned: once; plain: never
e = fakeEnv();
scheduleChecks('pinned', e.deps);
e.advance(120 * MIN);
e.setHidden(true);
e.advance(20 * MIN);
e.setHidden(false);
eq([e.checks, e.timers.length, e.listeners.size], [1, 0, 0], 'schedule (pinned): once, on load');
e = fakeEnv();
scheduleChecks('plain', e.deps);
e.advance(120 * MIN);
eq([e.checks, e.timers.length, e.listeners.size], [0, 0, 0], 'schedule (plain): never');

// the store's checks: the version file, no-cache fetch, silent failures
let fetched = [];
let answer = { version: '0.1.0-dev.43' };
const realFetchFile = A.fetchFile;
A.fetchFile = async (url) => {
  fetched.push(url);
  if (answer instanceof Error) throw answer;
  return answer;
};
A.configure({ live: LIVE, base: 'https://pages.example.test/o/r/branch/pages/index.html', current: '0.1.0-dev.42' });
e = fakeEnv();
A.start(e.deps);
await until(() => A.latest === '0.1.0-dev.43', 'first check');
eq(fetched, ['https://pages.example.test/o/r/branch/pages/version.json'], 'store: on load, the live address\'s version.json');
e.advance(30 * MIN);
await new Promise((r) => setTimeout(r, 0));
eq(fetched.length, 2, 'store: again at 30 min');
A.stop();
const toasts0 = toasts.msgs.length;
for (const bad of [new Error('offline'), null, { version: 42 }, { version: 'garbage' }, 'text']) {
  answer = bad;
  eq(await A.check(), null, `store: a failed check (${bad instanceof Error ? bad.message : JSON.stringify(bad)}) gives nothing`);
}
eq([A.latest, toasts.msgs.length], ['0.1.0-dev.43', toasts0], 'store: failures are silent and keep what was known');
// the real reader asks for no-cache
const realFetch = globalThis.fetch;
let init = null;
globalThis.fetch = async (_u, i) => ((init = i), { ok: true, json: async () => ({ version: '0.1.0-dev.43' }) });
await realFetchFile('https://pages.example.test/version.json');
eq(init, { cache: 'no-cache' }, 'store: the version file is fetched with no-cache');
globalThis.fetch = realFetch;
A.fetchFile = async (url) => {
  fetched.push(url);
  if (answer instanceof Error) throw answer;
  return answer;
};
// plain: no fetch at all
fetched = [];
A.configure({ live: '', base: 'http://localhost:5173/', current: '0.1.0-dev.42' });
A.start(fakeEnv().deps);
await new Promise((r) => setTimeout(r, 0));
eq([A.kind, fetched.length, await A.check()], ['plain', 0, null], 'store: no live address → no check');

// ================================================================ 2. the label, About
await runtime.boot();
const mock = runtime.backend;
const railVer = () => html(Rail).match(/<button[^>]*data-version[^>]*>([\s\S]*?)<\/button>/);
// plain (dev server, kernel build)
let m = railVer();
ok(m, 'label: in the rail');
eq(text(m[1]), 'v0.1.0-dev.42', 'label: "v0.1.0-dev.42" (plain)');
ok(m[0].includes(`title="${T.labelTip}"`) && T.labelTip === 'About this version', 'label: tooltip "About this version"');
ok(html(Rail).indexOf('data-version') > html(Rail).lastIndexOf('>Settings</span>'), 'label: the footer, under the last item');
ui.section = 'analyze';
A.openAbout();
eq([ui.section, ui.setSec], ['settings', 'about'], 'label: opens Settings › About');
// live
A.configure({ live: LIVE, base: LIVE, current: '0.1.0-dev.42' });
eq(text(railVer()[1]), 'v0.1.0-dev.42', 'label: "v0.1.0-dev.42" on the live address');
// pinned
A.configure({ live: LIVE, base: 'https://pages.example.test/o/r/tag/pages-v0.1.0-dev.40/index.html', current: '0.1.0-dev.40' });
eq(text(railVer()[1]), 'v0.1.0-dev.40 · pinned', 'label: "v0.1.0-dev.40 · pinned" on a pinned address');

// About: pinned line, once on load
let h = html(AboutSection);
const pinLine = () => html(AboutSection).match(/<p class="pin[^"]*" data-pinned[^>]*>([\s\S]*?)<\/p>/);
eq(text(pinLine()[1]), 'Pinned version · Open latest', 'About: "Pinned version · Open latest"');
ok(new RegExp(`<a href="${LIVE}"[^>]*>Open latest</a>`).test(pinLine()[1]), 'About: "Open latest" links the live address');
fetched = [];
answer = { version: '0.1.0-dev.43' };
e = fakeEnv();
A.start(e.deps);
await until(() => A.latest, 'pinned check');
e.advance(120 * MIN);
e.setHidden(true);
e.advance(20 * MIN);
e.setHidden(false);
await new Promise((r) => setTimeout(r, 0));
eq(fetched.length, 1, 'About: a pinned address checks once on load');
A.stop();
eq(text(pinLine()[1]), 'Pinned version · Open latest · latest is 0.1.0-dev.43', 'About: "· latest is 0.1.0-dev.43" when newer');
ok(!html(TopBar).includes('data-version-notice'), 'pinned: no top-bar notice');
A.latest = '0.1.0-dev.40';
eq(text(pinLine()[1]), 'Pinned version · Open latest', 'About: nothing appended when the live one is not newer');
A.configure({ live: LIVE, base: LIVE, current: '0.1.0-dev.42' });
ok(!pinLine(), 'About: no pinned line on the live address');
A.configure({ live: '', base: 'http://localhost:5173/', current: '0.1.0-dev.42' });
ok(!pinLine(), 'About: no pinned line without a live address');

// Copy versions
h = html(AboutSection);
ok(/<button[^>]*data-copy-versions[^>]*>Copy versions<\/button>/.test(h), 'About: "Copy versions"');
const env = { sclab: '0.5.0.dev103', python: '3.13.2', pyodide: '0.29.0' };
eq(versionLines('0.1.0-dev.42', env, false), ['sclab-web 0.1.0-dev.42', 'sclab 0.5.0.dev103', 'Backend: browser', 'Pyodide 0.29.0', 'Python 3.13.2'], 'Copy versions: browser lines');
eq(versionLines('0.1.0-dev.42', { sclab: '0.5.0.dev103', python: '3.12.7', pyodide: null }, true), ['sclab-web 0.1.0-dev.42', 'sclab 0.5.0.dev103', 'Backend: kernel · Python 3.12'], 'Copy versions: kernel lines');
eq(await A.copyVersions(runtime.env), true, 'Copy versions: copied');
eq(clip, `sclab-web 0.1.0-dev.42\nsclab ${runtime.env.sclab}\nBackend: browser\nPyodide ${runtime.env.pyodide}\nPython ${runtime.env.python}`, 'Copy versions: plain text, one per line');
eq([toasts.msgs.at(-1).text, T.copied], ['Versions copied', 'Versions copied'], 'Copy versions: toast "Versions copied"');
Object.defineProperty(mock, 'kind', { value: 'kernel', configurable: true });
await A.copyVersions(runtime.env);
eq(clip.split('\n')[2], `Backend: kernel · Python ${runtime.env.python.split('.').slice(0, 2).join('.')}`, 'Copy versions: "Backend: kernel · Python <x.y>" with a kernel');
Object.defineProperty(mock, 'kind', { value: 'mock', configurable: true });
clipBlocked = true;
eq(await A.copyVersions(runtime.env), false, 'Copy versions: blocked clipboard');
eq(toasts.msgs.at(-1).text, "Can't copy · clipboard blocked", 'Copy versions: blocked → its error toast');
clipBlocked = false;

// ================================================================ 3. the notice, dismiss, Reload
await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
await openPending(null);
await until(() => !dataset.pending && !steps.busy && dataset.summary, 'open');
const notice = () => html(TopBar).match(/<span class="vnew[^"]*" data-version-notice[^>]*>([\s\S]*?)<\/span>/);
A.configure({ live: LIVE, base: LIVE, current: '0.1.0-dev.42' });
answer = { version: '0.1.0-dev.42' };
await A.check();
ok(!notice(), 'notice: none when the deployed version is this one');
answer = { version: '0.1.0-dev.41' };
await A.check();
ok(!notice(), 'notice: none for an older one');
answer = { version: '0.1.0-dev.43' };
await A.check();
m = notice();
ok(m, 'notice: a newer version on the live address');
eq(text(m[1]), 'New version · Reload', 'notice: "New version · Reload"');
ok(m[1].includes('title="0.1.0-dev.43 is out"'), 'notice: tooltip "0.1.0-dev.43 is out"');
ok(/aria-label="Dismiss"/.test(m[1]), 'notice: its × button');
const topH = html(TopBar);
ok(topH.indexOf('data-version-notice') > topH.indexOf('class="spacer'), 'notice: at the right of the top bar');
// plain: never, even with a version known
A.configure({ live: '', base: 'http://localhost:5173/', current: '0.1.0-dev.42' });
A.latest = '0.1.0-dev.43';
ok(!notice(), 'notice: none without a live address');
// × until a still newer one, kept in browser storage
A.configure({ live: LIVE, base: LIVE, current: '0.1.0-dev.42' });
await A.check();
ok(notice(), 'notice: back on the live address');
A.dismiss();
ok(!notice(), 'dismiss: × hides it');
eq(store.get(DISMISS_KEY), '0.1.0-dev.43', 'dismiss: remembered in browser storage');
A.configure({ live: LIVE, base: LIVE, current: '0.1.0-dev.42' });
await A.check();
ok(!notice(), 'dismiss: still hidden after a reload for the same version');
answer = { version: '0.1.0-dev.44' };
await A.check();
eq(text(notice()?.[1] ?? ''), 'New version · Reload', 'dismiss: a still newer version shows it again');
ok(notice()[1].includes('title="0.1.0-dev.44 is out"'), 'dismiss: with the newer version in its tooltip');

// Reload
let reloads = 0;
A.reloadPage = () => reloads++;
A.reload();
eq([reloads, A.ask], [1, null], 'Reload: no unsaved changes → reloads at once');
// one unsaved dataset: run a step
const key = steps.items.find((i) => i.step.name === 'qc')?.key;
steps.pick(key);
await until(() => !!steps.panels[key] && !steps.busy, 'qc panel');
eq(await steps.run(key), true, 'a step ran');
await until(() => !steps.busy, 'qc done');
eq(datasets.editOf(datasets.current), 'Modified', 'pbmc has unsaved changes');
A.reload();
eq([reloads, A.ask], [1, { names: ['pbmc'], exportId: datasets.current.id }], 'Reload: asks first (one dataset)');
let dlg = html(ReloadDialog);
eq(text(dlg.match(/<h2[^>]*>([\s\S]*?)<\/h2>/)[1]), 'Reload now?', 'confirm: title "Reload now?"');
eq(text(dlg.match(/<p class="body[^"]*">([\s\S]*?)<\/p>/)[1]), "pbmc has unsaved changes · they're lost", 'confirm: "<name> has unsaved changes · they\'re lost"');
eq([...dlg.matchAll(/<div class="foot[^"]*">([\s\S]*?)<\/div>/g)].map((x) => [...x[1].matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)].map((b) => text(b[1])))[0], ['Cancel', 'Export…', 'Reload'], 'confirm: Cancel / Export… / Reload');
A.cancel();
eq([reloads, A.ask, html(ReloadDialog).includes('data-reload-confirm')], [1, null, false], 'confirm: Cancel closes it, nothing reloads');
A.reload();
A.go();
eq([reloads, A.ask], [2, null], 'confirm: Reload reloads');
// Export…: the dataset's export, nothing reloads
A.reload();
A.exportFirst();
await until(() => !!steps.job.export, 'export starts');
eq([steps.job.export.kind, reloads, A.ask], ['h5ad', 2, null], 'confirm: Export… opens its export, nothing reloads');
await until(() => !steps.busy, 'export done', 15000);
// several: a second dataset, the first one still unsaved (exported, then changed again)
eq(await steps.run(key), true, 'pbmc changed again');
await until(() => !steps.busy, 'qc again');
await dataset.prepare({ kind: 'url', url: 'http://example.test/bladder.h5ad' });
await openPending(null);
await until(() => !dataset.pending && !steps.busy && datasets.current?.name === 'bladder', 'open bladder');
eq(datasets.list.map((r) => [r.name, datasets.editOf(r)]), [['pbmc', 'Modified'], ['bladder', '']], 'pbmc unsaved, bladder not');
A.reload();
eq(A.ask, { names: ['pbmc'], exportId: datasets.list[0].id }, 'Reload: an unsaved dataset that is not current counts too');
A.cancel();
const bkey = steps.items.find((i) => i.step.name === 'qc')?.key;
steps.pick(bkey);
await until(() => !!steps.panels[bkey] && !steps.busy, 'qc panel (bladder)');
eq(await steps.run(bkey), true, 'bladder changed');
await until(() => !steps.busy, 'qc done (bladder)');
A.reload();
eq(A.ask, { names: ['pbmc', 'bladder'], exportId: null }, 'Reload: asks first (two datasets)');
dlg = html(ReloadDialog);
eq(text(dlg.match(/<p class="body[^"]*">([\s\S]*?)<\/p>/)[1]), "2 datasets have unsaved changes · they're lost", 'confirm: "<n> datasets have unsaved changes · they\'re lost"');
eq([...dlg.matchAll(/<div class="foot[^"]*">([\s\S]*?)<\/div>/g)].map((x) => [...x[1].matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)].map((b) => text(b[1])))[0], ['Cancel', 'Reload'], 'confirm: no Export… with several');
A.cancel();
// a kernel: at once, the tab attaches to its kernel again
Object.defineProperty(mock, 'kind', { value: 'kernel', configurable: true });
A.reload();
eq([reloads, A.ask], [3, null], 'Reload: with a kernel, at once');
Object.defineProperty(mock, 'kind', { value: 'mock', configurable: true });

console.log(`version: ${n} checks passed`);
process.exit(0);
