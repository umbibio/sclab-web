// The S3 credentials and Save to S3 state in node, against the mock backend and scripts/fake-s3.mjs's `private` bucket:
// Vite bundles the state modules with the Svelte plugin (runes compile); the mock's s3.save uploads synthetic bytes
// (24 MB) through the page's fetch, which the connection store's signer presigns. Checks: Connect (test outcomes, read
// only, wrong secret, Remember off keeps the secret out of local storage), the Export dialog's form (writable buckets,
// New folder, the overwrite warning and Replace confirm), the "Saving to S3" job (progress line, done toast, Cancel
// aborts, network lost then Resume, credentials expired then Reconnect and resume, quota and AccessDenied abort), a
// reload (a session-only connection is lost and lists as Reconnect; a remembered one is kept), and that no secret
// reaches backend calls, History, the log or the bug report. Synthetic data and the fake keys only.
//
//   node scripts/test-s3-save-state.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { startFakeS3, FAKE_S3_KEYS as K } from './fake-s3.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 's3save-state-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  plugins: [svelte()],
  resolve: { conditions: ['browser'] },
  build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/s3save-state.entry.ts'), formats: ['es'], fileName: 'state' } },
});

globalThis.location = { protocol: 'http:', search: '?backend=mock' };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.document = { createElement: () => ({ click() {}, remove() {}, set download(v) {} }), body: { appendChild() {} } };

const fake = await startFakeS3();
const O = fake.origin;
const objects = fake.private.objects;
const uploads = fake.private.uploads;

const m = await import(pathToFileURL(join(out, 'state.js')).href);
const { s3conn, S3Connections, s3connect, s3save, s3, datasets, dataset, runtime, steps, toasts, log, openPending, bugReport } = m;

// faults on top of the signing fetch: `fault(url, init)` may answer instead (a Response, an Error to throw, a Promise)
let fault = null;
const signed = globalThis.fetch;
globalThis.fetch = (u, i) => {
  const url = typeof u === 'string' ? u : u.url;
  const r = fault?.(url, i ?? {}, () => signed(u, i));
  if (r === undefined) return signed(u, i);
  return r instanceof Error ? Promise.reject(r) : Promise.resolve(r);
};
const s3err = (status, code) => new Response(`<?xml version="1.0"?><Error><Code>${code}</Code><Message>x</Message></Error>`, { status, headers: { 'content-type': 'application/xml' } });

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const until = async (cond, what, ms = 30000) => {
  for (let t = 0; t < ms; t += 20) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  console.log('DEBUG', JSON.stringify(toasts.msgs.slice(-3).map((x) => x.text)), JSON.stringify({ busy: steps.busy, job: steps.job.lastLine, failed: s3save.failed?.text }));
  throw new Error(`timed out: ${what}`);
};
const lastToast = () => toasts.msgs[toasts.msgs.length - 1]?.text;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const sent = [];
const realCall = runtime.backend.call.bind(runtime.backend);
runtime.backend.call = (method, params, opts) => (sent.push(JSON.stringify({ method, params: params ?? {} })), realCall(method, params, opts));

const SECRETS = [K.rw.secretAccessKey, K.ro.secretAccessKey, K.temp.secretAccessKey, K.temp.sessionToken, 'wrong-secret-typed'];
const MB24 = 24 * 2 ** 20;

