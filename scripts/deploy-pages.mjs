// Build the app for the git server's pages proxy and commit it to the `pages` branch:
//   <host>/OWNER/REPO/branch/pages/index.html     the latest deploy
//   <host>/OWNER/REPO/commit/<pages sha>/index.html  a given deploy
//   <host>/OWNER/REPO/tag/pages-v<version>/index.html  a version's first deploy
// <host> is --host, else $SCLAB_PAGES_HOST, else the first line of ./pages-host.local (untracked: *.local).
// (the proxy serves a branch's or commit's files as is; only public repositories render). The build's base is
// relative ('./'), so each deploy only loads its own files under whatever URL it is served from.
//
//   node scripts/deploy-pages.mjs [--push | --dry-run] [--no-demo] [--remote origin] [--branch pages] [--host <pages host>]
//
// The build knows the live address (VITE_SCLAB_LIVE_URL: <host>/OWNER/REPO/branch/<branch>/index.html, or that variable
// when set): there it shows a newer deploy's notice, at any other URL (a version's tag, a commit) it is a pinned copy.
// Each deploy has version.json ({ version }) at its root, the live branch and the version's tag alike. --dry-run builds
// and checks dist/ (with version.json) and leaves git alone: no commit, no tag, no ref moved.
//
// Needs the Pyodide bundle (npm run build:pyodide). The build goes to dist/; the branch gets dist/ as its whole tree
// (one commit per deploy on top of the last; unchanged files, e.g. the bundle's wheels, are stored once). Refuses to
// deploy anything that looks like research data, except the example datasets: after the build, scripts/build-demo.mjs
// writes dist/demo/ (<id>.h5ad and demo.json, from scripts/demo-datasets.json; downloads cached in ~/.cache/sclab-web/demo)
// and the guard allows exactly the files demo.json lists, by path and sha256 (scripts/data-guard.mjs). --no-demo skips it.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { buildDemo } from './build-demo.mjs';
import { dataGuard } from './data-guard.mjs';

