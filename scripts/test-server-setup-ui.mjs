// "Set up a local server" in the app, in node against the mock backend: Vite bundles the store and the components as a
// server (SSR) build; the flows run through the store and the dialog renders to HTML with it. No DOM, no Python, no
// network. Checks: options → commands (both systems, extras, JupyterLab, plugins, data folder, port, the page's
// origin and base URL); errors (plugins, port, data folder) gray the commands out and hide Copy; the options are
// remembered in browser storage (per system data folder; broken storage → defaults); the pasted line's parsing
// (address, token found, both errors); Connect hands the parsed address and token to the existing connection check,
// not remembered, closes on success, shows the failure in place; the token is in no state, storage or HTML; the Kernel
// connect form has the button.
//
//   node scripts/test-server-setup-ui.mjs
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), 'server-setup-ui-'));
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  publicDir: false,
  plugins: [svelte()],
  define: { __APP_VERSION__: JSON.stringify('0.1.0-dev.0') },
  ssr: { noExternal: true },
  build: { outDir: out, emptyOutDir: true, minify: false, ssr: join(root, 'scripts/server-setup-ui.entry.ts'), rollupOptions: { output: { format: 'es', entryFileNames: 'ui.js' } } },
});

const ORIGIN = 'https://app.example.org';
const BASE = `${ORIGIN}/umbibio/sclab-web/tag/pages-v1/index.html`;
globalThis.location = { protocol: 'https:', search: '?backend=mock', origin: ORIGIN, href: `${BASE}?backend=mock` };
globalThis.document = { baseURI: BASE, getElementById: () => null };
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };

const U = await import(pathToFileURL(join(out, 'ui.js')).href);
const { render, serverSetup: S, SETUP_TEXT: T, EXTRA_NOTES, extraNote, detectOs, pasteInfo, SERVER_SETUP_KEY, kernelUi, parseServerLine, EXTRAS, CONSTRAINTS_FILE, DEFAULT_DATA_DIR, ServerSetupDialog, KernelConnect } = U;

