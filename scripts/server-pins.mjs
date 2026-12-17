// The local server's pins (docs/contracts/server-setup.md), generated from the build's own pins (scripts/pins.mjs):
//   src/lib/serverSetup/pins.ts              sclab's full commit and version, Python, sclab's extras the app offers (from
//                                            sclab's pyproject.toml and sclab._compat.FEATURES at that commit; R-only
//                                            ones left out), the helpers' third-party deps (this repo's pyproject.toml)
//   public/server/constraints-<hash>.txt     the tested versions (`uv pip compile --universal` of sclab with every
//                                            offered extra, JupyterLab and the helpers' deps; the dev kernel env's
//                                            versions where it has the package), served with the pages build
//
//   node scripts/server-pins.mjs                 pins.ts (offline: reads ../sclab, keeps the constraints file)
//   node scripts/server-pins.mjs --constraints   re-resolve the constraints too (network: pypi.org), then pins.ts
//   node scripts/server-pins.mjs --check         fail when pins.ts or the constraints file is stale vs the pins
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { PYTHON, SCLAB_GIT, SCLAB_REF } from './pins.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
function defaultSclabRepo() {
  const here = resolve(root, '../sclab');
  if (existsSync(here)) return here;
  const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: root, encoding: 'utf8' }).trim();
  return resolve(dirname(common), '../sclab');
}
const { values: args } = parseArgs({
  options: {
    'sclab-repo': { type: 'string', default: process.env.SCLAB_REPO ?? defaultSclabRepo() },
    constraints: { type: 'boolean', default: false },
    check: { type: 'boolean', default: false },
  },
});

const PINS_TS = join(root, 'src/lib/serverSetup/pins.ts');
const CONSTRAINTS_DIR = join(root, 'public/server');
/** Not offered: nothing visible in the app. jscatter is a notebook-only plot backend; scanpy only swaps the
 *  implementation of steps the app already has (sclab's native code, also faster on a server); lazy (xarray, dask)
 *  isn't used by the app's lazy open (h5py / zarr). R-only extras are left out by their packages. */
const NOT_FOR_APP = new Set(['jscatter', 'scanpy', 'lazy']);
const R_PACKAGES = /^(rpy2|anndata2ri)\b/i;

const repo = args['sclab-repo'];
const git = (...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8' });
const sha = git('rev-parse', `${SCLAB_REF}^{commit}`).trim();
const py = existsSync(join(root, '.venv-kernel/bin/python')) ? join(root, '.venv-kernel/bin/python') : 'python3';

// ---------------------------------------------------------------- sclab's extras, the helpers' deps
const PARSE = String.raw`
import ast, json, sys, tomllib
sclab = tomllib.loads(open(sys.argv[1]).read())
web = tomllib.loads(open(sys.argv[2]).read())
tree = ast.parse(open(sys.argv[3]).read())
features = {}
for node in ast.walk(tree):
    if isinstance(node, ast.AnnAssign) and getattr(node.target, "id", None) == "FEATURES":
        for k, v in zip(node.value.keys, node.value.values):
            a = [ast.literal_eval(x) for x in v.args]
            features[ast.literal_eval(k)] = {"used_by": a[0], "extra": a[2]}
print(json.dumps({"version": sclab["project"]["version"], "extras": sclab["project"]["optional-dependencies"],
                  "features": features, "deps": web["project"]["dependencies"],
                  "lab": web["project"]["optional-dependencies"]["lab"]}))
`;
const tmp = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'server-pins-'));
let info;
try {
  writeFileSync(join(tmp, 'pyproject.toml'), git('show', `${sha}:pyproject.toml`));
  writeFileSync(join(tmp, '_compat.py'), git('show', `${sha}:src/sclab/_compat.py`));
  info = JSON.parse(execFileSync(py, ['-I', '-c', PARSE, join(tmp, 'pyproject.toml'), join(root, 'pyproject.toml'), join(tmp, '_compat.py')], { encoding: 'utf8' }));
} catch (e) {
  rmSync(tmp, { recursive: true, force: true });
  throw e;
}

