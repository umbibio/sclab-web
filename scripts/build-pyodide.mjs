// Build the self-hosted Pyodide + sclab bundle into public/pyodide/.
//
// 1. Build the sclab wheel from a sclab git ref (default: develop), from a clean `git archive`
//    so uncommitted changes in the sclab checkout don't leak in. Or pass a prebuilt wheel.
// 2. Install it once with micropip under node, freeze the environment to a lock file, prune
//    the lock to what got installed, and copy every wheel next to the runtime.
// 3. Write manifest.json (packages to load, total bytes for the boot progress bar).
// The browser then boots with loadPyodide({lockFileURL}) + loadPackage(): no PyPI at run time.
//
//   node scripts/build-pyodide.mjs [--sclab-repo PATH] [--ref develop] [--wheel FILE] [--out public/pyodide]
//
// Needs network on first run: PyPI (pypi.org, files.pythonhosted.org) and cdn.jsdelivr.net.
// Pyodide packages are cached in ~/.cache/sclab-web/pyodide-packages.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { values: args } = parseArgs({
  options: {
    'sclab-repo': { type: 'string', default: resolve(root, '../sclab') },
    ref: { type: 'string', default: 'develop' },
    wheel: { type: 'string' },
    out: { type: 'string', default: join(root, 'public/pyodide') },
  },
});

// Packages the app loads at boot (dependencies come from the lock). scikit-misc: HVG flavor
// seurat_v3_paper (the dashboard default), not a sclab dependency.
const PACKAGES = ['sclab', 'h5py', 'zarr', 'scikit-misc'];

const pyoDir = join(root, 'node_modules/pyodide');
const pyoVersion = JSON.parse(readFileSync(join(pyoDir, 'package.json'), 'utf8')).version;
const CDN = `https://cdn.jsdelivr.net/pyodide/v${pyoVersion}/full/`;
const cacheDir = join(homedir(), '.cache/sclab-web/pyodide-packages', pyoVersion);
mkdirSync(cacheDir, { recursive: true });
const tmp = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'sclab-web-build-'));

// ---- 1. sclab wheel
let wheel = args.wheel && resolve(args.wheel);
let sclabCommit = null;
if (!wheel) {
  const repo = args['sclab-repo'];
  sclabCommit = execFileSync('git', ['-C', repo, 'rev-parse', '--short', args.ref], { encoding: 'utf8' }).trim();
  console.log(`Building sclab wheel from ${repo} @ ${args.ref} (${sclabCommit})`);
  const src = join(tmp, 'src');
  mkdirSync(src);
  execFileSync('sh', ['-c', `git -C "${repo}" archive "${args.ref}" | tar -x -C "${src}"`], { stdio: 'inherit' });
  const out = join(tmp, 'wheel');
  execFileSync('uv', ['build', '--wheel', '--out-dir', out, src], { stdio: 'inherit' });
  wheel = join(out, readdirSync(out).find((f) => f.endsWith('.whl')));
}
console.log(`sclab wheel: ${basename(wheel)}`);

// ---- 2. install + freeze
const { loadPyodide } = await import(pathToFileURL(join(pyoDir, 'pyodide.mjs')).href);
const py = await loadPyodide({ packageCacheDir: cacheDir });
py.FS.mkdirTree('/wheels');
py.FS.writeFile(`/wheels/${basename(wheel)}`, readFileSync(wheel));
await py.loadPackage('micropip', { messageCallback: () => {} });
const extra = PACKAGES.filter((p) => p !== 'sclab').map((p) => `"${p}"`).join(', ');
await py.runPythonAsync(`
import micropip
await micropip.install("typing-extensions>=4.16", reinstall=True)  # anndata needs >=4.16
await micropip.install(["emfs:/wheels/${basename(wheel)}", ${extra}])
`);
const lock = JSON.parse(py.runPython('import micropip; micropip.freeze()'));
const canon = (s) => s.toLowerCase().replace(/[-_.]+/g, '-');
const installed = new Set(
  py.runPython("import importlib.metadata as m; [d.metadata['Name'] for d in m.distributions()]").toJs().map(canon),
);
const sclabVersion = py.runPython("import importlib.metadata as m; m.version('sclab')");

// ---- 3. copy runtime + wheels, write lock + manifest
const out = resolve(args.out);
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const runtime = ['pyodide.mjs', 'pyodide.asm.mjs', 'pyodide.asm.wasm', 'python_stdlib.zip'];
for (const f of runtime) copyFileSync(join(pyoDir, f), join(out, f));

const packages = {};
let wheelBytes = 0;
for (const [key, pkg] of Object.entries(lock.packages)) {
  if (!installed.has(canon(pkg.name)) && pkg.name !== 'micropip') continue;
  const src = pkg.file_name;
  const name = basename(src.replace(/^emfs:/, ''));
  const dest = join(out, name);
  if (src.startsWith('emfs:')) copyFileSync(wheel, dest);
  else if (/^https?:/.test(src)) writeFileSync(dest, Buffer.from(await (await fetch(src)).arrayBuffer()));
  else if (existsSync(join(cacheDir, name))) copyFileSync(join(cacheDir, name), dest);
  else writeFileSync(dest, Buffer.from(await (await fetch(CDN + name)).arrayBuffer()));
  wheelBytes += statSync(dest).size;
  packages[key] = { ...pkg, file_name: name };
}
const lockOut = { ...lock, packages };
writeFileSync(join(out, 'sclab-lock.json'), JSON.stringify(lockOut));

// Bytes the browser downloads at boot: the runtime + every package reachable from PACKAGES.
const needed = new Set();
const visit = (n) => {
  const key = canon(n);
  const entry = Object.entries(packages).find(([k, p]) => canon(k) === key || canon(p.name) === key);
  if (!entry || needed.has(entry[0])) return;
  needed.add(entry[0]);
  for (const d of entry[1].depends ?? []) visit(d);
};
PACKAGES.forEach(visit);
const runtimeBytes = [...runtime, 'sclab-lock.json'].reduce((s, f) => s + statSync(join(out, f)).size, 0);
const loadBytes = [...needed].reduce((s, k) => s + statSync(join(out, packages[k].file_name)).size, 0);
const manifest = {
  pyodide: pyoVersion,
  sclab: sclabVersion,
  sclab_commit: sclabCommit,
  packages: PACKAGES,
  total_bytes: runtimeBytes + loadBytes,
  built: new Date().toISOString(),
};
writeFileSync(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2));
rmSync(tmp, { recursive: true, force: true });

const mb = (b) => (b / 2 ** 20).toFixed(1);
console.log(
  `${Object.keys(packages).length} packages (${mb(wheelBytes)} MB), boot download ${mb(manifest.total_bytes)} MB, ` +
    `sclab ${sclabVersion}, pyodide ${pyoVersion} -> ${out}`,
);
