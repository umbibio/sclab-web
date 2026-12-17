// deploy:pages as a dry run (node scripts/deploy-pages.mjs --dry-run): the build gets the live address
// (VITE_SCLAB_LIVE_URL, from --host and the remote's OWNER/REPO, or that variable when set), dist/ has version.json
// ({ version } from package.json) at its root, the file the live branch and the version's tag both serve, and git is left
// alone (no ref or tag moved). --push with --dry-run is refused. The example datasets: dist/demo/ has demo.json and its
// files (scripts/build-demo.mjs; the guard lets exactly those through), and --no-demo leaves dist/demo/ out. Needs the
// Pyodide bundle (npm run build:pyodide), .venv-kernel, and the demo download (cached in ~/.cache/sclab-web/demo, else
// fetched once).
//
//   node scripts/test-deploy-pages.mjs
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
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
const run = (args, extra = {}) => spawnSync('node', [join(root, 'scripts/deploy-pages.mjs'), ...args], { cwd: root, env: { ...env, SCLAB_DEMO_UNAPPROVED: '1', ...extra }, encoding: 'utf8' });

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
const demo = JSON.parse(readFileSync(join(dist, 'demo/demo.json'), 'utf8'));
const registry = JSON.parse(readFileSync(join(root, 'scripts/demo-datasets.json'), 'utf8')).datasets;
eq(demo.map((d) => d.id), registry.map((d) => d.id), 'dist/demo/demo.json: every registry entry');
eq(readdirSync(join(dist, 'demo')).sort(), ['demo.json', ...demo.map((d) => d.file)].sort(), 'dist/demo/: demo.json and its files');
for (const d of demo) eq(createHash('sha256').update(readFileSync(join(dist, 'demo', d.file))).digest('hex'), d.sha256, `${d.file}: the listed sha256`);
ok(r.stdout.includes(`demo: ${demo.map((d) => `demo/${d.file}`).join(', ')}`), 'the dry run names the demo files');

// without SCLAB_DEMO_UNAPPROVED: only approved examples; with it, --push is refused
const approvedIds = registry.filter((d) => typeof d.approved === 'string' && d.approved).map((d) => d.id);
r = run(['--dry-run', '--host', HOST], { SCLAB_DEMO_UNAPPROVED: '' });
if (r.status !== 0) throw new Error(`deploy dry run failed:\n${r.stdout}\n${r.stderr}`);
eq(existsSync(join(dist, 'demo/demo.json')) ? JSON.parse(readFileSync(join(dist, 'demo/demo.json'), 'utf8')).map((d) => d.id) : [], approvedIds, 'a deploy ships approved examples only');
r = run(['--push', '--host', HOST]);
ok(r.status !== 0 && r.stderr.includes('SCLAB_DEMO_UNAPPROVED'), '--push refused with SCLAB_DEMO_UNAPPROVED=1');
eq(refs(), before, 'git left alone by the refused push');

// VITE_SCLAB_LIVE_URL set: it wins over --host (and --no-demo)
const OTHER = 'https://other.example.test/app/';
r = run(['--dry-run', '--no-demo', '--host', HOST], { VITE_SCLAB_LIVE_URL: OTHER });
if (r.status !== 0) throw new Error(`deploy dry run failed:\n${r.stdout}\n${r.stderr}`);
ok(r.stdout.includes(`live address ${OTHER}`), 'VITE_SCLAB_LIVE_URL wins');
ok(readdirSync(join(dist, 'assets')).filter((f) => f.endsWith('.js')).some((f) => readFileSync(join(dist, 'assets', f), 'utf8').includes(OTHER)), 'the build has that address');
eq(JSON.parse(readFileSync(join(dist, 'version.json'), 'utf8')), { version: pkg.version }, 'version.json written again');
ok(!existsSync(join(dist, 'demo')) && r.stdout.includes('no demo'), '--no-demo: no dist/demo/');
eq(refs(), before, 'git still left alone');

console.log(`deploy pages: ${n} checks passed`);