/** extras with a feature in sclab._compat.FEATURES (what it is for), R-only and notebook-only ones out */
const extras = Object.entries(info.extras)
  .filter(([name, pkgs]) => !NOT_FOR_APP.has(name) && !pkgs.some((p) => R_PACKAGES.test(p)))
  .map(([name, pkgs]) => ({ name, packages: pkgs, uses: Object.values(info.features).filter((f) => f.extra === name).map((f) => f.used_by) }))
  .filter((x) => x.uses.length)
  .map(({ name, packages, uses }) => ({ name, packages, uses: uses.join(' · ') }));
const helperDeps = info.deps.filter((d) => !/^sclab\b/i.test(d));
const labDeps = info.lab;
const inputs = { sha, python: PYTHON, extras: extras.map((x) => [x.name, x.packages]), helperDeps, labDeps };
const fingerprint = createHash('sha256').update(JSON.stringify(inputs)).digest('hex').slice(0, 16);

// ---------------------------------------------------------------- the constraints file
const header = (n) =>
  [
    `# sclab-web local server constraints · generated by scripts/server-pins.mjs · don't edit`,
    `# sclab ${sha} (${info.version}) · Python ${PYTHON} · inputs ${fingerprint}`,
    `# ${n} pins from the dev kernel env (.venv-kernel), the rest resolved by uv pip compile --universal`,
  ].join('\n');
const existing = () => (existsSync(CONSTRAINTS_DIR) ? readdirSync(CONSTRAINTS_DIR).filter((f) => /^constraints-[0-9a-f]+\.txt$/.test(f)) : []);

