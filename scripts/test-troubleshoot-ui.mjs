// Settings › Troubleshoot (docs/contracts/troubleshoot.md) with the mock backend, in node, rendered to HTML (SSR)
// between store calls, over fake browser storage (scripts/troubleshoot-fakes.mjs): the start page's and Startup details'
// links and the dialog there (before Python ever starts), the section in Settings, Clear engine cache and its toast, the
// two confirms (their words, what will be lost), why Reset app data is off while a step runs, Python stopped before a
// wipe, and a wipe that leaves something behind.
//
//   node scripts/test-troubleshoot-ui.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { fakeCaches, fakeEnv } from './troubleshoot-fakes.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'troubleshoot-ui-'));
await build({
  configFile: false,
  root,
  logLevel: 'error',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.0') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/troubleshoot-ui.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
});

globalThis.location = { protocol: 'http:', search: '?backend=mock', origin: 'http://localhost:5173', href: 'http://localhost:5173/?backend=mock' };
const mem = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
};
globalThis.localStorage = mem();
globalThis.sessionStorage = mem();
globalThis.document = { getElementById: () => null, createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} }, baseURI: 'http://localhost:5173/' };
Object.defineProperty(globalThis, 'navigator', { value: { platform: 'Linux x86_64', userAgent: 'node', onLine: true }, configurable: true });

const U = await import(pathToFileURL(join(out, 'ui.js')).href);
const { render, runtime, runtimeStore, dataset, datasets, steps, toasts, ui, SET_SECS, troubleshoot: t, openPending } = U;
const { Picker, BootScreen, SettingsPage, TroubleshootSection, TroubleshootDialog } = U;

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (cond, what) => eq(!!cond, true, what);
const has = (h, s, what) => ok(h.includes(s), `${what} · "${s}"`);
const hasNot = (h, s, what) => ok(!h.includes(s), `${what} · no "${s}"`);
const until = async (cond, what, ms = 30000) => {
  for (let i = 0; i < ms; i += 20) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`timed out: ${what}`);
};
const decode = (h) => h.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, '\u00a0');
const html = (C, props = {}) => decode(render(C, { props }).body.replace(/<!--[^>]*-->/g, '')).replace(/\u00a0/g, ' ');
const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const section = () => html(TroubleshootSection);
const button = (h, attr) => new RegExp(`<button[^>]*${attr}[^>]*>`).exec(h)?.[0] ?? '';
const dialog = (h) => text(h.slice(h.indexOf('data-confirm=')).replace(/^[^>]*>/, ''));
const lastToast = () => toasts.msgs[toasts.msgs.length - 1]?.text.replace(/\u00a0/g, ' ');

let fake = fakeEnv();
t.env = () => fake.env;
runtimeStore.caches = () => fake.env.caches;

// ================================================================ before Python starts: the start page, Startup details
{
  has(text(html(Picker)), 'Open data', 'the start page');
  ok(button(html(Picker), 'data-troubleshoot-link'), 'start page: the Troubleshoot link');
  hasNot(html(Picker, { embedded: true }), 'data-troubleshoot-link', 'the loader in the workspace: no link (Settings is there)');
  ok(button(html(BootScreen), 'data-troubleshoot-link'), 'Startup details: the link');
  eq(runtime.status, 'booting', 'Python not started');
  await runtimeStore.refresh();
  const d = html(TroubleshootDialog);
  has(d, 'role="dialog"', 'the dialog');
  has(text(d), 'Troubleshoot', 'its title');
  for (const label of ['Clear engine cache', 'Reset app state', 'Reset app data']) has(text(d), label, 'the three actions');
  hasNot(button(d, 'data-clear-engine'), 'disabled', 'Clear engine cache: usable without Python');
}

// ================================================================ Settings
{
  const ids = SET_SECS.map(([id]) => id);
  eq(ids.slice(ids.indexOf('memory'), ids.indexOf('memory') + 2), ['memory', 'troubleshoot'], 'the nav: after Memory');
  ui.setSec = 'troubleshoot';
  const h = html(SettingsPage);
  ok(/id="set-trouble"[^>]*>Troubleshoot<\/h3>/.test(h), 'Settings › Troubleshoot');
  const s = text(h);
  has(s, 'Engine files download again on next start · 54 MB on this device', 'Clear engine cache: its line');
  has(s, 'Fixes a stuck app · keeps your data', 'Reset app state: its line');
  has(s, 'Deletes everything this site stores in this browser', 'Reset app data: its line');
}

// ================================================================ Clear engine cache
{
  await t.clearEngine();
  eq(fake.env.caches.names(), ['other-cache'], "the engine cache goes, another app's stays");
  eq(lastToast(), 'Runtime cache cleared · next start downloads 54 MB', 'toast');
  eq(t.confirm, null, 'no confirm');
  const h = section();
  has(button(h, 'data-clear-engine'), 'disabled', 'nothing left: off');
  has(button(h, 'data-clear-engine'), 'title="Nothing stored"', 'why');
  eq(fake.log, [], 'no reload');
}
// a download under way (Python booting) keeps it off
{
  fake.env.caches = fakeCaches({ 'sclab-runtime-v1': [1_000_000] });
  await runtimeStore.refresh();
  runtime.phases.download.status = 'running';
  has(button(section(), 'data-clear-engine'), 'title="Wait for the download to finish"', 'off during a download');
  runtime.phases.download.status = 'todo';
}

