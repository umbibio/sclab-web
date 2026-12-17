// src/lib/examples.ts in node with fetch mocks: demo/demo.json fetched under the base, no-cache; its entries (malformed
// ones left out); [] on a missing file, an error status, a network error, junk; the URL of an example's file.
//
//   node scripts/test-examples.mjs
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'examples-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  build: { outDir: out, emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/examples.entry.ts'), formats: ['es'], fileName: 'examples' } },
});
const { loadExamples, exampleUrl, demoBaseUrl } = await import(pathToFileURL(join(out, 'examples.js')).href);
rmSync(out, { recursive: true, force: true });

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};

const BASE = 'https://pages.example.test/o/r/branch/pages/index.html';
const good = { id: 'pbmc3k', name: 'PBMC 3k', file: 'pbmc3k.h5ad', cells: 2700, genes: 32738, bytes: 7756062, sha256: 'a'.repeat(64), source: '10x Genomics', source_url: 'https://example.test/x.tar.gz', license: 'CC BY 4.0', license_url: 'https://creativecommons.org/licenses/by/4.0/', citation: 'Synthetic.' };
const calls = [];
const mock = (impl) => async (url, init) => {
  calls.push({ url, init });
  return impl(url, init);
};
const json = (body, status = 200) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

// the list, fetched under the base, no-cache
let got = await loadExamples({ base: BASE, fetch: mock(() => json([good])) });
eq(got, [good], 'the entries');
eq(calls.at(-1), { url: 'https://pages.example.test/o/r/branch/pages/demo/demo.json', init: { cache: 'no-cache' } }, 'demo/demo.json under the base, no-cache');

// a base that is a folder, and one for a pinned copy
await loadExamples({ base: 'https://h.test/app/', fetch: mock(() => json([])) });
eq(calls.at(-1).url, 'https://h.test/app/demo/demo.json', 'a folder base');
await loadExamples({ base: 'https://h.test/o/r/tag/pages-v1/index.html', fetch: mock(() => json([])) });
eq(calls.at(-1).url, 'https://h.test/o/r/tag/pages-v1/demo/demo.json', 'a pinned copy reads its own demo/');

// malformed entries left out
const bad = [
  { ...good, id: '' },
  { ...good, file: '../x.h5ad' },
  { ...good, file: 'a/b.h5ad' },
  { ...good, cells: '2700' },
  { ...good, genes: -1 },
  { ...good, sha256: 'xyz' },
  { ...good, license: undefined },
  { ...good, source: '' },
  null,
  'pbmc3k',
];
got = await loadExamples({ base: BASE, fetch: mock(() => json([...bad, good])) });
eq(got, [good], 'malformed entries left out');

// [] on any failure
for (const [what, impl] of [
  ['404', () => json('not found', 404)],
  ['500', () => json([good], 500)],
  ['a network error', () => Promise.reject(new TypeError('Failed to fetch'))],
  ['not JSON', () => json('<!doctype html>')],
  ['not a list', () => json({ datasets: [good] })],
  ['null', () => json('null')],
])
  eq(await loadExamples({ base: BASE, fetch: mock(impl) }), [], `[] on ${what}`);
eq(await loadExamples({ base: 'not a url', fetch: mock(() => json([good])) }), [], '[] on a bad base');
// no document in node: no base, []
eq(await loadExamples({ fetch: mock(() => json([good])) }), [], '[] without a document or base');
// the global fetch when none is given
const real = globalThis.fetch;
globalThis.fetch = mock(() => json([good]));
try {
  eq(await loadExamples({ base: BASE }), [good], 'the global fetch by default');
} finally {
  globalThis.fetch = real;
}

// URLs
eq(demoBaseUrl(BASE), 'https://pages.example.test/o/r/branch/pages/demo/', 'the demo folder');
eq(exampleUrl(good, BASE), 'https://pages.example.test/o/r/branch/pages/demo/pbmc3k.h5ad', "an example's file");
eq(exampleUrl({ file: 'a b.h5ad' }, 'https://h.test/'), 'https://h.test/demo/a%20b.h5ad', 'the file name escaped');

console.log(`examples: ${n} checks passed`);
