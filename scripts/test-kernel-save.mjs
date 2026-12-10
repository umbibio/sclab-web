// Saving with a kernel against scripts/fake-jupyter.mjs: no Python, no browser. The Export dialog's Server files
// destination (state/serverSave.svelte.ts through s3save's ExportForm): first and the default with a kernel, the start
// folder (the dataset's own, else the root), the breadcrumb, New folder made on the server, the path preview and its
// size, the overwrite warning and the Replace confirm, the save job (dataset.save_server's params, "Writing on the
// kernel", "Saved to <path>", the dataset Saved), its errors (read only, disk full, other) and Cancel. Download with a
// kernel (dataset.export_h5ad → dataset.save_temp, the file downloaded over the comm in pieces, the temp file dropped):
// the job lines, the bytes saved, Cancel mid-download, the large-file warning. Excel (result.xlsx → result.xlsx_temp).
//
//   node scripts/test-kernel-save.mjs
import { resolveObjectURL } from 'node:buffer';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { startFakeJupyter } from './fake-jupyter.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'kernel-save-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  plugins: [svelte()],
  resolve: { conditions: ['browser'] },
  build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/kernel-save.entry.ts'), formats: ['es'], fileName: 'save' } },
});

// what the modules expect from a browser; a download (download.ts saveBlob) is recorded with its blob
globalThis.location = { protocol: 'http:', search: '?backend=mock', origin: 'http://localhost:5173', href: 'http://localhost:5173/?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const saved = [];
globalThis.document = {
  createElement: () => ({
    click() {
      saved.push({ name: this.download, blob: resolveObjectURL(this.href) });
    },
    remove() {},
  }),
  body: { appendChild() {} },
  cookie: '',
};
const M = await import(pathToFileURL(join(out, 'save.js')).href);
const { KernelBackend, TEMP_DIR, s3save, serverHome, serverTarget, datasets, dataset, runtime, steps, toasts, openPending, BIG_DOWNLOAD } = M;

const TOKEN = 'tok-5a5e-SECRET-cafe';
const APP = '0.1.0-dev.17';
let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (cond, what) => eq(!!cond, true, what);
const until = async (cond, what, ms = 20000) => {
  for (let t = 0; t < ms; t += 10) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`timed out: ${what} · toasts ${JSON.stringify(toasts.msgs.slice(-3).map((m) => m.text))} · job ${JSON.stringify([steps.job.phase, steps.job.lastLine])}`);
};
const lastToast = () => toasts.msgs[toasts.msgs.length - 1]?.text;
const bytesOf = (k, seed = 7) => Uint8Array.from({ length: k }, (_, i) => (i * 31 + seed) & 255);
const NB = ' ';

// ---------------------------------------------------------------- pure helpers
eq([serverTarget('', 'a.h5ad'), serverTarget('data/pbmc', 'a.h5ad')], ['a.h5ad', 'data/pbmc/a.h5ad'], 'serverTarget');
eq([serverHome({ kind: 'server', path: 'data/pbmc/x.h5ad', name: 'x.h5ad' }), serverHome({ kind: 'server', path: 'x.h5ad', name: 'x.h5ad' }), serverHome({ kind: 'url', url: 'http://a/b.h5ad' }), serverHome(null)], ['data/pbmc', '', null, null], 'serverHome');

