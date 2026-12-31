// Settings › Memory, the Packages list and the Open dialog's Backend line (docs/contracts/packages-memory.md) over the
// mock backend, in node: Vite bundles the stores and the components as a server (SSR) build; the flows run through the
// stores and the components render to HTML with them. No DOM, no Python. Checks: the Backend line ("Memory limit · 4.3
// GB", "Kernel limit · 64 GB" with its glossary term, "—" before connecting) and "Packages…", no verdicts; the Packages
// dialog and Settings › Packages showing the same list (Installed / Available, the package in monospace, version, what
// it enables, Install; a browser install without a confirm moves the row to Installed); a server (Browser | Server, Server
// first; the server's Install asks first; Browser: the browser's list, not installable); Settings › Memory (Browser or
// Kernel memory, "2.1 of 4.3 GB", "· estimate", amber and "Close to the limit · free memory below" over 80 %, the rows:
// open dataset, Restore points with Keep latest only and its confirm, Caches with Clear, Other muted, "—" with "Size
// unknown"; "Freed …" toasts; another dataset held in a kernel with Unload through the unsaved ask), one read at a time.
//
//   node scripts/test-memory-ui.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'memory-ui-'));
await build({
  configFile: false,
  root,
  logLevel: 'error',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.0') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/memory-ui.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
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
const { render, runtime, dataset, datasets, steps, packages, memoryPage, toasts, ui, openPending, MEM_REFRESH_MS } = U;
const { Picker, PackagesDialog, PackagesSection, MemorySection, SettingsPage, DatasetDialog } = U;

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
  for (let t = 0; t < ms; t += 20) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`timed out: ${what}`);
};
const decode = (h) => h.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, '\u00a0');
const text = (h) => decode(h.replace(/<!--[^>]*-->/g, '').replace(/<[^>]+>/g, ' ')).replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
const html = (C, props = {}) => decode(render(C, { props }).body.replace(/<!--[^>]*-->/g, '')).replace(/\u00a0/g, ' ');
const lastToast = () => toasts.msgs[toasts.msgs.length - 1]?.text.replace(/\u00a0/g, ' ');
/** Memory rows: [name, size, size's title, action label, muted] */
const memRows = () =>
  [...html(MemorySection).matchAll(/<div role="row" class="(row[^"]*)">([\s\S]*?)<\/span>\s*<\/div>/g)].map((m) => {
    const cells = [...m[2].matchAll(/<span role="cell" class="(\w+)[^"]*"([^>]*)>([\s\S]*?)(?=<span role="cell"|$)/g)];
    const size = cells.find((c) => c[1] === 'size');
    return [text(cells[0]?.[3] ?? ''), text(size?.[3] ?? ''), /title="([^"]*)"/.exec(size?.[2] ?? '')?.[1] ?? '', text(cells.find((c) => c[1] === 'act')?.[3] ?? ''), /\bmuted\b/.test(m[1])];
  });
/** Packages rows by group: { Installed: [[name, version, note, action]], Available: [...] } */
const pkgRows = (h) => {
  const out = {};
  for (const g of h.split(/<h4 id="pk-/).slice(1)) {
    const title = /^\w+"[^>]*>(\w+)</.exec(g)[1];
    out[title] = [...g.matchAll(/<div role="row" class="row[^"]*">([\s\S]*?)<\/span>\s*<\/div>/g)].map((m) => {
      const c = [...m[1].matchAll(/<span role="cell" class="(\w+)[^"]*"[^>]*>([\s\S]*?)(?=<span role="cell" class="|$)/g)];
      return c.map((x) => text(x[2]));
    });
  }
  return out;
};

// ================================================================ boot, the Open dialog's Backend line
await runtime.boot();
const mock = runtime.backend;
mock.runMs = 200;
await packages.refresh();
{
  const h = html(Picker);
  has(text(h), 'Memory limit · 4.3 GB', 'Open dialog: the browser limit');
  has(h, 'Packages…', 'Open dialog: the quiet link');
  for (const gone of ['Steps available', 'Size verdicts', 'Checked against']) hasNot(h, gone, 'Open dialog: no verdicts');
  // the sources: This computer (off: no folder picker in node), Single dataset, URL, S3 (Server files first with a
  // kernel); Single dataset in view
  eq([...h.matchAll(/<button[^>]*role="tab"[^>]*id="tab-(\w+)"[^>]*aria-selected="(\w+)"/g)].map((m) => [m[1], m[2]]), [['folders', 'false'], ['local', 'true'], ['url', 'false'], ['s3', 'false']], 'Open dialog: tabs This computer, Single dataset, URL, S3; Single dataset in view');
}

