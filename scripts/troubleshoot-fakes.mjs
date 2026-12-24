// Fake browser storage for the Troubleshoot tests (scripts/test-troubleshoot*.mjs): localStorage, Cache Storage, OPFS,
// IndexedDB and service worker registrations, holding synthetic entries only.

export function fakeStorage(init = {}) {
  const m = new Map(Object.entries(init));
  return {
    get length() {
      return m.size;
    },
    key: (i) => [...m.keys()][i] ?? null,
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, String(v)),
    removeItem: (k) => void m.delete(k),
    keys: () => [...m.keys()].sort(),
  };
}

/** Cache Storage: {cacheName: [byte counts]} */
export function fakeCaches(init = {}) {
  const m = new Map(Object.entries(init));
  return {
    keys: async () => [...m.keys()],
    delete: async (n) => m.delete(n),
    open: async (n) => ({
      keys: async () => (m.get(n) ?? []).map((_, i) => ({ url: `https://app.test/${i}` })),
      match: async (req) => new Response(null, { headers: { 'x-sclab-bytes': String(m.get(n)[Number(req.url.split('/').pop())]) } }),
    }),
    names: () => [...m.keys()].sort(),
  };
}

const notFound = () => Object.assign(new Error('not found'), { name: 'NotFoundError' });

/** A folder: {name: size | string (text) | {folder}}. `locked`: name -> how many removeEntry calls fail first. */
export function fakeDir(tree, locked = {}, log = []) {
  const handle = (v) =>
    typeof v === 'object'
      ? fakeDir(v, locked, log)
      : {
          kind: 'file',
          getFile: async () => (typeof v === 'string' ? new Blob([v]) : { size: v, text: async () => '' }),
        };
  return {
    kind: 'directory',
    tree,
    async *entries() {
      for (const [k, v] of Object.entries(tree)) yield [k, handle(v)];
    },
    async getDirectoryHandle(n) {
      if (typeof tree[n] !== 'object') throw notFound();
      return handle(tree[n]);
    },
    async getFileHandle(n) {
      if (tree[n] === undefined) throw notFound();
      return handle(tree[n]);
    },
    async removeEntry(n) {
      if (locked[n] > 0) {
        locked[n]--;
        throw Object.assign(new Error('locked'), { name: 'NoModificationAllowedError' });
      }
      log.push(`opfs ${n}`);
      delete tree[n];
    },
  };
}

export function fakeIdb(names, log = []) {
  const set = new Set(names);
  return {
    databases: async () => [...set].map((name) => ({ name })),
    deleteDatabase(name) {
      const req = {};
      queueMicrotask(() => {
        set.delete(name);
        log.push(`idb ${name}`);
        req.onsuccess?.();
      });
      return req;
    },
    names: () => [...set].sort(),
  };
}

export function fakeSw(urls, log = []) {
  let regs = urls.map((scriptURL) => ({
    active: { scriptURL },
    async unregister() {
      regs = regs.filter((r) => r !== this);
      log.push(`sw ${scriptURL}`);
      return true;
    },
  }));
  return { getRegistrations: async () => [...regs], urls: () => regs.map((r) => r.active.scriptURL) };
}

/** Synthetic storage of the app, next to another app's on the same origin. */
export function fakeEnv({ locked = {}, log = [] } = {}) {
  const local = fakeStorage({
    'sclab.theme': 'indigo',
    'sclab.tips.seen': '[]',
    'sclab.tips.off': '1',
    'sclab-web:preview': '{}',
    'sclab-web:packages-at-startup': '["x"]',
    'sclab-web:server-setup': '{}',
    'sclab.filesPage': '{}',
    'sclab.detMethods': '{}',
    'sclab.useR': '1',
    'sclab.organisms.active': '[]',
    'sclab.geneInfoNote.hidden': '[]',
    'sclab.versionDismissed': '1',
    'sclab-web.workflows.ref': 'mine',
    'sclab-web:kernel-connection': '{"url":"http://localhost:8888/","token":"t"}',
    'sclab.s3.buckets': '[]',
    'sclab.s3.recent': '[]',
    'sclab.s3.secrets': '{}',
    'sclab-web.workflow:mine': '{}',
    'sclab-web.workflows.order': '["mine"]',
    'sclab.genomes.v1': '{}',
    'sclab.genomes.v2': '{}',
    'sclab.genomes.organisms': '{}',
    'sclab.geneShortcuts': '[]',
    'sclab.persistAsked': '1',
    'sclab.viewer.views.abc': '[]',
    'jupyterlab-theme': 'dark',
  });
  const session = fakeStorage({ 'sclab-web:kernel:http://localhost:8888/': 'k1', 'sclab-web.debug': '{}', 'sclab-web.queue.dropped': '2', other: '1' });
  const tree = {
    'sclab-files': { 'index.json': JSON.stringify({ version: 1, files: Array.from({ length: 12 }, (_, i) => ({ sha256: `${i}` })), trash: [] }), aaa: { 'markers.csv': 4_000_000 } },
    'sclab-datasets': { 'd1.h5ad': 500_000_000, 'd2.h5ad': 400_000_000, 'd3.h5ad': 100_000_000, '.probe': 0 },
    'sclab-restore-points': { 'r1.h5ad': 200_000_000 },
    'sclab-start-over': { 's1.h5': 1000 },
    'other-app': { 'keep.bin': 5 },
  };
  const env = {
    caches: fakeCaches({ 'sclab-runtime-v1': [40_000_000, 14_000_000], 'other-cache': [9] }),
    opfs: async () => fakeDir(tree, locked, log),
    idb: fakeIdb(['sclab-x', 'JupyterLite Storage'], log),
    sw: fakeSw(['https://app.test/coi-serviceworker.min.js', 'https://app.test/other/sw.js'], log),
    local,
    session,
    reload: () => log.push('reload'),
    wait: async () => {},
  };
  return { env, tree, log, locked };
}
