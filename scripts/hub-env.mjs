// A throwaway JupyterHub for scripts/check-hub.mjs: a REAL JupyterHub (its own uv venv), configurable-http-proxy (npm)
// and the single-user servers run by .venv-kernel's Python (sclab, jupyter_server, this checkout's sclab_web through
// PYTHONPATH) with only `jupyterhub` and the modules its singleuser imports added from a --target folder. Nothing is
// installed into .venv-kernel. Everything lives in a cache folder under $TMPDIR (reused by later runs).
//
//   node scripts/hub-env.mjs [--cache DIR]      install (needs pypi.org, files.pythonhosted.org, registry.npmjs.org)
//
// Exports `hubEnv(cache)` → {cache, hubPython, chp, suPath, ok, missing} for check-hub.mjs.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const defaultCache = () => process.env.SCLAB_HUB_CACHE ?? join(process.env.TMPDIR ?? tmpdir(), 'sclab-web-hub');
/** the kernel environment the single-user servers run in */
export const kernelPython = () => join(root, '.venv-kernel/bin/python');
/** what jupyterhub.singleuser imports that .venv-kernel doesn't have (installed --no-deps next to jupyterhub) */
const SU_EXTRA = ['aiohttp', 'multidict', 'yarl', 'propcache', 'aiohappyeyeballs', 'aiosignal', 'frozenlist', 'sqlalchemy', 'alembic', 'mako', 'pyjwt'];

function uv() {
  const local = join(homedir(), '.local/bin/uv');
  return existsSync(local) ? local : 'uv';
}

export function hubEnv(cache = defaultCache()) {
  const hubPython = join(cache, 'venv/bin/python');
  const chp = join(cache, 'chp/node_modules/.bin/configurable-http-proxy');
  const suPath = join(cache, 'su');
  const missing = [];
  if (!existsSync(hubPython)) missing.push('hub venv');
  if (!existsSync(chp)) missing.push('configurable-http-proxy');
  if (!existsSync(join(suPath, 'jupyterhub'))) missing.push('singleuser modules');
  return { cache, hubPython, chp, suPath, ok: missing.length === 0, missing };
}

/** Can .venv-kernel's Python import jupyterhub.singleuser with `suPath`? '' or the error. */
export function singleuserImport(suPath) {
  try {
    execFileSync(kernelPython(), ['-c', 'import jupyterhub.singleuser.app, jupyterhub.singleuser.mixins'], {
      env: { ...process.env, PYTHONPATH: suPath },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return '';
  } catch (e) {
    return String(e.stderr ?? e.message).trim().split('\n').pop();
  }
}

export function install(cache = defaultCache()) {
  mkdirSync(cache, { recursive: true });
  const env = hubEnv(cache);
  const run = (cmd, args, cwd = cache) => execFileSync(cmd, args, { cwd, stdio: 'inherit' });
  if (!existsSync(env.hubPython)) {
    run(uv(), ['venv', '-q', '--python', '3.12', join(cache, 'venv')]);
    run(uv(), ['pip', 'install', '-q', '--python', env.hubPython, 'jupyterhub']);
  }
  const version = execFileSync(env.hubPython, ['-c', 'import jupyterhub; print(jupyterhub.__version__)'], { encoding: 'utf8' }).trim();
  if (!existsSync(join(env.suPath, 'jupyterhub'))) {
    // the same versions as the hub's venv
    const freeze = execFileSync(uv(), ['pip', 'freeze', '--python', env.hubPython], { encoding: 'utf8' });
    const pins = SU_EXTRA.map((p) => freeze.split('\n').find((l) => l.toLowerCase().startsWith(`${p}==`)) ?? p);
    run(uv(), ['pip', 'install', '-q', '--no-deps', '--target', env.suPath, `jupyterhub==${version}`, ...pins]);
  }
  if (!existsSync(env.chp)) {
    const dir = join(cache, 'chp');
    mkdirSync(dir, { recursive: true });
    if (!existsSync(join(dir, 'package.json'))) writeFileSync(join(dir, 'package.json'), '{"private": true}\n');
    run('npm', ['install', '--no-audit', '--no-fund', '--silent', 'configurable-http-proxy'], dir);
  }
  const err = singleuserImport(env.suPath);
  if (err) throw new Error(`jupyterhub.singleuser does not import in .venv-kernel with ${env.suPath}: ${err}`);
  console.log(`JupyterHub ${version} ready in ${cache}`);
  return hubEnv(cache);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf('--cache');
  install(i > 0 ? process.argv[i + 1] : defaultCache());
}