// ================================================================ Packages: the dialog and Settings, the browser
{
  const d = html(PackagesDialog, { onclose: () => {} });
  has(d, 'role="dialog"', 'Packages dialog');
  has(d, '>Packages</h2>', 'Packages dialog: its title');
  hasNot(d, 'role="radiogroup"', 'not connected: no Browser | Server');
  const g = pkgRows(d);
  eq(Object.keys(g), ['Available'], 'nothing installed: Available only');
  eq(g.Available[0], ['scrublet', '0.2.3', 'Doublet detection · scrublet', 'Install'], 'a row: package, version, what it enables, Install');
  eq(g.Available.find((r) => r[0] === 'openpyxl'), ['openpyxl', '3.1.5', 'Attach metadata', 'Install'], 'no sclab extra: the steps that use it');
  ok(/class="name[^"]*" title="scrublet">scrublet</.test(d), 'the package name cell (monospace)');
  // Settings › Packages: the same list, then the core packages and the plugins
  const s = html(PackagesSection);
  eq(pkgRows(s), g, 'Settings shows the same list');
  has(text(s), 'Core packages', 'Settings: the core list stays');
  has(text(s), 'Plugins', 'Settings: the plugins stay');
}
// a browser install: no confirm, the row moves to Installed with nothing on its right
{
  const p = packages.install('scrublet');
  eq(packages.ask, null, 'browser install: no confirm');
  has(pkgRows(html(PackagesDialog, { onclose: () => {} })).Available[0][2], 'Installing ·', 'installing: progress in the row');
  await p;
  await until(() => packages.feature('scrublet')?.status === 'installed', 'installed');
  const g = pkgRows(html(PackagesDialog, { onclose: () => {} }));
  eq(g.Installed, [['scrublet', '0.2.3', 'Doublet detection · scrublet', '']], 'Installed: no action');
  ok(!g.Available.some((r) => r[0] === 'scrublet'), 'gone from Available');
}

// ================================================================ Settings › Memory, the browser
await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc-12k.h5ad' });
await openPending(null);
await until(() => !dataset.pending && !steps.busy && dataset.summary, 'open');
const NAME = datasets.current.name;
mock.memRestore = [];
await memoryPage.refresh();
{
  const h = html(MemorySection);
  has(text(h), 'Browser memory', 'label');
  hasNot(text(h), 'estimate', 'measured: no estimate');
  ok(/\d\.\d of 4\.3 GB/.test(text(h)), `"x of 4.3 GB" · ${text(h).slice(0, 80)}`);
  ok(!/class="usage[^"]*\bwarn\b/.test(h), 'under 80 %: not amber');
  hasNot(text(h), 'Close to the limit', 'under 80 %: no line');
  eq(
    memRows(),
    [
      [`${NAME} (open)`, '1.1 GB', '', '', false],
      ['Caches', '0.1 GB', '', 'Clear', false],
      ['Other', memRows()[2][1], '', '', true],
    ],
    'rows: the open dataset, caches, Other (muted)',
  );
  // via Settings: the Memory section
  ui.setSec = 'memory';
  has(html(SettingsPage), 'aria-labelledby="set-memory"', 'Settings › Memory shows the section');
  hasNot(text(html(SettingsPage)), 'coming later', 'no placeholder');
}
// one read at a time; read every 10 s
{
  const a = memoryPage.refresh();
  const b = memoryPage.refresh();
  eq(a === b, true, 'a read while one runs shares it');
  await a;
  eq(MEM_REFRESH_MS, 10_000, 'every 10 s');
}
// restore points: Keep latest only, its confirm, "Freed 0.3 GB"
{
  mock.memRestore = [1, 2, 3, 4, 5].map((i) => [`before-${i}`, 0.06e9]);
  mock.snaps.add('before-6');
  await memoryPage.refresh();
  eq(memRows()[1], ['Restore points · 6', '0.3 GB', '', 'Keep latest only', false], 'restore points row');
  memoryPage.ask();
  has(text(html(MemorySection)), "Drop 5 restore points? · you can't go back past them", 'the confirm');
  memoryPage.cancel();
  hasNot(text(html(MemorySection)), 'Drop 5', 'Cancel closes it');
  memoryPage.ask();
  await memoryPage.keepLatest();
  eq(lastToast(), 'Freed 0.3 GB', 'toast after Keep latest only');
  await until(() => memoryPage.report?.restore.count === 1, 'report read again');
  eq(memRows()[1], ['Restore points · 1', '50 MB', '', '', false], 'one left: nothing to drop');
}
// caches: Clear at once, "Freed 0.1 GB"
{
  await memoryPage.clearCaches();
  eq(lastToast(), 'Freed 0.1 GB', 'toast after Clear');
  await until(() => memoryPage.report?.caches.bytes === 0, 'caches cleared');
  eq(memRows().find((r) => r[0] === 'Caches'), ['Caches', '0 MB', '', '', false], 'empty caches: no Clear');
}
// estimate, unknown sizes, over 80 %
{
  mock.memEstimate = true;
  mock.memUnknown = true;
  mock.live = 3.6 * 2 ** 30;
  await memoryPage.refresh();
  const h = html(MemorySection);
  has(text(h), 'Browser memory · estimate', 'estimate: the muted mark');
  ok(/Browser memory <span class="muted[^"]*">· estimate<\/span>/.test(h), 'estimate: muted, after a space');
  ok(/class="usage[^"]*\bwarn\b/.test(h), 'over 80 %: amber');
  has(text(h), 'Close to the limit · free memory below', 'over 80 %: the line');
  eq(memRows()[0], [`${NAME} (open)`, '—', 'Size unknown', '', false], 'unknown size: "—" with its tooltip');
  eq(memRows().find((r) => r[0] === 'Other').slice(1, 3), ['—', 'Size unknown'], 'Other unknown with it');
  mock.memEstimate = false;
  mock.memUnknown = false;
  mock.live = 1.2 * 2 ** 30;
}

