// deploy-pages --viewer as a dry run with a synthetic dataset (docs/contracts/viewer.md): a viewer directory with
// viewer.json (one local file with its sha256, one remote address, embed_allow) and a data file it doesn't list; then
//   - dist/ has viewer.json, the listed file (same bytes) and not the unlisted one; no examples; _headers with
//     frame-ancestors 'self' and embed_allow; git left alone (no ref, no tag);
//   - refused before building: no --branch or --branch pages, a sha256 that doesn't match, a viewer.json the app
//     wouldn't read, a listed file missing;
//   - the built viewer served over HTTP and opened in Pyodide (scripts/smoke-viewer.mjs);
//   - a full-app deploy's _headers: frame-ancestors 'none' and X-Frame-Options DENY.
// dist/ is left as the last (full-app, --no-demo) build. Needs the Pyodide bundle (npm run build:pyodide) and the
// synthetic dataset ($SCLAB_SYNTHETIC_H5AD, default /tmp/claude-1001/synthetic_3k.h5ad: 3,000 × 2,000).
//
//   node scripts/test-viewer-deploy.mjs
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SYN = process.env.SCLAB_SYNTHETIC_H5AD || '/tmp/claude-1001/synthetic_3k.h5ad';
if (!existsSync(SYN)) throw new Error(`no synthetic dataset at ${SYN} (set SCLAB_SYNTHETIC_H5AD)`);
const git = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (cond, what) => eq(!!cond, true, what);
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');

const HOST = 'https://pages.example.test';
const refs = () => git(['for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads/', 'refs/tags/']);
const before = refs();
const env = { ...process.env };
delete env.VITE_SCLAB_LIVE_URL;
const run = (args) => spawnSync('node', [join(root, 'scripts/deploy-pages.mjs'), ...args], { cwd: root, env, encoding: 'utf8' });

// the viewer directory: synthetic data only, placeholder hosts
const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'viewer-deploy-'));
copyFileSync(SYN, join(dir, 'synthetic.h5ad'));
writeFileSync(join(dir, 'unlisted.h5ad'), 'not listed: never deployed');
const CONFIG = {
  datasets: [
    {
      id: 'synthetic',
      title: 'Synthetic example',
      description_md: 'Synthetic cells for the **viewer** test',
      cells: 3000,
      genes: 2000,
      file: 'synthetic.h5ad',
      sha256: sha(join(dir, 'synthetic.h5ad')),
      citation: { short: 'Example et al. 2027 · Journal', full: 'Example A. A synthetic dataset. Journal (2027).', doi: '10.1234/example' },
      data_links: [{ label: 'Download .h5ad', url: 'https://data.example.org/synthetic.h5ad' }],
      figures: [],
      code_url: 'https://data.example.org/synthetic.h5ad',
    },
    {
      id: 'remote',
      title: 'Remote example',
      description_md: '',
      cells: 10,
      genes: 10,
      url: 'https://data.example.org/remote.h5ad',
      citation: { short: 'Remote 2027', full: 'Remote. (2027).' },
    },
  ],
  embed_allow: ['https://journal.example.com', 'https://lab.example.org:8443'],
  sclab_site_url: 'https://sclab.example.org',
};
const writeConfig = (c) => writeFileSync(join(dir, 'viewer.json'), JSON.stringify(c, null, 2));

try {
  // refused before anything is built
  writeConfig(CONFIG);
  let r = run(['--dry-run', '--viewer', dir, '--host', HOST]);
  ok(r.status !== 0 && /branch of its own/.test(r.stderr), 'no --branch: refused');
  r = run(['--dry-run', '--viewer', dir, '--branch', 'pages', '--host', HOST]);
  ok(r.status !== 0 && /branch of its own/.test(r.stderr), '--branch pages: refused');
  writeConfig({ ...CONFIG, datasets: [{ ...CONFIG.datasets[0], sha256: 'b'.repeat(64) }] });
  r = run(['--dry-run', '--viewer', dir, '--branch', 'viewer-test', '--host', HOST]);
  ok(r.status !== 0 && /refusing synthetic\.h5ad: sha256/.test(r.stderr), 'a sha256 that does not match: refused');
  writeConfig({ ...CONFIG, embed_allow: ['https://journal.example.com/article'] });
  r = run(['--dry-run', '--viewer', dir, '--branch', 'viewer-test', '--host', HOST]);
  ok(r.status !== 0 && /viewer\.json: embed_allow\[0\]/.test(r.stderr), 'a viewer.json the app would not read: refused, named');
  writeConfig({ ...CONFIG, datasets: [{ ...CONFIG.datasets[0], file: 'missing.h5ad' }] });
  r = run(['--dry-run', '--viewer', dir, '--branch', 'viewer-test', '--host', HOST]);
  ok(r.status !== 0 && /no missing\.h5ad/.test(r.stderr), 'a listed file missing: refused');

  // the dry run
  writeConfig(CONFIG);
  r = run(['--dry-run', '--viewer', dir, '--branch', 'viewer-test', '--host', HOST]);
  if (r.status !== 0) throw new Error(`viewer dry run failed:\n${r.stdout}\n${r.stderr}`);
  const dist = join(root, 'dist');
  eq(JSON.parse(readFileSync(join(dist, 'viewer.json'), 'utf8')), CONFIG, 'dist/viewer.json: the configuration');
  eq(sha(join(dist, 'synthetic.h5ad')), CONFIG.datasets[0].sha256, 'the listed file, same bytes');
  ok(!existsSync(join(dist, 'unlisted.h5ad')), 'an unlisted file stays behind');
  ok(!existsSync(join(dist, 'demo')), 'no examples in a viewer');
  eq(readFileSync(join(dist, '_headers'), 'utf8'), "/*\n  Content-Security-Policy: frame-ancestors 'self' https://journal.example.com https://lab.example.org:8443\n", '_headers: frame-ancestors self and embed_allow');
  ok(r.stdout.includes('viewer: 2 datasets, data: synthetic.h5ad'), 'the dry run names the viewer and its data');
  eq(refs(), before, 'git left alone: no ref or tag moved');

  // served and opened in Pyodide
  const s = spawnSync('node', [join(root, 'scripts/smoke-viewer.mjs'), dist], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  process.stdout.write(s.stdout.split('\n').filter((l) => l.startsWith('ok ')).map((l) => `  smoke ${l}\n`).join(''));
  if (s.status !== 0) throw new Error(`smoke-viewer failed:\n${s.stdout}\n${s.stderr}`);
  n++;

  // a full-app deploy: never framed
  r = run(['--dry-run', '--no-demo', '--host', HOST]);
  if (r.status !== 0) throw new Error(`deploy dry run failed:\n${r.stdout}\n${r.stderr}`);
  eq(readFileSync(join(dist, '_headers'), 'utf8'), "/*\n  Content-Security-Policy: frame-ancestors 'none'\n  X-Frame-Options: DENY\n", "a full-app deploy: frame-ancestors 'none', X-Frame-Options DENY");
  ok(!existsSync(join(dist, 'viewer.json')) && !existsSync(join(dist, 'synthetic.h5ad')), 'a full-app build has no viewer');
  eq(refs(), before, 'git still left alone');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log(`viewer deploy: ${n} checks passed`);
