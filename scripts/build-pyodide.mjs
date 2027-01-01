// Build the self-hosted Pyodide + sclab bundle into public/pyodide/.
//
// 1. Build the sclab wheel from a sclab git ref (default: the pinned commit below), from a clean `git archive`
//    so uncommitted changes in the sclab checkout don't leak in. Or pass a prebuilt wheel.
// 2. Install it once with micropip under node, freeze the environment to a lock file, prune
//    the lock to what got installed, and copy every wheel next to the runtime.
// 3. Write manifest.json (packages to load, total bytes for the boot progress bar).
// The browser then boots with loadPyodide({lockFileContents}) + loadPackage(): no PyPI at run time.
//
//   node scripts/build-pyodide.mjs [--sclab-repo PATH] [--ref develop] [--wheel FILE] [--out public/pyodide]
//       [--extra-wheel FILE]...
//
// Extra wheels (a self-hosted build's plugins, docs/contracts/plugins.md §8): --extra-wheel, repeated, or
// SCLAB_EXTRA_WHEELS=a.whl,b.whl. They go into the bundle and are loaded at boot; only pure-Python wheels
// (py3-none-any) and wasm ones (a pyodide / emscripten tag).
//
// Needs network on first run: PyPI (pypi.org, files.pythonhosted.org) and cdn.jsdelivr.net.
// Pyodide packages are cached in ~/.cache/sclab-web/pyodide-packages.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { SCLAB_REF } from './pins.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { values: args } = parseArgs({
  options: {
    'sclab-repo': { type: 'string', default: resolve(root, '../sclab') },
    // the pinned sclab commit (scripts/pins.mjs)
    ref: { type: 'string', default: SCLAB_REF },
    wheel: { type: 'string' },
    'extra-wheel': { type: 'string', multiple: true },
    out: { type: 'string', default: join(root, 'public/pyodide') },
  },
});

// Packages the app loads at boot (dependencies come from the lock). scikit-misc: HVG flavor
// seurat_v3_paper (the dashboard default), not a sclab dependency.
const PACKAGES = ['sclab', 'h5py', 'zarr', 'scikit-misc'];
// sclab is installed with deps=False plus its core dependencies only: the notebook dashboard's
// (ipywidgets, plotly, itables, anywidget, IPython) aren't needed by the headless Session and
// sclab imports them lazily (recipe from scLab Dev; keep in sync with sclab's pyproject).
const SCLAB_CORE_DEPS = ['anndata>=0.11', 'igraph>=0.10.8', 'matplotlib>=3.8.0', 'numpy>=1.26.4', 'pandas>=2.1.1',
  'requests>=2.31.0', 'scikit-learn>=1.6.0', 'scipy>=1.13', 'svgpathtools>=1.6.1', 'tqdm>=4.60.0', 'xlsxwriter>=3.0.5'];

// Packages installed on demand (not at boot), keyed by sclab feature (sclab._compat.FEATURES).
// `pyodide`: from the Pyodide distribution, with their deps; `nodeps`: pure-Python wheels from PyPI
// installed with deps=False (their declared deps include packages with no wasm build), each with
// the deps it really needs at run time. Recipe: sclab._compat.install_command under Pyodide.
const OPTIONAL = {
  scrublet: {
    pyodide: ['scikit-image'],
    nodeps: { scrublet: ['numpy', 'scipy', 'scikit-learn', 'scikit-image', 'matplotlib', 'pandas'] },
  },
  // pseudobulk_deseq2 DE method (sclab extra de-deseq2): pure-Python wheels from PyPI with their deps
  pydeseq2: { pyodide: ['pydeseq2>=0.7.0'] },
  // Attach Metadata with an .xlsx table (loaded on upload of one, no offer)
  openpyxl: { pyodide: ['openpyxl'] },
  // pseudobulk_limma DE method: pure-Python wheel, deps (statsmodels, patsy) from the Pyodide distribution
  pylimma: { pyodide: ['pylimma'] },
  // pseudobulk_edger DE method: edgepython declares numba (no wasm build); sclab runs it numba-free
  edgepython: {
    pyodide: ['statsmodels'],
    nodeps: { edgepython: ['numpy', 'scipy', 'pandas', 'matplotlib', 'statsmodels'] },
  },
  // Doublet Detection's scDblFinder without R (backend "python"): sclab dev41's default flavor in an empty browser
  'scDblFinder-py': { pyodide: ['pyscdblfinder', 'igraph'] },
};

