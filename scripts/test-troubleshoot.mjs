// Settings › Troubleshoot's resets (src/lib/troubleshoot.ts, docs/contracts/troubleshoot.md) over fake browser storage,
// in node: what each deletes and keeps, the sizes Reset app data lists, a file still held, and Clear engine cache's
// deletion (runtimeCache.clearStored, as Settings › Storage).
//
//   node scripts/test-troubleshoot.mjs
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fakeEnv } from './troubleshoot-fakes.mjs';

const lib = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'src/lib');
const T = await import(pathToFileURL(join(lib, 'troubleshoot.ts')).href);
const { clearStored } = await import(pathToFileURL(join(lib, 'backend/pyodide/runtimeCache.ts')).href);

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const text = (s) => s.replace(/\u00a0/g, ' ');

const KEPT = [
  'jupyterlab-theme',
  'sclab-web.workflow:mine',
  'sclab-web.workflows.order',
  'sclab-web:kernel-connection',
  'sclab.geneShortcuts',
  'sclab.genomes.organisms',
  'sclab.genomes.v1',
  'sclab.genomes.v2',
  'sclab.persistAsked',
  'sclab.s3.buckets',
  'sclab.s3.recent',
  'sclab.s3.secrets',
  'sclab.viewer.views.abc',
];
const OPFS = ['other-app', 'sclab-datasets', 'sclab-files', 'sclab-restore-points', 'sclab-start-over'];

// --- Clear engine cache: the app's caches only
{
  const { env, tree, log } = fakeEnv();
  await clearStored(env.caches);
  eq(env.caches.names(), ['other-cache'], 'engine: its caches go, another app keeps its own');
  eq(Object.keys(tree).sort(), OPFS, 'engine: OPFS untouched');
  eq(env.local.length, 26, 'engine: localStorage untouched');
  eq(log, [], 'engine: nothing else, no reload');
}

// --- Reset app state
{
  const { env, tree, log } = fakeEnv();
  await T.resetState(env);
  eq(env.local.keys(), KEPT, 'state: preferences go; user content, connections and tokens stay');
  eq(env.session.keys(), ['other', 'sclab-web:kernel:http://localhost:8888/'], "state: sessionStorage keeps this tab's kernel");
  eq(env.sw.urls(), ['https://app.test/other/sw.js'], "state: only the app's service worker is unregistered");
  eq(env.caches.names(), ['other-cache', 'sclab-runtime-v1'], 'state: engine cache kept');
  eq(Object.keys(tree).sort(), OPFS, 'state: datasets, files, restore points kept');
  eq(env.idb.names(), ['JupyterLite Storage', 'sclab-x'], 'state: IndexedDB untouched');
  eq(log, ['sw https://app.test/coi-serviceworker.min.js', 'reload'], 'state: then a reload');
}
{
  const { env, log } = fakeEnv();
  env.sw = { getRegistrations: async () => Promise.reject(new Error('no')) };
  await T.resetState(env);
  eq([env.local.getItem('sclab.theme'), log.at(-1)], [null, 'reload'], 'state: a failing step stops nothing');
}

// --- what is stored
{
  const { env } = fakeEnv();
  const s = await T.measureStored(env);
  eq([s.datasets, s.restore, s.cache, s.other], [{ n: 3, bytes: 1_000_000_000 }, { n: 1, bytes: 200_000_000 }, 54_000_000, 1000], 'measure: datasets, restore points, engine cache, the rest');
  eq([s.files.n, s.files.bytes], [12, 4_000_000], "measure: files counted by the library's index");
  eq(text(T.lostLine(s)), '3 datasets · 12 files · 1 restore point · 1.3 GB', 'measure: the line');
  eq(text(T.lostLine(s, 5)), '5 datasets · 12 files · 1 restore point · 1.3 GB', 'measure: datasets open without a copy count');
  eq(T.lostRows(s).map((r) => r.map(text)), [['Datasets', '1.0 GB'], ['Files', '4 MB'], ['Restore points', '200 MB'], ['Engine cache', '54 MB']], 'measure: rows');
  const none = await T.measureStored({ opfs: null, caches: null });
  eq([T.lostLine(none), T.lostRows(none)], ['Nothing stored', []], 'measure: a browser without storage');
}

// --- Reset app data
{
  const { env, tree, log } = fakeEnv({ locked: { 'sclab-datasets': 2 } });
  eq(await T.wipeData(env), [], 'data: all deleted (a file held for a moment is tried again)');
  eq(Object.keys(tree), ['other-app'], "data: the app's OPFS folders go");
  eq(env.caches.names(), ['other-cache'], 'data: engine cache');
  eq(env.idb.names(), ['JupyterLite Storage'], "data: the app's databases");
  eq(env.sw.urls(), ['https://app.test/other/sw.js'], 'data: service worker');
  eq(env.local.keys(), ['jupyterlab-theme'], "data: every app key; another app's stay");
  eq(env.session.keys(), ['other'], 'data: sessionStorage');
  eq(log.at(-1), 'reload', 'data: then a reload');
}
{
  const { env, tree, log } = fakeEnv({ locked: { 'sclab-files': 99 } });
  eq(await T.wipeData(env), ['OPFS'], 'data: a file held by another tab is reported');
  eq(Object.keys(tree).sort(), ['other-app', 'sclab-files'], 'data: the rest still goes');
  eq(log.includes('reload'), false, 'data: no reload while something is left');
}
{
  const { env, log } = fakeEnv();
  Object.assign(env, { caches: null, opfs: null, idb: null, sw: null, session: null });
  eq([await T.wipeData(env), log], [[], ['reload']], 'data: missing APIs are skipped');
}

console.log(`troubleshoot: ${n} checks passed`);
