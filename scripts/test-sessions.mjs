// Sessions (docs/contracts/sessions.md; Mockups layouts/specs/sessions.md), with the mock backend, rendered to HTML
// (SSR) between store calls:
//   1. the record: round-trip, schema version (a newer one refused, a broken one unreadable), unknown fields dropped;
//   2. ids: s- / ds- / dv- plus 20 base32 characters, unique; old ds-<page>-<n> copy ids still read;
//   3. nothing secret in a record: tokens, signed URLs, URL queries are found (findSecrets) and scrubbed on write;
//   4. storage hints: low and full thresholds, unknown quota;
//   5. lists: the start page's card (5 at most, footer), Stored datasets without the sessions' entries;
//   6. the tab lock: one tab holds a session, a second finds it held, is granted it once the first lets go;
//   7. the controller: a dataset opened begins a session (record saved, ?session in the address, no secrets), a step is
//      kept for replay, a copy after idle (20 s, 3 min apart) and at once after a step a replay can't follow; closing
//      keeps it listed;
//   8. resume with steps since the last save: the banner, Discard with Undo, Replay;
//   9. a second tab: view only, the banner, the other tab closes, Open a copy;
//  10. delete with and without copies, Undo; ?session= not found; Copy link drops session; Troubleshoot keeps sessions.
//  17. a saved plot tab stays one tab through Replay and Discard (the held UI applied again replaces its first tabs).
//
//   node scripts/test-sessions.mjs
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'sessions-'));
await build({
  configFile: false,
  root,
  logLevel: 'error',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.0') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/sessions.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
});

const loc = { protocol: 'http:', pathname: '/', search: '?backend=mock', hash: '', origin: 'http://localhost:5173', href: 'http://localhost:5173/?backend=mock' };
globalThis.location = loc;
globalThis.history = {
  state: null,
  replaceState(_s, _t, url) {
    const u = new URL(url, loc.origin);
    Object.assign(loc, { pathname: u.pathname, search: u.search, hash: u.hash, href: u.href });
  },
};
const mem = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; } };
};
globalThis.localStorage = mem();
globalThis.sessionStorage = mem();
globalThis.document = { getElementById: () => null, querySelector: () => null, createElement: () => ({ click() {}, remove() {}, set download(v) {}, set href(v) {} }), body: { appendChild() {} } };
globalThis.URL.createObjectURL ??= () => 'blob:x';
globalThis.URL.revokeObjectURL ??= () => {};
Object.defineProperty(globalThis, 'navigator', { value: { platform: 'Linux x86_64', userAgent: 'node', onLine: true, storage: { persisted: async () => true, persist: async () => true } }, configurable: true });

const U = await import(pathToFileURL(join(out, 'ui.js')).href);
const { render, sessions, dataset, datasets, datasetsPage: dp, records, runtime, steps, toasts, ui, plots, selection, plotData } = U;
const { SESSION_TEXT: T, SESSION_TIMING, SESSION_V, DELETE_COPIES_DEFAULT, UNSAVED_BESIDE_SAVED } = U;

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (cond, what) => eq(!!cond, true, what);
const until = async (cond, what, ms = 30000) => {
  for (let t = 0; t < ms; t += 10) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`timed out: ${what} · toasts ${JSON.stringify(toasts.msgs.slice(-3).map((m) => m.text))} · screen ${ui.screen}`);
};
const html = (C, props = {}) => render(C, { props }).body.replace(/<!--[\s\S]*?-->/g, '').replace(/ svelte-[a-z0-9]+/g, '').replace(/ class="svelte-[a-z0-9]+"/g, '');
const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ');
const has = (h, s, what) => ok(h.includes(s), `${what} (expected ${JSON.stringify(s)})`);
const hasnt = (h, s, what) => ok(!h.includes(s), `${what} (unexpected ${JSON.stringify(s)})`);
const section = (name) => console.log(`ok ${name}`);
const GB = 1e9;
const NB = '\u00a0';
const idle = () => !steps.busy && !dataset.pending && !records.busy && !steps.job.dataset && !datasets.rowLoad;
const B32 = /^[0-9abcdefghjkmnpqrstvwxyz]{20}$/;

/** a full record of the current format */
const rec = (over = {}) => ({
  v: SESSION_V,
  id: U.newSessionId(),
  name: 'pbmc-12k',
  name_auto: true,
  created: '2026-12-28T10:00:00.000Z',
  updated: '2026-12-28T11:00:00.000Z',
  rev: 3,
  device: U.newDeviceId(),
  app: '0.1.0-dev.0',
  sclab: '0.5.0',
  datasets: ['e1', 'e2'],
  front: 'e1',
  refs: { e1: { name: 'pbmc-12k', fp: 'sha256:abc', source: { kind: 'file', label: 'pbmc-12k.h5ad' } }, e2: { name: 'lung', fp: null, source: null } },
  last_step: { label: 'UMAP', dataset: 'e1', at: '2026-12-28T10:30:00.000Z' },
  ui: {
    e1: {
      tabs: [{ k: 'plot', s: { color: 'leiden' } }],
      tab: 0,
      main: { s: { data_key: 'X_umap', marker_size: 2 }, followData: true, followColor: false, handEdited: false },
      inspector: 'plot',
      step: 'umap',
      workflow: 'Standard',
      values: { umap: { min_dist: 0.3 } },
    },
  },
  sync: null,
  local: { places: { e1: 'browser' }, folder: null },
  ...over,
});

// ================================================================ 1. the record
{
  const r = rec();
  const back = U.readSession(U.writeSession(r));
  ok(back.ok, 'a written record reads back');
  eq(JSON.parse(U.writeSession(back.record)), JSON.parse(U.writeSession(r)), 'round-trip: the same record');
  eq(Object.keys(JSON.parse(U.writeSession(r))), ['v', 'id', 'name', 'name_auto', 'created', 'updated', 'rev', 'device', 'app', 'sclab', 'datasets', 'front', 'refs', 'last_step', 'ui', 'sync', 'local'], 'its fields, in a fixed order');
  eq([back.record.v, back.record.sync, back.record.rev, back.record.local], [1, null, 3, { places: { e1: 'browser' }, folder: null }], 'schema v1, sync reserved (null), rev, the local block');
  eq(U.readSession({ ...r, v: 2 }), { ok: false, why: 'newer' }, 'a newer schema: refused as newer');
  eq(U.readSession('{nope'), { ok: false, why: 'unreadable' }, 'broken JSON: unreadable');
  eq(U.readSession({ ...r, id: 'x' }), { ok: false, why: 'unreadable' }, 'a bad id: unreadable');
  const extra = U.readSession({ ...r, extra: 1, sync: { url: 'x' }, ui: { ...r.ui, ghost: r.ui.e1 } });
  ok(extra.ok && !('extra' in extra.record) && extra.record.sync === null && !('ghost' in extra.record.ui), 'unknown fields and ui of other datasets dropped; sync stays null');
  eq(U.readSession({ ...r, front: 'zz' }).record.front, 'e1', 'a front not in the list: the first dataset');
  eq(SESSION_TIMING.COPY_IDLE_MS, 20000, 'a copy after 20 s idle');
  eq(SESSION_TIMING.COPY_GAP_MS, 180000, 'at most every 3 min');
  eq([DELETE_COPIES_DEFAULT, UNSAVED_BESIDE_SAVED], [false, false], "the user's answers to the open questions");
  section('1. the record');
}

// ================================================================ 2. ids
{
  const ids = new Set(Array.from({ length: 2000 }, () => U.newSessionId()));
  eq(ids.size, 2000, '2000 session ids, all different');
  ok([...ids].every((id) => id.startsWith('s-') && B32.test(id.slice(2)) && U.isSessionId(id)), 's- plus 20 base32 characters');
  ok(!U.isSessionId('s-0123456789abcdefghij') && !U.isSessionId('s-abc') && !U.isSessionId('ds-0123456789abcdefghjk'), 'others refused (no i, l, o, u; the length)');
  const c = U.newCopyId();
  ok(/^ds-/.test(c) && B32.test(c.slice(3)) && U.isNewCopyId(c), 'copy ids: ds- plus 20 base32 characters');
  ok(/^dv-/.test(U.newDeviceId()) && U.isDeviceId(U.newDeviceId()), 'device ids: dv- plus 20');
  eq(U.randomB32(4, (a) => a.fill(0)), '0000', 'base32 from the random bytes');
  eq(U.randomB32(4, (a) => a.fill(255)), 'zzzz', 'the last character');
  ok(!U.isNewCopyId('ds-k3f9qa-1'), 'an old page id is not a new one');
  eq(U.shortIds('ds-k3f9qa-1'), ['1', 'k3f9qa-1'], 'an old copy id still names its folder file as before');
  eq(U.shortIds(c), [c.slice(3, 11), c.slice(3)], 'a new one: its first 8 characters');
  section('2. ids');
}