// ---- 0. extra wheels: refused by their file name before anything is built
const extraWheels = [...(args['extra-wheel'] ?? []), ...(process.env.SCLAB_EXTRA_WHEELS ?? '').split(',')]
  .map((f) => f.trim())
  .filter(Boolean)
  .map((f) => resolve(f));
for (const path of extraWheels) {
  // name-version(-build)?-python-abi-platform.whl
  const tags = /^[^-]+-[^-]+(?:-\d[^-]*)?-([^-]+)-([^-]+)-([^-]+)\.whl$/.exec(basename(path));
  const [, python, abi, platform] = tags ?? [];
  const pure = abi === 'none' && platform === 'any' && python?.split('.').some((t) => t.startsWith('py3'));
  const wasm = /^(pyodide|emscripten|pyemscripten)_\w+_wasm32$/.test(platform ?? '');
  if (!pure && !wasm) throw new Error(`${basename(path)}: not a py3-none-any or pyodide / emscripten wheel`);
  if (!existsSync(path)) throw new Error(`No such wheel: ${path}`);
}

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
await micropip.install(${JSON.stringify(SCLAB_CORE_DEPS)})
await micropip.install([${extra}])
await micropip.install(${JSON.stringify(Object.values(OPTIONAL).flatMap((o) => o.pyodide))})
`);
// the extra wheels' own dependencies (but sclab, added below), so that the lock has them
const extras = [];
for (const path of extraWheels) {
  py.FS.writeFile(`/wheels/${basename(path)}`, readFileSync(path));
  const [name, requires] = JSON.parse(py.runPython(`
import email, json, zipfile
from packaging.requirements import Requirement  # micropip depends on it
with zipfile.ZipFile(${JSON.stringify(`/wheels/${basename(path)}`)}) as z:
    path = next(n for n in z.namelist() if n.count("/") == 1 and n.endswith(".dist-info/METADATA"))
    meta = email.message_from_bytes(z.read(path))
reqs = [Requirement(r) for r in meta.get_all("Requires-Dist") or []]
json.dumps([meta["Name"], [str(r) for r in reqs if r.marker is None or r.marker.evaluate({"extra": ""})]])
`));
  extras.push({ key: name.toLowerCase().replace(/[-_.]+/g, '-'), path, requires });
}
const ownKeys = new Set(['sclab', ...extras.map((e) => e.key)]);
const extraDeps = extras.flatMap((e) => e.requires).filter((r) => !ownKeys.has(r.split(/[<>=!~;\[ @(]/)[0].toLowerCase().replace(/[-_.]+/g, '-')));
if (extraDeps.length) {
  await py.runPythonAsync(`import micropip; await micropip.install(${JSON.stringify(extraDeps)})`);
}
// freeze before sclab: freeze() resolves sclab's declared dependencies, which include the
// dashboard packages we leave out; sclab's own lock entry is added below with the core deps.
const lock = JSON.parse(py.runPython('import micropip; micropip.freeze()'));
const canon = (s) => s.toLowerCase().replace(/[-_.]+/g, '-');
const depName = (req) => canon(req.split(/[<>=!~;\[ ]/)[0]);
const { createHash } = await import('node:crypto');
/** Local wheels (sclab, deps=False extras) by lock key, copied into the bundle below. */
const localWheels = {};
/** Install a wheel with deps=False and write its lock entry by hand (freeze() can't: its declared
 *  deps aren't all installed). */
async function addNoDeps(key, path, depends) {
  py.FS.writeFile(`/wheels/${basename(path)}`, readFileSync(path));
  // the file name as a Python string literal: it is not ours to splice into code
  await py.runPythonAsync(`import micropip; await micropip.install(${JSON.stringify(`emfs:/wheels/${basename(path)}`)}, deps=False)`);
  const meta = py.runPython(`import importlib.metadata as m; d = m.distribution(${JSON.stringify(key)}); [d.version, (d.read_text("top_level.txt") or "").split()]`).toJs();
  lock.packages[key] = {
    name: key,
    version: meta[0],
    file_name: `emfs:/wheels/${basename(path)}`,
    install_dir: 'site',
    sha256: createHash('sha256').update(readFileSync(path)).digest('hex'),
    package_type: 'package',
    imports: meta[1].length ? meta[1] : [key],
    depends: depends.map(depName),
  };
  localWheels[key] = path;
}
await addNoDeps('sclab', wheel, SCLAB_CORE_DEPS);
lock.packages.sclab.imports = ['sclab'];
for (const opt of Object.values(OPTIONAL)) {
  for (const [name, deps] of Object.entries(opt.nodeps ?? {})) {
    const info = await (await fetch(`https://pypi.org/pypi/${name}/json`)).json();
    const whl = info.urls.find((u) => u.packagetype === 'bdist_wheel' && u.filename.endsWith('-none-any.whl'));
    if (!whl) throw new Error(`${name}: no pure-Python wheel on PyPI`);
    const path = join(tmp, whl.filename);
    if (!existsSync(path)) writeFileSync(path, Buffer.from(await (await fetch(whl.url)).arrayBuffer()));
    console.log(`${name}: ${whl.filename} (deps=False)`);
    await addNoDeps(name, path, deps);
  }
}
for (const e of extras) {
  if (lock.packages[e.key]) throw new Error(`${basename(e.path)}: ${e.key} is in the bundle already`);
  console.log(`${e.key}: ${basename(e.path)} (extra wheel)`);
  await addNoDeps(e.key, e.path, e.requires);
}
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
  if (src.startsWith('emfs:')) copyFileSync(localWheels[key], dest);
  else if (/^https?:/.test(src)) writeFileSync(dest, Buffer.from(await (await fetch(src)).arrayBuffer()));
  else if (existsSync(join(cacheDir, name))) copyFileSync(join(cacheDir, name), dest);
  else writeFileSync(dest, Buffer.from(await (await fetch(CDN + name)).arrayBuffer()));
  wheelBytes += statSync(dest).size;
  packages[key] = { ...pkg, file_name: name };
}
const lockOut = { ...lock, packages };
writeFileSync(join(out, 'sclab-lock.json'), JSON.stringify(lockOut));

