// Build the app for the git server's pages proxy and commit it to the `pages` branch:
//   <host>/OWNER/REPO/branch/pages/index.html     the latest deploy
//   <host>/OWNER/REPO/commit/<pages sha>/index.html  a given deploy
//   <host>/OWNER/REPO/tag/pages-v<version>/index.html  a version's first deploy
// <host> is --host, else $SCLAB_PAGES_HOST, else the first line of ./pages-host.local (untracked: *.local).
// (the proxy serves a branch's or commit's files as is; only public repositories render). The build's base is
// relative ('./'), so each deploy only loads its own files under whatever URL it is served from.
//
//   node scripts/deploy-pages.mjs [--push | --dry-run] [--no-demo] [--remote origin] [--branch pages] [--host <pages host>]
//                                 [--viewer <dir> --branch <its own branch>]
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
//
// --viewer <dir>: a published dataset viewer (docs/contracts/viewer.md), a separate deploy on a branch of its own
// (--branch, not pages; no version tag, no examples). <dir>/viewer.json is checked as the app reads it
// (src/lib/viewer/config.ts) and copied to dist/; each dataset's local `file` is copied next to it after the same guard:
// only files viewer.json lists, each with the sha256 it lists (a file of <dir> not listed stays behind).
// Every deploy gets a _headers file (CSP frame-ancestors; hosts that read _headers enforce it): the full app 'none'
// (never framed), a viewer 'self' and its embed_allow. Hosts that ignore it rely on the app's own guard
// (src/lib/viewer/frameGuard.ts).
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
    branch: { type: 'string' },
    host: { type: 'string' },
    'no-demo': { type: 'boolean', default: false },
    viewer: { type: 'string' },
  },
});
if (opt.push && opt['dry-run']) throw new Error('--push and --dry-run: pick one');
if (opt.viewer && (!opt.branch || opt.branch === 'pages')) throw new Error('--viewer deploys to a branch of its own: pass --branch <name> (not pages)');
opt.branch ??= 'pages';
if (opt.push && process.env.SCLAB_DEMO_UNAPPROVED === '1') throw new Error('SCLAB_DEMO_UNAPPROVED=1 is for local checks: unset it to deploy');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// a viewer's configuration, checked before anything is built
let viewer = null;
if (opt.viewer) {
  const dir = resolve(opt.viewer);
  const file = join(dir, 'viewer.json');
  if (!existsSync(file)) throw new Error(`--viewer: no viewer.json in ${dir}`);
  const { parseViewerConfig } = await import(new URL('../src/lib/viewer/config.ts', import.meta.url).href);
  let raw;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    throw new Error(`--viewer: viewer.json is not JSON (${e.message})`);
  }
  const parsed = parseViewerConfig(raw);
  if (!parsed.ok) throw new Error(`--viewer: viewer.json: ${parsed.error}`);
  const data = parsed.config.datasets.filter((d) => d.file);
  for (const d of data) {
    const p = join(dir, d.file);
    if (!existsSync(p)) throw new Error(`--viewer: ${d.id}: no ${d.file} in ${dir}`);
    const got = createHash('sha256').update(readFileSync(p)).digest('hex');
    if (got !== d.sha256) throw new Error(`--viewer: refusing ${d.file}: sha256 ${got}, viewer.json lists ${d.sha256}`);
  }
  viewer = { dir, file, config: parsed.config, data };
}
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
// the viewer tier (viewer.json by_address: the viewer host): no coi-serviceworker, no cross-origin isolation (vite.config.ts)
const tier = viewer?.config.by_address ? { SCLAB_VIEWER_TIER: '1' } : {};
execFileSync('npx', ['vite', 'build', '--base', './'], { cwd: root, stdio: 'inherit', env: { ...process.env, VITE_SCLAB_LIVE_URL: live, ...tier } });
const dist = join(root, 'dist');
if (tier.SCLAB_VIEWER_TIER && (existsSync(join(dist, 'coi-serviceworker.min.js')) || readFileSync(join(dist, 'index.html'), 'utf8').includes('coi-serviceworker')))
  throw new Error('viewer tier: the build still has coi-serviceworker');
if (tier.SCLAB_VIEWER_TIER && !readFileSync(join(dist, 'index.html'), 'utf8').includes('<meta name="referrer" content="no-referrer"'))
  throw new Error('viewer tier: the build has no referrer policy');
// the deployed version, read by the live address and by pinned copies (src/lib/state/appVersion.svelte.ts)
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
writeFileSync(join(dist, 'version.json'), `${JSON.stringify({ version })}\n`);

// the example datasets (dist/demo/); a viewer has none
const demo = opt['no-demo'] || viewer ? [] : buildDemo({ out: dist });

// a viewer: viewer.json and its data files at the root (the same bytes as checked above)
if (viewer) {
  copyFileSync(viewer.file, join(dist, 'viewer.json'));
  for (const d of viewer.data) copyFileSync(join(viewer.dir, d.file), join(dist, d.file));
}

// frame-ancestors for hosts that read _headers (the app's own guard covers the others)
const ancestors = viewer ? ["'self'", ...viewer.config.embed_allow].join(' ') : "'none'";
writeFileSync(join(dist, '_headers'), `/*\n  Content-Security-Policy: frame-ancestors ${ancestors}\n${viewer ? '' : '  X-Frame-Options: DENY\n'}`);

// research data never leaves the machine (see .gitignore): only demo.json's and viewer.json's own files, by path and sha256
const { files, allowed, bad } = dataGuard(dist);
if (bad.length) throw new Error(`refusing to deploy data-like files: ${bad.join(', ')}`);
const demoAllowed = allowed.filter((f) => f.startsWith('demo/'));
if (demoAllowed.length !== demo.length) throw new Error(`demo: ${demo.length} datasets built, ${demoAllowed.length} in dist/demo/`);
if (viewer && allowed.length - demoAllowed.length !== viewer.data.length) throw new Error(`viewer: ${viewer.data.length} data files listed, ${allowed.length - demoAllowed.length} in dist/`);
const demoNote = viewer
  ? `viewer: ${viewer.config.datasets.length} datasets, data: ${viewer.data.map((d) => d.file).join(', ') || 'none'}, frame-ancestors ${ancestors}`
  : opt['no-demo'] ? 'no demo' : `demo: ${demoAllowed.join(', ')}`;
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
  // a viewer is no version of the app: its branch only, no tag
  if (!viewer) {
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
  }
  if (opt.push) {
    git(['push', opt.remote, `${ref}:${ref}`, ...(tagged ? [`refs/tags/${tagged}`] : [])]);
    if (!viewer) console.log(`version: ${opt.host}/${m[1]}/${m[2]}/tag/${vtag}/index.html`);
    const sha = git(['rev-parse', '--short', ref]);
    console.log(`live at ${opt.host}${base}index.html\nthis deploy: ${opt.host}/${m[1]}/${m[2]}/commit/${sha}/index.html`);
  } else console.log(`not pushed (--push): would be live at ${opt.host}${base}`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