// ================================================================ 3. nothing secret in a record
{
  eq(U.findSecrets(JSON.parse(U.writeSession(rec()))), [], 'a plain record: nothing found');
  // the test fails if a token-like field or a URL with a query appears
  const dirty = rec({ refs: { e1: { name: 'x', fp: null, source: { kind: 'url', label: 'https://user:pw@data.example.org/a.h5ad?X-Amz-Signature=abc&token=1' } } } });
  dirty.ui.e1.values = { s3: { access_key: 'AKIA', bucket: 'b' }, url: { src: 'https://data.example.org/x.h5ad?sig=1' } };
  const raw = JSON.parse(JSON.stringify(dirty));
  const found = U.findSecrets(raw);
  ok(found.includes('ui.e1.values.s3.access_key') && found.includes('ui.e1.values.url.src') && found.includes('refs.e1.source.label'), `findSecrets finds a key, a URL query, a signed URL (${found.join(', ')})`);
  const written = U.writeSession(dirty);
  eq(U.findSecrets(JSON.parse(written)), [], 'written: none of it left');
  hasnt(written, 'AKIA', 'the key value gone');
  hasnt(written, 'Signature', 'the signature gone');
  hasnt(written, 'user:pw', 'the user info gone');
  has(written, '"label":"https://data.example.org/a.h5ad"', 'the source label kept, as a plain URL');
  eq(U.plainLabel('s3://bucket/key.h5ad'), 's3://bucket/key.h5ad', 'an S3 label as it is');
  eq(U.findSecrets({ a: { token: 'x' } }), ['a.token'], 'a token field found');
  eq(U.findSecrets({ a: 'see https://x.org/p?q=1' }), ['a'], 'a URL query found');
  section('3. nothing secret in a record');
}

// ================================================================ 4. storage hints
{
  const h = (usage, quota, open = 0, next = 0, failedRoom = false) => U.storageHint({ usage, quota, openStored: open, nextSave: next, failedRoom })?.level ?? null;
  eq(h(null, null), null, 'unknown quota: no hint');
  eq(h(1 * GB, 0), null, 'a zero quota: no hint');
  eq(h(1 * GB, 10 * GB), null, '9 GB left: none');
  eq(h(8.1 * GB, 10 * GB), 'low', 'under 2 GB left: low');
  eq(h(7.9 * GB, 10 * GB), null, '2.1 GB left, little open: none');
  eq(h(7.9 * GB, 10 * GB, 1.2 * GB), 'low', '2.1 GB left, 1.2 GB open (twice is 2.4): low');
  eq(h(7.9 * GB, 10 * GB, 0, 2 * GB), 'full', 'left under 1.1 × the next save: full');
  eq(h(1 * GB, 10 * GB, 0, 0, true), 'full', 'a save failed for room: full');
  const low = U.storageHint({ usage: 9.1 * GB, quota: 10.9 * GB, openStored: 0, nextSave: 0, failedRoom: false });
  eq(U.hintText(low), `Browser storage low · 9.1${NB}GB used · 1.8${NB}GB left · delete old sessions or copies`, 'the low text');
  eq(U.hintText({ ...low, level: 'full' }), `Browser storage full · 9.1${NB}GB used · 1.8${NB}GB left · delete old sessions or copies`, 'the full text');
  eq(U.saveText('low', 120000, 1.8 * GB), `Session saved 2${NB}min ago · 1.8${NB}GB left`, 'the top bar, low');
  eq([U.saveText('saved', 1000), U.saveText('saving', 0), U.saveText('unsaved', 0)], ['Session saved just now', 'Saving session…', 'Session not saved'], 'the top bar states');
  section('4. storage hints');
}

// ================================================================ 5. lists
{
  const mk = (i, ds) => rec({ id: U.newSessionId(), name: `s${i}`, updated: new Date(Date.UTC(2026, 11, 1 + i)).toISOString(), datasets: ds, front: ds[0] ?? null, refs: {}, ui: {}, local: { places: {}, folder: null } });
  const list = Array.from({ length: 7 }, (_, i) => mk(i, [`e${i}`]));
  const L = U.recentList(list);
  eq(L.rows.map((r) => r.name), ['s6', 's5', 's4', 's3', 's2'], 'the card: most recent first, 5 at most');
  eq(L.footer, 'All 7 sessions →', 'above 5: "All 7 sessions →"');
  eq(U.recentList(list.slice(0, 3)).footer, 'Sessions →', 'else "Sessions →"');
  const rows = ['e1', 'e3', 'x', 'y'].map((id) => ({ id }));
  eq(U.outsideSessions(rows, list, (r) => r.id).map((r) => r.id), ['x', 'y'], 'Stored datasets: only entries no session holds (no repeats)');
  eq(U.autoName(['pbmc-12k']), 'pbmc-12k', 'an automatic name: the dataset');
  eq(U.autoName(['pbmc-12k', 'lung', 'gut']), 'pbmc-12k and 2 more', 'several: "and 2 more"');
  eq(U.autoName(['pbmc-12k'], ['PBMC-12K', 'pbmc-12k (2)']), 'pbmc-12k (3)', 'taken: " (3)"');
  eq(U.renameError('  '), "Name can't be empty", 'an empty name refused');
  const plan = U.deletePlan([list[0], mk(9, ['e1', 'shared'])], [...list, mk(10, ['shared'])], (e) => (e === 'e0' ? { name: 'A', bytes: 1e9, unsaved: true } : e === 'shared' ? { name: 'S', bytes: 2e9, unsaved: false } : e === 'e1' ? { name: 'B', bytes: 1e9, unsaved: false } : null));
  eq(plan.copies.map((c) => c.entry), ['e0'], 'delete plan: only copies no other session holds');
  eq([plan.shared, plan.unsaved], [['B', 'S'], ['A']], 'the others named as kept; unsaved changes named');
  section('5. lists');
}

// ================================================================ 6. the tab lock
{
  // two tabs over one lock manager (Web Locks) and one channel
  const held = new Map();
  const queue = [];
  const locks = {
    async request(name, opts, cb) {
      if (opts.ifAvailable && held.has(name)) return cb(null);
      if (held.has(name)) {
        await new Promise((res, rej) => {
          queue.push({ name, res });
          opts.signal?.addEventListener?.('abort', () => rej(new Error('AbortError')));
        });
      }
      let free;
      const p = new Promise((r) => (free = r));
      held.set(name, true);
      const ret = cb({ name });
      void Promise.resolve(ret).then(() => {
        held.delete(name);
        const i = queue.findIndex((q) => q.name === name);
        if (i >= 0) queue.splice(i, 1)[0].res();
        free();
      });
      return p;
    },
    async query() {
      return { held: [...held.keys()].map((name) => ({ name })) };
    },
  };
  const tabs = [];
  const channel = (me) => ({ onmessage: null, postMessage: (m) => tabs.filter((t) => t !== me).forEach((t) => t.ch.onmessage?.({ data: m })), close() {} });
  const tab = () => {
    const t = {};
    t.ch = channel(t);
    tabs.push(t);
    t.lock = new U.SessionLock({ locks, channel: t.ch });
    return t;
  };
  const A = tab();
  const B = tab();
  const heard = [];
  B.lock.listen((m) => heard.push(m.t));
  const id = U.newSessionId();
  eq(await A.lock.hold(id), true, 'the first tab holds the session');
  eq(await B.lock.hold(id), false, 'a second tab finds it held');
  eq([...(await B.lock.others())], [id], 'the second tab sees it in another tab');
  eq([...(await A.lock.others())], [], 'the first: not another tab');
  let freed = false;
  B.lock.wait(id, () => (freed = true));
  await new Promise((r) => setTimeout(r, 20));
  eq(freed, false, 'queued while the first holds it');
  A.lock.release(id);
  await until(() => freed, 'granted to the second tab');
  ok(B.lock.holds(id), 'the second tab holds it now');
  ok(heard.includes('opened') && heard.includes('closed'), 'the channel told it: opened, closed');
  const none = new U.SessionLock({ locks: null, channel: null });
  eq([none.real, await none.hold(id)], [false, true], 'no Web Locks: one tab assumed, it holds');
  section('6. the tab lock');
}