// ---------------------------------------------------------------- the fake server, a kernel, the app with pbmc open
const pyDir = join(root, 'src/py/sclab_web');
const appFiles = Object.fromEntries(readdirSync(pyDir).filter((f) => f.endsWith('.py')).map((f) => [f, readFileSync(join(pyDir, f), 'utf8')]));
const memStorage = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
};
const fake = await startFakeJupyter({ token: TOKEN, scenario: 'installed', appVersion: APP });
const kb = new KernelBackend(
  { baseUrl: fake.baseUrl, auth: { kind: 'token', token: TOKEN }, sameOrigin: false },
  { appVersion: APP, sources: async () => appFiles, timeout: 5000, deps: { storage: memStorage(), cookie: () => '', pageOrigin: 'http://localhost:5173', backoff: [20, 20], navigationType: () => 'navigate' } },
);
try {
  await kb.boot(() => {});
  await runtime.boot();
  await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
  await openPending(null);
  await until(() => !dataset.pending && !steps.busy && datasets.current, 'open pbmc');
  const NAME = datasets.current.name;
  eq(NAME, 'pbmc', 'the app has pbmc open (mock backend)');
  const mockB = runtime.backend;

  // the browser backend: Download and S3 only
  {
    s3save.open();
    const f = s3save.form;
    eq([f.dest, f.sv], ['download', null], 'browser backend: Download first, no Server files');
    f.setDest('server');
    eq(f.dest, 'download', 'browser backend: Server files is no choice');
    s3save.close();
  }

  // the kernel: the app's other calls answered by the mock (dataset.bytes, ...)
  fake.fallback = (m, q) => mockB.call(m, q);
  runtime.backend = kb;
  runtime.status = 'ready';
  fake.dirs.add('data');
  fake.dirs.add('data/pbmc');
  fake.dirs.add('data/pbmc/old');
  fake.dirs.add(TEMP_DIR);
  fake.files.set('data/pbmc/pbmc.h5ad', Buffer.from(bytesOf(4200)));
  fake.files.set('data/pbmc/notes.txt', Buffer.from('n'));
  fake.files.set('top.h5ad', Buffer.from('x'));
  const inMemory = (await mockB.call('dataset.bytes', {})).bytes;

  // kernel handlers: what save_server, save_temp, drop_temp, xlsx_temp were asked
  const K = { saves: [], drops: [], next: null, tempBytes: bytesOf(300_000, 3), reportBytes: null };
  fake.handlers['dataset.save_server'] = (p) => {
    K.saves.push(p);
    if (K.next) return K.next(p);
    fake.files.set(p.path, Buffer.from(bytesOf(1234)));
    return { path: p.path, bytes: 1234, seconds: 0.1 };
  };
  fake.handlers['dataset.save_temp'] = async () => {
    await new Promise((r) => setTimeout(r, 30)); // the job's "Writing on the kernel" shows
    const path = `${TEMP_DIR}/t${K.drops.length}.h5ad`;
    fake.files.set(path, Buffer.from(K.tempBytes));
    return { path, bytes: K.reportBytes ?? K.tempBytes.length, name: 'pbmc.h5ad', source: 'pbmc.h5ad', max_barcodes: null, seconds: 0.1 };
  };
  fake.handlers['dataset.drop_temp'] = (p) => {
    K.drops.push(p.path);
    return { deleted: fake.files.delete(p.path) };
  };
  fake.handlers['result.xlsx_temp'] = (p) => {
    const path = `${TEMP_DIR}/x.xlsx`;
    fake.files.set(path, Buffer.from('PK-fake-xlsx'));
    return { path, bytes: 12, filename: `${p.key}.xlsx` };
  };
  const temps = () => [...fake.files.keys()].filter((k) => k.startsWith(`${TEMP_DIR}/`));
  const watch = () => {
    const lines = [];
    const t = setInterval(() => {
      const l = steps.job.lastLine;
      if (l && lines.at(-1) !== l) lines.push(l);
    }, 2);
    return { lines, stop: () => clearInterval(t) };
  };

  // ---------------------------------------------------------------- Export · Server files
  {
    // a dataset from somewhere else: the root
    s3save.open();
    let f = s3save.form;
    eq(f.dest, 'server', 'kernel: Server files is the default');
    ok(f.sv, 'kernel: the Server files destination');
    await until(() => f.sv.ready && f.sv.est != null, 'root listed, size known');
    eq([f.sv.folder, f.sv.crumbs.map((c) => c.label), f.sv.folders], ['', ['Server'], ['data']], 'the root: breadcrumb "Server", the temp folder hidden');
    eq([f.file, f.sv.preview, f.sv.sizeText], ['pbmc.h5ad', 'pbmc.h5ad', `about ${fmt(inMemory / 3)}`], 'name, path and about-size');
    eq(f.sv.emptyText, 'No folders here · 1 file', 'the empty line counts the files');
    eq(f.sv.hit, null, 'no pbmc.h5ad at the root');
    s3save.close();

    // a dataset from the server: its own folder
    datasets.current.source = { kind: 'server', path: 'data/pbmc/pbmc.h5ad', name: 'pbmc.h5ad', where: 'x/data/pbmc/', bytes: 4200 };
    s3save.open();
    f = s3save.form;
    await until(() => f.sv.ready && f.sv.folder === 'data/pbmc', 'the dataset folder listed');
    eq([f.sv.crumbs.map((c) => [c.label, c.path]), f.sv.folders], [[['Server', ''], ['data', 'data'], ['pbmc', 'data/pbmc']], ['old']], "starts in the dataset's folder");
    eq([f.sv.preview, !!f.sv.hit, f.sv.hitText.replace(/ · \d{4}-\d\d-\d\d$/, "")], ["data/pbmc/pbmc.h5ad", true, `pbmc.h5ad exists · 4${NB}KB`], "the name exists: the warning (size, date)");
    eq(f.sv.overwriteText.startsWith(`Overwrites data/pbmc/pbmc.h5ad · 4${NB}KB`), true, 'the Replace line');
    // .zarr: the name follows, no size guessed
    f.setFmt('zarr');
    eq([f.file, f.sv.preview, f.sv.sizeText, f.sv.hit], ['pbmc.zarr', 'data/pbmc/pbmc.zarr', '', null], '.zarr');
    f.setFmt('h5ad');
    // New folder: made on the server, entered
    f.sv.newStart();
    f.sv.newName = 'old';
    await f.sv.newCommit();
    eq(f.sv.newErr, 'Already exists', 'New folder: a taken name');
    f.sv.newName = 'a/b';
    await f.sv.newCommit();
    eq(f.sv.newErr, 'No slashes in a name', 'New folder: no slash');
    f.sv.newName = 'v2';
    await f.sv.newCommit();
    await until(() => f.sv.ready && f.sv.folder === 'data/pbmc/v2', 'into the new folder');
    eq([fake.dirs.has('data/pbmc/v2'), f.sv.newOn, f.sv.folders, f.sv.hit], [true, false, [], null], 'New folder: made on the server and entered');
    // up by the breadcrumb, then Save: the name exists, so Replace asks first
    f.sv.go('data/pbmc');
    await until(() => f.sv.ready && f.sv.folder === 'data/pbmc', 'back up');
    f.setName('pbmc-12k');
    eq([f.file, f.sv.hit], ['pbmc-12k.h5ad', null], 'a new name: no warning');
    f.setName('pbmc.h5ad');
    ok(f.sv.hit, 'the old name again');
    s3save.saveForm(f);
    eq([f.confirm, s3save.form === f, K.saves.length], [true, true, 0], 'Replace asks first');
    const w = watch();
    s3save.saveForm(f);
    eq(s3save.form, null, 'the dialog closes');
    eq([steps.job.export?.kind, steps.job.lastLine], ['server', 'Writing on the kernel'], 'the job: Saving to the server, Writing on the kernel');
    await until(() => !steps.busy, 'saved');
    w.stop();
    eq(K.saves.at(-1), { path: 'data/pbmc/pbmc.h5ad', fmt: 'h5ad', replace: true }, 'dataset.save_server: the contents path, the format, replace');
    eq([lastToast(), datasets.editOf(datasets.current)], ['Saved to data/pbmc/pbmc.h5ad', 'Saved'], 'done: the toast, the dataset Saved');

    // a new name as .zarr: no Replace
    s3save.open();
    f = s3save.form;
    await until(() => f.sv.ready, 'listed');
    f.setFmt('zarr');
    s3save.saveForm(f);
    eq(f.confirm, false, 'a new name: no confirm');
    await until(() => !steps.busy && K.saves.length === 2, 'saved .zarr');
    eq([K.saves.at(-1), lastToast()], [{ path: 'data/pbmc/pbmc.zarr', fmt: 'zarr', replace: false }, 'Saved to data/pbmc/pbmc.zarr'], '.zarr saved');

    // errors
    const failWith = async (error, want, what) => {
      K.next = () => ({ error });
      s3save.open();
      const g = s3save.form;
      await until(() => g.sv.ready, 'listed');
      g.setName('fresh');
      s3save.saveForm(g);
      await until(() => !steps.busy && lastToast() === want, what);
      eq([lastToast(), steps.job.phase], [want, 'idle'], what);
      K.next = null;
    };
    await failWith({ type: 'PermissionError', message: '[Errno 13] Permission denied' }, 'No write permission · data/pbmc is read only', 'a read-only folder');
    await failWith({ type: 'DiskFull', message: 'Disk full on the server' }, 'Disk full on the server · nothing written', 'disk full');
    await failWith({ type: 'OSError', message: 'boom\nmore' }, "Can't save to the server · boom", 'another error');

    // Cancel: the write is interrupted
    K.next = () => new Promise(() => {});
    s3save.open();
    f = s3save.form;
    await until(() => f.sv.ready, 'listed');
    f.setName('slow');
    s3save.saveForm(f);
    await until(() => steps.busy && steps.job.export?.kind === 'server', 'saving');
    steps.cancel();
    await until(() => !steps.busy, 'canceled');
    eq(lastToast(), 'Save canceled · nothing written', 'Cancel: nothing written');
    K.next = null;

    // a folder the server lost: back to the root
    datasets.current.source = { kind: 'server', path: 'gone/x.h5ad', name: 'x.h5ad', where: 'x/gone/', bytes: 1 };
    s3save.open();
    f = s3save.form;
    await until(() => f.sv.ready, 'root after a lost folder');
    eq(f.sv.folder, '', 'a lost dataset folder: the root');
    s3save.close();
  }

  // ---------------------------------------------------------------- Download with a kernel
  {
    s3save.open();
    s3save.form.setDest('download');
    eq(s3save.form.dest, 'download', 'Download chosen');
    saved.length = 0;
    K.drops.length = 0;
    fake.reads.length = 0;
    const w = watch();
    s3save.download(datasets.currentId);
    await until(() => !steps.busy && saved.length, 'downloaded');
    w.stop();
    eq(saved[0].name, 'pbmc.h5ad', 'the file name');
    eq(Buffer.compare(Buffer.from(await saved[0].blob.arrayBuffer()), Buffer.from(K.tempBytes)), 0, 'the bytes the kernel wrote');
    eq([K.drops.length, temps()], [1, []], 'the temp file dropped');
    ok(fake.reads.length >= 1 && fake.reads.every((r) => r.path.startsWith(`${TEMP_DIR}/`)), 'read through the comm');
    ok(w.lines[0] === 'Writing on the kernel' && w.lines.some((l) => /^Downloading from the kernel · \d+ of 300 KB$/.test(l)), `job lines ${JSON.stringify(w.lines)}`);
    eq(lastToast(), 'Export ready: pbmc.h5ad', 'the toast');

    // Cancel mid-download: the temp file removed, nothing saved
    K.tempBytes = bytesOf(20 * 2 ** 20 + 5, 9); // three 8 MB pieces
    fake.readDelayMs = 80;
    saved.length = 0;
    s3save.download(datasets.currentId);
    await until(() => steps.job.lastLine.startsWith('Downloading from the kernel'), 'downloading');
    steps.cancel();
    await until(() => !steps.busy, 'canceled');
    fake.readDelayMs = 0;
    await until(() => temps().length === 0, 'temp dropped after cancel');
    eq([lastToast(), saved.length], ['Download canceled · temporary file removed', 0], 'Cancel: temp file removed, nothing saved');

    // Cancel while the kernel writes: interrupted, nothing downloaded
    const slow = fake.handlers['dataset.save_temp'];
    fake.handlers['dataset.save_temp'] = () => new Promise(() => {});
    s3save.download(datasets.currentId);
    await until(() => steps.job.lastLine === 'Writing on the kernel', 'writing');
    steps.cancel();
    await until(() => !steps.busy, 'canceled while writing');
    eq([lastToast(), saved.length], ['Download canceled · temporary file removed', 0], 'Cancel while writing');
    fake.handlers['dataset.save_temp'] = slow;

    // a large file: the warning (the size the kernel reports)
    K.tempBytes = bytesOf(1000);
    K.reportBytes = BIG_DOWNLOAD + 1e8;
    const n0 = toasts.msgs.length;
    s3save.download(datasets.currentId);
    await until(() => !steps.busy && saved.length, 'downloaded (large)');
    eq(toasts.msgs.slice(n0).map((m) => [m.kind, m.text]).find((m) => m[0] === 'warning'), ['warning', `Large download · 2.1${NB}GB stays in browser memory until saved`], 'large: warned');
    K.reportBytes = null;
  }

  // ---------------------------------------------------------------- Excel with a kernel
  {
    K.drops.length = 0;
    const r = await kb.call('result.xlsx', { key: 'de_x' });
    eq([r.filename, Buffer.from(r.bytes).toString(), K.drops, temps()], ['de_x.xlsx', 'PK-fake-xlsx', [`${TEMP_DIR}/x.xlsx`], []], 'result.xlsx: written on the kernel, downloaded, dropped');
  }

  ok(!JSON.stringify(toasts.msgs).includes(TOKEN), 'no token in any toast');
  console.log(`test-kernel-save: ${n} checks passed`);
} finally {
  await fake.close();
}
process.exit(0);

function fmt(b) {
  return b >= 1e9 ? `${(b / 1e9).toFixed(1)}${NB}GB` : b >= 1e6 ? `${Math.round(b / 1e6)}${NB}MB` : `${Math.round(b / 1e3)}${NB}KB`;
}
