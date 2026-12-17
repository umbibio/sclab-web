// deploy:pages as a dry run (node scripts/deploy-pages.mjs --dry-run): the build gets the live address
// (VITE_SCLAB_LIVE_URL, from --host and the remote's OWNER/REPO, or that variable when set), dist/ has version.json
// ({ version } from package.json) at its root, the file the live branch and the version's tag both serve, and git is left
// alone (no ref or tag moved). --push with --dry-run is refused. Needs the Pyodide bundle (npm run build:pyodide).
//
//   node scripts/test-deploy-pages.mjs
import { execFileSync, spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const git = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (cond, what) => eq(!!cond, true, what);

const HOST = 'https://pages.example.test';
const url = git(['remote', 'get-url', 'origin']);
const [, owner, repo] = url.match(/[/:]([^/:]+)\/([^/]+?)(?:\.git)?$/);
const LIVE = `${HOST}/${owner}/${repo}/branch/pages/index.html`;
const refs = () => git(['for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads/pages', 'refs/tags/']);
const before = refs();

const env = { ...process.env };
delete env.VITE_SCLAB_LIVE_URL;
const run = (args, extra = {}) => spawnSync('node', [join(root, 'scripts/deploy-pages.mjs'), ...args], { cwd: root, env: { ...env, ...extra }, encoding: 'utf8' });

// --push with --dry-run: refused before anything is built
let r = run(['--dry-run', '--push', '--host', HOST]);
ok(r.status !== 0 && /--push and --dry-run/.test(r.stderr), '--push with --dry-run is refused');

// the dry run
r = run(['--dry-run', '--host', HOST]);
if (r.status !== 0) throw new Error(`deploy dry run failed:\n${r.stdout}\n${r.stderr}`);
const dist = join(root, 'dist');
eq(JSON.parse(readFileSync(join(dist, 'version.json'), 'utf8')), { version: pkg.version }, 'dist/version.json is { version } from package.json');
ok(r.stdout.includes(`version.json ${pkg.version}`) && r.stdout.includes(`live address ${LIVE}`), 'the dry run names the version and the live address');
const js = readdirSync(join(dist, 'assets')).filter((f) => f.endsWith('.js'));
ok(js.some((f) => readFileSync(join(dist, 'assets', f), 'utf8').includes(LIVE)), 'the build has the live address (from --host and the remote)');
eq(refs(), before, 'git left alone: no ref or tag moved');

// VITE_SCLAB_LIVE_URL set: it wins over --host
const OTHER = 'https://other.example.test/app/';
r = run(['--dry-run', '--host', HOST], { VITE_SCLAB_LIVE_URL: OTHER });
if (r.status !== 0) throw new Error(`deploy dry run failed:\n${r.stdout}\n${r.stderr}`);
ok(r.stdout.includes(`live address ${OTHER}`), 'VITE_SCLAB_LIVE_URL wins');
ok(readdirSync(join(dist, 'assets')).filter((f) => f.endsWith('.js')).some((f) => readFileSync(join(dist, 'assets', f), 'utf8').includes(OTHER)), 'the build has that address');
eq(JSON.parse(readFileSync(join(dist, 'version.json'), 'utf8')), { version: pkg.version }, 'version.json written again');
eq(refs(), before, 'git still left alone');

console.log(`deploy pages: ${n} checks passed`);
