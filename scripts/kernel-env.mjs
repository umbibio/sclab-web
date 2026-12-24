// Dev environment for the Python side (kernel backend, server extension, tests): a uv venv in .venv-kernel/ with sclab
// (built from a git ref of the sclab checkout, from a clean `git archive`; the checkout is only read) and this package
// in editable mode, plus the test extras.
//
//   node scripts/kernel-env.mjs [--sclab-repo PATH] [--ref 08b70d9] [--wheel FILE] [--venv .venv-kernel] [--lab]
//   --lab: JupyterLab too (the package's `lab` extra), e.g. a throwaway venv for npm run check:kernel-lab
//   .venv-kernel/bin/sclab-web            run the app (needs `npm run build:kernel` first)
//   .venv-kernel/bin/python -m pytest     the Python tests
//
// Needs network on first run (pypi.org, files.pythonhosted.org). uv: PATH or ~/.local/bin/uv.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { PYTHON, SCLAB_REF } from './pins.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
/** The sclab checkout next to the sclab-web checkout (a worktree resolves to its main checkout's sibling). */
function defaultSclabRepo() {
  const here = resolve(root, '../sclab');
  if (existsSync(here)) return here;
  try {
    const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: root, encoding: 'utf8' }).trim();
    return resolve(dirname(common), '../sclab');
  } catch {
    return here;
  }
}
const { values: args } = parseArgs({
  options: {
    'sclab-repo': { type: 'string', default: process.env.SCLAB_REPO ?? defaultSclabRepo() },
    // the pinned sclab commit (scripts/pins.mjs), as scripts/build-pyodide.mjs
    ref: { type: 'string', default: SCLAB_REF },
    wheel: { type: 'string' },
    venv: { type: 'string', default: join(root, '.venv-kernel') },
    python: { type: 'string', default: PYTHON },
    lab: { type: 'boolean', default: false },
  },
});

const uvLocal = join(homedir(), '.local/bin/uv');
const uv = existsSync(uvLocal) ? uvLocal : 'uv';
const run = (cmd, a, opts = {}) => execFileSync(cmd, a, { stdio: 'inherit', cwd: root, ...opts });
const venv = resolve(args.venv);
const py = join(venv, 'bin/python');

if (!existsSync(py)) run(uv, ['venv', '--python', args.python, venv]);

let wheel = args.wheel && resolve(args.wheel);
const tmp = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'sclab-web-kenv-'));
try {
  if (!wheel) {
    const repo = args['sclab-repo'];
    const commit = execFileSync('git', ['-C', repo, 'rev-parse', '--short', args.ref], { encoding: 'utf8' }).trim();
    console.log(`Building sclab wheel from ${repo} @ ${args.ref} (${commit})`);
    const src = join(tmp, 'src');
    mkdirSync(src);
    execFileSync('sh', ['-c', `git -C "${repo}" archive "${args.ref}" | tar -x -C "${src}"`], { stdio: 'inherit' });
    const out = join(tmp, 'wheel');
    run(uv, ['build', '--wheel', '--out-dir', out, src]);
    wheel = join(out, readdirSync(out).find((f) => f.endsWith('.whl')));
  }
  // sclab's wheel first (this package asks for sclab>=...: the local wheel satisfies it), then the editable install
  run(uv, ['pip', 'install', '--python', py, '--prerelease', 'if-necessary', wheel, '-e', `${root}[${args.lab ? 'test,lab' : 'test'}]`]);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
console.log(`\nReady: ${venv}\n  ${join(venv, 'bin/python')} -m pytest\n  ${join(venv, 'bin/sclab-web')}`);
