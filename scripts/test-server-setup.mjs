// Unit tests of the local server configurator's commands (src/lib/serverSetup, bundled for node by Vite): quoting of
// user values for bash (run for real: stubs of uv and jupyter in a temp home print the argv they get) and for
// PowerShell (the exact text), plugin names, both systems, the origin, base URL and port plumbing, the generated pins.
// No network, nothing installed.
//
//   node scripts/test-server-setup.mjs     (npm run test:server-setup also runs server-pins.mjs --check)
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const tmp = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'server-setup-'));
let n = 0;
const ok = (cond, what) => {
  n++;
  if (!cond) throw new Error(`FAILED: ${what}`);
};
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const throws = (fn, re, what) => {
  n++;
  try {
    fn();
  } catch (e) {
    if (re.test(e.message)) return;
    throw new Error(`FAILED: ${what} · threw ${e.message}`);
  }
  throw new Error(`FAILED: ${what} · didn't throw`);
};

try {
  await build({
    configFile: false,
    root,
    logLevel: 'warn',
    publicDir: false,
    build: { outDir: join(tmp, 'bundle'), emptyOutDir: true, minify: false, lib: { entry: join(root, 'scripts/server-setup.entry.ts'), formats: ['es'], fileName: 'setup' } },
  });
  const S = await import(pathToFileURL(join(tmp, 'bundle', 'setup.js')).href);
  const ORIGIN = 'https://app.example.org';
  const opts = (o = {}) => ({ os: 'unix', extras: [], lab: false, plugins: [], dataDir: '~/sclab-data', port: 8888, origin: ORIGIN, ...o });

  // ---------------------------------------------------------------- pins (generated)
  ok(/^[0-9a-f]{40}$/.test(S.SCLAB_SHA), 'SCLAB_SHA is a full commit');
  ok(/^3\.\d+$/.test(S.PYTHON), `PYTHON ${S.PYTHON}`);
  ok(S.EXTRAS.length > 0 && S.EXTRAS.every((x) => x.name && x.packages.length && x.uses), 'every extra has packages and what uses it');
  ok(!S.EXTRAS.some((x) => x.name === 'r' || x.packages.some((p) => /^(rpy2|anndata2ri)/.test(p))), 'no R-only extra');
  ok(S.EXTRAS.some((x) => x.name === 'doublets'), 'doublets is offered');
  ok(!S.HELPER_DEPS.some((d) => /^sclab\b/.test(d)) && S.HELPER_DEPS.some((d) => /^jupyter_server\b/.test(d)) && S.HELPER_DEPS.some((d) => /^ipykernel\b/.test(d)), 'helper deps: Jupyter Server and ipykernel, not sclab');
  ok(/^server\/constraints-[0-9a-f]+\.txt$/.test(S.CONSTRAINTS_FILE) && existsSync(join(root, 'public', S.CONSTRAINTS_FILE)), `the constraints file is in public/ (${S.CONSTRAINTS_FILE})`);

  // ---------------------------------------------------------------- plugins
  for (const good of ['sclab-scbamqc', 'celltypist', 'my_pkg', 'a.b', 'Pkg2', 'x[extra]', 'x[a,b]>=1.0', 'x==1.2.3', 'x~=1.4', 'x>=1,<2', 'x!=1.0.post1', 'x===1', 'a'])
    ok(S.PLUGIN_SPEC.test(good), `plugin accepted: ${good}`);
  for (const bad of ['foo!bar', 'x; rm -rf ~', '$(id)', '`id`', 'x|y', 'x&y', "x'", 'x"', 'git+https://h/x', './local', '/abs', 'x @ https://h/x.whl', '-e', '--index-url=x', 'x>1;python_version<"4"', 'x y', '-x', 'x-', 'x[', 'x>=', 'ü', 'x\ny', 'x>$(id)'])
    ok(!S.PLUGIN_SPEC.test(bad), `plugin refused: ${JSON.stringify(bad)}`);
  eq(S.parsePlugins('  sclab-scbamqc   celltypist\nsclab-scbamqc '), { names: ['sclab-scbamqc', 'celltypist'], bad: [] }, 'parsePlugins: spaces and newlines separate, duplicates once');
  eq(S.parsePlugins('ok foo!bar'), { names: ['ok'], bad: ['foo!bar'] }, 'parsePlugins: the bad ones apart');
  eq(S.parsePlugins(''), { names: [], bad: [] }, 'parsePlugins: empty');
  eq(S.checkOptions(opts({ plugins: ['foo!bar'] })), { plugins: 'Not a package name: foo!bar' }, 'checkOptions names the bad plugin');
  throws(() => S.serverCommands(opts({ plugins: ['x;id'] })), /Not a package name: x;id/, 'serverCommands refuses a bad plugin');

  // ---------------------------------------------------------------- port, origin, base, data folder, extras
  for (const p of [1023, 65536, 0, -1, 8888.5, NaN]) eq(S.checkOptions(opts({ port: p })).port, 'Use a port from 1024 to 65535', `port ${p} refused`);
  for (const p of [1024, 8888, 65535]) eq(S.checkOptions(opts({ port: p })), {}, `port ${p} accepted`);
  for (const o of ['*', 'null', '', 'https://app.example.org/', 'https://app.example.org/x', 'ftp://h', 'javascript:alert(1)', 'https://a b'])
    ok(S.checkOptions(opts({ origin: o })).origin, `origin ${JSON.stringify(o)} refused`);
  ok(S.checkOptions(opts({ base: 'https://other.example/' })).origin, 'a base URL on another origin refused');
  eq(S.checkOptions(opts({ dataDir: '  ' })).dataDir, 'Enter a folder', 'empty data folder refused');
  eq(S.checkOptions(opts({ dataDir: 'a\nb' })).dataDir, "Folder names can't contain line breaks", 'a line break in the data folder refused');
  ok(S.checkOptions(opts({ extras: ['nope'] })).extras, 'an unknown extra refused');
  eq(S.sclabRequirement([]), `sclab @ git+${S.SCLAB_GIT}@${S.SCLAB_SHA}`, 'sclab without extras');
  const two = S.EXTRAS.slice(0, 2).map((x) => x.name);
  eq(S.sclabRequirement([...two].reverse()), `sclab[${two.join(',')}] @ git+${S.SCLAB_GIT}@${S.SCLAB_SHA}`, 'extras in sclab order');
  eq(S.constraintsUrl({ origin: ORIGIN }), `${ORIGIN}/${S.CONSTRAINTS_FILE}`, 'constraints on the origin by default');
  eq(S.constraintsUrl({ origin: ORIGIN, base: `${ORIGIN}/u/app/tag/v1/index.html` }), `${ORIGIN}/u/app/tag/v1/${S.CONSTRAINTS_FILE}`, 'constraints next to the page (base URL)');

  for (const os of ['unix', 'windows']) {
    const c = S.serverCommands(opts({ os, port: 9123, origin: 'http://localhost:5173', lab: os === 'windows' }));
    ok(c.start.includes('--ServerApp.port=9123') && !c.start.includes('8888'), `${os}: the port goes into start`);
    ok(c.start.includes('--ServerApp.allow_origin=http://localhost:5173') && !c.start.includes("allow_origin=*") && !/allow_origin='?\*/.test(c.start), `${os}: allow_origin is the origin, never *`);
    ok(c.start.includes('--ServerApp.ip=127.0.0.1') && c.start.includes('--no-browser') && c.start.includes('--ServerApp.answer_yes=True') && c.start.includes('--ServerApp.port_retries=0'), `${os}: 127.0.0.1, no browser, answer_yes, no other port`);
    ok(!/token/i.test(c.install + c.start), `${os}: no token in the commands`);
    ok(c.install.includes(`http://localhost:5173/${S.CONSTRAINTS_FILE}`), `${os}: constraints from the origin`);
    ok(c.install.includes(`--python ${S.PYTHON}`) && c.install.includes('--managed-python') && c.install.includes('--allow-existing'), `${os}: uv's Python ${S.PYTHON}, the venv kept on a re-run`);
    for (const d of S.HELPER_DEPS) ok(c.install.includes(d), `${os}: installs ${d}`);
  }

  // ---------------------------------------------------------------- unix, run in bash against stubs
  const home = join(tmp, 'home dir ü');
  const bin = join(tmp, 'bin');
  mkdirSync(bin, { recursive: true });
  const argvOut = join(tmp, 'argv');
  // a stub: its own name, then each argument on a line, then an end mark
  const stub = `#!/bin/sh\n{ basename "$0"; for a in "$@"; do printf '%s\\n' "$a"; done; echo @@END@@; } >> "${argvOut}"\n`;
  writeFileSync(join(bin, 'uv'), stub);
  chmodSync(join(bin, 'uv'), 0o755);
  for (const exe of ['jupyter-server', 'jupyter-lab']) {
    mkdirSync(join(home, 'sclab-server/bin'), { recursive: true });
    writeFileSync(join(home, 'sclab-server/bin', exe), stub);
    chmodSync(join(home, 'sclab-server/bin', exe), 0o755);
  }
  const bash = (script) => {
    rmSync(argvOut, { force: true });
    const r = spawnSync('bash', ['-c', script], { env: { PATH: `${bin}:/usr/bin:/bin`, HOME: home }, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`FAILED: bash exited ${r.status}: ${r.stderr}\n${script}`);
    return existsSync(argvOut) ? readFileSync(argvOut, 'utf8').split('@@END@@\n').filter(Boolean).map((x) => x.split('\n').slice(0, -1)) : [];
  };
  {
    const ex = S.EXTRAS.find((x) => x.name === 'doublets').name;
    const c = S.serverCommands(opts({ extras: [ex], lab: true, plugins: ['sclab-scbamqc', 'x[a,b]>=1,<2'], origin: 'https://h.example', base: 'https://h.example/p q/' }));
    ok(spawnSync('bash', ['-n', '-c', c.install]).status === 0 && spawnSync('bash', ['-n', '-c', c.start]).status === 0, 'unix: both commands parse in bash');
    const zsh = spawnSync('zsh', ['--version']).status === 0;
    if (zsh) ok(spawnSync('zsh', ['-n', '-c', c.install]).status === 0 && spawnSync('zsh', ['-n', '-c', c.start]).status === 0, 'unix: both commands parse in zsh');
    const calls = bash(c.install);
    eq(calls[0], ['uv', 'venv', '--allow-existing', '--managed-python', '--python', S.PYTHON, join(home, 'sclab-server')], 'unix install: uv venv in ~/sclab-server (uv on PATH: no installer)');
    eq(calls[1], ['uv', 'pip', 'install', '--python', join(home, 'sclab-server'), '-c', `https://h.example/p%20q/${S.CONSTRAINTS_FILE}`, `sclab[${ex}] @ git+${S.SCLAB_GIT}@${S.SCLAB_SHA}`, ...S.HELPER_DEPS, ...S.LAB_DEPS, 'sclab-scbamqc', 'x[a,b]>=1,<2'], 'unix install: uv pip install gets every requirement as one word');
    ok(!existsSync(join(home, '>=1')) && !existsSync(join(home, '<2')), 'unix install: no redirect from a version specifier');
    ok(c.install.startsWith('command -v uv >/dev/null || { curl -LsSf https://astral.sh/uv/install.sh | sh'), 'unix install: uv installed when missing');
  }
  const dirs = [
    ['~/sclab-data', join(home, 'sclab-data')],
    ['~/my data', join(home, 'my data')],
    ["~/it's \"q\" $HOME `id` !x \\ * ?", join(home, "it's \"q\" $HOME `id` !x \\ * ?")],
    ['~/Größe 数据 😀', join(home, 'Größe 数据 😀')],
    [join(tmp, 'abs path/with $dollar'), join(tmp, 'abs path/with $dollar')],
    [join(tmp, "plain'quote"), join(tmp, "plain'quote")],
    ['~', home],
  ];
  for (const [dir, want] of dirs) {
    for (const lab of [false, true]) {
      const c = S.serverCommands(opts({ dataDir: dir, lab, port: 8999, origin: 'https://h.example' }));
      const [call] = bash(c.start);
      ok(existsSync(want), `unix start: mkdir makes ${JSON.stringify(dir)}`);
      eq(call, [
        `jupyter-${lab ? 'lab' : 'server'}`,
        '--no-browser',
        '--ServerApp.answer_yes=True',
        '--ServerApp.ip=127.0.0.1',
        '--ServerApp.port=8999',
        '--ServerApp.port_retries=0',
        '--ServerApp.allow_origin=https://h.example',
        `--ServerApp.root_dir=${want}`,
      ], `unix start (${lab ? 'lab' : 'server'}): argv for ${JSON.stringify(dir)}`);
    }
  }
  eq(S.shPath('~/sclab-data'), '"$HOME/sclab-data"', 'shPath: a plain path under home stays readable');
  eq(S.shQuote("a'b"), `'a'\\''b'`, "shQuote: a ' inside");
  eq(S.shQuote('plain-1.0'), 'plain-1.0', 'shQuote: plain words as is');
  eq(S.shQuote(''), "''", 'shQuote: empty');

  // ---------------------------------------------------------------- PowerShell (the text)
  eq(S.psQuote("it's"), `'it''s'`, "psQuote: ' doubled");
  eq(S.psQuote('a\u2019b\u2018c'), `'a\u2019\u2019b\u2018\u2018c'`, 'psQuote: typographic single quotes doubled too (PowerShell honours them)');
  eq(S.psQuote('$env:X `n "q"'), `'$env:X \`n "q"'`, 'psQuote: $, backtick and " stay literal in single quotes');
  eq(S.psPath('%USERPROFILE%\\sclab-data'), "(Join-Path $env:USERPROFILE 'sclab-data')", 'psPath: %USERPROFILE%');
  eq(S.psPath('~\\my data'), "(Join-Path $env:USERPROFILE 'my data')", 'psPath: ~\\');
  eq(S.psPath('~/a/b'), "(Join-Path $env:USERPROFILE 'a/b')", 'psPath: ~/');
  eq(S.psPath('$env:USERPROFILE\\x'), "(Join-Path $env:USERPROFILE 'x')", 'psPath: $env:USERPROFILE');
  eq(S.psPath('%userprofile%'), '$env:USERPROFILE', 'psPath: the home folder itself');
  eq(S.psPath("D:\\Data\\it's ü"), `'D:\\Data\\it''s ü'`, 'psPath: an absolute path, quoted');
  eq(S.psPath('%USERPROFILE%x'), `'%USERPROFILE%x'`, 'psPath: not a home prefix');
  {
    const c = S.serverCommands(opts({ os: 'windows', extras: ['doublets'], lab: true, plugins: ['sclab-scbamqc'], dataDir: "%USERPROFILE%\\sclab data's", port: 8888, origin: 'https://h.example' }));
    const lines = c.install.split('\n');
    eq(lines[0], 'if (-not (Get-Command uv -ErrorAction SilentlyContinue)) { irm https://astral.sh/uv/install.ps1 | iex; $env:Path = "$env:USERPROFILE\\.local\\bin;$env:Path" }', 'windows install: uv from irm | iex when missing, on this session\'s Path');
    eq(lines[1], `uv venv --allow-existing --managed-python --python ${S.PYTHON} "$env:USERPROFILE\\sclab-server"`, 'windows install: the venv in %USERPROFILE%\\sclab-server');
    eq(
      lines[2],
      `uv pip install --python "$env:USERPROFILE\\sclab-server" -c 'https://h.example/${S.CONSTRAINTS_FILE}' 'sclab[doublets] @ git+${S.SCLAB_GIT}@${S.SCLAB_SHA}' ${[...S.HELPER_DEPS, ...S.LAB_DEPS, 'sclab-scbamqc'].map((x) => `'${x}'`).join(' ')}`,
      'windows install: every requirement single-quoted',
    );
    eq(c.start.split('\n'), [
      "$data = (Join-Path $env:USERPROFILE 'sclab data''s')",
      'New-Item -ItemType Directory -Force -Path $data | Out-Null',
      `& "$env:USERPROFILE\\sclab-server\\Scripts\\jupyter-lab.exe" '--no-browser' '--ServerApp.answer_yes=True' '--ServerApp.ip=127.0.0.1' '--ServerApp.port=8888' '--ServerApp.port_retries=0' '--ServerApp.allow_origin=https://h.example' "--ServerApp.root_dir=$data"`,
    ], 'windows start: the data folder made, jupyter-lab.exe from Scripts\\, every option quoted');
    ok(!/&&/.test(c.install + c.start), 'windows: no && (Windows PowerShell 5.1 has none)');
    const s2 = S.serverCommands(opts({ os: 'windows', dataDir: 'C:\\data' }));
    ok(s2.start.includes('Scripts\\jupyter-server.exe') && s2.start.startsWith("$data = 'C:\\data'"), 'windows start: jupyter-server.exe without Lab, an absolute folder');
  }
  eq(S.DEFAULT_DATA_DIR, { unix: '~/sclab-data', windows: '%USERPROFILE%\\sclab-data' }, 'default data folders');
  eq(S.DEFAULT_PORT, 8888, 'default port');
  console.log(`test:server-setup · ${n} checks passed`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
