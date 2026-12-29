// Bump sclab-web's version (npm semver, X.Y.Z-dev.N while in development), commit and tag it.
//
//   npm run bump              0.1.0-dev.0 -> 0.1.0-dev.1
//   npm run bump -- minor     0.1.0-dev.3 -> 0.2.0-dev.0   (also: patch, major)
//   npm run bump -- release   0.1.0-dev.3 -> 0.1.0
//
// CHANGELOG.md: the "## Unreleased" section becomes "## B · YYYY-MM-DD" and a new empty one goes on top. An empty
// Unreleased section stops the bump (CHANGELOG_EMPTY_OK=1 to bump anyway).
// Needs a clean tree. Commits package.json, package-lock.json, CHANGELOG.md and src/py/sclab_web/_version.py ("Bump version: A → B") and makes an annotated tag
// vB (BUMP_TRAILER: extra commit message lines); pushing stays manual: git push origin main vB
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const run = (cmd, args) => execFileSync(cmd, args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();

const kind = process.argv[2] ?? 'dev';
const from = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const m = from.match(/^(\d+)\.(\d+)\.(\d+)(?:-dev\.(\d+))?$/);
if (!m) throw new Error(`unexpected version ${from} (want X.Y.Z or X.Y.Z-dev.N)`);
let [maj, min, pat] = m.slice(1, 4).map(Number);
const dev = m[4] === undefined ? null : Number(m[4]);

let to;
if (kind === 'dev') {
  // after a release, the next dev line is the next patch
  to = dev === null ? `${maj}.${min}.${pat + 1}-dev.0` : `${maj}.${min}.${pat}-dev.${dev + 1}`;
} else if (kind === 'release') {
  if (dev === null) throw new Error(`${from} is already a release`);
  to = `${maj}.${min}.${pat}`;
} else if (kind === 'patch') to = dev === null ? `${maj}.${min}.${pat + 1}-dev.0` : `${maj}.${min}.${pat}-dev.0`;
else if (kind === 'minor') to = `${maj}.${min + 1}.0-dev.0`;
else if (kind === 'major') to = `${maj + 1}.0.0-dev.0`;
else throw new Error(`unknown bump '${kind}': dev, patch, minor, major or release`);

if (run('git', ['status', '--porcelain', '--untracked-files=no'])) throw new Error('commit or stash your changes first');
const tag = `v${to}`;
if (run('git', ['tag', '-l', tag])) throw new Error(`tag ${tag} exists`);

const clPath = join(root, 'CHANGELOG.md');
const cl = readFileSync(clPath, 'utf8');
const head = '\n## Unreleased\n';
const at = cl.indexOf(head);
if (at < 0) throw new Error('CHANGELOG.md has no "## Unreleased" section');
const rest = cl.slice(at + head.length);
const next = rest.search(/^## /m);
const body = (next < 0 ? rest : rest.slice(0, next)).trim();
if (!body && process.env.CHANGELOG_EMPTY_OK !== '1') throw new Error('CHANGELOG.md: Unreleased is empty (CHANGELOG_EMPTY_OK=1 to bump anyway)');
const date = new Date().toISOString().slice(0, 10);
writeFileSync(clPath, `${cl.slice(0, at)}${head}\n## ${to} · ${date}\n${rest}`);

run('npm', ['version', to, '--no-git-tag-version']);
// the PyPI package's version (PEP 440: 0.1.0-dev.18 -> 0.1.0.dev18), read by hatch and by sclab_web.kernel.hello
const pep440 = to.replace(/-dev\.(\d+)$/, '.dev$1');
writeFileSync(
  join(root, 'src/py/sclab_web/_version.py'),
  `"""The package version: package.json's, in PEP 440 form. Written by scripts/bump.mjs; tests/py checks it."""\n\n__version__ = "${pep440}"\n# the same version as npm semver, what the web app (__APP_VERSION__) compares with\nNPM_VERSION = "${to}"\n`,
);
run('git', ['add', 'package.json', 'package-lock.json', 'CHANGELOG.md', 'src/py/sclab_web/_version.py']);
// BUMP_TRAILER: extra lines for the commit message (e.g. Co-Authored-By)
const trailer = process.env.BUMP_TRAILER ? `\n\n${process.env.BUMP_TRAILER}` : '';
run('git', ['commit', '-q', '-m', `Bump version: ${from} → ${to}${trailer}`]);
run('git', ['tag', '-a', tag, '-m', `sclab-web ${to}`]);
console.log(`${from} -> ${to} (tag ${tag}); push: git push origin HEAD ${tag}`);