// ================================================================ Reset app state
await runtime.boot();
fake = fakeEnv();
{
  t.askState();
  const d = dialog(section());
  has(d, 'Reset app state?', 'its title');
  has(d, 'Resets preferences and view choices · keeps datasets, files, restore points, workflows, genomes, server tokens and engine cache', 'the confirm');
  hasNot(d, 'datasets close', 'nothing open: no warning');
  t.cancel();
  eq(t.confirm, null, 'Cancel');
  eq(fake.log, [], 'Cancel: nothing done');
}

// ================================================================ a dataset open: warnings, why Reset app data is off
await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc-12k.h5ad' });
await openPending(null);
await until(() => !dataset.pending && !steps.busy && dataset.summary, 'open');
const NAME = datasets.current.name;
{
  t.askState();
  has(dialog(section()), 'Open datasets close', 'a dataset open: it closes');
  datasets.current.baseHist = -1;
  has(dialog(section()), `${NAME} has unsaved changes · they're lost`, 'unsaved changes');
  t.cancel();

  steps.queueHold = 1;
  const h = section();
  has(button(h, 'data-reset-data'), 'disabled', 'a step runs: Reset app data off');
  has(text(h), 'Unavailable while a step runs · stop it or wait', 'why, in words');
  await t.askData();
  eq(t.confirm, null, 'no confirm while a step runs');
  await t.resetData();
  eq(fake.log, [], 'nothing deleted while a step runs');
  hasNot(button(h, 'data-reset-state'), 'disabled', 'Reset app state stays: it unsticks');
  t.askState();
  has(dialog(section()), 'The running step stops', 'it says so');
  t.cancel();
  steps.queueHold = 0;
}

// ================================================================ Reset app data
{
  const p = t.askData();
  has(dialog(section()), 'Reading sizes…', 'while sizes are read');
  await p;
  const h = section();
  const d = dialog(h);
  has(d, 'Reset app data?', 'its title');
  has(d, "Deletes everything this site stores in this browser · can't be undone", 'the confirm');
  has(d, '3 datasets · 12 files · 1 restore point · 1.3 GB', 'what will be lost');
  has(d, 'Datasets 1.0 GB Files 4 MB Restore points 200 MB Engine cache 54 MB', 'by kind');
  has(d, 'Preferences · workflows · genomes · S3 connections · server tokens', 'and the rest');
  has(d, `${NAME} has unsaved changes · they're lost`, 'unsaved changes');
  hasNot(d, 'Jupyter', 'no kernel: no server line');
  has(h, 'data-sc="btn-danger"', 'a danger confirm');
  t.cancel();
  eq(fake.log, [], 'Cancel: nothing done');
}
// a file held by another tab: no reload, Retry
{
  fake = fakeEnv({ locked: { 'sclab-files': 99 } });
  let stopped = 0;
  const dispose = runtime.backend.dispose?.bind(runtime.backend);
  runtime.backend.dispose = async () => {
    stopped++;
    fake.log.push('python stopped');
    await dispose?.();
  };
  await t.askData();
  await t.resetData();
  eq([stopped, fake.log[0]], [1, 'python stopped'], 'Python stops before anything is deleted');
  eq([t.failed, t.busy], [true, false], 'left behind: said so');
  const d = dialog(section());
  has(d, "Couldn't delete all browser data · close other tabs of the app, then Retry", 'the error');
  ok(/Reload Retry$/.test(d), `Reload or Retry · ${d.slice(-40)}`);
  eq(fake.log.includes('reload'), false, 'no reload yet');
  fake.locked['sclab-files'] = 0;
  await t.resetData();
  eq(fake.log.at(-1), 'reload', 'Retry: all gone, reload');
}
// a Jupyter kernel is only disconnected: never shut down
{
  const calls = [];
  const was = runtime.backend;
  runtime.backend = { kind: 'kernel', label: 'Kernel', detach: () => calls.push('detach'), dispose: async () => void calls.push('dispose'), subscribe: () => () => {}, call: async () => ({}) };
  fake = fakeEnv();
  t.busy = false;
  t.failed = false;
  await t.askData();
  has(dialog(section()), "Jupyter server files aren't touched · the kernel keeps running", 'the server line');
  eq(t.held, 0, "the kernel's datasets aren't counted");
  await t.resetData();
  eq(calls, ['detach'], 'the kernel: detached, not shut down');
  eq(fake.log.at(-1), 'reload', 'then a reload');
  runtime.backend = was;
}
{
  t.busy = false;
  t.confirm = null;
  fake = fakeEnv();
  await t.resetState();
  eq([fake.env.local.getItem('sclab.theme'), fake.env.local.getItem('sclab-web:kernel-connection') !== null, fake.log.at(-1)], [null, true, 'reload'], 'Reset app state: resets and reloads');
}

console.log(`troubleshoot-ui: ${n} checks passed`);
process.exit(0);