// ================================================================ a server (the mock as a kernel)
mock.kind = 'kernel';
mock.liveMode = true;
runtime.memory = { used: 5e9, limit: 64e9, source: 'cgroup' };
{
  const h = html(Picker);
  has(text(h), 'Kernel limit · 64 GB', 'Open dialog: the kernel limit');
  eq([...h.matchAll(/role="tab"[^>]*id="tab-(\w+)"/g)].map((m) => m[1]), ['server', 'folders', 'local', 'url', 's3'], 'Open dialog with a kernel: tabs Server files, This computer, Single dataset (uploaded), URL, S3');
  has(h, 'data-term="Kernel limit">Kernel limit</span>', 'Kernel limit is a glossary term');
  runtime.memory = null;
  const saved = runtime.env;
  runtime.env = { ...saved, memory_limit: null };
  has(text(html(Picker)), 'Kernel limit · —', 'before the limit is known: "—"');
  runtime.env = saved;
}
// Packages: Browser | Server, Server first; Install on the server asks first; Browser: the browser's list
{
  const d = html(PackagesDialog, { onclose: () => {} });
  has(d, 'role="radiogroup" aria-label="Backend"', 'connected: Browser | Server');
  ok(/aria-checked="true"[^>]*>Server</.test(d), 'Server starts selected');
  const pending = packages.confirm('pydeseq2');
  ok(packages.ask?.feature === 'pydeseq2', 'a server install opens the existing confirm (the exact command)');
  packages.answer(null);
  eq(await pending, null, 'Cancel installs nothing');
  packages.view = 'browser';
  const b = html(PackagesDialog, { onclose: () => {} });
  ok(/aria-checked="true"[^>]*>Browser</.test(b), 'Browser picked');
  const g = pkgRows(b);
  eq(Object.keys(g), ['Available'], 'the browser list while a server is in use: nothing installed there');
  ok(/<button[^>]*disabled[^>]*title="Browser backend not in use"[^>]*>Install<\/button>/.test(b), 'not installable from here');
  eq(pkgRows(html(PackagesSection)), g, 'Settings follows the same pick');
  packages.view = null;
}
// Memory: Kernel memory, another dataset held: Unload with the unsaved ask, "Unloaded Bladder · 0.5 GB freed"
{
  const cur = datasets.current;
  const other = { ...JSON.parse(JSON.stringify(cur)), id: 'ds-bladder', name: 'Bladder', live: 'k-2', edit: 'Modified', bytes: 0.5e9, source: { kind: 'url', url: 'http://example.test/bladder.h5ad' } };
  datasets.list.push(other);
  // the mock kernel holds both
  memoryPage.report = {
    used: 2.6e9, limit: 64e9, source: 'cgroup', estimate: false, environment: 'kernel',
    datasets: [{ id: datasets.liveOf(cur) ?? 'k-1', name: 'pbmc-12k.h5ad', bytes: 1.4e9, active: true, lazy: false }, { id: 'k-2', name: 'bladder.h5ad', bytes: 0.5e9, active: false, lazy: false }],
    restore: { count: 0, bytes: 0, items: [] }, caches: { bytes: 0.1e9 },
  };
  const h = html(MemorySection);
  has(text(h), 'Kernel memory', 'kernel label');
  has(text(h), '2.6 of 64 GB', 'kernel: RSS of its limit');
  eq(memRows().slice(0, 2), [[`${cur.name} (open)`, '1.4 GB', '', '', false], ['Bladder', '0.5 GB', '', 'Unload', false]], 'the open dataset, the other held with Unload');
  hasNot(text(h), 'Restore points', 'no restore points: no row');
  memoryPage.unload('k-2');
  eq(datasets.dialog, { kind: 'unload', ids: ['ds-bladder'] }, 'Modified: the unsaved ask');
  has(text(html(DatasetDialog)), 'Unload Bladder? Unsaved changes are lost', 'the ask');
  datasets.closeDialog();
  eq(datasets.dialog, null, 'Cancel');
  memoryPage.unload('k-2');
  await datasets.doUnload();
  eq(lastToast(), 'Unloaded Bladder · 0.5 GB freed', 'toast after Unload');
  eq(datasets.rec('ds-bladder')?.live ?? null, null, 'Bladder no longer in memory');
}

console.log(`\n${n} checks passed`);
process.exit(0);