// Bytes the browser downloads at boot: the runtime + every package reachable from PACKAGES.
const closure = (names) => {
  const seen = new Set();
  const visit = (n) => {
    const key = canon(n);
    const entry = Object.entries(packages).find(([k, p]) => canon(k) === key || canon(p.name) === key);
    if (!entry || seen.has(entry[0])) return;
    seen.add(entry[0]);
    for (const d of entry[1].depends ?? []) visit(d);
  };
  names.forEach(visit);
  return seen;
};
// loaded at boot: the app's packages and the extra wheels
const bootPackages = [...PACKAGES, ...extras.map((e) => e.key)];
const needed = closure(bootPackages);
const fileBytes = (k) => statSync(join(out, packages[k].file_name)).size;
// On-demand features: the packages to load and the bytes beyond what boot already loaded.
const optional = {};
for (const [feature, opt] of Object.entries(OPTIONAL)) {
  const names = [...(opt.pyodide ?? []).map(depName), ...Object.keys(opt.nodeps ?? {})];
  const extraKeys = [...closure(names)].filter((k) => !needed.has(k));
  // per package: the page counts a file two features share once (the viewer's "loads first, n MB")
  const files = Object.fromEntries(extraKeys.map((k) => [k, fileBytes(k)]));
  optional[feature] = { packages: names, bytes: extraKeys.reduce((s, k) => s + files[k], 0), files };
}
const runtimeBytes = [...runtime, 'sclab-lock.json'].reduce((s, f) => s + statSync(join(out, f)).size, 0);
const loadBytes = [...needed].reduce((s, k) => s + fileBytes(k), 0);
// size and sha256 of the runtime files and the lock: the app's runtime cache keys them by content (the wheels by the
// lock's sha256), so a new release reuses what didn't change
const files = Object.fromEntries(
  [...runtime, 'sclab-lock.json'].map((f) => {
    const bytes = readFileSync(join(out, f));
    return [f, { bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }];
  }),
);
const manifest = {
  pyodide: pyoVersion,
  sclab: sclabVersion,
  sclab_commit: sclabCommit,
  packages: bootPackages,
  extra_wheels: extras.map((e) => ({ name: e.key, version: packages[e.key].version, file_name: packages[e.key].file_name, sha256: packages[e.key].sha256 })),
  total_bytes: runtimeBytes + loadBytes,
  files,
  optional,
  built: new Date().toISOString(),
};
writeFileSync(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2));
rmSync(tmp, { recursive: true, force: true });

const mb = (b) => (b / 2 ** 20).toFixed(1);
console.log(
  `${Object.keys(packages).length} packages (${mb(wheelBytes)} MB), boot download ${mb(manifest.total_bytes)} MB, ` +
    `sclab ${sclabVersion}, pyodide ${pyoVersion} -> ${out}`,
);
