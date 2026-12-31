// Shared by scripts/test-umap-presets-ui.mjs and scripts/test-drop-embeddings-ui.mjs: the SSR build over the mock
// backend (umap-presets-ui.entry.ts), a dataset opened, checks and HTML helpers. Synthetic data only.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

export async function harness(name) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), `${name}-`));
  await build({
    configFile: false,
    root,
    logLevel: 'warn',
    publicDir: false,
    plugins: [svelte()],
    define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.0') },
    ssr: { noExternal: true },
    build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/umap-presets-ui.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
  });

  globalThis.location = { protocol: 'http:', search: '?backend=mock', origin: 'http://localhost:5173', href: 'http://localhost:5173/?backend=mock' };
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  globalThis.document = { getElementById: () => null, querySelector: () => null, createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} }, addEventListener() {}, removeEventListener() {} };
  const U = await import(pathToFileURL(join(out, 'ui.js')).href);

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
    if (!h.includes(s)) throw new Error(`FAILED: ${what}: no ${JSON.stringify(s)} in\n${h.slice(0, 9000)}`);
  };
  const hasnt = (h, s, what) => {
    n++;
    if (h.includes(s)) throw new Error(`FAILED: ${what}: ${JSON.stringify(s)} found in\n${h.slice(0, 9000)}`);
  };
  const until = async (cond, what, ms = 30000) => {
    for (let t = 0; t < ms; t += 10) {
      if (cond()) return;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error(`timed out: ${what}`);
  };
  // markup without comments and scoped class names, entities as their characters
  const html = (C, props) =>
    U.render(C, props ? { props } : undefined)
      .body.replace(/<!--[^>]*-->/g, '')
      .replace(/ class="svelte-[a-z0-9]+"/g, '')
      .replace(/ svelte-[a-z0-9]+/g, '')
      .replace(/&amp;/g, '&')
      .replace(/\u00a0/g, ' ');
  const text = (h) => h.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();

  const { runtime, dataset, steps, openPending } = U;
  await runtime.boot();
  runtime.backend.runMs = 200;
  await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
  await openPending(null);
  await until(() => !dataset.pending && !steps.busy && dataset.summary, 'open');

  /** the step's panel answered for the values it shows */
  const settled = async (key) => {
    await new Promise((r) => setTimeout(r, 400));
    await until(() => !steps.refreshing[key] && steps.panels[key], `${key} panel`);
  };
  const hist = () => dataset.summary.history;
  const last = () => hist()[hist().length - 1];
  const rows = () => U.historyRows({ entries: hist(), attempts: steps.attempts, load: null, label: (s, slot, label) => steps.historyLabel(s, slot, label), duration: () => undefined, shapeAfter: () => undefined, restorePointAt: null });
  const toastTexts = () => U.toasts.msgs.map((m) => m.text);
  const run = async (key) => {
    await settled(key);
    ok(await steps.run(key), `${key} runs`);
    await until(() => !steps.busy, `${key} done`);
  };
  return { ...U, eq, ok, has, hasnt, until, html, text, settled, hist, last, rows, toastTexts, run, checks: () => n };
}