function resolveConstraints() {
  const uvLocal = join(homedir(), '.local/bin/uv');
  const uv = existsSync(uvLocal) ? uvLocal : 'uv';
  const src = join(tmp, 'sclab');
  mkdirSync(src);
  execFileSync('sh', ['-c', 'git -C "$1" archive "$2" | tar -x -C "$3"', 'sh', repo, sha, src], { stdio: 'inherit' });
  const names = extras.map((x) => x.name).join(',');
  writeFileSync(join(tmp, 'in.txt'), [`sclab[${names}] @ ${pathToFileURL(src).href}`, ...helperDeps, ...labDeps].join('\n') + '\n');
  // the kernel env's versions where it has the package: what check:kernel and friends ran against
  let kept = [];
  if (existsSync(join(root, '.venv-kernel/bin/python'))) {
    kept = execFileSync(uv, ['pip', 'freeze', '--python', join(root, '.venv-kernel/bin/python')], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
      .split('\n')
      .filter((l) => /^[A-Za-z0-9][A-Za-z0-9._-]*==\S+$/.test(l) && !/^sclab(-web)?==/i.test(l));
  }
  writeFileSync(join(tmp, 'kernel-env.txt'), kept.join('\n') + '\n');
  const out = join(tmp, 'out.txt');
  execFileSync(
    uv,
    ['pip', 'compile', '--quiet', '--universal', '--python-version', PYTHON, '--no-header', '--no-annotate', '-c', join(tmp, 'kernel-env.txt'), join(tmp, 'in.txt'), '-o', out],
    { stdio: 'inherit' },
  );
  // sclab itself comes from its git URL in the install command
  const pins = readFileSync(out, 'utf8').split('\n').filter((l) => l.trim() && !/^sclab\s*[[@=]/i.test(l) && !l.startsWith('#'));
  const text = `${header(kept.length)}\n${pins.join('\n')}\n`;
  const name = `constraints-${createHash('sha256').update(text).digest('hex').slice(0, 12)}.txt`;
  mkdirSync(CONSTRAINTS_DIR, { recursive: true });
  // older files stay: an Install command copied from an earlier release keeps working when run again
  writeFileSync(join(CONSTRAINTS_DIR, name), text);
  console.log(`public/server/${name}: ${pins.length} pins (${kept.length} from the kernel env)`);
}

/** the constraints file resolved for the current inputs (older ones stay published for commands copied earlier);
 *  null + why when there is none */
function currentConstraints() {
  const files = existing();
  const head = (f) => readFileSync(join(CONSTRAINTS_DIR, f), 'utf8').match(/^# sclab (\S+) \(.*\) · Python (\S+) · inputs (\S+)$/m);
  const ok = files.filter((f) => {
    const m = head(f);
    return m && m[1] === sha && m[2] === PYTHON && m[3] === fingerprint;
  });
  if (ok.length) return { file: ok[0], why: '' };
  return { file: files.at(-1) ?? null, why: `no public/server/constraints-*.txt resolved for sclab ${sha.slice(0, 7)}, Python ${PYTHON}, inputs ${fingerprint} (${files.length} older)` };
}

function pinsTs(constraintsFile) {
  const j = (v) => JSON.stringify(v);
  return `// Generated by scripts/server-pins.mjs from scripts/pins.mjs, sclab's pyproject.toml and sclab._compat.FEATURES at the
// pinned commit, and this repo's pyproject.toml. Don't edit: \`npm run server:pins\` (\`-- --constraints\` re-resolves).

/** the sclab commit the app is built and tested with (scripts/pins.mjs) */
export const SCLAB_SHA = ${j(sha)};
/** sclab's version at that commit */
export const SCLAB_VERSION = ${j(info.version)};
/** where installs fetch sclab from */
export const SCLAB_GIT = ${j(SCLAB_GIT)};
/** the kernel env's Python */
export const PYTHON = ${j(PYTHON)};

export interface SclabExtra {
  /** the extra's name: sclab[<name>] */
  name: string;
  /** what it installs (sclab's pyproject.toml) */
  packages: string[];
  /** what needs it (sclab._compat.FEATURES used_by, joined) */
  uses: string;
}

/** sclab's extras the app offers (R-only and notebook-only ones left out) */
export const EXTRAS: SclabExtra[] = ${JSON.stringify(extras, null, 2)};

/** third-party deps of the Python the app sends into the kernel (this repo's pyproject.toml, without sclab) */
export const HELPER_DEPS: string[] = ${j(helperDeps)};
/** JupyterLab (this repo's \`lab\` extra) */
export const LAB_DEPS: string[] = ${j(labDeps)};

/** the tested versions, served with the app: resolved against the page's base URL */
export const CONSTRAINTS_FILE = ${j(constraintsFile ? `server/${constraintsFile}` : '')};
`;
}

try {
  if (args.check) {
    const bad = [];
    const c = currentConstraints();
    if (c.why) bad.push(c.why);
    const want = pinsTs(c.file);
    if (!existsSync(PINS_TS) || readFileSync(PINS_TS, 'utf8') !== want) bad.push('src/lib/serverSetup/pins.ts is stale');
    if (bad.length) {
      console.error(`server pins stale vs scripts/pins.mjs (sclab ${sha.slice(0, 7)}):\n  ${bad.join('\n  ')}\n  fix: npm run server:pins -- --constraints`);
      process.exit(1);
    }
    console.log(`ok · server pins match (sclab ${sha.slice(0, 7)} ${info.version}, Python ${PYTHON}, ${extras.length} extras, ${c.file})`);
  } else {
    if (args.constraints) resolveConstraints();
    const c = currentConstraints();
    if (c.why) console.warn(`warning: ${c.why} · run with --constraints`);
    writeFileSync(PINS_TS, pinsTs(c.file));
    console.log(`src/lib/serverSetup/pins.ts: sclab ${sha.slice(0, 7)} ${info.version}, Python ${PYTHON}, extras ${extras.map((x) => x.name).join(', ')}`);
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
