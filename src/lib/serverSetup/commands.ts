// The local server's install and start commands (docs/contracts/server-setup.md): what a user pastes into a terminal
// to run a Jupyter server the hosted app connects to (setup 1 of docs/contracts/kernel-backends.md). Pure: no DOM, no
// network. The server needs Jupyter, sclab at the pinned commit and the third-party deps of the Python the app sends
// into the kernel (src/lib/backend/kernel/sources.ts), all at the tested versions (the constraints file the app serves).
// Every user value is quoted for its shell; the token never appears (Jupyter makes one and prints it).

import { CONSTRAINTS_FILE, EXTRAS, HELPER_DEPS, LAB_DEPS, PYTHON, SCLAB_GIT, SCLAB_SHA } from './pins';

export type ServerOs = 'unix' | 'windows';

export interface ServerOptions {
  /** 'unix': bash or zsh (macOS, Linux); 'windows': PowerShell */
  os: ServerOs;
  /** sclab extras (names from EXTRAS) */
  extras: string[];
  /** JupyterLab next to the server (started with `jupyter lab`) */
  lab: boolean;
  /** published package names, optionally with extras and a version specifier (PLUGIN_SPEC) */
  plugins: string[];
  /** the server's root folder, created if missing; `~` (Windows also %USERPROFILE%) is the home folder */
  dataDir: string;
  /** 1024..65535 */
  port: number;
  /** the page's own origin: the one origin the server lets in (never '*') */
  origin: string;
  /** the page's base URL (document.baseURI), where the constraints file is served; default `<origin>/` */
  base?: string;
}

export interface ServerCommands {
  install: string;
  start: string;
}

/** The venv, in the home folder. */
export const VENV = { unix: '~/sclab-server', windows: '%USERPROFILE%\\sclab-server' } as const;
export const DEFAULT_DATA_DIR = { unix: '~/sclab-data', windows: '%USERPROFILE%\\sclab-data' } as const;
export const DEFAULT_PORT = 8888;

export const PORT_ERROR = 'Use a port from 1024 to 65535';
export const pluginError = (spec: string) => `Not a package name: ${spec}`;
export const DATA_DIR_EMPTY = 'Enter a folder';
export const DATA_DIR_BAD = "Folder names can't contain line breaks";

/** A published package: a PEP 508 name, optional extras, optional version specifiers. No URLs, paths, markers, spaces
 *  or shell metacharacters ($ ` ; | & < > ( ) quotes ...) beyond the comparison operators, which are quoted. */
const NAME = '[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?';
const VER = '(?:===|==|~=|!=|<=|>=|<|>)[A-Za-z0-9.*+!_-]+';
export const PLUGIN_SPEC = new RegExp(`^${NAME}(?:\\[${NAME}(?:,${NAME})*\\])?(?:${VER}(?:,${VER})*)?$`);

/** The plugins field: names separated by spaces (commas between names too). */
export function parsePlugins(text: string): { names: string[]; bad: string[] } {
  const names: string[] = [];
  const bad: string[] = [];
  for (const w of text.split(/\s+/).filter(Boolean)) {
    if (PLUGIN_SPEC.test(w)) {
      if (!names.includes(w)) names.push(w);
    } else bad.push(w);
  }
  return { names, bad };
}

/** What's wrong with the options, per field (UI words); none: {}. */
export function checkOptions(o: ServerOptions): { port?: string; plugins?: string; dataDir?: string; origin?: string; extras?: string } {
  const err: ReturnType<typeof checkOptions> = {};
  if (!Number.isInteger(o.port) || o.port < 1024 || o.port > 65535) err.port = PORT_ERROR;
  const badPlugin = o.plugins.find((p) => !PLUGIN_SPEC.test(p));
  if (badPlugin !== undefined) err.plugins = pluginError(badPlugin);
  if (!o.dataDir.trim()) err.dataDir = DATA_DIR_EMPTY;
  else if (/[\0\r\n]/.test(o.dataDir)) err.dataDir = DATA_DIR_BAD;
  const badOrigin = originError(o.origin, o.base);
  if (badOrigin) err.origin = badOrigin;
  const unknown = o.extras.filter((x) => !EXTRAS.some((e) => e.name === x));
  if (unknown.length) err.extras = `Unknown sclab extra: ${unknown.join(', ')}`;
  return err;
}

function originError(origin: string, base?: string): string {
  let u: URL;
  try {
    u = new URL(origin);
  } catch {
    return `Not an origin: ${origin}`;
  }
  if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.origin !== origin) return `Not an origin: ${origin}`;
  if (base !== undefined) {
    try {
      if (new URL(base).origin !== origin) return `The base URL isn't on ${origin}`;
    } catch {
      return `Not a URL: ${base}`;
    }
  }
  return '';
}

// ---------------------------------------------------------------- quoting

const SAFE_SH = /^[A-Za-z0-9_@%+=:,./-]+$/;
/** One word for bash/zsh: as is when it is plain, else single quotes (a ' inside as '\''). */
export function shQuote(s: string): string {
  return s && SAFE_SH.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`;
}

/** A path for bash/zsh: `~` and `~/…` are the home folder ("$HOME", the rest quoted), else shQuote. */
export function shPath(p: string): string {
  if (p === '~') return '"$HOME"';
  if (p.startsWith('~/')) {
    const rest = p.slice(1);
    return SAFE_SH.test(rest) ? `"$HOME${rest}"` : `"$HOME"${shQuote(rest)}`;
  }
  return shQuote(p);
}

/** One PowerShell string literal: single quotes, every kind of single quote PowerShell honours doubled. */
export function psQuote(s: string): string {
  return `'${s.replace(/['‘’‚‛]/g, (q) => q + q)}'`;
}

