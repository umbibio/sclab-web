// The files an asset host must hold for this build, when the app loads the Pyodide engine and the package files from
// another address (docs/contracts/runtime-assets.md), as JSON:
//
//   { "pyodide": "<version>", "sclab": "<version>",
//     "files": [ { "name": "pyodide.mjs", "group": "core", "bytes": 123, "sha256": "<hex>" }, ... ] }
//
// group "core": under the engine address (VITE_SCLAB_ENGINE_URL), a folder for this Pyodide version only.
// group "packages": in the packages address (VITE_SCLAB_PACKAGES_URL), one flat folder.
// The sha256 is the lock's or the manifest's; a file that doesn't match it stops the script.
//
//   node scripts/engine-files.mjs [--bundle public/pyodide] [--out files.json]
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { ENGINE_FILES } from '../src/lib/backend/pyodide/bases.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** The list above for the bundle folder `dir` (scripts/build-pyodide.mjs's output). */
export function engineFiles(dir) {
  const read = (name) => readFileSync(join(dir, name));
  const manifest = JSON.parse(read('manifest.json'));
  const lock = JSON.parse(read('sclab-lock.json'));
  const entry = (name, group, declared) => {
    const bytes = read(name);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    if (declared && declared.toLowerCase() !== sha256) throw new Error(`${name}: sha256 ${sha256}, the bundle lists ${declared}: run npm run build:pyodide`);
    return { name, group, bytes: bytes.length, sha256 };
  };
  const packages = new Map(Object.values(lock.packages).map((p) => [p.file_name, p.sha256]));
  return {
    pyodide: manifest.pyodide,
    sclab: manifest.sclab,
    files: [
      ...ENGINE_FILES.map((name) => entry(name, 'core', manifest.files?.[name]?.sha256)),
      ...[...packages].sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, sha]) => entry(name, 'packages', sha)),
    ],
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values: args } = parseArgs({
    options: { bundle: { type: 'string', default: join(root, 'public/pyodide') }, out: { type: 'string' } },
  });
  const json = `${JSON.stringify(engineFiles(resolve(args.bundle)), null, 2)}\n`;
  if (args.out) writeFileSync(args.out, json);
  else process.stdout.write(json);
}