let n = 0;
const eq = (got, want, what) => {
  n++;
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got  ${a}\n  want ${b}`);
};
const ok = (cond, what) => eq(!!cond, true, what);
const html = () => render(ServerSetupDialog).body;
const unescape = (h) => h.replace(/<!--[^>]*-->/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
/** the text of a command block as rendered */
const block = (h, k) => {
  const m = unescape(h).match(new RegExp(`data-block="${k}"[\\s\\S]*?<pre[^>]*>([\\s\\S]*?)</pre>`));
  return m ? m[1].replace(/<span class="ln[^"]*">/g, '').replace(/<\/span>/g, '').replace(/\n$/, '') : null;
};
const saved = () => JSON.parse(store.get(SERVER_SETUP_KEY) ?? 'null');

try {
  // ---------------------------------------------------------------- the button, the dialog's frame
  ok(render(KernelConnect).body.includes('Set up a local server'), 'the Kernel connect form has "Set up a local server"');
  ok(!html().includes('data-server-setup'), 'the dialog is closed at first');
  S.show();
  let h = html();
  for (const w of [T.title, T.subtitle, T.system, T.unix, T.windows, T.features, T.noR, T.plugins, T.pluginsHint, T.dataDir, T.dataDirHint, T.port, T.install, T.installNote, T.start, T.startNote, T.connect, T.connectNote])
    ok(unescape(h).includes(w), `the dialog says ${JSON.stringify(w)}`);
  ok(unescape(h).includes(`placeholder="${T.pluginsPlaceholder}"`) && unescape(h).includes(`placeholder="${T.pastePlaceholder}"`), 'placeholders');
  for (const x of EXTRAS) ok(unescape(h).includes(extraNote(x)), `the ${x.name} extra and its note (${extraNote(x)})`);
  ok(EXTRAS.every((x) => EXTRA_NOTES[x.name]), 'every offered extra has a note of its own');
  ok(unescape(h).includes(T.labNote), 'JupyterLab and its note');
  ok(!/name="setup-extra-[^"]*" checked/.test(h) && !/name="setup-lab" checked/.test(h), 'every feature off by default');
  ok(!/Needs uv/.test(h), 'no "Needs uv" line: the install installs uv itself');

  // ---------------------------------------------------------------- defaults, options → commands
  eq([S.os, S.extras, S.lab, S.pluginsText, S.dataDir, S.portText], ['unix', [], false, '', '~/sclab-data', '8888'], 'defaults (Linux browser: macOS / Linux)');
  eq(detectOs({ userAgentData: { platform: 'Windows' } }), 'windows', 'detectOs: Windows (userAgentData)');
  eq(detectOs({ platform: 'Win32' }), 'windows', 'detectOs: Windows (platform)');
  eq(detectOs({ platform: 'MacIntel' }), 'unix', 'detectOs: macOS');
  eq(detectOs({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64)' }), 'unix', 'detectOs: Linux');
  eq(detectOs(undefined), 'unix', 'detectOs: unknown → macOS / Linux');
  const base = BASE.replace(/index\.html$/, '');
  ok(S.commands.install.includes(`-c ${base}${CONSTRAINTS_FILE}`), "the constraints come from the page's base URL");
  ok(S.commands.start.includes(`--ServerApp.allow_origin=${ORIGIN}`) && S.commands.start.includes('--ServerApp.port=8888'), "start: the page's origin, port 8888");
  eq(block(h, 'install'), S.commands.install, 'the Install block shows the install command');
  eq(block(h, 'start'), S.commands.start, 'the Start block shows the start command');
  ok((h.match(/aria-label="Copy (install|start) command"/g) ?? []).length === 2, 'a Copy button per block');

  S.setExtra('doublets', true);
  S.setLab(true);
  S.setPlugins('sclab-scbamqc  celltypist');
  S.setDataDir('~/my data');
  S.setPort('9001');
  h = html();
  ok(S.commands.install.includes("'sclab[doublets] @ git+") && S.commands.install.includes("'jupyterlab>=4'") && S.commands.install.endsWith('sclab-scbamqc celltypist'), 'install: doublets, JupyterLab, the plugins');
  ok(S.commands.start.includes('bin/jupyter-lab"') && S.commands.start.includes('--ServerApp.port=9001') && S.commands.start.includes('mkdir -p "$HOME"\'/my data\''), 'start: jupyter-lab, port 9001, the data folder made and quoted');
  eq(block(h, 'install'), S.commands.install, 'the blocks follow the options');
  ok(/name="setup-extra-doublets" checked/.test(h) && /name="setup-lab" checked/.test(h), 'the checked features render checked');
  eq([...h.matchAll(/data-extra="([^"]+)"/g)].map((m) => m[1]).join(' '), 'bbknn doublets doubletdetection scdblfinder-py de de-edger de-deseq2 jupyterlab', 'Features listed by step, JupyterLab last');
  S.setExtra('bbknn', true);
  eq(S.extras, ['doublets', 'bbknn'].sort((a, b) => EXTRAS.findIndex((x) => x.name === a) - EXTRAS.findIndex((x) => x.name === b)), 'extras kept in sclab order');
  S.setExtra('bbknn', false);

  S.setOs('windows');
  h = html();
  eq(S.dataDir, DEFAULT_DATA_DIR.windows, 'Windows: its own data folder default (%USERPROFILE%\\sclab-data)');
  ok(S.commands.install.startsWith('if (-not (Get-Command uv') && S.commands.install.includes('irm https://astral.sh/uv/install.ps1 | iex'), 'Windows: PowerShell install');
  ok(S.commands.start.includes("(Join-Path $env:USERPROFILE 'sclab-data')") && S.commands.start.includes('Scripts\\jupyter-lab.exe'), 'Windows: the folder through $env:USERPROFILE, Scripts\\');
  ok(/role="radio" aria-checked="true"[^>]*>Windows</.test(h), 'the Windows segment is on');
  S.setOs('unix');
  eq(S.dataDir, '~/my data', 'back on macOS / Linux: its folder kept');

  // ---------------------------------------------------------------- errors
  S.setPlugins('ok foo!bar');
  h = html();
  eq(S.errors, { plugins: 'Not a package name: foo!bar' }, 'a bad plugin');
  ok(unescape(h).includes('Not a package name: foo!bar') && !unescape(h).includes(T.pluginsHint), 'its error replaces the hint');
  ok(unescape(h).includes(T.fix) && (h.match(/class="block [^"]*\boff\b/g) ?? []).length === 2 && !/aria-label="Copy/.test(h), 'commands grayed, Copy hidden, "Fix the options to see the commands"');
  eq(S.commands, null, 'no commands while an option is wrong');
  S.setPlugins('sclab-scbamqc');
  for (const p of ['80', '70000', '', 'abc', '8888.5']) {
    S.setPort(p);
    eq(S.errors.port, 'Use a port from 1024 to 65535', `port ${JSON.stringify(p)} refused`);
  }
  ok(unescape(html()).includes('Use a port from 1024 to 65535'), 'the port error shows');
  S.setPort('9001');
  S.setDataDir('');
  eq(S.errors, { dataDir: 'Enter a folder' }, 'an empty data folder');
  S.setDataDir('~/my data');
  eq(S.errors, {}, 'all fixed');
  ok(!unescape(html()).includes(T.fix), 'commands back');

  // ---------------------------------------------------------------- persistence
  eq(saved(), { os: 'unix', extras: ['doublets'], lab: true, plugins: 'sclab-scbamqc', dataDir: { unix: '~/my data', windows: DEFAULT_DATA_DIR.windows }, port: '9001' }, 'every option in browser storage');
  S.open = false;
  S.setLab(false);
  store.set(SERVER_SETUP_KEY, JSON.stringify({ ...saved(), lab: true, extras: ['doublets', 'gone-extra'], os: 'windows' }));
  S.show();
  eq([S.os, S.extras, S.lab, S.portText, S.dataDirs.unix], ['windows', ['doublets'], true, '9001', '~/my data'], 'opening reads the options back (an extra no longer offered dropped)');
  store.set(SERVER_SETUP_KEY, '{broken');
  S.load();
  eq([S.extras, S.lab, S.pluginsText, S.dataDirs, S.portText], [[], false, '', DEFAULT_DATA_DIR, '8888'], 'broken storage: the defaults');
  S.setOs('unix');

  // ---------------------------------------------------------------- the pasted line
  const TOK = 'a3f9c1d2e4b5a6978877665544332211aabbccddeeff0011';
  const line = `[I 2026-12-16 18:40:28.225 ServerApp] http://127.0.0.1:8888/lab?token=${TOK}`;
  eq(parseServerLine(line), { ok: true, baseUrl: 'http://127.0.0.1:8888/', host: '127.0.0.1:8888', token: TOK }, 'a Jupyter start-up line: base URL, host, token');
  eq(parseServerLine(`http://127.0.0.1:9001/?token=${TOK}`).baseUrl, 'http://127.0.0.1:9001/', 'jupyter server (no lab path)');
  eq(parseServerLine(`http://127.0.0.1:9001/tree?token=${TOK}`).baseUrl, 'http://127.0.0.1:9001/', '/tree dropped');
  eq(parseServerLine(`http://127.0.0.1:9001/base/lab?token=${TOK}`).baseUrl, 'http://127.0.0.1:9001/base/', 'a base_url kept');
  eq(parseServerLine(`    http://myhost:8888/lab?token=${TOK}\n     or http://127.0.0.1:8888/lab?token=${TOK}`).host, '127.0.0.1:8888', 'several addresses: the one on this machine');
  eq(parseServerLine(`(http://127.0.0.1:8888/lab?token=${TOK}).`).token, TOK, 'trailing punctuation dropped');
  eq(parseServerLine('http://127.0.0.1:8888/lab?token=...'), { ok: false, error: 'notoken' }, 'a masked token is none');
  eq(parseServerLine('http://127.0.0.1:8888/lab'), { ok: false, error: 'notoken' }, 'no token');
  eq(parseServerLine('Jupyter Server is running'), { ok: false, error: 'noaddress' }, 'no address');
  eq(parseServerLine('  '), { ok: false, error: 'empty' }, 'empty');
  eq(pasteInfo(line), { host: '127.0.0.1:8888' }, 'the paste line: host only (no token)');
  eq(pasteInfo('nothing here'), { error: 'No address found · paste the line that starts with http' }, 'no address: its error');
  eq(pasteInfo('http://127.0.0.1:8888/lab'), { error: 'No token in this line · paste the whole line' }, 'no token: its error');
  eq(T.tokenFound('127.0.0.1:8888'), '127.0.0.1:8888 · token found', '"… · token found"');

  // ---------------------------------------------------------------- Connect
  const calls = [];
  let answer = { ok: false, id: 'token', text: 'Wrong token · copy it from the Jupyter start-up output' };
  kernelUi.connect = async (address, token, keep) => {
    calls.push([address, token, keep]);
    kernelUi.result = answer.ok ? null : answer;
    return answer;
  };
  ok(!(await S.connect('no address here')), 'Connect without an address does nothing');
  eq(calls.length, 0, 'nothing connected');
  ok(!(await S.connect(line)), 'a failed Connect resolves false');
  eq(calls[0], ['http://127.0.0.1:8888/', TOK, false], 'Connect: the existing connection check with the address and token, not remembered');
  ok(S.open && S.tried, 'the dialog stays open after a failure');
  h = html();
  ok(unescape(h).includes('Wrong token · copy it from the Jupyter start-up output') && h.includes('data-kc-result="token"'), 'the failure shows in the dialog');
  answer = { ok: true, id: 'ok', text: 'Connected · 127.0.0.1:8888' };
  ok(await S.connect(line), 'a Connect that works resolves true');
  ok(!S.open, 'the dialog closes on success');
  const everything = JSON.stringify({ store: [...store.entries()], state: { ...S, errors: S.errors, options: S.options, commands: S.commands }, result: kernelUi.result }) + html();
  ok(!everything.includes(TOK), 'the token is in no state, storage or HTML');
  S.show();
  ok(!S.tried && kernelUi.result === null, 'reopened: no stale result');
  kernelUi.result = { ok: false, id: 'unreachable', text: "Can't reach 127.0.0.1:8888 · start Jupyter there", act: 'retry', actLabel: 'Retry' };
  ok(!unescape(html()).includes("Can't reach"), "the form's own result isn't shown in the dialog until it connects from here");
  S.close();
  ok(!S.open, 'close');
  console.log(`test:server-setup-ui · ${n} checks passed`);
} finally {
  rmSync(out, { recursive: true, force: true });
}
// the app's stores keep timers (as the other UI tests)
process.exit(0);