const PS_HOME = /^(?:~|%USERPROFILE%|\$env:USERPROFILE|\$\{env:USERPROFILE\})(?=$|[\\/])/i;
/** A path as a PowerShell expression: the home folder through $env:USERPROFILE, the rest a literal. */
export function psPath(p: string): string {
  const m = p.match(PS_HOME);
  if (!m) return psQuote(p);
  const rest = p.slice(m[0].length).replace(/^[\\/]+/, '');
  return rest ? `(Join-Path $env:USERPROFILE ${psQuote(rest)})` : '$env:USERPROFILE';
}

// ---------------------------------------------------------------- the commands

/** sclab and its extras at the pinned commit, as a PEP 508 direct reference. */
export function sclabRequirement(extras: string[]): string {
  const ordered = EXTRAS.map((e) => e.name).filter((n) => extras.includes(n));
  return `sclab${ordered.length ? `[${ordered.join(',')}]` : ''} @ git+${SCLAB_GIT}@${SCLAB_SHA}`;
}

/** The constraints file's URL: on the page's own base URL. */
export function constraintsUrl(o: Pick<ServerOptions, 'origin' | 'base'>): string {
  return new URL(CONSTRAINTS_FILE, o.base ?? `${o.origin}/`).href;
}

/** Everything `uv pip install` gets after its options. */
function requirements(o: ServerOptions): string[] {
  return [sclabRequirement(o.extras), ...HELPER_DEPS, ...(o.lab ? LAB_DEPS : []), ...o.plugins];
}

/** The server's options (both shells): the page's origin only, on 127.0.0.1, Ctrl-C stops it at once. */
function serverArgs(o: ServerOptions): string[] {
  return [
    '--no-browser',
    // one Ctrl-C stops the server (else Jupyter asks y/n and keeps running for 5 s)
    '--ServerApp.answer_yes=True',
    '--ServerApp.ip=127.0.0.1',
    `--ServerApp.port=${o.port}`,
    // the port asked for or none (else Jupyter takes the next free one)
    '--ServerApp.port_retries=0',
    `--ServerApp.allow_origin=${o.origin}`,
  ];
}

/** The install and start commands; throws on options checkOptions refuses. */
export function serverCommands(o: ServerOptions): ServerCommands {
  const err = Object.values(checkOptions(o));
  if (err.length) throw new Error(err.join(' · '));
  return o.os === 'windows' ? windows(o) : unix(o);
}

// The venv gets uv's own Python (--managed-python): the same build everywhere, with the headers a package without a
// wheel for the platform needs to build (annoy, which sclab[doublets] pulls in, has none). --allow-existing: a re-run
// keeps the venv and updates it.

function unix(o: ServerOptions): ServerCommands {
  const venv = shPath(VENV.unix);
  const install = [
    // uv's installer puts it in ~/.local/bin, which this shell's PATH may not have yet
    'command -v uv >/dev/null || { curl -LsSf https://astral.sh/uv/install.sh | sh && export PATH="$HOME/.local/bin:$PATH"; }',
    `uv venv --allow-existing --managed-python --python ${PYTHON} ${venv}`,
    ['uv pip install --python', venv, '-c', shQuote(constraintsUrl(o)), ...requirements(o).map(shQuote)].join(' '),
  ].join(' &&\n');
  const dir = shPath(o.dataDir);
  const exe = shPath(`${VENV.unix}/bin/jupyter-${o.lab ? 'lab' : 'server'}`);
  const start = [
    `mkdir -p ${dir}`,
    [exe, ...serverArgs(o).map(shQuote), `--ServerApp.root_dir=${dir}`].join(' '),
  ].join(' &&\n');
  return { install, start };
}

function windows(o: ServerOptions): ServerCommands {
  const venv = '"$env:USERPROFILE\\sclab-server"';
  const install = [
    // uv's installer puts it in ~\.local\bin, which this session's Path may not have yet
    'if (-not (Get-Command uv -ErrorAction SilentlyContinue)) { irm https://astral.sh/uv/install.ps1 | iex; $env:Path = "$env:USERPROFILE\\.local\\bin;$env:Path" }',
    `uv venv --allow-existing --managed-python --python ${PYTHON} ${venv}`,
    ['uv pip install --python', venv, '-c', psQuote(constraintsUrl(o)), ...requirements(o).map(psQuote)].join(' '),
  ].join('\n');
  const exe = `"$env:USERPROFILE\\sclab-server\\Scripts\\jupyter-${o.lab ? 'lab' : 'server'}.exe"`;
  const start = [
    `$data = ${psPath(o.dataDir)}`,
    'New-Item -ItemType Directory -Force -Path $data | Out-Null',
    // every option quoted: PowerShell would split an unquoted -a.b=c at the dot
    ['&', exe, ...serverArgs(o).map(psQuote), '"--ServerApp.root_dir=$data"'].join(' '),
  ].join('\n');
  return { install, start };
}
