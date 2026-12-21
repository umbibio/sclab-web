// Tests of the runtime addresses (docs/contracts/runtime-assets.md): where the worker loads each file from with and
// without the two build settings (src/lib/backend/pyodide/bases.ts), the runtime cache across those folders, and the
// asset host's file list (scripts/engine-files.mjs) on a synthetic bundle. The whole path, over two servers:
// scripts/smoke-assets.mjs.
//
//   node scripts/test-runtime-bases.mjs
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assetUrl, BUILD_FILES, ENGINE_FILES, runtimeBases } from '../src/lib/backend/pyodide/bases.ts';
import { RuntimeCache } from '../src/lib/backend/pyodide/runtimeCache.ts';
import { engineFiles } from './engine-files.mjs';

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const throws = (fn, re, what) => {
  let message = '';
  try {
    fn();
  } catch (e) {
    message = e.message;
  }
  eq(re.test(message), true, `${what} (${message || 'no error'})`);
};

// ---------------------------------------------------------------- resolution
const page = 'https://app.example.test/x/assets/worker-abc.js';
const base = 'https://app.example.test/x/pyodide/';
const local = base;
const engine = 'https://assets.example.test/pyodide/1.2.3/';
const packages = 'https://assets.example.test/packages/';
eq(runtimeBases(base, page, {}), { local, engine: local, packages: local }, 'unset: the build folder for everything');
eq(runtimeBases(base, page, { engine: '', packages: '  ' }), { local, engine: local, packages: local }, 'empty is unset');
eq(runtimeBases('/y/pyodide/', page, {}).local, 'https://app.example.test/y/pyodide/', 'base resolved against the page');
eq(runtimeBases(base, page, { engine, packages }), { local, engine, packages }, 'both set: the JSON files stay with the build');
eq(runtimeBases(base, page, { engine }), { local, engine, packages: local }, 'engine alone');
eq(runtimeBases(base, page, { packages }), { local, engine: local, packages }, 'packages alone');
eq(assetUrl(engine.slice(0, -1), 'V'), engine, 'a trailing slash is added');
eq(assetUrl(' HTTPS://Assets.Example.test:443/p ', 'V'), 'https://assets.example.test/p/', 'normalized as fetch sees it');
eq(assetUrl('http://127.0.0.1:8001/p/', 'V'), 'http://127.0.0.1:8001/p/', 'http for local use');
for (const bad of ['/pyodide/', './pyodide', 'assets.example.test/p', 'https:p', 'ftp://example.test/p', 'https://example.test/p?v=1', 'https://example.test/p#a']) {
  throws(() => assetUrl(bad, 'VITE_X'), /^VITE_X: not an absolute http\(s\) folder URL/, `refused: ${bad}`);
}
eq(ENGINE_FILES, ['pyodide.mjs', 'pyodide.asm.mjs', 'pyodide.asm.wasm', 'python_stdlib.zip'], 'engine files');
eq(BUILD_FILES, ['manifest.json', 'sclab-lock.json'], 'files that stay with the build');

// ---------------------------------------------------------------- the runtime cache over the three folders
const rc = new RuntimeCache([local, engine, packages], { fetch: async () => new Response(''), origin: 'https://app.example.test' });
eq(rc.fileOf(`${local}sclab-lock.json`), 'sclab-lock.json', 'a build file');
eq(rc.fileOf(`${engine}pyodide.asm.wasm`), 'pyodide.asm.wasm', 'an engine file');
eq(rc.fileOf(`${packages}a-1.0%2Bx-py3-none-any.whl`), 'a-1.0+x-py3-none-any.whl', 'a package file');
eq(rc.fileOf('https://other.example.test/packages/a.whl'), '', 'another address is not the bundle');
eq(rc.fileOf(`${packages}sub/a.whl`), '', 'the folder is flat');
eq(new RuntimeCache([engine, `${engine}packages/`], rc.deps).fileOf(`${engine}packages/a.whl`), 'a.whl', 'a packages folder inside the engine folder');
eq(new RuntimeCache([local, local, local], rc.deps).bases, [local], 'unset: one folder');
for (const c of [rc, new RuntimeCache(local, rc.deps)]) c.setLock({ packages: { a: { name: 'a', file_name: 'a.whl', sha256: 'ab' } } });
eq(rc.identity(rc.fileOf(`${packages}a.whl`)), 'a.whl@sha256-ab', 'the key names the content: one entry whatever the address');

// ---------------------------------------------------------------- the asset host's file list
const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'engine-files-'));
const put = (name, text) => writeFileSync(join(dir, name), text);
const sha = (text) => createHash('sha256').update(text).digest('hex');
for (const f of ENGINE_FILES) put(f, `engine ${f}`);
put('b.whl', 'wheel b');
put('a.whl', 'wheel a');
const lock = { packages: { b: { name: 'b', file_name: 'b.whl', sha256: sha('wheel b') }, a: { name: 'a', file_name: 'a.whl' } } };
const manifest = { pyodide: '1.2.3', sclab: '0.1', files: { 'pyodide.asm.wasm': { bytes: 1, sha256: sha('engine pyodide.asm.wasm') } } };
put('sclab-lock.json', JSON.stringify(lock));
put('manifest.json', JSON.stringify(manifest));
const list = engineFiles(dir);
eq([list.pyodide, list.sclab], ['1.2.3', '0.1'], 'the versions');
eq(list.files.map((f) => `${f.group} ${f.name}`), [...ENGINE_FILES.map((f) => `core ${f}`), 'packages a.whl', 'packages b.whl'], 'core and packages; no JSON files');
eq(list.files.map((f) => f.sha256), [...ENGINE_FILES.map((f) => sha(`engine ${f}`)), sha('wheel a'), sha('wheel b')], 'sha256 listed or computed');
eq(list.files.at(-1).bytes, 7, 'size');
put('b.whl', 'another wheel');
throws(() => engineFiles(dir), /^b\.whl: sha256 .* the bundle lists/, 'a file that is not the listed one stops it');
rmSync(dir, { recursive: true, force: true });

console.log(`test-runtime-bases: ${n} ok`);