// ================================================================ 6b. the OPFS store (the browsers' adapter)
{
  // a fake OPFS: directories and files in maps, writable streams that land on close
  const file = (name) => {
    const f = { kind: 'file', name, text: '', open: 0 };
    f.getFile = async () => ({ text: async () => f.text, size: f.text.length });
    f.createWritable = async () => {
      if (f.open) throw Object.assign(new Error('busy'), { name: 'NoModificationAllowedError' });
      f.open++;
      let buf = '';
      return { write: async (x) => void (buf += x), close: async () => void ((f.text = buf), f.open--), abort: async () => void f.open-- };
    };
    return f;
  };
  const dir = (name) => {
    const m = new Map();
    const notFound = () => Object.assign(new Error('nf'), { name: 'NotFoundError' });
    return {
      kind: 'directory',
      name,
      m,
      async getDirectoryHandle(n_, o = {}) {
        if (!m.has(n_)) {
          if (!o.create) throw notFound();
          m.set(n_, dir(n_));
        }
        return m.get(n_);
      },
      async getFileHandle(n_, o = {}) {
        if (!m.has(n_)) {
          if (!o.create) throw notFound();
          m.set(n_, file(n_));
        }
        return m.get(n_);
      },
      async removeEntry(n_) {
        if (!m.delete(n_)) throw notFound();
      },
      async *entries() {
        yield* m.entries();
      },
    };
  };
  const rootDir = dir('');
  const st = new U.OpfsSessionStore(async () => rootDir);
  eq(await st.list(), { records: [], bad: [] }, 'no folder yet: no sessions');
  eq(rootDir.m.has(U.SESSIONS_DIR), false, 'a read creates nothing');
  const a = rec();
  const b = rec({ name: 'lung' });
  await Promise.all([st.put(a), st.put({ ...a, rev: 4 }), st.put(b)]);
  eq(rootDir.m.get(U.SESSIONS_DIR).m.has(`${a.id}.json`), true, `${U.SESSIONS_DIR}/<id>.json`);
  eq((await st.get(a.id)).record.rev, 4, 'writes one at a time, the last one wins');
  rootDir.m.get(U.SESSIONS_DIR).m.set('s-0000000000000000000b.json', Object.assign(file('x'), { text: '{"v":9}' }));
  const l = await st.list();
  eq([l.records.length, l.bad.map((x) => x.why)], [2, ['newer']], 'listed: two, one from a newer app apart');
  await st.remove(a.id);
  eq([await st.get(a.id), (await st.list()).records.map((r) => r.name)], [null, ['lung']], 'removed');
  section('6b. the OPFS store');
}

// ================================================================ 7. the controller: a session begins, steps, copies
await runtime.boot();
const mock = runtime.backend;
await sessions.start('?backend=mock');
sessions.stopTicker();
eq(sessions.store.kind, 'memory', 'the mock: sessions in memory');
eq(sessions.enabled, true, 'sessions on with Python in this browser (the mock)');
mock.seedCopies(3);
await dp.refresh();
const rowNamed = (name) => dp.rows.find((r) => r.name === name);
const store = sessions.store;
let firstId = '';
{
  void dp.load(rowNamed('pbmc-12k'));
  await until(() => idle() && datasets.current?.name === 'pbmc-12k', 'loaded');
  sessions.watch();
  await until(() => sessions.active && sessions.list.length === 1, 'a session begins');
  const a = sessions.active;
  firstId = a.id;
  ok(U.isSessionId(a.id), 'its id');
  eq(new URLSearchParams(loc.search).get('session'), a.id, '?session=<id> in the address');
  has(loc.search, 'backend=mock', 'the rest of the query kept');
  const got = await store.get(a.id);
  ok(got.ok && got.record.datasets[0] === datasets.current.entry && got.record.front === datasets.current.entry, 'saved: its dataset, in front');
  eq(got.record.name, 'pbmc-12k', 'named after its dataset');
  eq(U.findSecrets(JSON.parse(U.writeSession(got.record))), [], 'nothing secret in it');
  ok(got.record.ui[datasets.current.entry]?.main, 'the dataset\'s UI state kept');
  eq(sessions.title, 'pbmc-12k · sclab', 'the tab title');
  eq(sessions.saveState, 'saved', 'the top bar: saved');
  has(text(html(U.SaveState)), 'Session saved just now', 'the save state rendered');

  // a step succeeds: kept for replay, the last step
  const r = datasets.current;
  const e = () => records.get(r.entry);
  const h0 = dataset.summary.history;
  dataset.summary = { ...dataset.summary, history: [...h0, { step: 'UMAP', params: { min_dist: 0.3 }, status: 'success', time: new Date().toISOString() }] };
  sessions.watch();
  eq(e().pendingSteps?.steps.map((x) => x.step), ['UMAP'], 'the step kept in its entry for replay');
  eq(sessions.active.last_step?.dataset, r.entry, 'the session\'s last step');
  has(text(html(U.SaveState)), 'Session saved', 'the text doesn\'t change with each step');
  sessions.popover = true;
  has(text(html(U.SaveState)), '1 step since the last save · recorded for replay', 'the popover counts it');
  sessions.popover = false;
  // a failed step: nothing more to replay
  dataset.summary = { ...dataset.summary, history: [...dataset.summary.history, { step: 'Leiden', params: {}, status: 'failed' }] };
  sessions.watch();
  eq(e().pendingSteps?.steps.length, 1, 'a failed run: not kept');

  // idle copies: not while input is recent, not within 3 min of the last, at once after a step a replay can't follow
  const t0 = Date.now();
  sessions.clock = () => t0;
  sessions.input(t0);
  sessions.tick();
  eq(sessions.writing, false, 'input just now: no copy');
  sessions.clock = () => t0 + SESSION_TIMING.COPY_IDLE_MS + 1;
  sessions.tick();
  eq(sessions.writing, true, '20 s idle: a copy');
  await until(() => !sessions.writing && idle(), 'copied');
  eq(e().pendingSteps, undefined, 'the copy written: nothing waits for a replay');
  eq(datasets.copyDirty(r), false, 'the copy is the data');
  dataset.summary = { ...dataset.summary, history: [...dataset.summary.history, { step: 'Neighbors', params: {}, status: 'success' }] };
  sessions.watch();
  sessions.clock = () => t0 + 2 * SESSION_TIMING.COPY_IDLE_MS + 2;
  sessions.tick();
  eq(sessions.writing, false, 'idle again, but under 3 min since the last copy: none');
  sessions.clock = () => t0 + SESSION_TIMING.COPY_IDLE_MS + SESSION_TIMING.COPY_GAP_MS + 2;
  sessions.tick();
  eq(sessions.writing, true, '3 min later: a copy');
  await until(() => !sessions.writing && idle(), 'copied');
  // a step a replay can't follow: a copy at once, input or not
  dataset.summary = { ...dataset.summary, history: [...dataset.summary.history, { step: 'Started over', params: {}, status: 'success' }] };
  sessions.watch();
  eq(e().pendingSteps, undefined, 'Started over: never kept for replay');
  sessions.input(sessions.clock());
  sessions.tick();
  eq(sessions.writing, true, 'Started over: a copy at once');
  await until(() => !sessions.writing && idle(), 'copied');
  ok(U.nonReplayable({ step: 'Keep cells', params: { mask: [true, false] } }) && U.nonReplayable({ step: 'Changed outside the app', params: {} }), 'a cell mask and a change outside the app: the same');
  ok(!U.nonReplayable({ step: 'UMAP', params: { min_dist: 0.3 } }), 'a plain step: replayable');
  sessions.clock = () => Date.now();

  // a save failing for room: "Session not saved", one toast
  const before = toasts.msgs.length;
  mock.saveFail = 'room';
  dataset.summary = { ...dataset.summary, history: [...dataset.summary.history, { step: 'PCA', params: {}, status: 'success' }] };
  sessions.watch();
  await sessions.copyNow();
  eq(sessions.saveState, 'unsaved', 'not saved');
  has(sessions.saveError.text, 'Not enough browser storage', 'the reason');
  eq(sessions.saveError.action.label, 'Manage storage', 'its action');
  await sessions.copyNow();
  eq(toasts.msgs.length - before, 1, 'one toast per failure, not per retry');
  eq(sessions.hint?.level, 'full', 'storage: full after a save failed for room');
  mock.saveFail = null;
  await sessions.copyNow();
  eq(sessions.saveState, 'saved', 'saved again');

  // closing: the last dataset unloaded
  await sessions.rename(sessions.active.id, 'Atlas QC');
  await datasets.doUnload([datasets.current.id]);
  await until(() => idle(), 'unloaded');
  datasets.toStartPage();
  sessions.watch();
  await until(() => !sessions.active, 'the session closes');
  eq(new URLSearchParams(loc.search).get('session'), null, 'the address drops ?session');
  const kept = await store.get(firstId);
  ok(kept?.ok && kept.record.name === 'Atlas QC', 'the session stays listed, its name kept');
  section('7. the controller: a session begins, steps, copies');
}