const { values: opt } = parseArgs({
  options: {
    push: { type: 'boolean', default: false },
    'dry-run': { type: 'boolean', default: false },
    remote: { type: 'string', default: 'origin' },
    branch: { type: 'string', default: 'pages' },
    host: { type: 'string' },
    'no-demo': { type: 'boolean', default: false },
  },
});
if (opt.push && opt['dry-run']) throw new Error('--push and --dry-run: pick one');
if (opt.push && process.env.SCLAB_DEMO_UNAPPROVED === '1') throw new Error('SCLAB_DEMO_UNAPPROVED=1 is for local checks: unset it to deploy');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const hostFile = join(root, 'pages-host.local');
opt.host = (opt.host || process.env.SCLAB_PAGES_HOST || (existsSync(hostFile) ? readFileSync(hostFile, 'utf8').split('\n')[0].trim() : '')).replace(/\/+$/, '');
if (!opt.host) throw new Error('no pages host: pass --host https://<pages host>, set SCLAB_PAGES_HOST, or write it in pages-host.local');
const git = (args, env = {}) => execFileSync('git', args, { cwd: root, env: { ...process.env, ...env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

// OWNER/REPO from the remote's URL (https://host/OWNER/REPO.git or git@host:OWNER/REPO.git)
const url = git(['remote', 'get-url', opt.remote]);
const m = url.match(/[/:]([^/:]+)\/([^/]+?)(?:\.git)?$/);
if (!m) throw new Error(`can't read OWNER/REPO from ${opt.remote} (${url})`);
const base = `/${m[1]}/${m[2]}/branch/${opt.branch}/`;

const manifest = join(root, 'public/pyodide/manifest.json');
if (!existsSync(manifest)) throw new Error('no Pyodide bundle: run npm run build:pyodide first');
if (git(['status', '--porcelain', '--untracked-files=no'])) console.warn('warning: uncommitted changes are deployed too');

// the live address, for the build's new-version notice and pinned label (never hard-coded in the app)
const live = process.env.VITE_SCLAB_LIVE_URL || `${opt.host}${base}index.html`;
execFileSync('npx', ['vite', 'build', '--base', './'], { cwd: root, stdio: 'inherit', env: { ...process.env, VITE_SCLAB_LIVE_URL: live } });
const dist = join(root, 'dist');
// the deployed version, read by the live address and by pinned copies (src/lib/state/appVersion.svelte.ts)
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
writeFileSync(join(dist, 'version.json'), `${JSON.stringify({ version })}\n`);

// the example datasets (dist/demo/)
const demo = opt['no-demo'] ? [] : buildDemo({ out: dist });

// research data never leaves the machine (see .gitignore): only demo.json's own files, matched by path and sha256
const { files, allowed, bad } = dataGuard(dist);
if (bad.length) throw new Error(`refusing to deploy data-like files: ${bad.join(', ')}`);
if (allowed.length !== demo.length) throw new Error(`demo: ${demo.length} datasets built, ${allowed.length} in dist/demo/`);
const demoNote = opt['no-demo'] ? 'no demo' : `demo: ${allowed.join(', ')}`;
if (opt['dry-run']) {
  console.log(`dry run: dist/ has ${files.length} files, version.json ${version}, ${demoNote}, live address ${live} (nothing committed)`);
  process.exit(0);
}

// dist/ as the branch's tree, through a scratch index (the checkout and its index stay untouched)
const tmp = mkdtempSync(join(process.env.TMPDIR || tmpdir(), 'pages-'));
const env = { GIT_INDEX_FILE: join(tmp, 'index') };
try {
  git(['--work-tree', dist, 'add', '-A', '-f', '.'], env);
  const tree = git(['write-tree'], env);
  const ref = `refs/heads/${opt.branch}`;
  let parent = '';
  try {
    git(['fetch', '-q', opt.remote, `${opt.branch}:${ref}`]);
  } catch {
    /* no such branch on the remote yet */
  }
  try {
    parent = git(['rev-parse', '--verify', '-q', ref]);
  } catch {
    /* first deploy */
  }
  if (parent && git(['rev-parse', `${parent}^{tree}`]) === tree) {
    console.log(`${opt.branch} already has this build (${parent.slice(0, 7)})`);
  } else {
    const head = git(['rev-parse', '--short', 'HEAD']);
    const sclab = JSON.parse(readFileSync(manifest, 'utf8')).sclab ?? '';
    const app = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
    const msg = `Deploy ${app} (${head})${sclab ? ` · sclab ${sclab}` : ''}\n\nmain: ${git(['rev-parse', 'HEAD'])}`;
    const commit = git(['commit-tree', tree, ...(parent ? ['-p', parent] : []), '-m', msg]);
    git(['update-ref', ref, commit]);
    console.log(`${opt.branch} -> ${commit.slice(0, 7)}: ${msg.split('\n')[0]} (${files.length} files)`);
  }
  // the deployed version's own URL: tag pages-v<version> on the first deploy of a version (later deploys of the same
  // version keep the first one; bump to get a new tag)
  const app = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
  const vtag = `pages-v${app}`;
  let tagged = '';
  try {
    git(['fetch', '-q', opt.remote, `refs/tags/${vtag}:refs/tags/${vtag}`]);
  } catch {
    /* not on the remote */
  }
  if (!git(['tag', '-l', vtag])) {
    git(['tag', '-a', vtag, ref, '-m', `sclab-web ${app} deployed`]);
    tagged = vtag;
  } else if (git(['rev-parse', `${vtag}^{commit}`]) !== git(['rev-parse', ref])) {
    console.warn(`${vtag} stays on its first deploy: bump the version for a new one`);
  }
  if (opt.push) {
    git(['push', opt.remote, `${ref}:${ref}`, ...(tagged ? [`refs/tags/${tagged}`] : [])]);
    console.log(`version: ${opt.host}/${m[1]}/${m[2]}/tag/${vtag}/index.html`);
    const sha = git(['rev-parse', '--short', ref]);
    console.log(`live at ${opt.host}${base}index.html\nthis deploy: ${opt.host}/${m[1]}/${m[2]}/commit/${sha}/index.html`);
  } else console.log(`not pushed (--push): would be live at ${opt.host}${base}`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