try {
  await runtime.boot();
  await dataset.prepare({ kind: 'url', url: 'http://example.test/pbmc.h5ad' });
  await openPending(null);
  await until(() => !dataset.pending && !steps.busy, 'open pbmc');

  // ---------- Connect to S3 ----------
  const fill = (f, { bucket = 's3://private/results', key = K.rw.accessKeyId, secret = K.rw.secretAccessKey, token = '' } = {}) => {
    f.epOpen = true;
    f.endpoint = O;
    f.bucket = bucket;
    f.keyId = key;
    f.secret = secret;
    f.token = token;
    f.edited();
  };
  s3connect.open({ mode: 'new' });
  let f = s3connect.form;
  eq([f.title, f.remember, f.canConnect], ['Connect to S3', false, false], 'Connect form: title, Remember off, Connect off until filled');
  fill(f, { secret: 'wrong-secret-typed' });
  await f.run();
  eq(f.result, { text: 'Wrong key or secret', kind: 'danger' }, 'wrong secret: the danger line');
  fill(f, { key: K.ro.accessKeyId, secret: K.ro.secretAccessKey });
  await f.run();
  eq(f.result, { text: "Read only · can't write here", kind: 'warn' }, 'read-only key: the warn line');
  fill(f, { bucket: 's3://nosuchbucket' });
  await f.run();
  eq(f.result?.text, 'Bucket not found · check the name and endpoint', 'unknown bucket');
  fill(f);
  await s3connect.connect();
  eq([s3connect.form, lastToast()], [null, 'Connected to private'], 'Connect: tested, closed, toast');
  const conn = s3conn.list.find((c) => c.bucket === 'private');
  eq([conn.auth.keyId, conn.auth.access, conn.auth.remember, s3conn.writable(conn)], [K.rw.accessKeyId, 'rw', false, true], 'connection: key ID, read and write, session only');
  eq([store.has('sclab.s3.secrets'), store.get('sclab.s3.buckets').includes(K.rw.accessKeyId), [...store.values()].some((v) => SECRETS.some((s) => v.includes(s)))], [false, true, false], 'local storage: the key ID, no secret (Remember off)');

  // ---------- Export dialog ----------
  s3save.open();
  const ex = s3save.form;
  eq([ex.dest, ex.name, ex.file, ex.writable], ['download', 'pbmc.h5ad', 'pbmc.h5ad', true], 'Export: Download first, name, the writable bucket chosen');
  ex.setDest('s3');
  await until(() => !ex.listing, 'folder listed');
  eq([ex.folders, ex.preview], [[], 's3://private/pbmc.h5ad'], 'empty bucket, path preview');
  eq(ex.options.map((o) => [o.label.replace(O.replace(/^https?:\/\//, ''), 'HOST'), o.disabled]), [['private · HOST · …' + K.rw.accessKeyId.slice(-4), false], ['Connect with credentials…', false]], 'bucket options: the key suffix, Connect with credentials…');
  ex.newStart();
  ex.newName = 'a/b';
  ex.newCommit();
  eq(ex.newErr, 'No slashes in a name', 'New folder: no slashes');
  ex.newName = 'results';
  ex.newCommit();
  eq([ex.path, ex.preview], ['results/', 's3://private/results/pbmc.h5ad'], 'New folder entered');
  ex.setFmt('zarr');
  eq([ex.name, ex.file], ['pbmc.zarr', 'pbmc.zarr'], 'zarr: the name follows the format');
  ex.setFmt('h5ad');

  // ---------- Save: the job, its progress line, the toast ----------
  sent.length = 0;
  const lines = new Set();
  s3save.saveForm(ex);
  eq(s3save.form, null, 'Save closes the dialog');
  await until(() => steps.job.export?.kind === 's3', 'save job');
  eq(steps.job.export.name, 'pbmc.h5ad', 'job: the file name while Python writes');
  while (steps.busy) {
    if (steps.job.lastLine) lines.add(steps.job.lastLine);
    await sleep(5);
  }
  eq([...lines].some((l) => /^Uploading \d+ of 25\u00a0MB$/.test(l)), true, 'job line: "Uploading X of 25 MB" (24 MiB of data, MB = 10^6 bytes as everywhere)');
  eq([objects.get('results/pbmc.h5ad')?.data.length, lastToast()], [MB24, 'Saved to s3://private/results/pbmc.h5ad'], 'saved: object written, toast');
  eq(toasts.msgs.at(-1).act?.label, 'Open in S3', 'toast action: Open in S3');
  eq([uploads.size, sent.some((s) => s.includes('"s3.save"'))], [0, true], 'multipart completed (no upload left open)');

  // ---------- Overwrite: warning, Replace confirm ----------
  s3save.open();
  const ex2 = s3save.form;
  ex2.setDest('s3');
  ex2.go('results/');
  await until(() => !!ex2.hit, 'HEAD finds the file');
  await until(() => !ex2.listing, 'results/ listed');
  eq([ex2.folders, ex2.files, ex2.emptyText], [[], 1, 'No folders here · 1\u00a0file'], 'only folders are listed: the empty line says the files are there');
  eq(ex.emptyText, 'No folders here', 'a folder without files: plain empty line');
  eq(ex2.hitText.replace(/\d{4}-\d\d-\d\d$/, 'DATE'), 'pbmc.h5ad exists · 25\u00a0MB · DATE', 'overwrite warning');
  s3save.saveForm(ex2);
  eq([ex2.confirm, s3save.form === ex2, ex2.overwriteText.startsWith('Overwrites s3://private/results/pbmc.h5ad · 25\u00a0MB · ')], [true, true, true], 'Replace asks first');
  s3save.saveForm(ex2);
  await until(() => !steps.busy, 'replace done');
  eq(lastToast(), 'Saved to s3://private/results/pbmc.h5ad', 'replaced');

  const startSave = async (file) => {
    s3save.open();
    const e = s3save.form;
    e.setDest('s3');
    e.go('results/');
    e.setName(file);
    s3save.saveForm(e);
    await until(() => steps.job.export?.kind === 's3', 'save job ' + file);
  };

  // ---------- Cancel while uploading: aborted, nothing written ----------
  fault = (url, _i, go) => (url.includes('partNumber=') ? sleep(300).then(go) : undefined);
  await startSave('cancel-me');
  await until(() => steps.job.lastLine.startsWith('Uploading'), 'uploading');
  s3save.cancel();
  eq(steps.job.phase, 'cancelling', 'Cancel: cancelling');
  await until(() => !steps.busy, 'cancelled');
  eq([lastToast(), objects.has('results/cancel-me.h5ad'), uploads.size], ['Upload canceled · nothing written', false, 0], 'cancelled: toast, nothing written, multipart aborted');

  // ---------- Network lost, then Resume ----------
  let part2 = 0;
  fault = (url) => (url.includes('partNumber=2') ? (part2++, new TypeError('fetch failed')) : undefined);
  await startSave('net');
  await until(() => !steps.busy, 'network lost', 20000);
  eq([s3save.failed?.text, s3save.failed?.action, part2], ['Network lost at 17 of 25\u00a0MB', 'Resume', 4], 'network lost: the line, Resume, the part tried 4 times');
  eq([lastToast(), uploads.size], ['Network lost at 17 of 25\u00a0MB', 1], 'toast; the multipart kept for Resume');
  fault = null;
  sent.length = 0;
  s3save.act();
  await until(() => !steps.busy && !s3save.failed, 'resumed');
  eq([objects.get('results/net.h5ad')?.data.length, uploads.size, sent.some((s) => s.includes('"s3.resume"'))], [MB24, 0, true], 'Resume: s3.resume completes the object');

  // ---------- Credentials expired, then Reconnect and resume ----------
  fault = (url) => (url.includes('partNumber=2') ? s3err(400, 'ExpiredToken') : undefined);
  await startSave('exp');
  await until(() => !steps.busy, 'expired');
  eq([s3save.failed?.text, s3save.failed?.action], ['Credentials expired', 'Reconnect'], 'expired: the line, Reconnect');
  fault = null;
  s3save.act();
  f = s3connect.form;
  eq([f.mode, f.title, f.keyId, f.secret, f.bucket], ['reconnect', 'Reconnect to private', K.rw.accessKeyId, '', 's3://private'], 'Reconnect dialog: prefilled but the secret');
  f.secret = K.rw.secretAccessKey;
  await s3connect.connect();
  await until(() => !steps.busy && !s3save.failed && objects.has('results/exp.h5ad'), 'reconnected and resumed');
  eq([objects.get('results/exp.h5ad').data.length, uploads.size], [MB24, 0], 'resumed after Reconnect');

  // ---------- Quota, AccessDenied: aborted, Dismiss ----------
  fault = (url) => (url.includes('partNumber=2') ? s3err(507, 'QuotaExceeded') : undefined);
  await startSave('quota');
  await until(() => !steps.busy, 'quota');
  eq([s3save.failed?.text, s3save.failed?.action, objects.has('results/quota.h5ad'), uploads.size], ['Quota exceeded · nothing written', '', false, 0], 'quota: nothing written, upload aborted');
  await s3save.dismiss();
  fault = (url, i) => (url.includes('?uploads') && i.method === 'POST' ? s3err(403, 'AccessDenied') : undefined);
  await startSave('denied');
  await until(() => !steps.busy, 'denied');
  eq([s3save.failed?.text, objects.has('results/denied.h5ad')], ['No write permission · bucket is read only for this key', false], 'AccessDenied: no write permission');
  await s3save.dismiss();
  fault = null;

  // ---------- no secret in what goes to the backend, History, the log, the bug report ----------
  log.event(`a message that quotes ${K.rw.secretAccessKey} and ${O}/private/x?X-Amz-Signature=abc123`);
  const report = await bugReport();
  const leaks = (text) => SECRETS.filter((s) => text.includes(s));
  eq(leaks(sent.join('\n')), [], 'no secret in backend call params');
  eq(leaks(JSON.stringify(dataset.summary?.history ?? [])), [], 'no secret in History');
  eq(leaks(JSON.stringify(toasts.msgs)), [], 'no secret in toasts');
  eq([leaks(report), report.includes('X-Amz-Signature=abc123')], [[], false], 'bug report: secrets and signatures redacted');

  // ---------- a reload: session only is lost, remembered is kept ----------
  const after = new S3Connections();
  eq([!!after.find(conn)?.auth, after.isLost(conn), after.writable(after.find(conn))], [true, true, false], 'reload: a session-only connection keeps its key ID, loses its secret');
  // the browser's listing of a lost bucket asks to reconnect
  s3conn.secrets = {};
  await s3.open({ endpoint: O, bucket: 'private', style: 'path', prefix: '' });
  eq(s3.status, 'reconnect', 'picker listing: Credentials not kept');
  s3.reconnect();
  f = s3connect.form;
  eq([f.mode, f.title, f.secret, f.remember], ['reconnect', 'Reconnect to private', '', false], 'Reconnect from the picker');
  f.secret = K.rw.secretAccessKey;
  f.remember = true;
  await s3connect.connect();
  await until(() => s3.status === 'listed', 'listed after Reconnect');
  eq(s3.folders.map((x) => x.name), ['results'], 'listed with credentials');
  eq(JSON.parse(store.get('sclab.s3.secrets') ?? '{}')[Object.keys(JSON.parse(store.get('sclab.s3.secrets') ?? '{}'))[0]]?.secretAccessKey === K.rw.secretAccessKey, true, 'Remember: the secret in local storage');
  const again = new S3Connections();
  eq([again.isLost(conn), again.writable(again.find(conn))], [false, true], 'reload: a remembered connection is kept');
  s3conn.remove(conn);
  eq([store.has('sclab.s3.secrets'), s3conn.find(conn)], [false, undefined], 'Remove: the connection and its saved secret go');

  console.log(`ok · ${n} checks on the S3 save state (mock backend, fake S3 at ${O})`);
} finally {
  await fake.close();
}
process.exit(0);