// ================================================================ 8. the start page; resume with steps since the last save
{
  await sessions.refresh();
  let h = html(U.Picker, { header: false });
  has(h, 'data-recent-sessions', 'Recent sessions on the start page');
  const side = h.indexOf('class="side"');
  ok(h.indexOf('data-recent-sessions', side) < h.indexOf('data-stored', side), 'above Stored datasets');
  has(text(h), 'Atlas QC', 'its row');
  has(text(h), 'pbmc-12k · ', 'line 2: a renamed session names its dataset');
  const storedNames = [...h.matchAll(/data-stored-row="[^"]+"[\s\S]*?class="name"[^>]*>([^<]*)</g)].map((m) => m[1]);
  ok(!storedNames.includes('pbmc-12k') && storedNames.includes('lung-fibroblasts'), `Stored datasets without the session's dataset (${storedNames})`);
  has(h, '>Sessions →<', 'the footer');

  // steps recorded since the last copy (the tab closed before it)
  const entry = (await store.get(firstId)).record.front;
  records.update(entry, { pendingSteps: { steps: [{ step: 'Neighbors', params: {}, status: 'success' }, { step: 'UMAP', params: {}, status: 'success' }], sclab: '0.0.1' } });
  // the app's effect runs watch() on every change while the data loads
  const fx = setInterval(() => sessions.watch(), 2);
  await sessions.resume(firstId);
  await until(() => idle() && datasets.current?.entry === entry && sessions.active?.id === firstId, 'resumed');
  await new Promise((r) => setTimeout(r, 30));
  clearInterval(fx);
  sessions.watch();
  eq([ui.screen, ui.section], ['workspace', 'analyze'], 'Analyze opens');
  eq(new URLSearchParams(loc.search).get('session'), firstId, '?session= back in the address');
  ok(sessions.offer && sessions.offer.steps.length === 2, 'the steps are offered');
  const v = sessions.offerView;
  ok(/^2\u00a0steps since the last save · Neighbors, UMAP$/.test(v.text), `the banner: "${v.text}"`);
  ok(/^Recorded with sclab 0\.0\.1 · now .+ · results can differ$/.test(v.sclab), 'sclab changed: the second line');
  h = text(html(U.SessionBanners));
  ok(h.includes('2 steps since the last save') && h.includes('Replay') && h.includes('Discard'), 'rendered with Replay and Discard');
  sessions.discard();
  eq(sessions.offer, null, 'Discard: the banner goes');
  const dt = toasts.msgs.at(-1);
  eq([dt.text, dt.act?.label], [`Discarded 2${NB}steps`, 'Undo'], 'toast with Undo');
  dt.act.run();
  ok(sessions.offer?.steps.length === 2, 'Undo: offered again');
  await sessions.replay();
  await until(() => idle() && !sessions.replaying, 'replayed');
  eq(toasts.msgs.at(-1)?.text, `Replayed 2${NB}steps`, 'Replay: one job, then the toast');
  eq(sessions.offer, null, 'no banner after');
  section('8. the start page; resume with steps since the last save');
}

// ================================================================ 9. a second tab
{
  const id = sessions.active.id;
  const name = sessions.active.name;
  // this tab leaves it; "another tab" holds it
  await datasets.doUnload([datasets.current.id]);
  await until(() => idle(), 'unloaded');
  datasets.toStartPage();
  sessions.watch();
  await until(() => !sessions.active, 'closed');
  const heldBy = new Map();
  const waiters = [];
  const locks = {
    async request(lname, opts, cb) {
      if (heldBy.has(lname) && opts.ifAvailable) return cb(null);
      if (heldBy.has(lname)) await new Promise((res) => waiters.push(res));
      return new Promise((resolve) => {
        void Promise.resolve(cb({ name: lname })).then(resolve);
      });
    },
    async query() {
      return { held: [...heldBy.keys()].map((n_) => ({ name: n_ })) };
    },
  };
  heldBy.set(U.LOCK_PREFIX + id, true);
  const mine = sessions.lock;
  sessions.lock = new U.SessionLock({ locks, channel: null });
  await sessions.refresh();
  eq(sessions.tagOf(id), T.inOtherTab, 'listed "In another tab"');
  await sessions.resume(id);
  await until(() => idle() && datasets.current && sessions.held, 'opened view only');
  eq([sessions.active, ui.viewOnly, datasets.readOnly], [null, true, true], 'view only here, writing nothing');
  eq(sessions.saveState, 'hidden', 'the save state hidden');
  ok(/^This session is open in another tab · view only here · as saved /.test(sessions.heldView.text), 'the banner');
  has(text(html(U.SessionBanners)), 'Open a copy', 'with Open a copy');
  const recBefore = JSON.stringify((await store.get(id)).record);
  dataset.summary = { ...dataset.summary, history: [...dataset.summary.history, { step: 'Leiden', params: {}, status: 'success' }] };
  sessions.watch();
  sessions.tick();
  eq([sessions.writing, JSON.stringify((await store.get(id)).record)], [false, recBefore], 'no copy, no record written');
  // the other tab closes
  heldBy.delete(U.LOCK_PREFIX + id);
  waiters.splice(0).forEach((w) => w());
  await until(() => sessions.held?.closed, 'granted');
  eq(sessions.heldView.text, 'The other tab closed', 'the banner: the other tab closed');
  has(text(html(U.SessionBanners)), 'Resume here', 'with Resume here');
  // Open a copy: a new session of duplicates
  await sessions.openCopy();
  await until(() => idle() && sessions.active, 'a copy opened');
  eq([sessions.held, datasets.readOnly, sessions.active.name], [null, false, `${name} copy`], 'a new session, "<name> copy", the switch unlocked');
  ok(sessions.active.id !== id && new URLSearchParams(loc.search).get('session') === sessions.active.id, 'a new id in the address');
  ok(/^Opened a copy · /.test(toasts.msgs.at(-1).text), 'the toast');
  ok(datasets.current.name.endsWith(' copy'), `the dataset duplicated (${datasets.current.name})`);
  sessions.lock = mine;
  section('9. a second tab');
}

// ================================================================ 10. delete; ?session=; Copy link; Troubleshoot
{
  await datasets.doUnload([datasets.current.id]);
  await until(() => idle(), 'unloaded');
  datasets.toStartPage();
  sessions.watch();
  await until(() => !sessions.active, 'closed');
  await sessions.refresh();
  const target = sessions.list.find((s) => s.id === firstId);
  const entry = target.front;
  ok(records.get(entry).copy, 'its dataset has a stored copy');
  // without copies (the default): Undo
  sessions.askDelete([firstId]);
  eq(sessions.deleting.copies, false, 'the checkbox off by default');
  let dh = text(html(U.SessionDeleteDialog));
  has(dh, `Delete ${target.name}?`, 'the title');
  has(dh, 'Its plot tabs and panel values are deleted', 'the line');
  ok(/Delete its stored copies too · 1 dataset · [\d.]+ GB/.test(dh), `the checkbox's text (${dh})`);
  await sessions.doDelete();
  eq(await store.get(firstId), null, 'the record deleted');
  ok(records.get(entry).copy, 'its copy kept');
  const t1 = toasts.msgs.at(-1);
  eq([t1.text, t1.act?.label], [`Deleted ${target.name}`, 'Undo'], 'toast with Undo');
  t1.act.run();
  await until(() => sessions.list.some((s) => s.id === firstId), 'undone');
  // with copies: freed, no Undo
  sessions.askDelete([firstId]);
  sessions.deleting = { ...sessions.deleting, copies: true };
  await sessions.doDelete();
  eq(records.get(entry).copy, null, 'its copy deleted, the entry stays');
  const t2 = toasts.msgs.at(-1);
  ok(/^Deleted .+ · [\d.]+\u00a0GB freed$/.test(t2.text) && !t2.act, `"· 0.4 GB freed", no Undo (${t2.text})`);

  // ?session= unknown: the start page's band, the address cleaned
  history.replaceState(null, '', '/?backend=mock&session=s-0000000000000000000z');
  await sessions['fromAddress']('s-0000000000000000000z');
  eq(sessions.band, 'notfound', 'not found: the band');
  eq(new URLSearchParams(loc.search).get('session'), null, 'the address cleaned');
  has(text(html(U.Picker, { header: false })), 'Session not found · deleted, or made in another browser', 'its text on the start page');
  sessions.band = null;
  // Copy link never carries it
  ok(!U.linkUrl('http://localhost:5173/?backend=mock&session=s-abc', 'v=1').includes('session'), 'Copy link drops session');
  // Troubleshoot: Reset app state keeps sessions; the count line names them
  ok(U.isKeptKey('sclab.session.s-x') && U.isKeptKey('sclab.device'), 'Reset app state keeps the sessions and the device id');
  eq(U.lostLine({ datasets: { n: 1, bytes: 0 }, files: { n: 0, bytes: 0 }, restore: { n: 0, bytes: 0 }, sessions: { n: 2, bytes: 2000 }, other: 0, cache: 0 }), `2${NB}sessions · 1${NB}dataset · 2${NB}KB`, 'its count line: "2 sessions"');
  section('10. delete; ?session=; Copy link; Troubleshoot');
}

// ================================================================ 11. real-backend regressions (Pyodide run, 16f3a75)
{
  const RK = 'sclab.datasetRecords';
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const closeAll = async () => {
    if (datasets.current) {
      await datasets.doUnload([datasets.current.id]);
      await until(() => idle(), 'unloaded');
    }
    datasets.toStartPage();
    sessions.watch();
    await until(() => !sessions.active && !sessions.held, 'closed');
  };

  // a) a dataset opened fresh (the start page's Open: openPending, no prepare) records its steps
  ui.screen = 'picker';
  await dataset.prepare({ kind: 'url', url: 'http://example.test/fresh.h5ad' });
  await U.openPending(null);
  await until(() => idle() && datasets.current?.name === 'fresh', 'opened fresh');
  sessions.watch();
  await until(() => sessions.active, 'a session begins');
  await records.idle();
  await until(() => datasets.current.entry && records.get(datasets.current.entry), 'its entry');
  const fr = datasets.current;
  sessions.watch();
  dataset.summary = { ...dataset.summary, history: [...dataset.summary.history, { step: 'QC', params: { min_genes: 200 }, status: 'success', time: new Date().toISOString() }] };
  sessions.watch();
  eq(records.get(fr.entry).pendingSteps?.steps.map((x) => x.step), ['QC'], 'a fresh open: its step kept for replay');
  eq(records.get(fr.entry).pendingSteps?.from, 'source', 'recorded on the source (no copy yet)');
  ok(sessions.active.last_step?.dataset === fr.entry, 'and the session\'s last step');
  const freshId = sessions.active.id;
  await closeAll();
  ok(records.get(fr.entry).copy, 'closing wrote its copy');
  eq(records.get(fr.entry).pendingSteps, undefined, 'so nothing waits for a replay');

  // b) ?session= at boot: Python busy at first, the front dataset waits for it (no "stored copy is gone")
  const toastsAt = toasts.msgs.length;
  steps.queueHold = 1;
  history.replaceState(null, '', `/?backend=mock&session=${freshId}`);
  await sessions['fromAddress'](freshId);
  eq(ui.screen, 'boot', 'the boot screen');
  await sleep(2500);
  eq([sessions.failure, datasets.current], [null, null], 'nothing fails while Python is busy');
  steps.queueHold = 0;
  await until(() => idle() && !sessions.resuming && sessions.active?.id === freshId && datasets.current?.entry === fr.entry, 'resumed once free');
  eq([sessions.failure, ui.screen], [null, 'workspace'], 'loaded, the workspace');
  ok(!toasts.msgs.slice(toastsAt).some((m) => m.text.startsWith('Loaded ')), 'no "Loaded" toast on Resume');
  await closeAll();

  // c) a second tab: writes nothing (records, copies, the session, Views); Resume here reads them again
  const heldBy = new Map();
  const waiters = [];
  const locks = {
    async request(lname, opts, cb) {
      if (heldBy.has(lname) && opts.ifAvailable) return cb(null);
      if (heldBy.has(lname)) await new Promise((res) => waiters.push(res));
      return new Promise((resolve) => void Promise.resolve(cb({ name: lname })).then(resolve));
    },
    async query() {
      return { held: [...heldBy.keys()].map((n_) => ({ name: n_ })) };
    },
  };
  heldBy.set(U.LOCK_PREFIX + freshId, true);
  const mine = sessions.lock;
  sessions.lock = new U.SessionLock({ locks, channel: null });
  await sessions.resume(freshId);
  await until(() => idle() && datasets.current && sessions.held, 'view only');
  const recsBefore = localStorage.getItem(RK);
  const sessBefore = JSON.stringify((await store.get(freshId)).record);
  dataset.summary = { ...dataset.summary, history: [...dataset.summary.history, { step: 'Leiden', params: {}, status: 'success' }] };
  sessions.watch();
  sessions.tick();
  records.update(fr.entry, { openedAt: Date.now() });
  eq(U.views.pin({}, null), undefined, 'Pin view refused in view only');
  ok(U.views.locked === 'Not available in view only', 'Views say why');
  eq(localStorage.getItem(RK), recsBefore, 'the records not written');
  eq(JSON.stringify((await store.get(freshId)).record), sessBefore, 'the session not written');
  eq(sessions.writing, false, 'no copy written');
  // the other tab writes meanwhile: a step kept for replay, a newer session revision
  const doc = JSON.parse(localStorage.getItem(RK));
  const ent = doc.records.find((e) => e.id === fr.entry);
  ent.pendingSteps = { steps: [{ step: 'PCA', params: {}, status: 'success' }], sclab: '0.5.0', from: 'copy' };
  localStorage.setItem(RK, JSON.stringify(doc));
  const theirs = (await store.get(freshId)).record;
  await store.put({ ...theirs, rev: theirs.rev + 3, name: 'Renamed there', name_auto: false });
  // it closes; this tab resumes here
  heldBy.delete(U.LOCK_PREFIX + freshId);
  waiters.splice(0).forEach((w) => w());
  await until(() => sessions.held?.closed, 'the other tab closed');
  await sessions.resumeHere();
  await until(() => idle() && sessions.active?.id === freshId && datasets.current, 'resumed here');
  eq(sessions.offer?.steps.map((x) => x.step), ['PCA'], 'the other tab\'s steps offered (the records read again)');
  eq(JSON.parse(localStorage.getItem(RK)).records.find((e) => e.id === fr.entry).pendingSteps?.steps.map((x) => x.step), ['PCA'], 'and not overwritten by this tab\'s older records');
  eq([sessions.active.name, sessions.active.rev], ['Renamed there', theirs.rev + 4], 'the session as the other tab saved it (then saved on top)');
  eq([datasets.readOnly, records.frozen, U.views.locked], [false, false, ''], 'writing again');
  await sessions.saveRecord();
  eq((await store.get(freshId)).record.rev, theirs.rev + 5, 'each save one revision on');
  // the sync rule: a write based on an older revision is refused
  await store.put({ ...(await store.get(freshId)).record, rev: theirs.rev + 9, name: 'Elsewhere' });
  await sessions.saveRecord();
  eq((await store.get(freshId)).record.name, 'Elsewhere', 'an older revision does not overwrite a newer one');
  eq(sessions.saveError?.text, 'Not saved · another tab saved this session since', 'it says so');
  sessions.lock = mine;
  section('11. real-backend regressions: fresh open steps, boot wait, take-over, view only writes nothing');
}

// ================================================================ 12. second real-backend run (1efea21)
{
  const RK = 'sclab.datasetRecords';
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const closeAll = async () => {
    if (datasets.current) {
      await datasets.doUnload([datasets.current.id]);
      await until(() => idle(), 'unloaded');
    }
    datasets.toStartPage();
    sessions.watch();
    await until(() => !sessions.active && !sessions.held, 'closed');
  };
  sessions.saveError = null;
  await closeAll();

  // a) a dataset opened in a session: its first copy at once (no step, no idle wait)
  ui.screen = 'picker';
  await dataset.prepare({ kind: 'url', url: 'http://example.test/second.h5ad' });
  await U.openPending(null);
  await until(() => idle() && datasets.current?.name === 'second', 'opened');
  sessions.watch();
  await until(() => sessions.active && datasets.current.entry && records.get(datasets.current.entry), 'its session and entry');
  await records.idle();
  const sr = datasets.current;
  const secondId = sessions.active.id;
  eq(records.get(sr.entry).copy, null, 'no copy right after the open');
  sessions.tick();
  await until(() => !sessions.writing && records.get(sr.entry).copy, 'its first copy at once');
  ok(true, 'the first copy is written at once');
  await closeAll();

  // b) slow copy check (a cold worker's OPFS probe, 3 s): Resume follows the load through, no failure
  const call0 = runtime.backend.call;
  let slow = true;
  runtime.backend.call = async (m, p, o) => {
    if (m === 'snapshot.list' && slow) {
      slow = false;
      await sleep(3000);
    }
    return call0(m, p, o);
  };
  // c) and its UI state goes on the data once the load is over (not during it)
  const apply0 = sessions['applyUi'].bind(sessions);
  const during = [];
  sessions['applyUi'] = async (u, note) => {
    during.push(!!steps.job.dataset || !!datasets.rowLoad || datasets.current?.entry !== sr.entry);
    return apply0(u, note);
  };
  const t0 = toasts.msgs.length;
  await sessions.resume(secondId);
  runtime.backend.call = call0;
  sessions['applyUi'] = apply0;
  eq([sessions.failure, datasets.current?.entry, ui.screen], [null, sr.entry, 'workspace'], 'a slow copy check: resumed, no "not loaded"');
  ok(!slow, 'the check was slow');
  eq(during, [false], 'its UI state applied once, after the load');
  ok(!toasts.msgs.slice(t0).some((m) => /^(Loaded|Switched to) /.test(m.text)), 'no "Loaded" toast');
  await closeAll();

  // d) a session whose front dataset has no copy (a reload before the first one): its source's way, not Retry; the
  //    record is not written while it didn't load; opened again, the session goes on with its steps offered
  const doc = JSON.parse(localStorage.getItem(RK));
  const ent = doc.records.find((e) => e.id === sr.entry);
  ent.copy = null;
  ent.pendingSteps = { steps: [{ step: 'QC', params: { min_genes: 200 }, status: 'success' }], sclab: '0.5.0', from: 'source' };
  localStorage.setItem(RK, JSON.stringify(doc));
  records.load();
  const before = JSON.stringify((await store.get(secondId)).record);
  ui.screen = 'picker';
  await sessions.resume(secondId);
  eq(sessions.failure?.text, "Can't load second · no stored copy", 'no copy: says so');
  eq(sessions.failure?.actions.map((a) => a.label), ['Open source again'], 'its source\'s way, no Retry');
  sessions.watch();
  await sleep(1200);
  eq(JSON.stringify((await store.get(secondId)).record), before, 'the record not written');
  ok(sessions.active?.id === secondId, 'kept while its failure shows');
  sessions.failure.actions[0].run();
  await until(() => dataset.pending, 'the source staged');
  await U.openPending(null);
  await until(() => idle() && datasets.current?.entry === sr.entry && !sessions.failure, 'opened from the source');
  await until(() => sessions.offer, 'its steps offered');
  eq([sessions.active?.id, sessions.offer.from], [secondId, 'source'], 'the same session goes on');
  sessions.watch();
  eq(sessions.offerView?.text, 'Opened from the source · 1\u00a0step to replay', 'the banner');
  await closeAll();
  section('12. load followed through (slow check), first copy at once, no-copy Resume, UI after the load');
}

// ================================================================ 13. third real-backend run (a69e757)
{
  const RK = 'sclab.datasetRecords';
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const closeAll = async () => {
    if (datasets.current) {
      await datasets.doUnload([datasets.current.id]);
      await until(() => idle(), 'unloaded');
    }
    datasets.toStartPage();
    sessions.watch();
    await until(() => !sessions.active && !sessions.held, 'closed');
  };
  await closeAll();
  const sid = sessions.all.find((x) => x.name !== 'Elsewhere' && x.front && records.get(x.front)?.copy)?.id;
  ok(sid, 'a session with a stored copy');
  const front = sessions.all.find((x) => x.id === sid).front;
  const fname = records.get(front).name;
  const setEntry = (patch) => {
    const doc = JSON.parse(localStorage.getItem(RK));
    Object.assign(doc.records.find((e) => e.id === front), patch);
    localStorage.setItem(RK, JSON.stringify(doc));
    records.load();
  };
  const pick0 = datasets.pickFile;
  let chooser = 0;
  let next = null;
  datasets.pickFile = async () => (chooser++, next);

  // a) a lost copy of a picked local file: Locate file… (never "Open source again", which can't reopen it)
  setEntry({ copyLost: true, source: { kind: 'file', label: `${fname}.h5ad`, bytes: 1234 } });
  ui.screen = 'picker';
  await sessions.resume(sid);
  eq(sessions.failure?.text, `Can't load ${fname} · its stored copy is gone`, 'a lost copy: says so');
  eq(sessions.failure?.actions[0].label, 'Locate file…', 'a picked file: Locate file…');
  // b) right after the failed Resume its row's Delete… works
  ok(!sessions.openHere(sid), 'not open here (Delete… on)');
  sessions.askDelete([sid]);
  ok(sessions.deleting?.ids.includes(sid), 'Delete… asks');
  sessions.deleting = null;
  // c) each way out acts: the chooser; closed, nothing; another file asks; the same file opens into the session
  next = null;
  await sessions.failure.actions[0].run();
  await sleep(50);
  eq(chooser, 1, 'Locate file… opens the chooser');
  const t0 = toasts.msgs.length;
  next = new File([new Uint8Array(99)], 'other.h5ad');
  sessions.failure.actions[0].run();
  await until(() => toasts.msgs.length > t0, 'another file');
  eq(toasts.msgs.at(-1).text, 'This file differs from the original · use it anyway?', 'another file asks first');
  eq(toasts.msgs.at(-1).act?.label, 'Use it', 'with Use it');
  next = new File([new Uint8Array(1234)], `${fname}.h5ad`);
  sessions.failure.actions[0].run();
  await until(() => dataset.pending, 'the file staged');
  await U.openPending(null);
  await until(() => idle() && datasets.current?.entry === front && !sessions.failure, 'opened into the session');
  eq([sessions.active?.id, ui.screen], [sid, 'workspace'], 'the session goes on');
  await closeAll();

  // d) no source known: Open… opens the chooser too
  setEntry({ copyLost: true, source: null });
  await sessions.resume(sid);
  eq(sessions.failure?.actions[0].label, 'Open…', 'no source: Open…');
  next = null;
  const c0 = chooser;
  sessions.failure.actions[0].run();
  await sleep(50);
  eq(chooser, c0 + 1, 'Open… opens the chooser');
  sessions.failure = null;
  sessions.watch();
  datasets.pickFile = pick0;
  section('13. a lost copy of a picked file: Locate file…, every way out acts, Delete… after a failed Resume');
}

// ================================================================ 14. the recipe from the source (fourth run, 17a24ae)
{
  const RK = 'sclab.datasetRecords';
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const closeAll = async () => {
    if (datasets.current) {
      await datasets.doUnload([datasets.current.id]);
      await until(() => idle(), 'unloaded');
    }
    datasets.toStartPage();
    sessions.watch();
    await until(() => !sessions.active && !sessions.held, 'closed');
  };
  await closeAll();
  const sid = sessions.all.find((x) => x.front && records.get(x.front)?.copy && !records.get(x.front)?.copyLost)?.id;
  ok(sid, 'a session whose front has a copy');
  const front = sessions.all.find((x) => x.id === sid).front;
  const fname = records.get(front).name;
  const setEntry = (patch) => {
    const doc = JSON.parse(localStorage.getItem(RK));
    Object.assign(doc.records.find((e) => e.id === front), patch);
    localStorage.setItem(RK, JSON.stringify(doc));
    records.load();
  };
  const step = (name, k) => ({ step: name, params: {}, status: 'success', time: new Date(Date.now() - (5 - k) * 60_000).toISOString() });
  const pick0 = datasets.pickFile;
  datasets.pickFile = async () => new File([new Uint8Array(1234)], `${fname}.h5ad`);

  // a) a lost copy: one step baked into it, one pending; Locate file… offers both, in order, from the source
  setEntry({ copyLost: true, source: { kind: 'file', label: `${fname}.h5ad`, bytes: 1234 }, sourceSteps: { steps: [step('PCA', 1)], sclab: '0.5.0' }, pendingSteps: { steps: [step('Neighbors', 2)], sclab: '0.5.0', from: 'copy' } });
  ui.screen = 'picker';
  await sessions.resume(sid);
  eq(sessions.failure?.actions[0].label, 'Locate file…', 'Locate file…');
  sessions.failure.actions[0].run();
  await until(() => dataset.pending, 'staged');
  await U.openPending(null);
  await until(() => idle() && datasets.current?.entry === front && sessions.offer, 'opened, offered');
  eq(sessions.offer.steps.map((x) => x.step), ['PCA', 'Neighbors'], 'the copy\'s step and the pending one, in order');
  eq(sessions.offer.from, 'source', 'from the source');
  sessions.watch();
  eq(sessions.offerView?.text, 'Opened from the source · 2\u00a0steps to replay', 'Opened from the source · 2 steps');
  eq(records.get(front).pendingSteps?.steps.map((x) => x.step), ['PCA', 'Neighbors'], 'kept: the whole recipe');
  sessions.tick();
  await sleep(50);
  ok(!sessions.writing, 'no first copy while the steps are offered');

  // b) Discard clears them (recipe too); Undo brings them back
  sessions.discard();
  sessions.watch();
  eq([records.get(front).pendingSteps, records.get(front).sourceSteps], [undefined, undefined], 'Discard clears the steps and the recipe');
  toasts.msgs.at(-1).act.run();
  sessions.watch();
  eq(records.get(front).pendingSteps?.steps.length, 2, 'Undo brings them back');
  // c) replayed (the mock's replay leaves History as it is: its entries land as a replay's do), then a copy: the
  //    recipe keeps every step, nothing pending
  sessions.offer = null;
  sessions['replaying'] = true;
  dataset.summary = { ...dataset.summary, history: [...dataset.summary.history, step('PCA', 1), step('Neighbors', 2)] };
  sessions.watch();
  sessions['replaying'] = false;
  sessions.watch();
  eq(records.get(front).pendingSteps?.steps.map((x) => x.step), ['PCA', 'Neighbors'], 'replayed: pending on the source');
  await sessions.copy(datasets.current, true);
  eq(records.get(front).pendingSteps, undefined, 'a copy: nothing pending');
  eq(records.get(front).sourceSteps?.steps.map((x) => x.step), ['PCA', 'Neighbors'], 'the recipe keeps them');
  await closeAll();

  // d) steps that can't be offered (recorded on the source, loaded from a copy): kept untouched, and said
  const kept = { steps: [step('Leiden', 3)], sclab: '0.5.0', from: 'source' };
  setEntry({ pendingSteps: kept });
  const t0 = toasts.msgs.length;
  await sessions.resume(sid);
  await until(() => idle() && datasets.current?.entry === front, 'resumed from the copy');
  eq(sessions.offer, null, 'no offer');
  ok(toasts.msgs.slice(t0).some((m) => m.text === 'Steps not replayed · recorded on other data'), 'Steps not replayed · …');
  sessions.watch();
  await sleep(50);
  sessions.watch();
  eq(JSON.stringify(records.get(front).pendingSteps), JSON.stringify(kept), 'the recorded steps left intact');
  datasets.pickFile = pick0;
  await closeAll();
  section('14. the recipe from the source: lost copy offers the copy\'s and pending steps; kept when not offered; Discard');
}

// ================================================================ 15. before merge (fifth run, a8370e1)
{
  const RK = 'sclab.datasetRecords';
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const closeAll = async () => {
    if (datasets.current) {
      await datasets.doUnload([datasets.current.id]);
      await until(() => idle(), 'unloaded');
    }
    datasets.toStartPage();
    sessions.watch();
    await until(() => !sessions.active && !sessions.held, 'closed');
  };
  await closeAll();
  const sid = sessions.all.find((x) => x.front && records.get(x.front)?.copy && !records.get(x.front)?.copyLost)?.id;
  const front = sessions.all.find((x) => x.id === sid).front;
  const fname = records.get(front).name;
  const setEntry = (patch) => {
    const doc = JSON.parse(localStorage.getItem(RK));
    Object.assign(doc.records.find((e) => e.id === front), patch);
    localStorage.setItem(RK, JSON.stringify(doc));
    records.load();
  };
  const step = (name, k) => ({ step: name, params: {}, status: 'success', time: new Date(Date.now() - (5 - k) * 60_000).toISOString() });
  const pick0 = datasets.pickFile;
  datasets.pickFile = async () => new File([new Uint8Array(1234)], `${fname}.h5ad`);
  const located = async () => {
    setEntry({ copyLost: true, source: { kind: 'file', label: `${fname}.h5ad`, bytes: 1234 }, sourceSteps: { steps: [step('PCA', 1)], sclab: '0.5.0' }, pendingSteps: undefined });
    ui.screen = 'picker';
    await sessions.resume(sid);
    sessions.failure.actions[0].run();
    await until(() => dataset.pending, 'staged');
    await U.openPending(null);
    await until(() => idle() && datasets.current?.entry === front && sessions.offer, 'opened, offered');
    sessions.watch();
  };

  // a) Discard of a from-source offer: the data as opened is the state, its copy at once (no 180 s gap)
  await located();
  let was = JSON.stringify(records.get(front).copy);
  const written = () => !sessions.writing && JSON.stringify(records.get(front).copy) !== was && records.get(front).copy && !records.get(front).copyLost;
  sessions['lastCopy'].set(datasets.current.id, Date.now()); // a copy just written: the gap would hold it back
  sessions.discard();
  sessions.watch();
  sessions.tick();
  await until(written, 'a copy after Discard');
  ok(true, 'Discard: a copy at once');
  await closeAll();

  // b) a new step instead of Replay drops the offer: that data has no copy either, one at once
  await located();
  was = JSON.stringify(records.get(front).copy);
  sessions.tick();
  await sleep(50);
  ok(!written() && !sessions.writing, 'none while offered');
  dataset.summary = { ...dataset.summary, history: [...dataset.summary.history, step('Leiden', 4)] };
  sessions.watch();
  eq(sessions.offer, null, 'a new step drops the offer');
  sessions['lastInput'] = Date.now(); // input just now: idle would wait
  sessions.tick();
  await until(written, 'a copy after the step');
  ok(true, 'a dropped offer: a copy at once');

  // c) restored settings the data lacks fall back quietly (no warning toast)
  const t0 = toasts.msgs.length;
  await sessions['applyUi']({ values: {}, step: null, inspector: '', main: null, tabs: [{ k: 'plot', s: { color: 'no_such_column' } }], tab: 0 }, true);
  ok(!toasts.msgs.slice(t0).some((m) => m.kind === 'warning' || /Not in this dataset/.test(m.text)), 'no "Not in this dataset" warning');
  datasets.pickFile = pick0;
  await closeAll();
  section('15. a copy at once after Discard or a dropped from-source offer; missing restored columns quiet');
}

// ================================================================ 16. filter cards not kept; "Unsaved changes" not beside "Session saved"
{
  const closeAll = async () => {
    if (datasets.current) {
      await datasets.doUnload([datasets.current.id]);
      await until(() => idle(), 'unloaded');
    }
    datasets.toStartPage();
    sessions.watch();
    await until(() => !sessions.active && !sessions.held, 'closed');
  };
  sessions.saveError = null;
  await closeAll();
  ui.screen = 'picker';
  await dataset.prepare({ kind: 'url', url: 'http://example.test/filters.h5ad' });
  await U.openPending(null);
  await until(() => idle() && datasets.current?.name === 'filters', 'opened');
  sessions.watch();
  await until(() => sessions.active && datasets.current.entry && records.get(datasets.current.entry), 'its session and entry');
  await records.idle();
  const entry = datasets.current.entry;
  const sid = sessions.active.id;

  const cat = selection.columns.find((c) => c.t === 'cat').name;
  const num = selection.columns.find((c) => c.t === 'num').name;
  selection.fetch(plotData.dataId(), [cat, num]);
  await until(() => selection.dataOf(cat) && selection.dataOf(num), 'the columns read');
  const value = selection.dataOf(cat).categories[0];
  const [lo, hi] = selection.dataOf(num).range;
  const cards = [{ column: cat, t: 'cat', values: [value], open: true }, { column: num, t: 'num', lo, hi, open: false, init: [lo, hi] }];
  selection.replace(cards, []);
  ok(selection.current?.count > 0, 'cells selected before closing');
  await sessions.saveRecord();
  const raw = () => sessions['mockMem'].getItem(`sclab.session.${sid}`);
  ok(!raw().includes('"filters":'), 'no filter cards written');
  await closeAll();
  // a record from before: it holds filter cards. A new page has no selection.
  selection.clear();
  const old = (await sessions.store.get(sid)).record;
  await sessions.store.put({ ...old, ui: { ...old.ui, [entry]: { ...old.ui[entry], filters: cards } } });
  ok(raw().includes('"filters":'), 'a stored record with filter cards');
  await sessions.resume(sid);
  await until(() => idle() && !sessions.resuming && datasets.current?.entry === entry, 'resumed');
  eq([selection.live, selection.current, sessions.failure], [null, null, null], 'an empty selection, no cards, no error');
  ok(!raw().includes('"filters":'), 'gone at the next save');

  // the export state: "Unsaved changes" not while the session is saved
  sessions.watch();
  dataset.summary = { ...dataset.summary, history: [...dataset.summary.history, { step: 'PCA', params: {}, status: 'success' }] };
  const cur = datasets.current;
  eq(datasets.editOf(cur), 'Modified', 'changed since opened');
  await dp.refresh();
  const row = () => dp.rows.find((r) => r.e.id === entry);
  const menu = () => text(html(U.DatasetMenu));
  ok(sessions.showsSaved && /^Session saved/.test(sessions.saveLine(Date.now())), 'the top bar says saved');
  eq([datasets.rowLine(cur).status, datasets.rowLine(cur).amber], ['', false], 'the switcher row: the shape alone');
  ok(!menu().includes('Unsaved changes') && !/ · *(Open dataset|$)/.test(menu()), `the switcher: no text, no dot left over (${menu()})`);
  eq([row().unsavedShown, row().unsaved], [false, true], 'the Datasets row: not said; the warnings still know');
  ui.section = 'datasets';
  hasnt(text(html(U.DatasetsPage)), 'Unsaved changes', 'nor on the Datasets page');
  // not saved: it says so again
  sessions.saveError = { text: 'Not saved · x', action: { label: 'Retry', run() {} }, room: false };
  eq(sessions.saveLine(Date.now()), 'Session not saved', 'the top bar: not saved');
  eq([datasets.rowLine(cur).status, datasets.rowLine(cur).amber, row().unsavedShown], ['Unsaved changes', true, true], 'the row says "Unsaved changes"');
  has(menu(), 'Unsaved changes', 'in the switcher');
  has(text(html(U.DatasetsPage)), 'Unsaved changes', 'and on the Datasets page');
  sessions.saveError = null;
  ui.section = 'analyze';
  await closeAll();
  section('16. filter cards not kept; "Unsaved changes" not beside "Session saved"');
}

// ================================================================ 17. a saved plot tab stays one tab through Replay (and Discard)
{
  const closeAll = async () => {
    if (datasets.current) {
      await datasets.doUnload([datasets.current.id]);
      await until(() => idle(), 'unloaded');
    }
    datasets.toStartPage();
    sessions.watch();
    await until(() => !sessions.active && !sessions.held, 'closed');
  };
  sessions.saveError = null;
  await closeAll();
  ui.screen = 'picker';
  await dataset.prepare({ kind: 'url', url: 'http://example.test/tabs.h5ad' });
  await U.openPending(null);
  await until(() => idle() && datasets.current?.name === 'tabs', 'opened');
  sessions.watch();
  await until(() => sessions.active && datasets.current.entry && records.get(datasets.current.entry), 'its session and entry');
  await records.idle();
  const entry = datasets.current.entry;
  const sid = sessions.active.id;
  sessions.tick();
  await until(() => !sessions.writing && records.get(entry).copy, 'its first copy');
  // a Gene plot tab, saved; then Preprocess-like steps since the last save
  plots.openGenes({ gene: 'CD3E', x: 'leiden' });
  await sessions.saveRecord();
  const savedTabs = async () => (await sessions.store.get(sid)).record.ui[entry]?.tabs ?? [];
  eq((await savedTabs()).length, 1, 'one tab saved');
  const genesTabs = () => plots.tabs.filter((t) => t.kind === 'genes').length;
  const resumeWithSteps = async () => {
    await closeAll();
    records.update(entry, { pendingSteps: { steps: [{ step: 'Neighbors', params: {}, status: 'success' }], sclab: '0.0.1' } });
    await sessions.resume(sid);
    await until(() => idle() && !sessions.resuming && datasets.current?.entry === entry && sessions.offer, 'resumed, its steps offered');
    eq(genesTabs(), 1, 'resumed: the one tab');
  };
  for (const round of [1, 2]) {
    await resumeWithSteps();
    await sessions.replay();
    await until(() => idle() && !sessions.replaying, 'replayed');
    eq([sessions.offer, genesTabs()], [null, 1], `Replay ${round}: still one tab`);
    await sessions.saveRecord();
    eq((await savedTabs()).length, 1, `Replay ${round}: one tab saved`);
  }
  await resumeWithSteps();
  sessions.discard();
  await until(() => idle(), 'discarded');
  eq([sessions.offer, genesTabs()], [null, 1], 'Discard: still one tab');
  await sessions.saveRecord();
  eq((await savedTabs()).length, 1, 'Discard: one tab saved');
  // a copy after a step that dropped cells: the start page row shows the shape saved (not the one opened)
  const [, nv] = records.get(entry).shape;
  dataset.summary = { ...dataset.summary, n_obs: 225, history: [...dataset.summary.history, { step: 'filter_rows', params: {}, status: 'success' }] };
  sessions.watch();
  await sessions.copyNow();
  eq(records.get(entry).shape, [225, nv], 'the entry: the shape its copy holds');
  eq(U.dataText(sessions.all.find((x) => x.id === sid), sessions.shown).text, `225 × ${nv.toLocaleString('en-US')}`, 'the Recent sessions row: that shape');
  // the second application replaces the first one's tabs even when they came out differently (a column the replay
  // made was missing at first); a list holding a tab twice (saved by the old bug) opens it once
  const tab = (x) => ({ kind: 'genes', ...plots.genesTab({ gene: 'CD3E', x }), fitHand: true });
  plots.tabs = [];
  plots.current = 'main';
  const other = plots.openGenes({ gene: 'CD3E', x: 'n_genes' }, true);
  const firstApply = plots.restoreTabs([tab(undefined)], 0);
  const again = plots.restoreTabs([tab('leiden')], 0, firstApply);
  eq([plots.tabs.map((t) => t.id), plots.current], [[other, ...again], again[0]], 'replaced in place, in view');
  plots.tabs = [];
  plots.restoreTabs([tab('leiden'), tab('leiden')], 'main');
  eq(plots.tabs.length, 1, 'a tab twice in a saved list: once');
  await closeAll();
  section('17. a saved plot tab stays one tab through Replay (and Discard)');
}

// ================================================================ 18. view only until Layer roles: no copy, no "Not saved"
{
  const closeAll = async () => {
    if (datasets.current) {
      await datasets.doUnload([datasets.current.id]);
      await until(() => idle(), 'unloaded');
    }
    datasets.toStartPage();
    sessions.watch();
    await until(() => !sessions.active && !sessions.held, 'closed');
  };
  await closeAll();
  sessions.saveError = null;
  ui.screen = 'picker';
  await dataset.prepare({ kind: 'url', url: 'http://example.test/unnamed.h5ad' });
  dataset.pending.expression = { ...dataset.pending.expression, analyze: null };
  await U.openPending(null);
  await until(() => idle() && datasets.current?.name === 'unnamed' && datasets.current.entry, 'opened view only');
  sessions.watch();
  await until(() => sessions.active, 'its session');
  await records.idle();
  eq([dataset.rolesPending, !!dataset.lazy], [true, false], 'an .h5ad waiting for its layer roles (not a lazy Zarr)');
  const cur = datasets.current;
  const said = toasts.msgs.length;
  // as long after as the idle copy waits
  const clock = sessions.clock;
  sessions.clock = () => clock() + 10 * SESSION_TIMING.COPY_GAP_MS;
  sessions.tick();
  await new Promise((r) => setTimeout(r, 30));
  await sessions.copyNow();
  eq([cur.copy, sessions.saveError, sessions.saveState, toasts.msgs.slice(said).map((m) => m.text)], [null, null, 'saved', []], 'no copy tried: nothing says Not saved');
  eq(datasets.copyDirty(cur), false, 'nothing to write');
  // Unload: no copy to write first, so nothing stops it
  await datasets.doUnload([cur.id]);
  await until(() => idle(), 'unloaded');
  eq([datasets.current, toasts.msgs.slice(said).filter((m) => /Can't unload/.test(m.text)).length], [undefined, 0], 'unloads');
  sessions.clock = clock;

  // its layer roles set: the first copy at once
  await closeAll();
  ui.screen = 'picker';
  await dataset.prepare({ kind: 'url', url: 'http://example.test/unnamed2.h5ad' });
  dataset.pending.expression = { ...dataset.pending.expression, analyze: null };
  await U.openPending(null);
  await until(() => idle() && datasets.current?.name === 'unnamed2' && datasets.current.entry, 'opened view only');
  sessions.watch();
  await until(() => sessions.active, 'its session');
  await records.idle();
  sessions.tick();
  const rolesItem = steps.items.find((i) => i.step.name === 'set_layer_roles');
  steps.pick(rolesItem.key);
  await until(() => !!steps.panels[rolesItem.key], 'Layer roles panel');
  steps.setValue(rolesItem.key, 'roles', { lc: 'lognorm', c: 'counts' });
  steps.setValue(rolesItem.key, 'analyze', 'lc');
  eq(await steps.run(rolesItem.key), true, 'Apply');
  await until(() => idle(), 'applied');
  eq(dataset.rolesPending, false, 'no longer view only');
  sessions.tick();
  await until(() => datasets.current.copy != null, 'its first copy, without waiting for the app to be idle');
  eq(sessions.saveError, null, 'saved');
  await closeAll();
  section('18. view only until Layer roles: no copy, no "Not saved"');
}

console.log(`sessions: ${n} checks passed`);
process.exit(0);
